import { Injectable, Logger } from '@nestjs/common';
import {
  OllamaService,
  type OllamaChatMessage,
} from '../ollama/ollama.service';
import { GpuPriority } from '../ollama/gpu-scheduler.service';
import { MODEL_ROLES, ROLE_OPTIONS } from '../ollama/model-roles.config';
import { SkillSyncService } from './skill-sync.service';
import { SkillVectorService } from './skill-vector.service';
import {
  classifyRevisionIntent,
  wantsDocument,
  type ResolvedDocumentIntent,
  type ResolvedRevisionIntent,
} from './output-routing';
import type { Skill } from './skills.types';

export type DocumentTypeHint =
  | 'report'
  | 'meeting_notes'
  | 'design_spec'
  | 'question_paper'
  | 'presentation';

export type RouteIntent = 'chat' | 'code' | 'skill';

export interface SkillRouteResult {
  skillId: string;
  confidence: number;
  skill: Skill | null;
  reason?: string;
  intent?: RouteIntent;
  documentType?: DocumentTypeHint;
}

const VALID_DOCUMENT_TYPES = new Set<DocumentTypeHint>([
  'report',
  'meeting_notes',
  'design_spec',
  'question_paper',
  'presentation',
]);

@Injectable()
export class SkillRouterService {
  private readonly logger = new Logger(SkillRouterService.name);
  private readonly routerModel = MODEL_ROLES.router;
  private readonly minConfidence = Number(
    process.env.ROUTER_MIN_CONFIDENCE ?? 0.65,
  );
  private readonly shortlistSize = Number(
    process.env.ROUTER_SHORTLIST_SIZE ?? 5,
  );
  private readonly timeoutMs = Number(
    process.env.ROUTER_TIMEOUT_MS ?? 25000,
  );
  private readonly vectorDirectThreshold = Number(
    process.env.ROUTER_VECTOR_DIRECT_THRESHOLD ?? 0.8,
  );
  private readonly vectorFallbackThreshold = Number(
    process.env.ROUTER_VECTOR_FALLBACK_THRESHOLD ?? 0.68,
  );
  private cachedRouterSelection: {
    model: string;
    onCpu: boolean;
    expiresAt: number;
  } | null = null;

  constructor(
    private readonly syncService: SkillSyncService,
    private readonly vectorService: SkillVectorService,
    private readonly ollamaService: OllamaService,
  ) {}

  private async resolveRouterModel(): Promise<{ model: string; onCpu: boolean }> {
    const now = Date.now();
    if (this.cachedRouterSelection && now < this.cachedRouterSelection.expiresAt) {
      return this.cachedRouterSelection;
    }

    let model: string = this.routerModel;
    let onCpu = true;
    try {
      if (typeof this.ollamaService.listModels === 'function') {
        const { models } = await this.ollamaService.listModels();
        const hasRouter = models.some((m) => m.id === this.routerModel);
        if (!hasRouter) {
          model = MODEL_ROLES.chat;
          onCpu = false;
        }
      }
    } catch {
      // Keep configured routerModel if listModels is unavailable (e.g. unit tests)
    }

    this.cachedRouterSelection = { model, onCpu, expiresAt: now + 60_000 };
    return this.cachedRouterSelection;
  }

  /**
   * Resolves whether a message should revise the currently active artifact or create a new one.
   */
  async resolveRevisionIntent(
    query: string,
    activeSummary: { id: string; kind: string; title: string; version: number },
  ): Promise<{ mode: ResolvedRevisionIntent; artifactId: string | null }> {
    const tri = classifyRevisionIntent(query, true);
    if (tri === 'revise') {
      return { mode: 'revise', artifactId: activeSummary.id };
    }
    if (tri === 'new') {
      return { mode: 'new', artifactId: null };
    }

    try {
      const { model, onCpu } = await this.resolveRouterModel();
      const raw = await this.ollamaService.complete({
        model,
        ...(onCpu ? { numGpu: 0 } : { priority: GpuPriority.TOOL }),
        messages: [
          {
            role: 'system',
            content:
              'Decide if the user wants to REVISE the active artifact or create a NEW one. If unclear and the message asks to tweak/improve/continue the subject, prefer "revise". Reply strictly with JSON: {"mode":"revise"|"new"}',
          },
          {
            role: 'user',
            content: `Active artifact: ${activeSummary.kind} "${activeSummary.title}" (v${activeSummary.version})\nMessage: ${query}`,
          },
        ],
        temperature: ROLE_OPTIONS.router.temperature,
        numCtx: ROLE_OPTIONS.router.num_ctx,
        numPredict: 48,
        repeatPenalty: ROLE_OPTIONS.router.repeat_penalty,
        think: ROLE_OPTIONS.router.think,
        format: {
          type: 'object',
          properties: { mode: { type: 'string', enum: ['revise', 'new'] } },
          required: ['mode'],
        },
        label: 'revise-intent',
        timeoutMs: 12_000,
      });
      const parsed = JSON.parse(raw) as { mode?: string };
      if (parsed?.mode === 'new') {
        return { mode: 'new', artifactId: null };
      }
      return { mode: 'revise', artifactId: activeSummary.id };
    } catch {
      return { mode: 'revise', artifactId: activeSummary.id };
    }
  }

  /**
   * Resolves whether the user explicitly requested a downloadable document file.
   * Uses `wantsDocument()` first and only calls the 4b router when `'unsure'`.
   */
  async resolveDocumentIntent(query: string): Promise<ResolvedDocumentIntent> {
    const tri = wantsDocument(query);
    if (tri === 'yes' || tri === 'no') {
      return tri;
    }

    try {
      const { model, onCpu } = await this.resolveRouterModel();
      const raw = await this.ollamaService.complete({
        model,
        ...(onCpu ? { numGpu: 0 } : { priority: GpuPriority.TOOL }),
        messages: [
          {
            role: 'system',
            content:
              'Decide whether the user is asking you to generate/export a downloadable document file (PDF, DOCX, PPTX, report, or formal document) rather than asking a question about documents. Reply strictly with JSON: {"document": true} or {"document": false}.',
          },
          { role: 'user', content: query },
        ],
        temperature: ROLE_OPTIONS.router.temperature,
        numCtx: ROLE_OPTIONS.router.num_ctx,
        numPredict: 32,
        repeatPenalty: ROLE_OPTIONS.router.repeat_penalty,
        think: ROLE_OPTIONS.router.think,
        format: {
          type: 'object',
          properties: { document: { type: 'boolean' } },
          required: ['document'],
        },
        timeoutMs: onCpu ? this.timeoutMs : Math.max(this.timeoutMs, 45_000),
        label: 'document-intent',
      });
      const parsed = JSON.parse(raw) as { document?: unknown };
      return parsed.document === true ? 'yes' : 'no';
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Document intent router fallback to "no": ${msg}`);
      return 'no';
    }
  }

  async route(
    query: string,
    history: OllamaChatMessage[] = [],
  ): Promise<SkillRouteResult> {
    const start = Date.now();
    const enabledSkills = this.syncService.getEnabledSkills();

    if (enabledSkills.length === 0) {
      this.logger.warn(
        `No enabled skills in cache (skillsDir=${this.syncService.skillsDir}); routing -> none`,
      );
      return { skillId: 'none', confidence: 0, skill: null, intent: 'chat' };
    }

    // Hard override: explicit command or skill/format name skips retrieval
    const hardMatch = this.detectHardOverride(query, enabledSkills);
    if (hardMatch) {
      this.logger.log(
        `Routed query -> ${hardMatch.skillId} (${hardMatch.reason}, type=${hardMatch.documentType ?? 'none'}, latency=${Date.now() - start}ms)`,
      );
      return hardMatch;
    }

    // With <= 5 skills (the 3 core skills), select directly without vector search
    let vectorHits: Array<{ skillId: string; score: number }> = [];
    let shortlisted: Skill[] = enabledSkills;

    if (enabledSkills.length > 5) {
      try {
        vectorHits = await this.vectorService.search(query, this.shortlistSize);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.logger.warn(`Skill vector search failed (${msg}), falling back to full list`);
      }

      if (
        vectorHits.length > 0 &&
        vectorHits[0].score >= this.vectorDirectThreshold &&
        (vectorHits.length === 1 ||
          vectorHits[0].score - vectorHits[1].score >= 0.06)
      ) {
        const directSkill = this.syncService.getSkill(vectorHits[0].skillId) ?? null;
        if (directSkill?.enabled) {
          const latencyMs = Date.now() - start;
          this.logger.log(
            `Routed query -> ${directSkill.id} (vector_direct score=${vectorHits[0].score.toFixed(2)}, latency=${latencyMs}ms)`,
          );
          return {
            skillId: directSkill.id,
            confidence: vectorHits[0].score,
            skill: directSkill,
            reason: 'vector_direct',
            intent: 'skill',
          };
        }
      }

      if (vectorHits.length > 0) {
        const hitIds = new Set(vectorHits.map((h) => h.skillId));
        const filtered = enabledSkills.filter((s) => hitIds.has(s.id));
        if (filtered.length > 0) {
          shortlisted = filtered;
        }
      } else if (enabledSkills.length > 15) {
        return { skillId: 'none', confidence: 0, skill: null, intent: 'chat' };
      }
    }

    const allowedIds = new Set(shortlisted.map((s) => s.id));
    const recentHistory = history.slice(-4);
    const skillListText = shortlisted
      .map((s) => `- ${s.id}: ${s.description}`)
      .join('\n');

    const historyText =
      recentHistory.length > 0
        ? recentHistory
            .map((m) => `${m.role}: ${m.content.slice(0, 200)}`)
            .join('\n')
        : '(none)';

    const systemPrompt = [
      'You are a strict skill & intent router. Pick the single best skill_id from the list below, or "none" if no skill clearly applies.',
      'Return "none" with "intent": "code" for programming, debugging, refactoring, SQL, or code snippets (unless building a multi-screen interactive HTML UI prototype -> "ui_prototype").',
      'Return "none" with "intent": "chat" for summaries, translations, emails, essays, or general Q&A.',
      'Pick "document" for reports, meeting notes, visual design specifications, CBSE question papers, or presentation decks, and set "document_type" to one of: "report", "meeting_notes", "design_spec", "question_paper", "presentation".',
      'ONLY pick "image_generation" if the user explicitly asks to generate, draw, paint, illustrate, or edit a visual image.',
      'Return ONLY compact single-line JSON: {"skill_id": "<id or none>", "intent": "chat"|"code", "document_type": "<type or null>", "confidence": <0..1>, "reason": "<max 8 words>"}',
      '',
      'Available skills:',
      skillListText,
    ].join('\n');

    const userPrompt = [
      `Recent conversation:\n${historyText}`,
      '',
      `User query: ${query}`,
    ].join('\n');

    let effectiveTimeoutMs = this.timeoutMs;
    try {
      const { model, onCpu } = await this.resolveRouterModel();
      effectiveTimeoutMs = onCpu
        ? this.timeoutMs
        : Math.max(this.timeoutMs, 45_000);
      const raw = await this.ollamaService.complete({
        model,
        ...(onCpu ? { numGpu: 0 } : { priority: GpuPriority.TOOL }),
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        temperature: ROLE_OPTIONS.router.temperature,
        numCtx: ROLE_OPTIONS.router.num_ctx,
        numPredict: ROLE_OPTIONS.router.num_predict,
        repeatPenalty: ROLE_OPTIONS.router.repeat_penalty,
        think: ROLE_OPTIONS.router.think,
        format: 'json',
        timeoutMs: effectiveTimeoutMs,
        label: 'skill-router',
      });

      const cleaned = raw
        .trim()
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();

      const parsed = this.parseRouterJson(cleaned);

      const skillId =
        typeof parsed.skill_id === 'string' ? parsed.skill_id.trim() : 'none';
      const rawConf =
        typeof parsed.confidence === 'number'
          ? parsed.confidence
          : Number(parsed.confidence);
      const confidence = Number.isFinite(rawConf) ? rawConf : 0;
      const reason =
        typeof parsed.reason === 'string' ? parsed.reason : undefined;
      const rawIntent =
        typeof parsed.intent === 'string' ? parsed.intent.trim().toLowerCase() : '';
      const intent: RouteIntent = rawIntent === 'code' ? 'code' : 'chat';
      const documentType = this.normalizeDocumentType(parsed.document_type, query);

      const latencyMs = Date.now() - start;

      if (
        skillId === 'none' ||
        !allowedIds.has(skillId) ||
        confidence < this.minConfidence
      ) {
        this.logger.log(
          `Routed query -> none (model=${model}, onCpu=${onCpu}, intent=${intent}, candidate=${skillId}, confidence=${confidence.toFixed(2)}, reason=${reason ?? 'n/a'}, latency=${latencyMs}ms)`,
        );
        return { skillId: 'none', confidence, skill: null, reason, intent };
      }

      const matched = this.syncService.getSkill(skillId) ?? null;
      this.logger.log(
        `Routed query -> ${skillId} (model=${model}, onCpu=${onCpu}, type=${documentType ?? 'none'}, confidence=${confidence.toFixed(2)}, latency=${latencyMs}ms)`,
      );
      return {
        skillId,
        confidence,
        skill: matched,
        reason,
        intent: 'skill',
        ...(skillId === 'document' && documentType ? { documentType } : {}),
      };
    } catch (err) {
      const latencyMs = Date.now() - start;
      const msg = err instanceof Error ? err.message : String(err);

      if (
        vectorHits.length > 0 &&
        vectorHits[0].score >= this.vectorFallbackThreshold
      ) {
        const fallbackSkill =
          this.syncService.getSkill(vectorHits[0].skillId) ?? null;
        if (fallbackSkill?.enabled) {
          this.logger.warn(
            `Skill router LLM failed (${msg}) after ${latencyMs}ms; using vector fallback -> ${fallbackSkill.id} (score=${vectorHits[0].score.toFixed(2)})`,
          );
          return {
            skillId: fallbackSkill.id,
            confidence: vectorHits[0].score,
            skill: fallbackSkill,
            reason: 'vector_fallback',
            intent: 'skill',
          };
        }
      }

      this.logger.warn(
        `Skill router fallback to "none" after ${latencyMs}ms: ${msg}`,
      );
      return { skillId: 'none', confidence: 0, skill: null, intent: 'chat' };
    }
  }

  private detectHardOverride(
    query: string,
    enabledSkills: Skill[],
  ): SkillRouteResult | null {
    const byId = new Map(enabledSkills.map((s) => [s.id, s]));
    const trimmed = (query || '').trim();
    if (!trimmed) return null;

    if (/^\/pdf\b/i.test(trimmed) && byId.has('document')) {
      return {
        skillId: 'document',
        confidence: 1,
        skill: byId.get('document')!,
        reason: 'hard_override',
        intent: 'skill',
        documentType: this.normalizeDocumentType(null, trimmed),
      };
    }

    if (
      /\b(ui_prototype|ui\s+prototype|interactive\s+(?:html\s+)?prototype|clickable\s+(?:mockup|prototype))\b/i.test(
        trimmed,
      ) &&
      byId.has('ui_prototype')
    ) {
      return {
        skillId: 'ui_prototype',
        confidence: 1,
        skill: byId.get('ui_prototype')!,
        reason: 'hard_override',
        intent: 'skill',
      };
    }

    if (
      /\bimage_generation\b/i.test(trimmed) &&
      byId.has('image_generation')
    ) {
      return {
        skillId: 'image_generation',
        confidence: 1,
        skill: byId.get('image_generation')!,
        reason: 'hard_override',
        intent: 'skill',
      };
    }

    if (
      /\b(make|create|build|generate|prepare|draft)\s+(?:a\s+)?(?:\d+-slide\s+)?(presentation|powerpoint|slide\s+deck|slides|ppt|pptx)\b/i.test(
        trimmed,
      ) &&
      byId.has('document')
    ) {
      return {
        skillId: 'document',
        confidence: 1,
        skill: byId.get('document')!,
        reason: 'hard_override',
        intent: 'skill',
        documentType: 'presentation',
      };
    }

    if (
      /\b(cbse|question\s+paper)\b/i.test(trimmed) &&
      /\b(create|generate|make|prepare|build|draft)\b/i.test(trimmed) &&
      byId.has('document')
    ) {
      return {
        skillId: 'document',
        confidence: 1,
        skill: byId.get('document')!,
        reason: 'hard_override',
        intent: 'skill',
        documentType: 'question_paper',
      };
    }

    return null;
  }

  private normalizeDocumentType(
    rawType: unknown,
    query: string,
  ): DocumentTypeHint | undefined {
    if (typeof rawType === 'string') {
      const norm = rawType.trim().toLowerCase() as DocumentTypeHint;
      if (VALID_DOCUMENT_TYPES.has(norm)) return norm;
    }
    const q = (query || '').toLowerCase();
    if (/\b(presentation|slides|ppt|pptx|powerpoint|deck)\b/i.test(q)) return 'presentation';
    if (/\b(cbse|question\s+paper|exam\s+paper|unit\s+test)\b/i.test(q)) return 'question_paper';
    if (/\b(meeting\s+notes|meeting\s+minutes|standup\s+notes|transcript)\b/i.test(q)) return 'meeting_notes';
    if (/\b(design\s+spec|visual\s+design|design\s+system|ux\s+spec)\b/i.test(q)) return 'design_spec';
    if (/\b(report|proposal|sop|document|doc|pdf)\b/i.test(q)) return 'report';
    return undefined;
  }

  private parseRouterJson(cleaned: string): {
    skill_id?: unknown;
    intent?: unknown;
    document_type?: unknown;
    confidence?: unknown;
    reason?: unknown;
  } {
    try {
      return JSON.parse(cleaned) as {
        skill_id?: unknown;
        intent?: unknown;
        document_type?: unknown;
        confidence?: unknown;
        reason?: unknown;
      };
    } catch (err) {
      // Recover if model truncated a long "reason" string after emitting skill_id & confidence
      const idMatch = /"skill_id"\s*:\s*"([^"]+)"/i.exec(cleaned);
      const confMatch = /"confidence"\s*:\s*([0-9]+(?:\.[0-9]+)?)/i.exec(cleaned);
      const intentMatch = /"intent"\s*:\s*"([^"]+)"/i.exec(cleaned);
      const docTypeMatch = /"document_type"\s*:\s*"([^"]+)"/i.exec(cleaned);
      if (idMatch && confMatch) {
        return {
          skill_id: idMatch[1],
          confidence: Number(confMatch[1]),
          intent: intentMatch?.[1],
          document_type: docTypeMatch?.[1],
          reason: 'truncated_json_recovered',
        };
      }
      throw err;
    }
  }
}
