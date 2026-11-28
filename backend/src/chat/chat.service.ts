import { Injectable, Logger } from '@nestjs/common';
import type { Response } from 'express';
import { OllamaService } from '../ollama/ollama.service';
import { DocumentsService } from '../documents/documents.service';
import { MemoryService } from '../memory/memory.service';
import { ToolsService } from '../tools/tools.service';
import { ImageGenerationService } from '../image-generation/image-generation.service';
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
    private readonly imageGenerationService: ImageGenerationService,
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
    model = 'qwen2.5-coder:7b',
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

  private findLastGeneratedImage(
    convId: string,
  ): { filename: string; base64: string; prompt?: string } | null {
    const history = this.conversationsService.getMessageHistory(convId);
    for (let i = history.length - 1; i >= 0; i--) {
      if (history[i].role !== 'assistant') continue;
      const content = history[i].content || '';
      const match = /!\[([^\]]*)\]\(\/api\/images\/file\/([a-zA-Z0-9_.-]+)\)/.exec(content);
      const fileMatch = match?.[2] || /\/api\/images\/file\/([a-zA-Z0-9_.-]+)/.exec(content)?.[1];
      if (fileMatch) {
        const base64 = this.imageGenerationService.getImageBase64(fileMatch);
        if (base64) {
          return { filename: fileMatch, base64, prompt: match?.[1] || undefined };
        }
      }
    }
    return null;
  }

  /**
   * Streams an Ollama chat response over SSE while persisting user/assistant messages,
   * running safe inline tools, and optionally grounding on LanceDB RAG or attached files.
   */
  async streamChat(res: Response, dto: StreamChatDto) {
    const convId = dto.conversationId;
    const model = dto.model || 'qwen2.5-coder:7b';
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

    // 2b. Handle explicit /image commands, image-mode toggle, or natural-language image prompts (txt2img / img2img)
    const lastGenerated = attachedImages.length === 0 ? this.findLastGeneratedImage(convId) : null;
    const imageIntent = this.imageGenerationService.detectImageGenerationIntent(
      dto.message,
      attachedImages.length > 0,
      Boolean(lastGenerated),
    );
    if (dto.forceImageGeneration || imageIntent.isImageRequest) {
      const rawImagePrompt = imageIntent.isImageRequest
        ? imageIntent.prompt
        : dto.message.trim().replace(/^\/(?:image|imagine)\s+/i, '');
      const startsFresh = /^(?:\/(?:image|imagine)\s+|(?:please\s+)?(?:generate|create|draw|make)\s+(?:a\s+)?new\b)/i.test(
        dto.message.trim(),
      );
      const isEditingPrevious =
        !attachedImages[0] &&
        Boolean(lastGenerated) &&
        Boolean(imageIntent.isEdit || (dto.forceImageGeneration && !startsFresh));
      const initImageBase64 =
        attachedImages[0] || (isEditingPrevious ? lastGenerated?.base64 : undefined);

      res.write(
        `data: ${JSON.stringify({ type: 'status', message: initImageBase64 ? 'Refining prompt & editing image...' : 'Refining prompt & generating image...' })}\n\n`,
      );
      const imagePrompt = await this.ollamaService.refineImagePrompt(
        rawImagePrompt,
        model,
        isEditingPrevious ? lastGenerated?.prompt : undefined,
      );
      this.logger.log(
        `Image generation triggered (${initImageBase64 ? 'img2img' : 'txt2img'}) for ${convId}; prompt="${imagePrompt}" -> Python server`,
      );
      const startedAt = Date.now();
      try {
        const generated = await this.imageGenerationService.generateImage({
          ...dto.imageConfig,
          prompt: imagePrompt,
          ...(initImageBase64 ? { initImageBase64, denoisingStrength: 0.6 } : {}),
        });
        const durationSec = ((Date.now() - startedAt) / 1000).toFixed(2);
        const toolCard = {
          id: `tool-${Date.now()}-0`,
          toolName: 'generate_image',
          status: 'done',
          duration: `${durationSec} s`,
          args: {
            prompt: imagePrompt,
            provider: generated.provider,
            mode: initImageBase64 ? 'img2img' : 'txt2img',
          },
          result: `Generated ${generated.width}x${generated.height} image via ${generated.provider}`,
        };
        res.write(`data: ${JSON.stringify({ type: 'tool_call', tool: toolCard })}\n\n`);

        const safeAlt = imagePrompt.replace(/[\r\n]+/g, ' ').replace(/[\[\]]/g, '').trim();
        const markdown = `![${safeAlt}](${generated.imageUrl})\n\n*Generated with ${generated.provider}${generated.model ? ` (${generated.model})` : ''}*`;
        res.write(`data: ${JSON.stringify({ type: 'chunk', delta: markdown })}\n\n`);

        const assistantMsgId = `msg-${Date.now() + 1}`;
        this.conversationsService.saveMessage({
          id: assistantMsgId,
          conversationId: convId,
          role: 'assistant',
          content: markdown,
          timestamp: nowStr,
          toolCalls: [toolCard],
        });
        this.conversationsService.autoTitleIfNeeded(convId, dto.message);
        res.write(`data: ${JSON.stringify({ type: 'done', messageId: assistantMsgId })}\n\n`);
        res.end();
      } catch (err: any) {
        res.write(`data: ${JSON.stringify({ type: 'error', error: err.message })}\n\n`);
        res.end();
      }
      return;
    }

    // 3. Query LanceDB for relevant document chunks unless RAG is off or files are attached this turn
    const hasAttachments = attachedImages.length > 0 || attachedTextContexts.length > 0;
    const citations =
      dto.ragEnabled !== false && !hasAttachments
        ? await this.documentsService.search(dto.message)
        : [];
    if (citations.length > 0) {
      res.write(`data: ${JSON.stringify({ type: 'citations', citations })}\n\n`);
    }

    // 4. Build the system prompt with active memory rules and retrieved RAG / attachment context
    const activeRules = this.memoryService.getActiveRules();
    let prompt = dto.systemPrompt || 'You are NorthMoon Studio, a private engineering assistant.';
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
          const toolRes = await this.toolsService.execute(toolName, args, dto.imageConfig);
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
          if (toolRes.imageUrl) {
            const imgMarkdown = `\n\n![${args.prompt || 'Generated image'}](${toolRes.imageUrl})\n\n`;
            fullAssistantResponse += imgMarkdown;
            res.write(`data: ${JSON.stringify({ type: 'chunk', delta: imgMarkdown })}\n\n`);
          }
          results.push(toolRes.result);
        }
        return results;
      },
      onChunk: (chunk: string) => {
        fullAssistantResponse += chunk;
        res.write(`data: ${JSON.stringify({ type: 'chunk', delta: chunk })}\n\n`);
      },
      onDone: () => {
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
}
