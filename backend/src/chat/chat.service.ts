import { Injectable, Logger } from '@nestjs/common';
import type { Response } from 'express';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { OllamaService, type OllamaChatMessage } from '../ollama/ollama.service';
import { GpuPriority } from '../ollama/gpu-scheduler.service';
import { MODEL_ROLES, ROLE_OPTIONS } from '../ollama/model-roles.config';
import { ArtifactsService } from '../documents/artifacts.service';
import { DocumentsService } from '../documents/documents.service';
import { OutputFilesService } from '../skills/handlers/output-files.service';
import { MemoryService } from '../memory/memory.service';
import { ToolsService } from '../tools/tools.service';
import {
  SkillRouterService,
  type DocumentTypeHint,
  type RouteIntent,
  type SkillRouteResult,
} from '../skills/skill-router.service';
import { SkillSyncService } from '../skills/skill-sync.service';
import { PipelineRunnerService } from '../skills/pipeline/pipeline-runner.service';
import { OutputHandlerRegistry } from '../skills/handlers/output-handler.registry';
import { OutputValidationError } from '../skills/handlers/output-validator';
import type { HandlerResult } from '../skills/handlers/output-handler.types';
import {
  detectHtmlArtifact,
  detectRequestedPostAction,
  isAmbiguousDocumentOfferCandidate,
  isFollowUpDocumentConversion,
  type ResolvedDocumentIntent,
} from '../skills/output-routing';
import type { Skill, SkillPostAction } from '../skills/skills.types';
import { ConversationsService } from './conversations.service';
import { AttachmentExtractorService } from './attachment-extractor.service';
import type {
  ConversationDto,
  GeneratedAttachmentDto,
  StreamChatDto,
} from './chat.types';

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
    private readonly pipelineRunner: PipelineRunnerService,
    private readonly artifactsService: ArtifactsService,
    private readonly outputFilesService: OutputFilesService,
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
    this.memoryService.rememberPreferencesFromMessage(cleanUserQuery);
    const attachmentNames = (dto.attachments || []).map((a) => a.name).filter(Boolean);
    const routerQuery =
      attachmentNames.length > 0
        ? `${cleanUserQuery} [Attached files: ${attachmentNames.join(', ')}]`
        : cleanUserQuery;

    // 2b. Fast follow-up conversion ("Make a PDF of the above", "turn that into a doc")
    if (!dto.imageGeneration && isFollowUpDocumentConversion(cleanUserQuery)) {
      const previousAssistant = [...priorHistory]
        .slice(0, -1)
        .reverse()
        .find(
          (m) =>
            m.role === 'assistant' &&
            m.content.trim().length > 20 &&
            !/^###\s+.*\n\nGenerated\s+\w+\s+document\s+using\s+skill/i.test(m.content),
        );
      if (previousAssistant) {
        await this.handleFollowUpDocumentConversion(
          res,
          convId,
          cleanUserQuery,
          previousAssistant.content,
          nowStr,
          dto.message,
        );
        return;
      }
    }

    // 3. Run SkillRouter, documentIntent check, and KB retrieval in parallel
    // (Skip KB retrieval completely when explicit imageGeneration mode is active)
    const [routeResult, documentIntent, rawCitations] = await Promise.all([
      dto.imageGeneration
        ? Promise.resolve<SkillRouteResult>({
            skillId: 'none',
            confidence: 0,
            skill: null,
            intent: 'chat',
          })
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
      dto.imageGeneration
        ? Promise.resolve<ResolvedDocumentIntent>('no')
        : this.skillRouter.resolveDocumentIntent(cleanUserQuery),
      dto.imageGeneration
        ? Promise.resolve<Awaited<ReturnType<DocumentsService['search']>>>([])
        : this.retrieveKbCitations(dto, cleanUserQuery, priorHistory, hasAttachments, model),
    ]);

    let matchedSkill: Skill | null = routeResult.skill;
    if (!matchedSkill && /^\/pdf\b/i.test(dto.message.trim())) {
      matchedSkill = this.skillSync.getSkill('document') ?? null;
    }
    if (matchedSkill?.id === 'document' && documentIntent === 'yes') {
      const requestedAction = detectRequestedPostAction(cleanUserQuery);
      if (
        routeResult.documentType === 'presentation' ||
        requestedAction === 'render_pptx'
      ) {
        matchedSkill = {
          ...matchedSkill,
          output_type: 'json',
          post_action: 'render_pptx',
          output: { default: 'chat', on_document_request: 'render_pptx' },
        };
      } else if (requestedAction === 'render_docx') {
        matchedSkill = {
          ...matchedSkill,
          post_action: 'render_docx',
          output: { default: 'chat', on_document_request: 'render_docx' },
        };
      }
    }

    const wantsImageGen =
      Boolean(dto.imageGeneration) || matchedSkill?.post_action === 'send_to_comfyui';

    const isHtmlFileSkill = matchedSkill?.output?.default === 'html_file';
    const resolvedDocPostAction: SkillPostAction =
      matchedSkill?.output?.on_document_request &&
      matchedSkill.output.on_document_request !== 'none'
        ? matchedSkill.output.on_document_request
        : (matchedSkill?.post_action ?? 'none');
    const shouldProduceDocumentFile =
      Boolean(matchedSkill) &&
      documentIntent === 'yes' &&
      resolvedDocPostAction !== 'none';
    const shouldBufferSkillOutput = isHtmlFileSkill || shouldProduceDocumentFile;

    if (matchedSkill && !wantsImageGen) {
      this.logger.log(
        `Matched skill "${matchedSkill.id}" (confidence=${routeResult.confidence.toFixed(2)}, documentIntent=${documentIntent}, post_action=${resolvedDocPostAction}) for ${convId}`,
      );
    }

    // 4. Direct FLUX.1 schnell image generation / img2img path (never uses RAG citations)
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

    const citations = rawCitations;
    if (citations.length > 0) {
      this.sendSse(res, { type: 'citations', citations });
    }

    // 5. Build the system prompt (using matched skill prompt or default) + RAG / attachment context
    const systemPrompt = this.buildSystemPrompt(
      dto.systemPrompt,
      matchedSkill,
      citations,
      hasAttachments,
      attachedImages.length,
      attachedTextContexts,
      documentIntent,
      shouldProduceDocumentFile,
      routeResult.documentType,
    );

    // 6. Load ordered conversation history (never storing injected RAG/skill prompts in DB)
    const activeModel = await this.resolveActiveModel(
      model,
      matchedSkill,
      routeResult.intent,
    );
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

    // 7. Multi-step PipelineRunner path for ui_prototype or document (when documentIntent === 'yes')
    if (matchedSkill?.multi_step && (isHtmlFileSkill || shouldProduceDocumentFile)) {
      await this.executePipelineSkill({
        res,
        convId,
        skill: matchedSkill,
        cleanUserQuery,
        rawUserMessage: dto.message,
        attachedImages: !hasImageOcr ? attachedImages : [],
        attachedTextContexts,
        citations,
        nowStr,
        confidence: routeResult.confidence,
        documentIntent,
        documentType: routeResult.documentType,
        requestedPostAction: resolvedDocPostAction,
      });
      return;
    }

    // 8. Standard streaming execution path
    let fullAssistantResponse = '';
    let lastProgressUpdate = 0;
    let htmlBufferingDecided = shouldBufferSkillOutput;
    let bufferingPotentialHtml = shouldBufferSkillOutput;
    const executedTools: any[] = [];
    const generatedAttachments: GeneratedAttachmentDto[] = [];
    const useTools =
      !matchedSkill && citations.length === 0 && attachedTextContexts.length === 0;
    const statusMessage = matchedSkill
      ? `Running skill: ${matchedSkill.name}...`
      : 'Thinking...';

    this.logger.log(
      `Streaming chat completion with model=${activeModel} skill=${matchedSkill?.id ?? 'none'} documentIntent=${documentIntent} for ${convId} (tools=${useTools})...`,
    );
    this.sendSse(res, { type: 'status', message: statusMessage });

    const isCoderCall =
      activeModel === MODEL_ROLES.coder || matchedSkill?.output_type === 'html';
    const streamRoleOpts = isCoderCall ? ROLE_OPTIONS.coder : ROLE_OPTIONS.chat;

    await this.ollamaService.streamChat({
      model: activeModel,
      messages,
      systemPrompt,
      temperature: dto.temperature ?? (isCoderCall ? ROLE_OPTIONS.coder.temperature : 0.7),
      numCtx: streamRoleOpts.num_ctx,
      numPredict: streamRoleOpts.num_predict,
      repeatPenalty: streamRoleOpts.repeat_penalty,
      think: streamRoleOpts.think,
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
        if (shouldBufferSkillOutput) {
          if (matchedSkill && Date.now() - lastProgressUpdate > 1500) {
            lastProgressUpdate = Date.now();
            this.sendSse(res, {
              type: 'status',
              message: `Generating ${matchedSkill.name} (${fullAssistantResponse.length} chars)...`,
            });
          }
          return;
        }

        if (!htmlBufferingDecided) {
          const lead = fullAssistantResponse.trimStart();
          if (lead.length > 0) {
            const mightBeHtml =
              lead.startsWith('<') || /^```html\b/i.test(lead);
            if (!mightBeHtml && lead.length >= 12) {
              htmlBufferingDecided = true;
              bufferingPotentialHtml = false;
              this.sendSse(res, { type: 'chunk', delta: fullAssistantResponse });
              return;
            }
            if (mightBeHtml) {
              // Keep buffering until we know whether it's a >30-line HTML artifact or short snippet
              bufferingPotentialHtml = true;
              if (lead.length >= 24 && !/^(<!doctype|<html|<section\b[^>]*data-screen|```html)/i.test(lead)) {
                htmlBufferingDecided = true;
                bufferingPotentialHtml = false;
                this.sendSse(res, { type: 'chunk', delta: fullAssistantResponse });
              }
              return;
            }
            return;
          }
          return;
        }

        if (!bufferingPotentialHtml) {
          this.sendSse(res, { type: 'chunk', delta: chunk });
        }
      },
      onDone: async () => {
        if (matchedSkill && shouldBufferSkillOutput && fullAssistantResponse.trim()) {
          const post = await this.runSkillPostAction(
            res,
            matchedSkill,
            activeModel,
            systemPrompt,
            messages,
            fullAssistantResponse,
            executedTools,
            routeResult.confidence,
            documentIntent,
            convId,
          );
          fullAssistantResponse = post.content;
          if (post.attachment) {
            generatedAttachments.push(post.attachment);
          }
        } else {
          const htmlArtifact = detectHtmlArtifact(fullAssistantResponse, matchedSkill);
          if (htmlArtifact.isArtifact) {
            const saved = this.outputHandlers.saveHtmlArtifact(
              htmlArtifact.html,
              matchedSkill?.name || 'UI Prototype',
            );
            const attachment = this.toGeneratedAttachment(
              saved,
              'html',
              matchedSkill?.name || 'UI Prototype',
              convId,
            );
            generatedAttachments.push(attachment);
            this.sendSse(res, { type: 'attachment', attachment });

            const toolCard = {
              id: `tool-${Date.now()}-${executedTools.length}`,
              toolName: matchedSkill ? `skill:${matchedSkill.id}` : 'html_artifact',
              status: 'done',
              duration: '0.00 s',
              args: { kind: 'html' },
              result: `Generated ${attachment.name}`,
            };
            executedTools.push(toolCard);
            this.sendSse(res, { type: 'tool_call', tool: toolCard });

            const summary = `Generated interactive HTML preview for **${attachment.name}**. Click the file card below to open it in the side panel.`;
            fullAssistantResponse = summary;
            this.sendSse(res, { type: 'chunk', delta: summary });
          } else {
            if (bufferingPotentialHtml && fullAssistantResponse) {
              this.sendSse(res, { type: 'chunk', delta: fullAssistantResponse });
            }
            if (
              documentIntent === 'no' &&
              !isHtmlFileSkill &&
              isAmbiguousDocumentOfferCandidate(cleanUserQuery)
            ) {
              const offer = '\n\nI can turn this into a document if you\'d like.';
              fullAssistantResponse += offer;
              this.sendSse(res, { type: 'chunk', delta: offer });
            }
          }
        }

        const assistantMsgId = `msg-${Date.now() + 1}`;
        for (const att of generatedAttachments) {
          this.artifactsService.linkMessage(att.id, assistantMsgId);
        }
        this.conversationsService.saveMessage({
          id: assistantMsgId,
          conversationId: convId,
          role: 'assistant',
          content: fullAssistantResponse,
          timestamp: nowStr,
          attachments: generatedAttachments.length > 0 ? generatedAttachments : undefined,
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

  private loadBaseSystemPrompt(): string {
    const candidates = [
      path.resolve(process.cwd(), 'prompts', 'base.system.md'),
      path.resolve(process.cwd(), 'backend', 'prompts', 'base.system.md'),
    ];
    for (const p of candidates) {
      if (fs.existsSync(p)) {
        return fs.readFileSync(p, 'utf8').trim();
      }
    }
    return 'You are NorthMoon Studio, a private engineering & design assistant.';
  }

  private loadDocumentTypeHint(docType?: DocumentTypeHint): string | null {
    if (!docType) return null;
    const hintPath = path.join(
      this.skillSync.skillsDir,
      'document',
      'types',
      `${docType}.md`,
    );
    if (!fs.existsSync(hintPath)) return null;
    return fs.readFileSync(hintPath, 'utf8').trim();
  }

  private buildSystemPrompt(
    overrideSystemPrompt: string | undefined,
    matchedSkill: Skill | null,
    citations: Awaited<ReturnType<DocumentsService['search']>>,
    hasAttachments: boolean,
    attachedImageCount: number,
    attachedTextContexts: string[],
    documentIntent: ResolvedDocumentIntent = 'no',
    shouldProduceDocumentFile = false,
    documentType?: DocumentTypeHint,
  ): string {
    const activeRules = this.memoryService.getActiveRules();
    let prompt =
      matchedSkill?.prompt ||
      overrideSystemPrompt ||
      this.loadBaseSystemPrompt();

    if (matchedSkill?.id === 'document' && documentType) {
      const hint = this.loadDocumentTypeHint(documentType);
      if (hint) {
        prompt += `\n\nDocument Type Hint (${documentType}):\n${hint}`;
      }
    }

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

    if (matchedSkill && shouldProduceDocumentFile) {
      prompt += `\n\nOutput Runtime Note: A backend compiler automatically converts your output into the final downloadable file (${matchedSkill.post_action}). Output the COMPLETE ${matchedSkill.output_type.toUpperCase()} document content directly. NEVER output a download link, file summary, conversational intro, closing remarks, or instructions on converting to PDF.`;
    } else if (
      matchedSkill &&
      matchedSkill.output?.default === 'chat' &&
      documentIntent === 'no' &&
      matchedSkill.post_action !== 'none' &&
      matchedSkill.post_action !== 'send_to_comfyui'
    ) {
      prompt += `\n\nOutput Routing Note: The user did NOT request a downloadable document file. Answer directly in chat using clean, readable Markdown. Do NOT wrap your response in <!DOCTYPE>/<html>/<section> tags, raw JSON presentation wrappers, or file-download instructions.`;
    }

    return prompt;
  }

  private async resolveActiveModel(
    requestedModel: string,
    skill: Skill | null,
    intent?: RouteIntent,
  ): Promise<string> {
    const targetModel =
      skill?.model ||
      (!skill && intent === 'code' && requestedModel === MODEL_ROLES.chat
        ? MODEL_ROLES.coder
        : undefined);

    if (!targetModel || targetModel === requestedModel) {
      return requestedModel;
    }
    try {
      const { models } = await this.ollamaService.listModels();
      if (models.some((m) => m.id === targetModel)) {
        return targetModel;
      }
    } catch {
      // Fallback to requestedModel if model list check fails
    }
    return requestedModel;
  }

  private async executePipelineSkill(params: {
    res: Response;
    convId: string;
    skill: Skill;
    cleanUserQuery: string;
    rawUserMessage: string;
    attachedImages: string[];
    attachedTextContexts: string[];
    citations: Awaited<ReturnType<DocumentsService['search']>>;
    nowStr: string;
    confidence: number;
    documentIntent: ResolvedDocumentIntent;
    documentType?: DocumentTypeHint;
    requestedPostAction: SkillPostAction;
  }): Promise<void> {
    const {
      res,
      convId,
      skill,
      cleanUserQuery,
      rawUserMessage,
      attachedImages,
      attachedTextContexts,
      citations,
      nowStr,
      confidence,
      documentIntent,
      documentType,
      requestedPostAction,
    } = params;

    const contextParts: string[] = [];
    if (citations.length > 0) {
      contextParts.push(citations.map((c) => `- ${c.excerpt}`).join('\n'));
    }
    if (attachedTextContexts.length > 0) {
      contextParts.push(attachedTextContexts.join('\n\n'));
    }
    if (attachedImages.length > 0) {
      this.sendSse(res, {
        type: 'status',
        message: `Reading ${attachedImages.length} attached image(s) with Vision OCR...`,
      });
      const transcripts = await Promise.all(
        attachedImages.map((img) =>
          this.ollamaService.extractTextFromImage(img).catch(() => ''),
        ),
      );
      const valid = transcripts.filter((t) => Boolean(t?.trim()));
      if (valid.length > 0) {
        contextParts.push(valid.join('\n---\n'));
      }
    }

    const isHtmlFileSkill = skill.output?.default === 'html_file';
    const pendingAttId = `att-${Date.now()}`;
    const pendingKind: GeneratedAttachmentDto['kind'] = isHtmlFileSkill
      ? 'html'
      : requestedPostAction === 'render_pptx'
        ? 'pptx'
        : requestedPostAction === 'render_docx'
          ? 'docx'
          : 'pdf';

    this.sendSse(res, {
      type: 'attachment',
      attachment: {
        id: pendingAttId,
        kind: pendingKind,
        name: `${skill.id}.${pendingKind}`,
        mime: isHtmlFileSkill ? 'text/html; charset=utf-8' : 'application/octet-stream',
        size: 0,
        status: 'generating',
        progress: { done: 0, total: 1 },
      } satisfies GeneratedAttachmentDto,
    });

    const runResult = await this.pipelineRunner.run({
      skill,
      userQuery: cleanUserQuery,
      contextText: contextParts.join('\n\n'),
      conversationId: convId,
      documentType,
      requestedPostAction,
      preferredNavigation: this.memoryService.getPreferredNavigation() ?? undefined,
      preferredPalette: this.memoryService.getPreferredPalette() ?? undefined,
      onProgress: (ev) => {
        this.sendSse(res, { type: 'status', message: ev.message });
        this.sendSse(res, {
          type: 'attachment',
          attachment: {
            id: pendingAttId,
            kind: pendingKind,
            name: `${skill.id}.${pendingKind}`,
            mime: isHtmlFileSkill ? 'text/html; charset=utf-8' : 'application/octet-stream',
            size: 0,
            status: 'generating',
            progress: { done: ev.done, total: Math.max(ev.total, 1) },
          } satisfies GeneratedAttachmentDto,
        });
      },
    });

    const runtimeSkill: Skill = {
      ...skill,
      output_type: runResult.outputType,
      post_action: runResult.postAction,
      output: {
        default: isHtmlFileSkill ? 'html_file' : 'chat',
        on_document_request: runResult.postAction,
      },
    };

    const startedAt = Date.now();
    const executedTools: any[] = [];
    const attachments: GeneratedAttachmentDto[] = [];
    let finalText = '';

    try {
      const result = await this.outputHandlers.execute(runResult.content, runtimeSkill, {
        documentIntent,
        title: runResult.title,
        theme: runResult.theme,
        tokensCss: runResult.tokensCss,
      });

      if (result.type === 'file' && result.url) {
        const kind = this.kindFromFileName(result.fileName);
        const readyAtt = this.toGeneratedAttachment(result, kind, runResult.title, convId);
        attachments.push(readyAtt);
        this.sendSse(res, { type: 'attachment', attachment: readyAtt });

        const durationSec = ((Date.now() - startedAt + runResult.durationMs) / 1000).toFixed(2);
        const toolCard = {
          id: `tool-${Date.now()}-0`,
          toolName:
            runResult.postAction === 'render_pdf'
              ? 'generate_pdf'
              : `skill:${skill.id}`,
          status: 'done',
          duration: `${durationSec} s`,
          args: {
            skillId: skill.id,
            runId: runResult.runId,
            units: runResult.units.length,
            retries: runResult.retries,
            confidence,
          },
          result: `Generated ${readyAtt.name}`,
          ...(runResult.postAction === 'render_pdf'
            ? { pdfUrl: readyAtt.url, filename: readyAtt.name }
            : {}),
        };
        executedTools.push(toolCard);
        this.sendSse(res, { type: 'tool_call', tool: toolCard });

        const extLabel = (readyAtt.name.split('.').pop() || 'FILE').toUpperCase();
        const unitSummary = `${runResult.units.length} ${isHtmlFileSkill ? 'screen' : 'section'}${runResult.units.length === 1 ? '' : 's'}`;
        finalText = isHtmlFileSkill
          ? `Built interactive **${runResult.title}** prototype (${unitSummary}). Click the file card below to preview or inspect the code.`
          : `Generated **${runResult.title}** (${extLabel}, ${unitSummary}) using skill \`${skill.id}\`. Click the file card below to preview or download.`;
        this.sendSse(res, { type: 'chunk', delta: finalText });
      } else {
        finalText = result.text ?? runResult.content;
        this.sendSse(res, { type: 'chunk', delta: finalText });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Pipeline output handler failed for ${skill.id}: ${msg}`);
      finalText = `Failed to assemble ${skill.name}: ${msg}`;
      this.sendSse(res, { type: 'chunk', delta: finalText });
    }

    const assistantMsgId = `msg-${Date.now() + 1}`;
    for (const att of attachments) {
      this.artifactsService.linkMessage(att.id, assistantMsgId);
    }
    this.conversationsService.saveMessage({
      id: assistantMsgId,
      conversationId: convId,
      role: 'assistant',
      content: finalText,
      timestamp: nowStr,
      attachments: attachments.length > 0 ? attachments : undefined,
      citations,
      toolCalls: executedTools.length > 0 ? executedTools : undefined,
    });
    this.conversationsService.autoTitleIfNeeded(convId, rawUserMessage);
    this.sendSse(res, {
      type: 'done',
      messageId: assistantMsgId,
      skillMeta: {
        skillId: skill.id,
        confidence,
        ...(runResult.injectedChunks ? { injectedChunks: runResult.injectedChunks } : {}),
      },
    });
    res.end();
  }

  private toGeneratedAttachment(
    result: HandlerResult,
    kind: GeneratedAttachmentDto['kind'],
    title: string,
    conversationId?: string,
  ): GeneratedAttachmentDto {
    const ext = kind === 'image' ? 'png' : kind;
    const slug = (title || 'output')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48) || 'output';
    const friendlyName = `${slug}.${ext}`;

    if (result.fileName) {
      try {
        const stored = this.outputFilesService.getFileForUser(result.fileName);
        const buffer = fs.readFileSync(stored.filePath);
        const artifact = this.artifactsService.saveArtifact({
          conversationId,
          kind,
          name: friendlyName,
          mime: result.mime || stored.mime,
          buffer,
        });
        return {
          id: artifact.id,
          kind,
          name: artifact.name,
          mime: artifact.mime,
          size: artifact.size,
          status: 'ready',
          url: `/api/artifacts/${artifact.id}/download`,
          previewUrl: `/api/artifacts/${artifact.id}/preview`,
          ...(kind === 'html' ? { codeUrl: `/api/artifacts/${artifact.id}/code` } : {}),
        };
      } catch {
        // Fallback to raw OutputFilesService URL if reading/persisting fails
      }
    }

    const fileName = result.fileName || friendlyName;
    return {
      id: fileName.replace(/\.[^.]+$/, '') || `att-${Date.now()}`,
      kind,
      name: fileName,
      mime: result.mime || 'application/octet-stream',
      size: result.sizeBytes ?? 0,
      status: 'ready',
      url: result.url,
      previewUrl: result.url,
    };
  }

  private kindFromFileName(fileName?: string): GeneratedAttachmentDto['kind'] {
    const ext = fileName?.split('.').pop()?.toLowerCase();
    if (ext === 'html') return 'html';
    if (ext === 'docx') return 'docx';
    if (ext === 'pptx') return 'pptx';
    return 'pdf';
  }

  private async handleFollowUpDocumentConversion(
    res: Response,
    convId: string,
    userQuery: string,
    previousContent: string,
    nowStr: string,
    rawUserMessage: string,
  ): Promise<void> {
    const targetAction = detectRequestedPostAction(userQuery);
    const effectiveAction: SkillPostAction =
      targetAction === 'render_pptx' ? 'render_pdf' : targetAction;
    const isHtml = detectHtmlArtifact(previousContent).isFullDocument;
    const syntheticSkill: Skill = {
      id: 'follow_up_document',
      name: 'Document Export',
      description: 'Converts the previous chat response into a downloadable document.',
      examples: ['make a pdf of the above'],
      output_type: isHtml ? 'html' : 'markdown',
      post_action: effectiveAction,
      output: { default: 'chat', on_document_request: effectiveAction },
      template: 'plain',
      multi_step: false,
      version: 1,
      enabled: true,
      prompt: '',
      hash: 'follow_up_document',
    };

    this.sendSse(res, { type: 'status', message: 'Converting previous answer to document...' });
    const startedAt = Date.now();
    const result = await this.outputHandlers.execute(previousContent, syntheticSkill, {
      documentIntent: 'yes',
      overridePostAction: effectiveAction,
    });
    const durationSec = ((Date.now() - startedAt) / 1000).toFixed(2);

    const attachment = this.toGeneratedAttachment(
      result,
      this.kindFromFileName(result.fileName),
      'Document Export',
      convId,
    );
    this.sendSse(res, { type: 'attachment', attachment });

    const toolCard = {
      id: `tool-${Date.now()}-0`,
      toolName: effectiveAction === 'render_pdf' ? 'generate_pdf' : effectiveAction,
      status: 'done',
      duration: `${durationSec} s`,
      args: { source: 'previous_message', action: effectiveAction },
      result: `Generated ${attachment.name}`,
      ...(effectiveAction === 'render_pdf' && attachment.url
        ? { pdfUrl: attachment.url, filename: attachment.name }
        : {}),
    };
    this.sendSse(res, { type: 'tool_call', tool: toolCard });

    const extLabel = (attachment.name.split('.').pop() || 'PDF').toUpperCase();
    const summary = `Converted the previous answer to **${attachment.name}** (${extLabel}). Click the file card below to preview or download.`;
    this.sendSse(res, { type: 'chunk', delta: summary });

    const assistantMsgId = `msg-${Date.now() + 1}`;
    this.artifactsService.linkMessage(attachment.id, assistantMsgId);
    this.conversationsService.saveMessage({
      id: assistantMsgId,
      conversationId: convId,
      role: 'assistant',
      content: summary,
      timestamp: nowStr,
      attachments: [attachment],
      toolCalls: [toolCard],
    });
    this.conversationsService.autoTitleIfNeeded(convId, rawUserMessage);
    this.sendSse(res, { type: 'done', messageId: assistantMsgId });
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
    documentIntent: ResolvedDocumentIntent = 'yes',
    conversationId?: string,
  ): Promise<{ content: string; attachment?: GeneratedAttachmentDto }> {
    this.sendSse(res, {
      type: 'status',
      message: `Compiling ${skill.name} output...`,
    });

    const startedAt = Date.now();
    let candidate = rawOutput;

    try {
      let result: HandlerResult;
      try {
        result = await this.outputHandlers.execute(candidate, skill, {
          documentIntent,
          title: skill.name,
        });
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
            numCtx: 16384,
            numPredict: 8192,
            repeatPenalty: skill.output_type === 'html' ? 1.0 : 1.05,
            think: false,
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
          result = await this.outputHandlers.execute(candidate, skill, {
            documentIntent,
            title: skill.name,
          });
        } else {
          throw err;
        }
      }

      if (result.type === 'file' && result.url) {
        const durationSec = ((Date.now() - startedAt) / 1000).toFixed(2);
        const kind = this.kindFromFileName(result.fileName);
        const attachment = this.toGeneratedAttachment(result, kind, skill.name, conversationId);
        this.sendSse(res, { type: 'attachment', attachment });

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
          result: `Generated ${attachment.name}`,
          ...(skill.post_action === 'render_pdf'
            ? { pdfUrl: attachment.url, filename: attachment.name }
            : {}),
        };
        executedTools.push(toolCard);
        this.sendSse(res, { type: 'tool_call', tool: toolCard });

        const extLabel = (attachment.name.split('.').pop() || 'FILE').toUpperCase();
        const summary = `Generated **${attachment.name}** (${extLabel}) using skill \`${skill.id}\`. Click the file card below to preview or download.`;

        this.sendSse(res, { type: 'chunk', delta: summary });
        return { content: summary, attachment };
      }

      const text = result.text ?? candidate;
      this.sendSse(res, { type: 'chunk', delta: text });
      return { content: text };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Skill post-action "${skill.post_action}" failed: ${msg}`);
      this.sendSse(res, { type: 'chunk', delta: rawOutput });
      return { content: rawOutput };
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
        .find(
          (m) =>
            m.role === 'user' &&
            m.attachments?.some(
              (a) => 'previewUrl' in a && a.previewUrl?.startsWith('data:image/'),
            ),
        );
      const matchedAtt = lastWithImg?.attachments?.find(
        (a): a is import('./chat.types').StoredAttachmentMeta =>
          'previewUrl' in a && Boolean(a.previewUrl?.startsWith('data:image/')),
      );
      initImageBase64 = matchedAtt?.previewUrl;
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
      ? `![Generated Image](${toolRes.imageUrl})\n\n🖼️ **[Download Image (${toolRes.filename})](${toolRes.imageUrl}?download=1)**`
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
        temperature: ROLE_OPTIONS.router.temperature,
        numCtx: ROLE_OPTIONS.router.num_ctx,
        numPredict: ROLE_OPTIONS.router.num_predict,
        repeatPenalty: ROLE_OPTIONS.router.repeat_penalty,
        think: ROLE_OPTIONS.router.think,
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
