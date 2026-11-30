import { Injectable, Logger } from '@nestjs/common';
import { OllamaModelsService } from './ollama-models.service';
import { GpuPriority, GpuSchedulerService } from './gpu-scheduler.service';
import { MODEL_ROLES } from './model-roles.config';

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
}
