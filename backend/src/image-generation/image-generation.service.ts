import { Injectable, Logger } from '@nestjs/common';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { GpuPriority, GpuSchedulerService } from '../ollama/gpu-scheduler.service';
import { MODEL_ROLES } from '../ollama/model-roles.config';

export interface GeneratedImageResult {
  id: string;
  filename: string;
  imageUrl: string;
  prompt: string;
  model: string;
  sizeBytes: number;
}

/**
 * Generates images on demand via ComfyUI (`COMFYUI_URL`, default `http://127.0.0.1:8188`)
 * using `FLUX.1 schnell` (or `IMAGE_MODEL` / `COMFYUI_CHECKPOINT`).
 *
 * Scheduled through `GpuSchedulerService` so active Ollama chat/coder/vision models are
 * unloaded from VRAM before FLUX runs ("never run chat and FLUX together").
 */
@Injectable()
export class ImageGenerationService {
  private readonly logger = new Logger(ImageGenerationService.name);
  private readonly comfyUrl = process.env.COMFYUI_URL || 'http://127.0.0.1:8188';
  private readonly outputDir = path.resolve(process.cwd(), 'data', 'generated-images');

  constructor(private readonly gpuScheduler: GpuSchedulerService) {}

  private ensureOutputDir(): void {
    if (!fs.existsSync(this.outputDir)) {
      fs.mkdirSync(this.outputDir, { recursive: true });
    }
  }

  /** Resolves a safe local file path for a generated image, or `null` if not found. */
  getImageFilePath(filename: string): string | null {
    const safeName = path.basename(filename);
    const fullPath = path.join(this.outputDir, safeName);
    return fs.existsSync(fullPath) ? fullPath : null;
  }

  /**
   * Queues image generation on the GPU scheduler, submits a ComfyUI workflow,
   * polls for completion, and saves the resulting PNG to `data/generated-images/`.
   */
  async generateImage(params: {
    prompt: string;
    width?: number;
    height?: number;
    steps?: number;
  }): Promise<GeneratedImageResult> {
    const prompt = (params.prompt || '').trim();
    if (!prompt) {
      throw new Error('Image prompt cannot be empty.');
    }

    const width = Math.min(Math.max(Number(params.width) || 1024, 512), 1536);
    const height = Math.min(Math.max(Number(params.height) || 1024, 512), 1536);
    const steps = Math.min(Math.max(Number(params.steps) || 4, 1), 30);
    const checkpoint = process.env.COMFYUI_CHECKPOINT || 'flux1-schnell-fp8.safetensors';

    return this.gpuScheduler.runOnGpu(
      MODEL_ROLES.image,
      GpuPriority.TOOL,
      'generate_image',
      async () => {
        const workflow = this.buildComfyWorkflow({ prompt, width, height, steps, checkpoint });
        const queueRes = await fetch(`${this.comfyUrl}/prompt`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt: workflow }),
          signal: AbortSignal.timeout(15_000),
        }).catch((err) => {
          throw new Error(
            `ComfyUI is not reachable at ${this.comfyUrl} (${err.message}). Start ComfyUI with ${checkpoint} to enable image generation.`,
          );
        });

        if (!queueRes.ok) {
          const errText = await queueRes.text();
          throw new Error(`ComfyUI /prompt failed (${queueRes.status}): ${errText}`);
        }

        const { prompt_id: promptId } = (await queueRes.json()) as { prompt_id: string };
        const imageMeta = await this.pollForImageOutput(promptId);

        const viewUrl = new URL(`${this.comfyUrl}/view`);
        viewUrl.searchParams.set('filename', imageMeta.filename);
        if (imageMeta.subfolder) viewUrl.searchParams.set('subfolder', imageMeta.subfolder);
        viewUrl.searchParams.set('type', imageMeta.type || 'output');

        const imgRes = await fetch(viewUrl.toString(), { signal: AbortSignal.timeout(30_000) });
        if (!imgRes.ok) {
          throw new Error(`ComfyUI /view failed (${imgRes.status})`);
        }

        const buffer = Buffer.from(await imgRes.arrayBuffer());
        this.ensureOutputDir();
        const id = `img-${Date.now()}`;
        const ext = path.extname(imageMeta.filename) || '.png';
        const filename = `${id}${ext}`;
        const filePath = path.join(this.outputDir, filename);
        fs.writeFileSync(filePath, buffer);

        this.logger.log(`Saved generated image '${filename}' (${buffer.length} bytes)`);

        return {
          id,
          filename,
          imageUrl: `/api/images/file/${filename}`,
          prompt,
          model: MODEL_ROLES.image,
          sizeBytes: buffer.length,
        };
      },
    );
  }

  private async pollForImageOutput(
    promptId: string,
  ): Promise<{ filename: string; subfolder?: string; type?: string }> {
    const deadline = Date.now() + 180_000;
    while (Date.now() < deadline) {
      const res = await fetch(`${this.comfyUrl}/history/${promptId}`, {
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok) {
        const history = (await res.json()) as Record<string, any>;
        const entry = history[promptId];
        const outputs = entry?.outputs;
        if (outputs) {
          for (const nodeOutput of Object.values<any>(outputs)) {
            if (Array.isArray(nodeOutput?.images) && nodeOutput.images.length > 0) {
              return nodeOutput.images[0];
            }
          }
        }
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
    throw new Error(`Timed out waiting for ComfyUI job ${promptId}`);
  }

  private buildComfyWorkflow(params: {
    prompt: string;
    width: number;
    height: number;
    steps: number;
    checkpoint: string;
  }) {
    const seed = Math.floor(Math.random() * 1_000_000_000);
    return {
      '3': {
        class_type: 'KSampler',
        inputs: {
          seed,
          steps: params.steps,
          cfg: 1.0,
          sampler_name: 'euler',
          scheduler: 'simple',
          denoise: 1.0,
          model: ['4', 0],
          positive: ['6', 0],
          negative: ['7', 0],
          latent_image: ['5', 0],
        },
      },
      '4': {
        class_type: 'CheckpointLoaderSimple',
        inputs: { ckpt_name: params.checkpoint },
      },
      '5': {
        class_type: 'EmptyLatentImage',
        inputs: { width: params.width, height: params.height, batch_size: 1 },
      },
      '6': {
        class_type: 'CLIPTextEncode',
        inputs: { text: params.prompt, clip: ['4', 1] },
      },
      '7': {
        class_type: 'CLIPTextEncode',
        inputs: { text: '', clip: ['4', 1] },
      },
      '8': {
        class_type: 'VAEDecode',
        inputs: { samples: ['3', 0], vae: ['4', 2] },
      },
      '9': {
        class_type: 'SaveImage',
        inputs: { filename_prefix: 'NorthMoon', images: ['8', 0] },
      },
    };
  }
}
