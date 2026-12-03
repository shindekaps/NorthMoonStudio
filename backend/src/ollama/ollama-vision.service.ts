import { Injectable, Logger } from '@nestjs/common';
import { OllamaModelsService } from './ollama-models.service';
import { GpuPriority, GpuSchedulerService } from './gpu-scheduler.service';
import { MODEL_ROLES, ROLE_OPTIONS } from './model-roles.config';

export interface VisionCritiqueIssue {
  severity: 'high' | 'medium' | 'low';
  area: string;
  description: string;
  fix: string;
}

const VISION_CRITIQUE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    issues: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          severity: { type: 'string', enum: ['high', 'medium', 'low'] },
          area: { type: 'string' },
          description: { type: 'string' },
          fix: { type: 'string' },
        },
        required: ['severity', 'area', 'description', 'fix'],
      },
    },
  },
  required: ['issues'],
};

/**
 * Runs local Vision OCR and image text extraction using an available
 * vision-capable Ollama model (preferring `MODEL_ROLES.vision`, e.g. `qwen2.5vl:7b`).
 */
@Injectable()
export class OllamaVisionService {
  private readonly logger = new Logger(OllamaVisionService.name);
  private readonly baseUrl = process.env.OLLAMA_URL || 'http://127.0.0.1:11434';

  constructor(
    private readonly modelsService: OllamaModelsService,
    private readonly gpuScheduler: GpuSchedulerService,
  ) {}

  /**
   * Extracts visible text, tables, and numbers from a base64-encoded image.
   * Uses `think: false` and `temperature: 0` to prevent thinking-token latency
   * and numeric hallucinations on scanned documents/marksheets.
   */
  async extractTextFromImage(base64Image: string): Promise<string> {
    const { models, isConnected } = await this.modelsService.listModels();
    if (!isConnected) return '';

    const preferred = models.find((m) => m.id === MODEL_ROLES.vision);
    const visionModel =
      preferred ||
      models.find(
        (m) =>
          m.isChatModel &&
          (m.capabilities.includes('vision') ||
            m.name.toLowerCase().includes('vl') ||
            m.name.toLowerCase().includes('gemma') ||
            m.name.toLowerCase().includes('vision')),
      );
    if (!visionModel) return '';

    return this.gpuScheduler.runOnGpu(
      visionModel.id,
      GpuPriority.TOOL,
      'vision-ocr',
      async () => {
        const attempts = [
          { temperature: 0, repeat_penalty: 1.15, num_predict: 2048 },
          { temperature: 0.1, repeat_penalty: 1.25, num_predict: 2048 },
        ];

        for (let i = 0; i < attempts.length; i++) {
          const res = await fetch(`${this.baseUrl}/api/chat`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              model: visionModel.id,
              stream: false,
              think: false,
              keep_alive: '30m',
              options: attempts[i],
              messages: [
                {
                  role: 'user',
                  content:
                    'Extract all visible text, headers, numbers, dates, totals, and tables from this document image verbatim. Format tables as Markdown tables preserving exact column headers (such as Max, Min, Obt) and row alignment. Never guess or invent numbers.',
                  images: [base64Image],
                },
              ],
            }),
          });

          if (res.ok) {
            const data = await res.json();
            return (data.message?.content || '').trim();
          }

          const errText = await res.text();
          this.logger.warn(
            `Vision OCR attempt ${i + 1} failed (${visionModel.id}): ${res.status} ${errText}`,
          );
          if (res.status !== 500 || i === attempts.length - 1) {
            return '';
          }
        }

        return '';
      },
    );
  }

  /**
   * Critiques a rendered UI prototype screenshot and returns structured JSON visual issues
   * (overlapping text, broken alignment, clipped cards, low contrast, missing states).
   */
  async critiqueScreenshot(base64Png: string): Promise<VisionCritiqueIssue[]> {
    const { models, isConnected } = await this.modelsService.listModels();
    if (!isConnected) return [];

    const preferred = models.find((m) => m.id === MODEL_ROLES.vision);
    const visionModel =
      preferred ||
      models.find(
        (m) =>
          m.isChatModel &&
          (m.capabilities.includes('vision') ||
            m.name.toLowerCase().includes('vl') ||
            m.name.toLowerCase().includes('vision')),
      );
    if (!visionModel) return [];

    return this.gpuScheduler.runOnGpu(
      visionModel.id,
      GpuPriority.TOOL,
      'vision-critique',
      async () => {
        try {
          const res = await fetch(`${this.baseUrl}/api/chat`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              model: visionModel.id,
              format: VISION_CRITIQUE_SCHEMA,
              stream: false,
              think: ROLE_OPTIONS.vision.think,
              keep_alive: '30m',
              options: {
                num_ctx: ROLE_OPTIONS.vision.num_ctx,
                num_predict: ROLE_OPTIONS.vision.num_predict,
                temperature: ROLE_OPTIONS.vision.temperature,
                repeat_penalty: ROLE_OPTIONS.vision.repeat_penalty,
              },
              messages: [
                {
                  role: 'user',
                  content:
                    'Inspect this UI screenshot for visual/layout defects (overlapping text, broken columns, clipped elements, unreadable contrast, empty content). Return ONLY JSON {"issues": [{"severity": "high"|"medium"|"low", "area": "...", "description": "...", "fix": "..."}]}. Return {"issues": []} if clean.',
                  images: [base64Png],
                },
              ],
            }),
            signal: AbortSignal.timeout(120_000),
          });
          if (!res.ok) return [];
          const data = await res.json();
          const raw = (data?.message?.content || '').trim();
          const parsed = JSON.parse(raw) as { issues?: VisionCritiqueIssue[] };
          return Array.isArray(parsed?.issues) ? parsed.issues : [];
        } catch (err) {
          this.logger.warn(
            `Vision screenshot critique failed: ${err instanceof Error ? err.message : String(err)}`,
          );
          return [];
        }
      },
    );
  }
}
