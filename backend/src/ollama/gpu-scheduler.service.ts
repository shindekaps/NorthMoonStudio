import { Injectable, Logger } from '@nestjs/common';
import { OllamaModelsService } from './ollama-models.service';
import { isCpuResidentModel } from './model-roles.config';

export enum GpuPriority {
  /** Interactive user chat / streaming responses. */
  INTERACTIVE = 1,
  /** Vision / OCR / tool sub-calls needed to fulfill an active request. */
  TOOL = 2,
  /** Background tasks such as document card summarization on upload. */
  BACKGROUND = 3,
}

interface QueuedGpuJob<T> {
  model: string;
  priority: GpuPriority;
  label: string;
  enqueuedAt: number;
  task: () => Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
}

/**
 * Serializes heavy GPU model execution with a priority queue so at most ONE
 * large GPU model (e.g. `qwen3:14b`, `qwen2.5-coder:14b`, `qwen2.5vl:7b`)
 * occupies VRAM at a time on a 16 GB GPU.
 *
 * When the requested model differs from the active GPU model, it calls
 * `OllamaModelsService.unloadOtherModels(model)` before running the task.
 */
@Injectable()
export class GpuSchedulerService {
  private readonly logger = new Logger(GpuSchedulerService.name);
  private readonly queue: QueuedGpuJob<any>[] = [];
  private running = false;
  private activeModel: string | null = null;

  constructor(private readonly modelsService: OllamaModelsService) {}

  /** Returns the currently active GPU model name, if any. */
  getActiveModel(): string | null {
    return this.activeModel;
  }

  /** Returns the current number of waiting GPU jobs. */
  getQueueDepth(): number {
    return this.queue.length;
  }

  /**
   * Schedules a GPU-bound task for `model` at the given `priority`.
   * CPU-resident models (like `bge-m3`) bypass the GPU lock immediately.
   */
  runOnGpu<T>(
    model: string,
    priority: GpuPriority,
    label: string,
    task: () => Promise<T>,
  ): Promise<T> {
    if (isCpuResidentModel(model)) {
      return task();
    }

    return new Promise<T>((resolve, reject) => {
      this.queue.push({
        model,
        priority,
        label,
        enqueuedAt: Date.now(),
        task,
        resolve,
        reject,
      });
      // Stable priority sort: lower priority number runs first; FIFO within same priority
      this.queue.sort((a, b) =>
        a.priority !== b.priority ? a.priority - b.priority : a.enqueuedAt - b.enqueuedAt,
      );
      if (this.running || this.queue.length > 1) {
        this.logger.log(
          `Queued GPU job '${label}' for '${model}' (priority=${priority}, depth=${this.queue.length})`,
        );
      }
      void this.drain();
    });
  }

  private async drain(): Promise<void> {
    if (this.running) return;
    this.running = true;

    try {
      while (this.queue.length > 0) {
        const job = this.queue.shift()!;
        const waitMs = Date.now() - job.enqueuedAt;
        const remainingDepth = this.queue.length;
        try {
          if (this.activeModel !== job.model) {
            this.logger.log(
              `GPU switch: '${this.activeModel ?? 'none'}' -> '${job.model}' (${job.label}, wait=${waitMs}ms, queueDepth=${remainingDepth})`,
            );
            await this.modelsService.unloadOtherModels(job.model).catch((err) => {
              this.logger.warn(`Failed to unload other GPU models: ${err?.message ?? err}`);
            });
            this.activeModel = job.model;
          } else {
            this.logger.log(
              `GPU job start: '${job.model}' (${job.label}, wait=${waitMs}ms, queueDepth=${remainingDepth})`,
            );
          }

          const result = await job.task();
          job.resolve(result);
        } catch (err) {
          job.reject(err);
        }
      }
    } finally {
      this.running = false;
    }
  }
}
