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

export interface VisionMaskBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface ImageEditAnalysis {
  description: string;
  subjectBox?: VisionMaskBox;
  maskBox: VisionMaskBox;
  localPrompt: string;
}

const MASK_BOX_SCHEMA = {
  type: 'object',
  properties: {
    x1: { type: 'number' },
    y1: { type: 'number' },
    x2: { type: 'number' },
    y2: { type: 'number' },
  },
  required: ['x1', 'y1', 'x2', 'y2'],
};

const IMAGE_EDIT_ANALYSIS_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    description: { type: 'string' },
    subjectBox: MASK_BOX_SCHEMA,
    maskBox: MASK_BOX_SCHEMA,
    localPrompt: { type: 'string' },
  },
  required: ['description', 'subjectBox', 'maskBox', 'localPrompt'],
};

/**
 * Given the existing subject's normalized `0..1000` bounding box, deterministically picks the
 * largest open horizontal area beside it for adding another subject cleanly without overlap.
 */
export function computeAdditionMaskBox(subjectBox: VisionMaskBox): VisionMaskBox {
  const leftSpace = subjectBox.x1;
  const rightSpace = 1000 - subjectBox.x2;
  const y1 = Math.max(160, Math.min(400, subjectBox.y1));
  const y2 = Math.min(910, Math.max(y1 + 380, subjectBox.y2));

  if (leftSpace >= rightSpace) {
    const x1 = 20;
    const x2 = Math.min(480, Math.max(360, subjectBox.x1 + 30));
    return { x1, y1, x2, y2 };
  }
  const x2 = 980;
  const x1 = Math.max(520, Math.min(640, subjectBox.x2 - 30));
  return { x1, y1, x2, y2 };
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
   * Analyzes an image for editing in a single Vision call: describes the current scene
   * and picks a normalized `0..1000` bounding box where an added/edited element should go.
   */
  async analyzeImageForEdit(
    base64Image: string,
    instruction: string,
  ): Promise<ImageEditAnalysis | null> {
    const { models, isConnected } = await this.modelsService.listModels();
    if (!isConnected) return null;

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
    if (!visionModel) return null;

    return this.gpuScheduler.runOnGpu(
      visionModel.id,
      GpuPriority.TOOL,
      'vision-analyze-edit',
      async () => {
        try {
          const cleanB64 = base64Image.includes(',')
            ? base64Image.split(',', 2)[1]
            : base64Image;
          const res = await fetch(`${this.baseUrl}/api/chat`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              model: visionModel.id,
              format: IMAGE_EDIT_ANALYSIS_SCHEMA,
              stream: false,
              think: false,
              keep_alive: '30m',
              options: { temperature: 0.1, num_predict: 360 },
              messages: [
                {
                  role: 'user',
                  content: [
                    `Inspect this image to fulfill the edit: "${instruction}".`,
                    'Return JSON with:',
                    '1. "description": 1-2 sentences describing all visible subjects, their positions (left/center/right), art style, lighting, and setting.',
                    '2. "subjectBox": bounding box {"x1","y1","x2","y2"} in 0..1000 normalized coordinates tightly enclosing the PRIMARY EXISTING subject currently in the image.',
                    '3. "maskBox": bounding box {"x1","y1","x2","y2"} in 0..1000 coordinates for WHERE a non-additive local edit (like hat, sky, shirt) should be painted.',
                    '4. "localPrompt": complete description of the final edited scene in the exact same art style and lighting.',
                  ].join('\n'),
                  images: [cleanB64],
                },
              ],
            }),
            signal: AbortSignal.timeout(60_000),
          });
          if (!res.ok) return null;
          const data = await res.json();
          const parsed = JSON.parse((data.message?.content || '').trim()) as Partial<ImageEditAnalysis>;
          const clamp = (n: unknown, fallback: number) =>
            typeof n === 'number' && Number.isFinite(n)
              ? Math.max(0, Math.min(1000, Math.round(n)))
              : fallback;

          const normalizeBox = (
            raw: Partial<VisionMaskBox> | undefined,
            defaults: VisionMaskBox,
          ): VisionMaskBox => {
            let x1 = clamp(raw?.x1, defaults.x1);
            let y1 = clamp(raw?.y1, defaults.y1);
            let x2 = clamp(raw?.x2, defaults.x2);
            let y2 = clamp(raw?.y2, defaults.y2);
            if (x2 - x1 < 180) {
              x1 = Math.max(0, Math.min(x1, 600));
              x2 = Math.min(1000, x1 + 360);
            }
            if (y2 - y1 < 180) {
              y1 = Math.max(0, Math.min(y1, 550));
              y2 = Math.min(1000, y1 + 400);
            }
            return { x1, y1, x2, y2 };
          };

          const subjectBox = normalizeBox(parsed.subjectBox, {
            x1: 350,
            y1: 240,
            x2: 850,
            y2: 890,
          });
          const isAdditive = /\b(add\s+(?:a|an|one(?:\s+more)?|another|two)|extra|beside|next\s+to)\b/i.test(
            instruction,
          );
          const maskBox = isAdditive
            ? computeAdditionMaskBox(subjectBox)
            : normalizeBox(parsed.maskBox, { x1: 40, y1: 240, x2: 450, y2: 880 });

          return {
            description: String(parsed.description || '').trim(),
            subjectBox,
            maskBox,
            localPrompt: String(parsed.localPrompt || '').trim(),
          };
        } catch {
          return null;
        }
      },
    );
  }

  /**
   * Produces a concise visual description of an attached image for downstream
   * img2img prompt synthesis (subjects, colors, pose, lighting, and setting).
   */
  async describeImageForEdit(base64Image: string): Promise<string> {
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
      'vision-describe-edit',
      async () => {
        try {
          const res = await fetch(`${this.baseUrl}/api/chat`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              model: visionModel.id,
              stream: false,
              think: false,
              keep_alive: '30m',
              options: { temperature: 0.2, num_predict: 180 },
              messages: [
                {
                  role: 'user',
                  content:
                    'Describe the visual contents of this image in 1 to 2 concise sentences for an image-generation prompt: main subjects, count/pose, style, colors, and background. Do not explain or give advice.',
                  images: [base64Image],
                },
              ],
            }),
            signal: AbortSignal.timeout(60_000),
          });
          if (!res.ok) return '';
          const data = await res.json();
          return (data.message?.content || '').trim();
        } catch {
          return '';
        }
      },
    );
  }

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
