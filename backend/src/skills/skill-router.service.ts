import { Injectable, Logger } from '@nestjs/common';
import {
  OllamaService,
  type OllamaChatMessage,
} from '../ollama/ollama.service';
import { GpuPriority } from '../ollama/gpu-scheduler.service';
import { MODEL_ROLES } from '../ollama/model-roles.config';
import { SkillSyncService } from './skill-sync.service';
import { SkillVectorService } from './skill-vector.service';
import type { Skill } from './skills.types';

export interface SkillRouteResult {
  skillId: string;
  confidence: number;
  skill: Skill | null;
  reason?: string;
}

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
      return { skillId: 'none', confidence: 0, skill: null };
    }

    let vectorHits: Array<{ skillId: string; score: number }> = [];
    try {
      vectorHits = await this.vectorService.search(query, this.shortlistSize);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Skill vector search failed (${msg}), falling back to full list`);
    }

    // Fast path: high-confidence cosine match with clear margin skips the slow CPU LLM judge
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
        };
      }
    }

    let shortlisted: Skill[];
    if (vectorHits.length > 0) {
      const hitIds = new Set(vectorHits.map((h) => h.skillId));
      shortlisted = enabledSkills.filter((s) => hitIds.has(s.id));
      if (shortlisted.length === 0) {
        shortlisted = enabledSkills;
      }
    } else if (enabledSkills.length <= 15) {
      shortlisted = enabledSkills;
    } else {
      return { skillId: 'none', confidence: 0, skill: null };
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
      'You are a strict skill router. Pick the single best skill_id from the list below for the user query, or "none" if no skill clearly applies.',
      'Default to "none" for normal chat requests (short essays, stories, explanations, general writing, or Q&A) unless the user explicitly asks for a specialized format or file export.',
      'ONLY pick "image_generation" if the user query explicitly asks to generate, draw, paint, illustrate, or edit a visual image/photo/picture. If the user asks to write an essay, story, explanation, or general question, NEVER pick "image_generation" even if earlier turns generated images.',
      'Only pick "general_document" when the user explicitly asks for a PDF or downloadable formal report/proposal/SOP — NEVER pick "general_document" for essays or general text writing.',
      'Return ONLY compact single-line JSON with "skill_id" first and a max 8-word "reason": {"skill_id": "<id or none>", "confidence": <0..1>, "reason": "<brief>"}',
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
        temperature: 0,
        numCtx: 2048,
        numPredict: 256,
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

      const latencyMs = Date.now() - start;

      if (
        skillId === 'none' ||
        !allowedIds.has(skillId) ||
        confidence < this.minConfidence
      ) {
        this.logger.log(
          `Routed query -> none (model=${model}, onCpu=${onCpu}, candidate=${skillId}, confidence=${confidence.toFixed(2)}, reason=${reason ?? 'n/a'}, latency=${latencyMs}ms)`,
        );
        return { skillId: 'none', confidence, skill: null, reason };
      }

      const matched = this.syncService.getSkill(skillId) ?? null;
      this.logger.log(
        `Routed query -> ${skillId} (model=${model}, onCpu=${onCpu}, confidence=${confidence.toFixed(2)}, latency=${latencyMs}ms)`,
      );
      return { skillId, confidence, skill: matched, reason };
    } catch (err) {
      const latencyMs = Date.now() - start;
      const msg = err instanceof Error ? err.message : String(err);

      // On router LLM timeout/error, reuse vector hits if top score passes fallback threshold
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
          };
        }
      }

      this.logger.warn(
        `Skill router fallback to "none" after ${latencyMs}ms: ${msg}`,
      );
      return { skillId: 'none', confidence: 0, skill: null };
    }
  }

  private parseRouterJson(cleaned: string): {
    skill_id?: unknown;
    confidence?: unknown;
    reason?: unknown;
  } {
    try {
      return JSON.parse(cleaned) as {
        skill_id?: unknown;
        confidence?: unknown;
        reason?: unknown;
      };
    } catch (err) {
      // Recover if model truncated a long "reason" string after emitting skill_id & confidence
      const idMatch = /"skill_id"\s*:\s*"([^"]+)"/i.exec(cleaned);
      const confMatch = /"confidence"\s*:\s*([0-9]+(?:\.[0-9]+)?)/i.exec(cleaned);
      if (idMatch && confMatch) {
        return {
          skill_id: idMatch[1],
          confidence: Number(confMatch[1]),
          reason: 'truncated_json_recovered',
        };
      }
      throw err;
    }
  }
}
