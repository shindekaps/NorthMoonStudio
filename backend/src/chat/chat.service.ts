import { Injectable, Logger } from '@nestjs/common';
import type { Response } from 'express';
import { OllamaService } from '../ollama/ollama.service';
import { GpuPriority } from '../ollama/gpu-scheduler.service';
import { MODEL_ROLES } from '../ollama/model-roles.config';
import { DocumentsService } from '../documents/documents.service';
import { MemoryService } from '../memory/memory.service';
import { ToolsService } from '../tools/tools.service';
import { PdfGenerationService } from '../pdf-generation/pdf-generation.service';
import { ConversationsService } from './conversations.service';
import { AttachmentExtractorService } from './attachment-extractor.service';
import type { ConversationDto, StreamChatDto } from './chat.types';

export type {
  ChatAttachmentDto,
  StoredAttachmentMeta,
  ChatMessageDto,
  ConversationDto,
  StreamChatDto,
} from './chat.types';

/**
 * Orchestrates SSE chat streaming while delegating conversation CRUD to `ConversationsService`
 * and per-message attachment extraction to `AttachmentExtractorService`.
 */
@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);

  constructor(
    private readonly conversationsService: ConversationsService,
    private readonly attachmentExtractor: AttachmentExtractorService,
    private readonly ollamaService: OllamaService,
    private readonly documentsService: DocumentsService,
    private readonly memoryService: MemoryService,
    private readonly toolsService: ToolsService,
    private readonly pdfGenerationService: PdfGenerationService,
  ) {}

  getConversations(): ConversationDto[] {
    return this.conversationsService.getConversations();
  }

  getConversation(id: string): ConversationDto | null {
    return this.conversationsService.getConversation(id);
  }

  createConversation(
    id?: string,
    title = 'New chat',
    model = MODEL_ROLES.chat,
    category = 'Today',
  ): ConversationDto {
    return this.conversationsService.createConversation(id, title, model, category);
  }

  deleteConversation(id: string): void {
    this.conversationsService.deleteConversation(id);
  }

  updateConversation(
    id: string,
    updates: { title?: string; model?: string; category?: string },
  ): void {
    this.conversationsService.updateConversation(id, updates);
  }

  /**
   * Streams an Ollama chat response over SSE while persisting user/assistant messages,
   * running safe inline tools, and optionally grounding on LanceDB RAG or attached files.
   */
  async streamChat(res: Response, dto: StreamChatDto) {
    const convId = dto.conversationId;
    const model = dto.model || MODEL_ROLES.chat;
    const nowStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    // Set SSE headers and flush immediately so Vite proxy and Cloudflare/SSH tunnels stream tokens live
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    this.conversationsService.ensureConversation(convId, model);

    // 1. Extract ephemeral per-message context from attached files (images, PDFs, text/code)
    if (dto.attachments && dto.attachments.length > 0) {
      this.logger.log(`Extracting ${dto.attachments.length} attachment(s) for ${convId}...`);
      res.write(
        `data: ${JSON.stringify({ type: 'status', message: 'Extracting text from attached files...' })}\n\n`,
      );
    }
    const {
      images: attachedImages,
      textContexts: attachedTextContexts,
      storedMetadata: storedAttachments,
    } = await this.attachmentExtractor.extractFromAttachments(dto.attachments);

    // 2. Persist the user message (with attachment metadata/image previews) before starting inference
    const userMsgId = `msg-${Date.now()}`;
    this.conversationsService.saveMessage({
      id: userMsgId,
      conversationId: convId,
      role: 'user',
      content: dto.message,
      timestamp: nowStr,
      attachments: storedAttachments,
    });
    res.write(`data: ${JSON.stringify({ type: 'user_message_saved', messageId: userMsgId })}\n\n`);

    const priorHistory = this.conversationsService.getMessageHistory(convId);
    const wantsPdfExport =
      /^\/pdf\b/i.test(dto.message.trim()) ||
      /\b(as\s+(?:a\s+)?pdf|to\s+(?:a\s+)?pdf|create\s+(?:a\s+)?pdf|generate\s+(?:a\s+)?pdf|export\s+(?:as\s+|to\s+)?pdf|pdf\s+file)\b/i.test(
        dto.message,
      );
    const hasAttachments = attachedImages.length > 0 || attachedTextContexts.length > 0;

    // 3. Query Rewrite + KB Probe with Score Gate (High / Borderline Judge / Low)
    let citations: Awaited<ReturnType<DocumentsService['search']>> = [];
    if (dto.ragEnabled !== false && !hasAttachments && this.documentsService.getKbManifest().length > 0) {
      const searchQuery =
        priorHistory.length > 1
          ? await this.rewriteFollowUpQuery(dto.message, priorHistory, model)
          : dto.message;
      const probe = await this.documentsService.probeKnowledgeBase(searchQuery, model);
      this.logger.log(
        `RAG gate: decision=${probe.decision} band=${probe.band} topDistance=${probe.topDistance?.toFixed(3) ?? 'n/a'}`,
      );
      if (probe.decision === 'rag') {
        citations = probe.citations;
      }
    }
    if (citations.length > 0) {
      res.write(`data: ${JSON.stringify({ type: 'citations', citations })}\n\n`);
    }

    // 4. Build the system prompt with active memory rules and retrieved RAG / attachment context
    const activeRules = this.memoryService.getActiveRules();
    let prompt = dto.systemPrompt || 'You are NorthMoon Studio, a private engineering & design assistant.';
    if (activeRules.length > 0) {
      prompt += `\n\nUser Preferences:\n- ${activeRules.join('\n- ')}`;
    }
    if (citations.length > 0) {
      prompt += `\n\nReference Context (answer strictly using ONLY the facts and numbers below without mentioning file names; if something is missing, say so instead of guessing):\n${citations
        .map((c) => `- ${c.excerpt}`)
        .join('\n')}`;
    }
    if (attachedImages.length > 0) {
      prompt += `\n\nThe user has attached ${attachedImages.length} image(s) to this message. Inspect the attached image(s) directly to answer the user's request.`;
    }
    if (attachedTextContexts.length > 0) {
      prompt += `\n\nAttached File Context for this message (answer STRICTLY using ONLY the topics, facts, and content below; do NOT invent outside topics or repeat sections):\n${attachedTextContexts.join('\n\n')}`;
    }

    if (wantsPdfExport) {
      prompt += `\n\nFormatting Requirement: Output a complete, standalone \`<!DOCTYPE html>\` document with your own bespoke \`<style>\` (custom colors, typography, layout, tables, and inline SVGs if helpful) tailored specifically to the user's request—or call \`generate_pdf\` with \`format: "html"\`. Do NOT reuse generic templates or boilerplate styles; design every PDF fresh from scratch.`;
    }

    // 5. Load ordered conversation history and attach images to the latest user turn
    const historyRows = this.conversationsService.getMessageHistory(convId);
    const messages = historyRows.map((r, idx) =>
      idx === historyRows.length - 1 && attachedImages.length > 0
        ? { role: r.role, content: r.content, images: attachedImages }
        : { role: r.role, content: r.content },
    );

    let fullAssistantResponse = '';
    const executedTools: any[] = [];

    // 6. Stream Ollama completion.
    // Skip passing tool schemas when RAG citations or attached file contexts are already
    // injected into the prompt so local models answer directly without emitting raw tool JSON.
    const useTools = citations.length === 0 && !hasAttachments;
    this.logger.log(`Streaming chat completion with model=${model} for ${convId} (tools=${useTools})...`);
    res.write(`data: ${JSON.stringify({ type: 'status', message: 'Thinking...' })}\n\n`);
    await this.ollamaService.streamChat({
      model,
      messages,
      systemPrompt: prompt,
      temperature: dto.temperature ?? 0.7,
      tools: useTools
        ? this.toolsService.getToolDefinitions({
            includeDocumentSearch: false,
          })
        : undefined,
      onToolCalls: async (toolCalls) => {
        const results: string[] = [];
        for (const tc of toolCalls) {
          const startedAt = Date.now();
          const toolName = tc.function?.name || 'unknown';
          const args = tc.function?.arguments || {};
          const toolRes = await this.toolsService.execute(toolName, args);
          const durationSec = ((Date.now() - startedAt) / 1000).toFixed(2);

          const toolCard = {
            id: `tool-${Date.now()}-${executedTools.length}`,
            toolName,
            status: 'done',
            duration: `${durationSec} s`,
            args,
            result: toolRes.result,
          };
          executedTools.push(toolCard);
          res.write(`data: ${JSON.stringify({ type: 'tool_call', tool: toolCard })}\n\n`);
          results.push(toolRes.result);
        }
        return results;
      },
      onChunk: (chunk: string) => {
        fullAssistantResponse += chunk;
        res.write(`data: ${JSON.stringify({ type: 'chunk', delta: chunk })}\n\n`);
      },
      onDone: async () => {
        const alreadyGeneratedPdf = executedTools.some((t) => t.toolName === 'generate_pdf');
        if (wantsPdfExport && !alreadyGeneratedPdf && fullAssistantResponse.trim()) {
          try {
            const trimmed = fullAssistantResponse.trim();
            const fencedHtml = /^```html\s*([\s\S]*?)\s*```$/i.exec(trimmed);
            const unwrapped = fencedHtml ? fencedHtml[1].trim() : trimmed;
            const isHtml = /^<!doctype\s+html/i.test(unwrapped) || /^<html[\s>]/i.test(unwrapped);
            const pdfStartedAt = Date.now();
            const generatedPdf = await this.pdfGenerationService.generatePdf({
              title: dto.message.split(/\r?\n/)[0].slice(0, 60) || 'NorthMoon Document',
              content: unwrapped,
              format: isHtml ? 'html' : 'markdown',
            });
            const pdfDurationSec = ((Date.now() - pdfStartedAt) / 1000).toFixed(2);
            const pdfToolCard = {
              id: `tool-${Date.now()}-${executedTools.length}`,
              toolName: 'generate_pdf',
              status: 'done',
              duration: `${pdfDurationSec} s`,
              args: { title: generatedPdf.title, filename: generatedPdf.filename },
              result: `Generated PDF (${generatedPdf.sizeBytes} bytes)`,
            };
            executedTools.push(pdfToolCard);
            res.write(`data: ${JSON.stringify({ type: 'tool_call', tool: pdfToolCard })}\n\n`);

            const downloadNotice = `\n\n---\n📄 **[Download PDF (${generatedPdf.filename})](${generatedPdf.pdfUrl})**`;
            fullAssistantResponse += downloadNotice;
            res.write(`data: ${JSON.stringify({ type: 'chunk', delta: downloadNotice })}\n\n`);
          } catch (pdfErr: any) {
            this.logger.warn(`Auto PDF compilation failed: ${pdfErr.message}`);
          }
        }

        const assistantMsgId = `msg-${Date.now() + 1}`;
        this.conversationsService.saveMessage({
          id: assistantMsgId,
          conversationId: convId,
          role: 'assistant',
          content: fullAssistantResponse,
          timestamp: nowStr,
          citations,
          toolCalls: executedTools.length > 0 ? executedTools : undefined,
        });

        this.conversationsService.autoTitleIfNeeded(convId, dto.message);

        res.write(`data: ${JSON.stringify({ type: 'done', messageId: assistantMsgId })}\n\n`);
        res.end();
      },
      onError: (err: Error) => {
        res.write(`data: ${JSON.stringify({ type: 'error', error: err.message })}\n\n`);
        res.end();
      },
    });
  }

  /** Rewrites a follow-up user turn into a standalone query using recent conversation history. */
  private async rewriteFollowUpQuery(
    latestMessage: string,
    history: Array<{ role: string; content: string }>,
    model: string,
  ): Promise<string> {
    const recent = history
      .slice(-5, -1)
      .map((m) => `${m.role}: ${m.content.slice(0, 400)}`)
      .join('\n');

    try {
      const rewritten = await this.ollamaService.complete({
        model,
        priority: GpuPriority.TOOL,
        temperature: 0,
        numPredict: 120,
        label: 'query-rewrite',
        timeoutMs: 20_000,
        messages: [
          {
            role: 'system',
            content:
              'Rewrite the latest user message into a concise standalone search query using the conversation history. Output ONLY the rewritten query with no quotes or explanation.',
          },
          {
            role: 'user',
            content: `History:\n${recent}\n\nLatest message: ${latestMessage}`,
          },
        ],
      });
      return rewritten || latestMessage;
    } catch {
      return latestMessage;
    }
  }
}
