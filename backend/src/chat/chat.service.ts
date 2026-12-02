import { Injectable, Logger } from '@nestjs/common';
import type { Response } from 'express';
import { OllamaService, type OllamaChatMessage } from '../ollama/ollama.service';
import { GpuPriority } from '../ollama/gpu-scheduler.service';
import { MODEL_ROLES } from '../ollama/model-roles.config';
import { DocumentsService } from '../documents/documents.service';
import { MemoryService } from '../memory/memory.service';
import { ToolsService } from '../tools/tools.service';
import { SkillRouterService } from '../skills/skill-router.service';
import { SkillSyncService } from '../skills/skill-sync.service';
import { OutputHandlerRegistry } from '../skills/handlers/output-handler.registry';
import { OutputValidationError } from '../skills/handlers/output-validator';
import type { Skill } from '../skills/skills.types';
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
 * Orchestrates SSE chat streaming while delegating conversation CRUD to `ConversationsService`,
 * per-message attachment extraction to `AttachmentExtractorService`, and skill routing/rendering
 * to `SkillRouterService` + `OutputHandlerRegistry`.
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
    private readonly skillRouter: SkillRouterService,
    private readonly skillSync: SkillSyncService,
    private readonly outputHandlers: OutputHandlerRegistry,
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
   * running Skill routing + LanceDB RAG retrieval in parallel, and executing skill post-actions.
   */
  async streamChat(res: Response, dto: StreamChatDto) {
    const convId = dto.conversationId;
    const model = dto.model || MODEL_ROLES.chat;
    const nowStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    this.conversationsService.ensureConversation(convId, model);

    // 1. Extract ephemeral per-message context from attached files
    if (dto.attachments && dto.attachments.length > 0) {
      this.logger.log(`Extracting ${dto.attachments.length} attachment(s) for ${convId}...`);
      this.sendSse(res, {
        type: 'status',
        message: dto.imageGeneration
          ? 'Preparing attached image...'
          : 'Extracting text from attached files...',
      });
    }
    const {
      images: attachedImages,
      textContexts: attachedTextContexts,
      storedMetadata: storedAttachments,
    } = await this.attachmentExtractor.extractFromAttachments(dto.attachments);

    // 2. Persist the user message before starting inference
    const userMsgId = `msg-${Date.now()}`;
    this.conversationsService.saveMessage({
      id: userMsgId,
      conversationId: convId,
      role: 'user',
      content: dto.message,
      timestamp: nowStr,
      attachments: storedAttachments,
    });
    this.sendSse(res, { type: 'user_message_saved', messageId: userMsgId });

    const priorHistory = this.conversationsService.getMessageHistory(convId);
    const hasAttachments = attachedImages.length > 0 || attachedTextContexts.length > 0;
    const cleanUserQuery = dto.message.replace(/^\/pdf\b/i, '').trim() || dto.message;
    const attachmentNames = (dto.attachments || []).map((a) => a.name).filter(Boolean);
    const routerQuery =
      attachmentNames.length > 0
        ? `${cleanUserQuery} [Attached files: ${attachmentNames.join(', ')}]`
        : cleanUserQuery;

    // 3. Run SkillRouter and KB retrieval in parallel
    const [routeResult, citations] = await Promise.all([
      dto.imageGeneration
        ? Promise.resolve({ skillId: 'none', confidence: 0, skill: null })
        : this.skillRouter.route(
            routerQuery,
            priorHistory.slice(-4, -1).map((m) => ({
              role: m.role as 'user' | 'assistant' | 'system',
              content:
                m.role === 'assistant' &&
                /!\[Generated Image\]\(\/api\/tools\/image\//i.test(m.content)
                  ? '[Image generated]'
                  : m.content,
            })),
          ),
      this.retrieveKbCitations(dto, cleanUserQuery, priorHistory, hasAttachments, model),
    ]);

    let matchedSkill: Skill | null = routeResult.skill;
    if (!matchedSkill && /^\/pdf\b/i.test(dto.message.trim())) {
      matchedSkill = this.skillSync.getSkill('general_document') ?? null;
    }

    if (citations.length > 0) {
      this.sendSse(res, { type: 'citations', citations });
    }

    const wantsImageGen =
      Boolean(dto.imageGeneration) || matchedSkill?.post_action === 'send_to_comfyui';

    if (matchedSkill && !wantsImageGen) {
      this.logger.log(
        `Matched skill "${matchedSkill.id}" (confidence=${routeResult.confidence.toFixed(2)}, post_action=${matchedSkill.post_action}) for ${convId}`,
      );
    }

    // 4. Direct FLUX.1 schnell image generation / img2img path
    if (wantsImageGen) {
      await this.handleImageGeneration(
        res,
        convId,
        dto.message,
        attachedImages,
        priorHistory,
        nowStr,
      );
      return;
    }

    // 5. Build the system prompt (using matched skill prompt or default) + RAG / attachment context
    const systemPrompt = this.buildSystemPrompt(
      dto.systemPrompt,
      matchedSkill,
      citations,
      hasAttachments,
      attachedImages.length,
      attachedTextContexts,
    );

    // 6. Load ordered conversation history (never storing injected RAG/skill prompts in DB)
    const activeModel = await this.resolveActiveModel(model, matchedSkill);
    const modelSupportsVision =
      activeModel.toLowerCase().includes('vl') ||
      activeModel.toLowerCase().includes('gemma') ||
      activeModel.toLowerCase().includes('vision') ||
      activeModel.toLowerCase().includes('llava');
    const hasImageOcr = attachedTextContexts.some((t) =>
      t.startsWith('[Attached Image OCR:'),
    );
    // Avoid double Vision OCR + GPU model swap when AttachmentExtractorService already extracted image text
    const shouldAttachRawImages =
      attachedImages.length > 0 && (modelSupportsVision || !hasImageOcr);

    const historyRows = this.conversationsService.getMessageHistory(convId);
    const messages: OllamaChatMessage[] = historyRows
      .filter((r, idx) => {
        // Strip prior synthetic file-download summaries so the LLM doesn't mimic them instead of generating full HTML/content
        if (
          idx < historyRows.length - 1 &&
          r.role === 'assistant' &&
          /Generated\s+\w+\s+document\s+using\s+skill\s+`/i.test(r.content)
        ) {
          return false;
        }
        return true;
      })
      .map((r, idx, arr) => {
        const isLast = idx === arr.length - 1;
        let content = isLast ? cleanUserQuery : r.content;
        // Replace synthetic image markdown links in prior assistant turns so the LLM cannot hallucinate fake /api/tools/image/ URLs
        if (!isLast && r.role === 'assistant' && /!\[Generated Image\]\(\/api\/tools\/image\//i.test(content)) {
          content = '[Assistant previously generated an image via ComfyUI.]';
        }
        return isLast && shouldAttachRawImages
          ? { role: r.role as 'user' | 'assistant' | 'system', content, images: attachedImages }
          : { role: r.role as 'user' | 'assistant' | 'system', content };
      });

    const hasFilePostAction = Boolean(matchedSkill && matchedSkill.post_action !== 'none');

    // 7. Multi-step execution path for skills with multi_step: true
    if (matchedSkill?.multi_step && hasFilePostAction) {
      await this.executeMultiStepSkill(
        res,
        convId,
        matchedSkill,
        activeModel,
        systemPrompt,
        messages,
        !hasImageOcr ? attachedImages : [],
        citations,
        nowStr,
        dto.message,
        routeResult.confidence,
      );
      return;
    }

    // 8. Standard streaming execution path
    let fullAssistantResponse = '';
    let lastProgressUpdate = 0;
    const executedTools: any[] = [];
    const useTools =
      !matchedSkill && citations.length === 0 && attachedTextContexts.length === 0;
    const statusMessage = matchedSkill
      ? `Running skill: ${matchedSkill.name}...`
      : 'Thinking...';

    this.logger.log(
      `Streaming chat completion with model=${activeModel} skill=${matchedSkill?.id ?? 'none'} for ${convId} (tools=${useTools})...`,
    );
    this.sendSse(res, { type: 'status', message: statusMessage });

    await this.ollamaService.streamChat({
      model: activeModel,
      messages,
      systemPrompt,
      temperature: dto.temperature ?? 0.7,
      tools: useTools
        ? this.toolsService.getToolDefinitions({
            includeDocumentSearch: false,
            includePdf: false,
            includeCoder: false,
            includeImageGen: false,
          })
        : undefined,
      onToolCalls: async (toolCalls) => {
        const results: string[] = [];
        for (const tc of toolCalls) {
          const startedAt = Date.now();
          const toolName = tc.function?.name || 'unknown';
          this.sendSse(res, { type: 'status', message: `Running ${toolName}...` });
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
          this.sendSse(res, { type: 'tool_call', tool: toolCard });
          results.push(toolRes.result);
        }
        return results;
      },
      onChunk: (chunk: string) => {
        fullAssistantResponse += chunk;
        if (!hasFilePostAction) {
          this.sendSse(res, { type: 'chunk', delta: chunk });
        } else if (matchedSkill && Date.now() - lastProgressUpdate > 1500) {
          lastProgressUpdate = Date.now();
          this.sendSse(res, {
            type: 'status',
            message: `Generating ${matchedSkill.name} (${fullAssistantResponse.length} chars)...`,
          });
        }
      },
      onDone: async () => {
        if (matchedSkill && hasFilePostAction && fullAssistantResponse.trim()) {
          fullAssistantResponse = await this.runSkillPostAction(
            res,
            matchedSkill,
            activeModel,
            systemPrompt,
            messages,
            fullAssistantResponse,
            executedTools,
            routeResult.confidence,
          );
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
        this.sendSse(res, {
          type: 'done',
          messageId: assistantMsgId,
          ...(matchedSkill
            ? { skillMeta: { skillId: matchedSkill.id, confidence: routeResult.confidence } }
            : {}),
        });
        res.end();
      },
      onError: (err: Error) => {
        this.sendSse(res, { type: 'error', error: err.message });
        res.end();
      },
    });
  }

  private sendSse(res: Response, payload: Record<string, unknown>): void {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  }

  private async retrieveKbCitations(
    dto: StreamChatDto,
    query: string,
    priorHistory: Array<{ role: string; content: string }>,
    hasAttachments: boolean,
    model: string,
  ): Promise<Awaited<ReturnType<DocumentsService['search']>>> {
    if (
      dto.ragEnabled === false ||
      hasAttachments ||
      this.documentsService.getKbManifest().length === 0
    ) {
      return [];
    }

    const needsRewrite =
      priorHistory.length > 1 &&
      (query.trim().split(/\s+/).length <= 6 ||
        /\b(it|that|this|those|them|same|above)\b/i.test(query));

    const searchQuery = needsRewrite
      ? await this.rewriteFollowUpQuery(query, priorHistory, model)
      : query;

    const probe = await this.documentsService.probeKnowledgeBase(searchQuery, model);
    this.logger.log(
      `RAG gate: decision=${probe.decision} band=${probe.band} topDistance=${probe.topDistance?.toFixed(3) ?? 'n/a'}`,
    );
    return probe.decision === 'rag' ? probe.citations : [];
  }

  private buildSystemPrompt(
    overrideSystemPrompt: string | undefined,
    matchedSkill: Skill | null,
    citations: Awaited<ReturnType<DocumentsService['search']>>,
    hasAttachments: boolean,
    attachedImageCount: number,
    attachedTextContexts: string[],
  ): string {
    const activeRules = this.memoryService.getActiveRules();
    let prompt =
      matchedSkill?.prompt ||
      overrideSystemPrompt ||
      'You are NorthMoon Studio, a private engineering & design assistant.';

    if (activeRules.length > 0) {
      prompt += `\n\nUser Preferences:\n- ${activeRules.join('\n- ')}`;
    }
    if (citations.length > 0) {
      prompt += `\n\nReference Context (the user explicitly uploaded this document to their own private local PC workspace; answer all requested details directly using ONLY the facts and numbers below without any privacy disclaimers or mentioning file names; if something is missing, say so instead of guessing):\n${citations
        .map((c) => `- ${c.excerpt}`)
        .join('\n')}`;
    } else if (!hasAttachments && !matchedSkill) {
      prompt += `\n\nNote: No knowledge-base documents are required for this turn. Answer freely and creatively using your own expertise.`;
    }
    if (attachedImageCount > 0) {
      prompt += `\n\nThe user has attached ${attachedImageCount} image(s) to this message. Inspect the attached image(s) directly to answer the user's request.`;
    }
    if (attachedTextContexts.length > 0) {
      prompt += `\n\nAttached File Context for this message (answer STRICTLY using ONLY the topics, facts, and content below; do NOT invent outside topics or repeat sections):\n${attachedTextContexts.join('\n\n')}`;
    }

    if (matchedSkill && matchedSkill.post_action !== 'none') {
      prompt += `\n\nOutput Runtime Note: A backend compiler automatically converts your output into the final downloadable file (${matchedSkill.post_action}). Output the COMPLETE ${matchedSkill.output_type.toUpperCase()} document content directly. NEVER output a download link, file summary, conversational intro, closing remarks, or instructions on converting to PDF.`;
    }

    return prompt;
  }

  private async resolveActiveModel(
    requestedModel: string,
    skill: Skill | null,
  ): Promise<string> {
    if (!skill?.model || skill.model === requestedModel) {
      return requestedModel;
    }
    try {
      const { models } = await this.ollamaService.listModels();
      if (models.some((m) => m.id === skill.model)) {
        return skill.model;
      }
    } catch {
      // Fallback to requestedModel if model list check fails
    }
    return requestedModel;
  }

  private async executeMultiStepSkill(
    res: Response,
    convId: string,
    skill: Skill,
    activeModel: string,
    systemPrompt: string,
    messages: OllamaChatMessage[],
    attachedImages: string[],
    citations: Awaited<ReturnType<DocumentsService['search']>>,
    nowStr: string,
    rawUserMessage: string,
    confidence: number,
  ): Promise<void> {
    const executedTools: any[] = [];
    let effectiveSystemPrompt = systemPrompt;

    // Ensure syllabus/document images are always transcribed via Vision OCR before multi-step generation
    if (attachedImages.length > 0) {
      this.sendSse(res, {
        type: 'status',
        message: `Reading ${attachedImages.length} attached image(s) with Vision OCR...`,
      });
      const visionTranscripts = await Promise.all(
        attachedImages.map((img) =>
          this.ollamaService.extractTextFromImage(img).catch(() => ''),
        ),
      );
      const validTranscripts = visionTranscripts.filter((t) => Boolean(t?.trim()));
      if (validTranscripts.length > 0) {
        effectiveSystemPrompt += `\n\n[Attached Image Vision Transcript (use ONLY the topics/content extracted here)]:\n${validTranscripts.join('\n---\n')}`;
      }
    }

    this.sendSse(res, {
      type: 'status',
      message: `Planning ${skill.name} sections...`,
    });

    const lastUserContent = messages[messages.length - 1]?.content || rawUserMessage;
    let combinedOutput = '';

    try {
      const outlineRaw = await this.ollamaService.complete({
        model: activeModel,
        format: 'json',
        temperature: 0.2,
        numPredict: 3072,
        priority: GpuPriority.INTERACTIVE,
        label: `skill-outline:${skill.id}`,
        messages: [
          {
            role: 'system',
            content: `${effectiveSystemPrompt}\n\nFirst, plan the document into 3 to 6 balanced parts (including any cover page/header in Part 1) grounded in the provided context. Return compact JSON ONLY (NO HTML inside the JSON): {"sections": [{"title": "<part title>", "instructions": "<concise 1-2 sentence scope of sections/items to cover>"}]}`,
          },
          { role: 'user', content: lastUserContent },
        ],
      });

      const cleanedOutline = outlineRaw
        .trim()
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();

      const outline = JSON.parse(cleanedOutline) as {
        preamble?: string;
        sections?: Array<{ title: string; instructions: string }>;
      };

      if (Array.isArray(outline.sections) && outline.sections.length > 0) {
        const parts: string[] = [];
        if (outline.preamble?.trim()) {
          parts.push(outline.preamble.trim());
        }

        for (let i = 0; i < outline.sections.length; i++) {
          const sec = outline.sections[i];
          this.sendSse(res, {
            type: 'status',
            message: `Generating ${skill.name} (${i + 1}/${outline.sections.length}: ${sec.title})...`,
          });

          const sectionText = await this.ollamaService.complete({
            model: activeModel,
            temperature: 0.4,
            numPredict: 4096,
            priority: GpuPriority.INTERACTIVE,
            label: `skill-section:${skill.id}:${i + 1}`,
            messages: [
              { role: 'system', content: effectiveSystemPrompt },
              {
                role: 'user',
                content: `${lastUserContent}\n\nGenerate ONLY Part ${i + 1} of ${outline.sections.length} following the exact output format rules (no outer html/body wrappers, no markdown fences, and stay strictly grounded in any provided context/syllabus):\nPart Title: ${sec.title}\nScope: ${sec.instructions}`,
              },
            ],
          });

          parts.push(sectionText.trim());
        }

        combinedOutput = parts.join('\n\n');
      }
    } catch (err) {
      this.logger.warn(
        `Multi-step outline failed for ${skill.id}, falling back to single pass: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    if (!combinedOutput.trim()) {
      this.sendSse(res, { type: 'status', message: `Running skill: ${skill.name}...` });
      const textOnlyMessages = messages.map((m) => ({
        role: m.role,
        content: m.content,
      }));
      combinedOutput = await this.ollamaService.complete({
        model: activeModel,
        temperature: 0.5,
        numPredict: 8192,
        priority: GpuPriority.INTERACTIVE,
        label: `skill-single:${skill.id}`,
        messages: [{ role: 'system', content: effectiveSystemPrompt }, ...textOnlyMessages],
      });
    }

    const finalText = await this.runSkillPostAction(
      res,
      skill,
      activeModel,
      effectiveSystemPrompt,
      messages,
      combinedOutput,
      executedTools,
      confidence,
    );

    const assistantMsgId = `msg-${Date.now() + 1}`;
    this.conversationsService.saveMessage({
      id: assistantMsgId,
      conversationId: convId,
      role: 'assistant',
      content: finalText,
      timestamp: nowStr,
      citations,
      toolCalls: executedTools.length > 0 ? executedTools : undefined,
    });
    this.conversationsService.autoTitleIfNeeded(convId, rawUserMessage);
    this.sendSse(res, {
      type: 'done',
      messageId: assistantMsgId,
      skillMeta: { skillId: skill.id, confidence },
    });
    res.end();
  }

  private async runSkillPostAction(
    res: Response,
    skill: Skill,
    activeModel: string,
    systemPrompt: string,
    messages: OllamaChatMessage[],
    rawOutput: string,
    executedTools: any[],
    confidence: number,
  ): Promise<string> {
    this.sendSse(res, {
      type: 'status',
      message: `Compiling ${skill.name} output...`,
    });

    const startedAt = Date.now();
    let candidate = rawOutput;

    try {
      let result;
      try {
        result = await this.outputHandlers.execute(candidate, skill);
      } catch (err) {
        if (
          err instanceof OutputValidationError &&
          (skill.output_type === 'json' ||
            skill.output_type === 'image_prompt' ||
            skill.output_type === 'html')
        ) {
          const isJson =
            skill.output_type === 'json' || skill.output_type === 'image_prompt';
          this.logger.warn(
            `Retrying ${skill.id} after ${skill.output_type} validation error: ${err.message}`,
          );
          candidate = await this.ollamaService.complete({
            model: activeModel,
            ...(isJson ? { format: 'json' as const } : {}),
            temperature: 0.2,
            numPredict: 8192,
            priority: GpuPriority.INTERACTIVE,
            label: `skill-retry:${skill.id}`,
            messages: [
              { role: 'system', content: systemPrompt },
              ...messages.map((m) => ({ role: m.role, content: m.content })),
              { role: 'assistant', content: rawOutput },
              {
                role: 'user',
                content: isJson
                  ? `Your previous output failed validation: ${err.message}. Return ONLY valid JSON fixing this error.`
                  : `Your previous output failed validation: ${err.message}. Output ONLY the complete raw HTML document content (never a summary or download link).`,
              },
            ],
          });
          result = await this.outputHandlers.execute(candidate, skill);
        } else {
          throw err;
        }
      }

      if (result.type === 'file' && result.url) {
        const durationSec = ((Date.now() - startedAt) / 1000).toFixed(2);
        const toolCard = {
          id: `tool-${Date.now()}-${executedTools.length}`,
          toolName: skill.post_action === 'render_pdf' ? 'generate_pdf' : `skill:${skill.id}`,
          status: 'done',
          duration: `${durationSec} s`,
          args: {
            skillId: skill.id,
            template: skill.template ?? 'plain',
            confidence,
          },
          result: `Generated ${result.fileName}`,
          ...(skill.post_action === 'render_pdf'
            ? { pdfUrl: result.url, filename: result.fileName }
            : {}),
        };
        executedTools.push(toolCard);
        this.sendSse(res, { type: 'tool_call', tool: toolCard });

        const extLabel = (result.fileName?.split('.').pop() || 'FILE').toUpperCase();
        const summary = [
          `### ${skill.name}`,
          '',
          `Generated ${extLabel} document using skill \`${skill.id}\`${skill.template ? ` (template: \`${skill.template}\`)` : ''}.`,
          '',
          `📄 **[Download ${extLabel} (${result.fileName})](${result.url})**`,
        ].join('\n');

        this.sendSse(res, { type: 'chunk', delta: summary });
        return summary;
      }

      const text = result.text ?? candidate;
      this.sendSse(res, { type: 'chunk', delta: text });
      return text;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Skill post-action "${skill.post_action}" failed: ${msg}`);
      this.sendSse(res, { type: 'chunk', delta: rawOutput });
      return rawOutput;
    }
  }

  private async handleImageGeneration(
    res: Response,
    convId: string,
    userMessage: string,
    attachedImages: string[],
    priorHistory: Array<{ role: string; content: string }>,
    nowStr: string,
  ): Promise<void> {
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
    const lowerMsg = userMessage.toLowerCase();
    const denoise =
      initImageBase64 && /\b(face|match|closer|preserve|keep|same|less)\b/.test(lowerMsg)
        ? 0.35
        : undefined;
    this.sendSse(res, {
      type: 'status',
      message: initImageBase64
        ? 'Editing image (FLUX.1 schnell img2img)...'
        : 'Creating image (FLUX.1 schnell)...',
    });
    const startedAt = Date.now();
    const toolRes = await this.toolsService.execute('generate_image', {
      prompt: userMessage,
      ...(initImageBase64 ? { initImageBase64 } : {}),
      ...(denoise ? { denoise } : {}),
    });
    const durationSec = ((Date.now() - startedAt) / 1000).toFixed(2);
    const imageToolCard = {
      id: `tool-${Date.now()}-0`,
      toolName: 'generate_image',
      status: toolRes.imageUrl ? 'done' : 'failed',
      duration: `${durationSec} s`,
      args: { prompt: userMessage },
      result: toolRes.result,
      ...(toolRes.imageUrl ? { imageUrl: toolRes.imageUrl, filename: toolRes.filename } : {}),
    };
    this.sendSse(res, { type: 'tool_call', tool: imageToolCard });

    const replyContent = toolRes.imageUrl
      ? `![Generated Image](${toolRes.imageUrl})\n\n🖼️ **[Download Image (${toolRes.filename})](${toolRes.imageUrl})**`
      : toolRes.result;
    this.sendSse(res, { type: 'chunk', delta: replyContent });

    const assistantMsgId = `msg-${Date.now() + 1}`;
    this.conversationsService.saveMessage({
      id: assistantMsgId,
      conversationId: convId,
      role: 'assistant',
      content: replyContent,
      timestamp: nowStr,
      toolCalls: [imageToolCard],
    });
    this.conversationsService.autoTitleIfNeeded(convId, userMessage);
    this.sendSse(res, { type: 'done', messageId: assistantMsgId });
    res.end();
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
