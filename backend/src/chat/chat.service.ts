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
        `data: ${JSON.stringify({
          type: 'status',
          message: dto.imageGeneration
            ? 'Preparing attached image...'
            : 'Extracting text from attached files...',
        })}\n\n`,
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
    const hasAttachments = attachedImages.length > 0 || attachedTextContexts.length > 0;

    // 2b. Small LLM intent router (skipped when frontend explicitly enables imageGeneration)
    const intent = dto.imageGeneration
      ? 'image'
      : await this.classifyIntent(dto.message, priorHistory, model);
    const wantsPdfExport = intent === 'pdf';
    const wantsImageGen = intent === 'image';
    const wantsCodeTool = intent === 'code';
    this.logger.log(`Intent router: '${intent}'${dto.imageGeneration ? ' (forced)' : ''} for ${convId}`);

    // 3. Query Rewrite (only for short/pronoun follow-ups) + KB Probe (<100ms)
    let citations: Awaited<ReturnType<DocumentsService['search']>> = [];
    if (dto.ragEnabled !== false && !hasAttachments && this.documentsService.getKbManifest().length > 0) {
      const needsRewrite =
        priorHistory.length > 1 &&
        (dto.message.trim().split(/\s+/).length <= 6 ||
          /\b(it|that|this|those|them|same|above)\b/i.test(dto.message));
      const searchQuery = needsRewrite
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
      prompt += `\n\nReference Context (the user explicitly uploaded this document to their own private local PC workspace; answer all requested details directly using ONLY the facts and numbers below without any privacy disclaimers or mentioning file names; if something is missing, say so instead of guessing):\n${citations
        .map((c) => `- ${c.excerpt}`)
        .join('\n')}`;
    } else if (!hasAttachments) {
      prompt += `\n\nNote: No knowledge-base documents are required for this turn. Answer freely and creatively using your own expertise.`;
    }
    if (attachedImages.length > 0) {
      prompt += `\n\nThe user has attached ${attachedImages.length} image(s) to this message. Inspect the attached image(s) directly to answer the user's request.`;
    }
    if (attachedTextContexts.length > 0) {
      prompt += `\n\nAttached File Context for this message (answer STRICTLY using ONLY the topics, facts, and content below; do NOT invent outside topics or repeat sections):\n${attachedTextContexts.join('\n\n')}`;
    }

    if (wantsPdfExport) {
      prompt += `\n\nCRITICAL PDF COMPILER RULE: A backend Chromium PDF compiler is attached to your output stream. NEVER say "I cannot create a PDF" or "beyond the scope". NEVER use \`<img>\` tags or external image/font/CSS URLs (they render as broken icons in offline PDFs). Build EVERY system diagram, flowchart, color palette swatch (with exact hex codes), typography scale, and UI screen wireframe using pure self-contained HTML + CSS (\`<div>\`, flexbox/grid, borders, cards, buttons, and sample text). Write at a Principal Engineer / Senior Product Designer level with concrete technical depth. Layout for A4 portrait print width (max-width: 100%, box-sizing: border-box, 1-2 columns max, no horizontal overflow), using \`break-inside: avoid\` on cards/tables/wireframes and \`break-after: avoid\` on headings.`;
    } else if (/\b(visual\s+design|ui|ux|screen|screens|wireframe|mockup|color|palette)\b/i.test(dto.message)) {
      prompt += `\n\nDesign Quality Requirement: Provide a complete, concrete visual design directly in your response—never output empty screen boxes, stubs, or "..." placeholders. Include exact hex color tokens, typography, spacing/border-radius, and fully populated screen layouts/components with real sample content.`;
    }

    // 5. Load ordered conversation history and attach images to the latest user turn
    const historyRows = this.conversationsService.getMessageHistory(convId);
    const messages = historyRows.map((r, idx) => {
      const isLast = idx === historyRows.length - 1;
      let content = r.content;
      if (isLast && wantsPdfExport) {
        const sanitized = content
          .replace(/^\/pdf\b/i, '')
          .replace(/\b(in|as|to)\s+(?:a\s+)?pdf(\s+format|\s+file)?\b/gi, 'as a standalone HTML document')
          .replace(/\b(create|generate|export|make)\s+(?:a\s+)?pdf(\s+file|\s+document)?\b/gi, '$1 a standalone HTML document')
          .replace(/\bpdf\b/gi, 'HTML document')
          .trim();
        content = `${sanitized}\n\nStart your response directly with <!DOCTYPE html> and end with </html>. Output ONLY valid, complete standalone HTML + <style> (custom colors, typography, layout, tables, and inline SVGs). Do NOT include markdown code fences, prose, or instructions like "copy this into an .html file" or "convert to PDF".`;
      }
      return isLast && attachedImages.length > 0
        ? { role: r.role, content, images: attachedImages }
        : { role: r.role, content };
    });

    let fullAssistantResponse = '';
    const executedTools: any[] = [];

    // 5b. Direct FLUX.1 schnell image generation / img2img path when intent === 'image'
    if (wantsImageGen) {
      let initImageBase64 = attachedImages.length > 0 ? attachedImages[0] : undefined;
      if (!initImageBase64 && priorHistory.length > 1) {
        const conv = this.conversationsService.getConversation(convId);
        const lastWithImg = [...(conv?.messages || [])]
          .reverse()
          .find((m) => m.role === 'user' && m.attachments?.some((a) => a.previewUrl?.startsWith('data:image/')));
        initImageBase64 = lastWithImg?.attachments?.find((a) =>
          a.previewUrl?.startsWith('data:image/'),
        )?.previewUrl;
      }
      const lowerMsg = dto.message.toLowerCase();
      const denoise =
        initImageBase64 && /\b(face|match|closer|preserve|keep|same|less)\b/.test(lowerMsg)
          ? 0.35
          : undefined;
      res.write(
        `data: ${JSON.stringify({
          type: 'status',
          message: initImageBase64
            ? 'Editing image (FLUX.1 schnell img2img)...'
            : 'Creating image (FLUX.1 schnell)...',
        })}\n\n`,
      );
      const startedAt = Date.now();
      const toolRes = await this.toolsService.execute('generate_image', {
        prompt: dto.message,
        ...(initImageBase64 ? { initImageBase64 } : {}),
        ...(denoise ? { denoise } : {}),
      });
      const durationSec = ((Date.now() - startedAt) / 1000).toFixed(2);
      const imageToolCard = {
        id: `tool-${Date.now()}-0`,
        toolName: 'generate_image',
        status: toolRes.imageUrl ? 'done' : 'failed',
        duration: `${durationSec} s`,
        args: { prompt: dto.message },
        result: toolRes.result,
        ...(toolRes.imageUrl ? { imageUrl: toolRes.imageUrl, filename: toolRes.filename } : {}),
      };
      res.write(`data: ${JSON.stringify({ type: 'tool_call', tool: imageToolCard })}\n\n`);

      const replyContent = toolRes.imageUrl
        ? `![Generated Image](${toolRes.imageUrl})\n\n🖼️ **[Download Image (${toolRes.filename})](${toolRes.imageUrl})**`
        : toolRes.result;
      res.write(`data: ${JSON.stringify({ type: 'chunk', delta: replyContent })}\n\n`);

      const assistantMsgId = `msg-${Date.now() + 1}`;
      this.conversationsService.saveMessage({
        id: assistantMsgId,
        conversationId: convId,
        role: 'assistant',
        content: replyContent,
        timestamp: nowStr,
        toolCalls: [imageToolCard],
      });
      this.conversationsService.autoTitleIfNeeded(convId, dto.message);
      res.write(`data: ${JSON.stringify({ type: 'done', messageId: assistantMsgId })}\n\n`);
      res.end();
      return;
    }

    // 6. Stream Ollama completion.
    // For HTML/CSS PDF documents, prefer `MODEL_ROLES.coder` (qwen2.5-coder:14b) if installed
    // because it produces cleaner HTML/CSS layouts, swatches, and print-safe diagrams.
    let activeModel = model;
    if (wantsPdfExport && model !== MODEL_ROLES.coder) {
      const { models } = await this.ollamaService.listModels();
      if (models.some((m) => m.id === MODEL_ROLES.coder)) {
        activeModel = MODEL_ROLES.coder;
      }
    }

    // Skip passing tool schemas when RAG citations, attached file contexts, or explicit
    // PDF export are active so the model outputs the full document directly without
    // emitting a short "I created the PDF" placeholder.
    const useTools = citations.length === 0 && !hasAttachments && !wantsPdfExport;
    this.logger.log(`Streaming chat completion with model=${activeModel} for ${convId} (tools=${useTools})...`);
    res.write(
      `data: ${JSON.stringify({
        type: 'status',
        message: wantsPdfExport ? 'Designing & compiling PDF...' : 'Thinking...',
      })}\n\n`,
    );
    await this.ollamaService.streamChat({
      model: activeModel,
      messages,
      systemPrompt: prompt,
      temperature: dto.temperature ?? 0.7,
      tools: useTools
        ? this.toolsService.getToolDefinitions({
            includeDocumentSearch: false,
            includePdf: false,
            includeCoder: wantsCodeTool,
            includeImageGen: wantsImageGen,
          })
        : undefined,
      onToolCalls: async (toolCalls) => {
        const results: string[] = [];
        for (const tc of toolCalls) {
          const startedAt = Date.now();
          const toolName = tc.function?.name || 'unknown';
          const statusLabel =
            toolName === 'generate_image'
              ? 'Creating image (FLUX.1 schnell)...'
              : toolName === 'write_code'
                ? 'Writing code (qwen2.5-coder:14b)...'
                : toolName === 'generate_pdf'
                  ? 'Compiling PDF...'
                  : `Running ${toolName}...`;
          res.write(`data: ${JSON.stringify({ type: 'status', message: statusLabel })}\n\n`);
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
            ...(toolRes.pdfUrl ? { pdfUrl: toolRes.pdfUrl, filename: toolRes.filename } : {}),
            ...(toolRes.imageUrl ? { imageUrl: toolRes.imageUrl, filename: toolRes.filename } : {}),
          };
          executedTools.push(toolCard);
          res.write(`data: ${JSON.stringify({ type: 'tool_call', tool: toolCard })}\n\n`);
          results.push(toolRes.result);
        }
        return results;
      },
      onChunk: (chunk: string) => {
        fullAssistantResponse += chunk;
        if (!wantsPdfExport) {
          res.write(`data: ${JSON.stringify({ type: 'chunk', delta: chunk })}\n\n`);
        }
      },
      onDone: async () => {
        const pdfTool = executedTools.find((t) => t.toolName === 'generate_pdf' && t.pdfUrl);
        if (pdfTool && !fullAssistantResponse.includes(`](${pdfTool.pdfUrl})`)) {
          const downloadNotice = `\n\n---\n📄 **[Download PDF (${pdfTool.filename})](${pdfTool.pdfUrl})**`;
          fullAssistantResponse += downloadNotice;
          res.write(`data: ${JSON.stringify({ type: 'chunk', delta: downloadNotice })}\n\n`);
        }

        const imageTool = executedTools.find((t) => t.toolName === 'generate_image' && t.imageUrl);
        if (imageTool && !fullAssistantResponse.includes(`![`)) {
          const imageNotice = `\n\n![Generated Image](${imageTool.imageUrl})\n\n🖼️ **[Download Image (${imageTool.filename})](${imageTool.imageUrl})**`;
          fullAssistantResponse += imageNotice;
          res.write(`data: ${JSON.stringify({ type: 'chunk', delta: imageNotice })}\n\n`);
        }

        const alreadyGeneratedPdf = Boolean(pdfTool);
        if (wantsPdfExport && !alreadyGeneratedPdf && fullAssistantResponse.trim()) {
          try {
            const trimmed = fullAssistantResponse.trim();
            const fencedHtml = /^```html\s*([\s\S]*?)\s*```$/i.exec(trimmed);
            const unwrapped = fencedHtml ? fencedHtml[1].trim() : trimmed;
            const embeddedHtml = /(<!doctype\s+html[\s\S]*<\/html>|<html[\s>][\s\S]*<\/html>)/i.exec(
              unwrapped,
            );
            const htmlPayload = embeddedHtml ? embeddedHtml[1] : unwrapped;
            const isHtml =
              Boolean(embeddedHtml) ||
              /^<!doctype\s+html/i.test(unwrapped) ||
              /^<html[\s>]/i.test(unwrapped);

            const titleMatch = /<title[^>]*>([^<]+)<\/title>/i.exec(htmlPayload);
            const docTitle =
              titleMatch?.[1]?.trim() ||
              dto.message.split(/\r?\n/)[0].slice(0, 60) ||
              'NorthMoon Document';

            const pdfStartedAt = Date.now();
            const generatedPdf = await this.pdfGenerationService.generatePdf({
              title: docTitle,
              content: htmlPayload,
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

            const cleanSummary = [
              `### ${docTitle}`,
              '',
              `Generated a custom ${isHtml ? 'HTML/CSS' : 'Markdown'} PDF document (${(generatedPdf.sizeBytes / 1024).toFixed(1)} KB).`,
              '',
              `📄 **[Download PDF (${generatedPdf.filename})](${generatedPdf.pdfUrl})**`,
            ].join('\n');
            fullAssistantResponse = cleanSummary;
            res.write(`data: ${JSON.stringify({ type: 'chunk', delta: cleanSummary })}\n\n`);
          } catch (pdfErr: any) {
            this.logger.warn(`Auto PDF compilation failed: ${pdfErr.message}`);
            res.write(`data: ${JSON.stringify({ type: 'chunk', delta: fullAssistantResponse })}\n\n`);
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

  /** Classifies user intent (`pdf` | `image` | `code` | `chat`) via a fast LLM router. */
  private async classifyIntent(
    latestMessage: string,
    history: Array<{ role: string; content: string }>,
    activeModel: string,
  ): Promise<'pdf' | 'image' | 'code' | 'chat'> {
    if (/^\/pdf\b/i.test(latestMessage.trim())) return 'pdf';

    try {
      const { models } = await this.ollamaService.listModels();
      const hasRouter = models.some((m) => m.id === MODEL_ROLES.router);
      const recent = history
        .slice(-4, -1)
        .map((m) => `${m.role}: ${m.content.slice(0, 200)}`)
        .join('\n');

      const raw = await this.ollamaService.complete({
        model: hasRouter ? MODEL_ROLES.router : activeModel,
        ...(hasRouter ? { numGpu: 0 } : { priority: GpuPriority.TOOL }),
        format: 'json',
        temperature: 0,
        numPredict: 150,
        label: 'intent-router',
        timeoutMs: 15_000,
        messages: [
          {
            role: 'system',
            content: `Classify the user's request into one output route:
- "chat": general conversation, Q&A, text explanation, OR when the user asks to write/generate/improve a PROMPT (even if the prompt is about creating a PDF, image, or code!)
- "pdf": user wants YOU to generate a downloadable PDF document/report/spec right now (including follow-ups like "do the same for visual design" after a PDF)
- "image": user wants YOU to generate or draw a picture/illustration/photo/logo right now, OR pastes a standalone image-generation prompt (e.g. "High-resolution, photorealistic image — ...")
- "code": user wants application source code, scripts, debugging, or SQL
Reply ONLY with compact single-line JSON: {"route":"pdf"} or {"route":"image"} or {"route":"code"} or {"route":"chat"}.`,
          },
          {
            role: 'user',
            content: `${recent ? `Recent context:\n${recent}\n\n` : ''}Latest message: ${latestMessage}`,
          },
        ],
      });
      const match = /"route"\s*:\s*"(pdf|image|code|chat)"/i.exec(raw);
      if (match) {
        return match[1].toLowerCase() as 'pdf' | 'image' | 'code' | 'chat';
      }
      const parsed = JSON.parse(raw) as { route?: string };
      if (
        parsed?.route === 'pdf' ||
        parsed?.route === 'image' ||
        parsed?.route === 'code' ||
        parsed?.route === 'chat'
      ) {
        return parsed.route;
      }
    } catch (err: any) {
      this.logger.warn(`Intent router fallback to 'chat': ${err?.message ?? err}`);
    }
    return 'chat';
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
      const { models } = await this.ollamaService.listModels();
      const hasRouter = models.some((m) => m.id === MODEL_ROLES.router);
      const rewritten = await this.ollamaService.complete({
        model: hasRouter ? MODEL_ROLES.router : model,
        ...(hasRouter ? { numGpu: 0 } : { priority: GpuPriority.TOOL }),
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
