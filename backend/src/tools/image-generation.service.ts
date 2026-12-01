import { Injectable, Logger } from '@nestjs/common';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { GpuPriority, GpuSchedulerService } from '../ollama/gpu-scheduler.service';
import { MODEL_ROLES } from '../ollama/model-roles.config';

export interface GeneratedImageResult {
  filename: string;
  imageUrl: string;
  sizeBytes: number;
  prompt: string;
}

/**
 * Generates images on demand using either:
 * 1. `COMFYUI_URL` (if explicitly set) running `FLUX.1 schnell`, or
 * 2. `PYTHON_AI_URL` (default `http://127.0.0.1:7860`) running `python/server.py` (`/sdapi/v1/txt2img`),
 *    automatically calling `/sdapi/v1/unload` afterwards to free VRAM for Ollama.
 *
 * Scheduled through `GpuSchedulerService` so any loaded Ollama LLM (`qwen3:14b`, etc.)
 * is unloaded from GPU VRAM before image generation runs.
 */
@Injectable()
export class ImageGenerationService {
  private readonly logger = new Logger(ImageGenerationService.name);
  private readonly comfyUrl = process.env.COMFYUI_URL || 'http://127.0.0.1:8188';
  private readonly pythonAiUrl = process.env.PYTHON_AI_URL || 'http://127.0.0.1:7860';
  private readonly outputDir = path.resolve(process.cwd(), 'data', 'generated-images');

  constructor(private readonly gpuScheduler: GpuSchedulerService) {}

  private ensureOutputDir(): void {
    if (!fs.existsSync(this.outputDir)) {
      fs.mkdirSync(this.outputDir, { recursive: true });
    }
  }

  /**
   * Generates an image from a detailed prompt inside the GPU priority queue.
   */
  async generateImage(params: {
    prompt: string;
    width?: number;
    height?: number;
    steps?: number;
  }): Promise<GeneratedImageResult> {
    const cleanPrompt = (params.prompt || '').trim();
    if (!cleanPrompt) {
      throw new Error('Image prompt cannot be empty.');
    }

    const width = Math.min(Math.max(Number(params.width) || 1024, 512), 1536);
    const height = Math.min(Math.max(Number(params.height) || 1024, 512), 1536);
    const steps = Math.min(Math.max(Number(params.steps) || 4, 1), 30);

    return this.gpuScheduler.runOnGpu(
      MODEL_ROLES.image,
      GpuPriority.TOOL,
      'flux-image-gen',
      async () => {
        if (process.env.COMFYUI_URL || (await this.isComfyUiReachable())) {
          return this.generateViaComfyUi(cleanPrompt, width, height, steps);
        }
        return this.generateViaPythonServer(cleanPrompt, width, height, steps);
      },
    );
  }

  private async isComfyUiReachable(): Promise<boolean> {
    try {
      const res = await fetch(`${this.comfyUrl}/system_stats`, {
        signal: AbortSignal.timeout(2_000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  /** Resolves a safe local path for a generated image, or `null` if not found. */
  getImageFilePath(filename: string): string | null {
    const safeName = path.basename(filename);
    const fullPath = path.join(this.outputDir, safeName);
    if (!fs.existsSync(fullPath)) {
      return null;
    }
    return fullPath;
  }

  private async generateViaPythonServer(
    prompt: string,
    width: number,
    height: number,
    steps: number,
  ): Promise<GeneratedImageResult> {
    let res: Response;
    try {
      res = await fetch(`${this.pythonAiUrl}/sdapi/v1/txt2img`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, width, height, steps }),
        signal: AbortSignal.timeout(240_000),
      });
    } catch (err: any) {
      throw new Error(
        `Python image server is not reachable at ${this.pythonAiUrl} (${err?.message ?? err}). Start python/server.py first.`,
      );
    }

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Python /sdapi/v1/txt2img failed (${res.status}): ${errText}`);
    }

    const data = (await res.json()) as { images?: string[] };
    const b64 = data?.images?.[0];
    if (!b64) {
      throw new Error('Python image server returned no image data.');
    }

    const buf = Buffer.from(b64, 'base64');
    this.ensureOutputDir();
    const safeFilename = `img-${Date.now()}.png`;
    fs.writeFileSync(path.join(this.outputDir, safeFilename), buf);

    // Free diffusion VRAM immediately so Ollama chat/coder models can reload cleanly
    await fetch(`${this.pythonAiUrl}/sdapi/v1/unload`, {
      method: 'POST',
      signal: AbortSignal.timeout(10_000),
    }).catch(() => {});

    this.logger.log(`Generated image '${safeFilename}' (${buf.length} bytes) via Python server`);
    return {
      filename: safeFilename,
      imageUrl: `/api/tools/image/${safeFilename}`,
      sizeBytes: buf.length,
      prompt,
    };
  }

  private async generateViaComfyUi(
    prompt: string,
    width: number,
    height: number,
    steps: number,
  ): Promise<GeneratedImageResult> {
    const workflow = this.buildFluxSchnellWorkflow(prompt, width, height, steps);

    let queueRes: Response;
    try {
      queueRes = await fetch(`${this.comfyUrl}/prompt`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: workflow }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err: any) {
      throw new Error(
        `ComfyUI is not reachable at ${this.comfyUrl} (${err?.message ?? err}). Start ComfyUI with FLUX.1 schnell loaded.`,
      );
    }

    if (!queueRes.ok) {
      const errText = await queueRes.text();
      throw new Error(`ComfyUI /prompt failed (${queueRes.status}): ${errText}`);
    }

    const { prompt_id: promptId } = (await queueRes.json()) as { prompt_id?: string };
    if (!promptId) {
      throw new Error('ComfyUI did not return a prompt_id.');
    }

    const imageMeta = await this.waitForComfyOutput(promptId);
    const viewParams = new URLSearchParams({
      filename: imageMeta.filename,
      subfolder: imageMeta.subfolder || '',
      type: imageMeta.type || 'output',
    });

    const imgRes = await fetch(`${this.comfyUrl}/view?${viewParams.toString()}`, {
      signal: AbortSignal.timeout(30_000),
    });
    if (!imgRes.ok) {
      throw new Error(`ComfyUI /view failed (${imgRes.status})`);
    }

    const buf = Buffer.from(await imgRes.arrayBuffer());
    this.ensureOutputDir();
    const safeFilename = `img-${Date.now()}-${path.basename(imageMeta.filename)}`;
    fs.writeFileSync(path.join(this.outputDir, safeFilename), buf);

    this.logger.log(`Generated image '${safeFilename}' (${buf.length} bytes) via ComfyUI`);
    return {
      filename: safeFilename,
      imageUrl: `/api/tools/image/${safeFilename}`,
      sizeBytes: buf.length,
      prompt,
    };
  }

  private async waitForComfyOutput(
    promptId: string,
  ): Promise<{ filename: string; subfolder?: string; type?: string }> {
    const deadline = Date.now() + 180_000;
    while (Date.now() < deadline) {
      const histRes = await fetch(`${this.comfyUrl}/history/${promptId}`, {
        signal: AbortSignal.timeout(10_000),
      });
      if (histRes.ok) {
        const histData = (await histRes.json()) as Record<string, any>;
        const entry = histData[promptId];
        if (entry?.outputs) {
          for (const nodeOutput of Object.values<any>(entry.outputs)) {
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

  private buildFluxSchnellWorkflow(
    prompt: string,
    width: number,
    height: number,
    steps: number,
  ): Record<string, any> {
    const ckpt = process.env.FLUX_CHECKPOINT || 'flux1-schnell-fp8.safetensors';
    const seed = Math.floor(Math.random() * 2_147_483_647);
    return {
      '1': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: ckpt } },
      '2': { class_type: 'CLIPTextEncode', inputs: { text: prompt, clip: ['1', 1] } },
      '3': { class_type: 'CLIPTextEncode', inputs: { text: '', clip: ['1', 1] } },
      '4': { class_type: 'EmptyLatentImage', inputs: { width, height, batch_size: 1 } },
      '5': {
        class_type: 'KSampler',
        inputs: {
          seed,
          steps,
          cfg: 1.0,
          sampler_name: 'euler',
          scheduler: 'simple',
          denoise: 1.0,
          model: ['1', 0],
          positive: ['2', 0],
          negative: ['3', 0],
          latent_image: ['4', 0],
        },
      },
      '6': { class_type: 'VAEDecode', inputs: { samples: ['5', 0], vae: ['1', 2] } },
      '7': { class_type: 'SaveImage', inputs: { filename_prefix: 'northmoon_flux', images: ['6', 0] } },
    };
  }
}
