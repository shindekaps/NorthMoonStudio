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
 * Generates and edits images on demand via ComfyUI (`COMFYUI_URL`, default `http://127.0.0.1:8188`)
 * running `FLUX.1 schnell`.
 *
 * Scheduled through `GpuSchedulerService` so any loaded Ollama LLM (`qwen3:14b`, etc.)
 * is unloaded from GPU VRAM before image generation runs.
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

  /**
   * Generates an image from a detailed prompt inside the GPU priority queue.
   */
  async generateImage(params: {
    prompt: string;
    width?: number;
    height?: number;
    steps?: number;
    initImageBase64?: string;
    denoise?: number;
  }): Promise<GeneratedImageResult> {
    const cleanPrompt = (params.prompt || '').trim();
    if (!cleanPrompt) {
      throw new Error('Image prompt cannot be empty.');
    }

    const width = Math.min(Math.max(Number(params.width) || 1024, 512), 1536);
    const height = Math.min(Math.max(Number(params.height) || 1024, 512), 1536);
    const steps = Math.min(Math.max(Number(params.steps) || 4, 1), 30);
    const denoise = Math.min(Math.max(Number(params.denoise) || 0.45, 0.1), 1.0);

    return this.gpuScheduler.runOnGpu(
      MODEL_ROLES.image,
      GpuPriority.TOOL,
      'flux-image-gen',
      () =>
        this.generateViaComfyUi(
          cleanPrompt,
          width,
          height,
          steps,
          params.initImageBase64,
          denoise,
        ),
    );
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

  private async generateViaComfyUi(
    prompt: string,
    width: number,
    height: number,
    steps: number,
    initImageBase64?: string,
    denoise = 0.45,
  ): Promise<GeneratedImageResult> {
    let uploadedImageName: string | undefined;
    if (initImageBase64) {
      uploadedImageName = await this.uploadImageToComfyUi(initImageBase64);
    }

    const workflow = this.buildFluxSchnellWorkflow(
      prompt,
      width,
      height,
      steps,
      uploadedImageName,
      denoise,
    );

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

  private async uploadImageToComfyUi(base64Image: string): Promise<string> {
    const cleanB64 = base64Image.includes(',') ? base64Image.split(',', 2)[1] : base64Image;
    const buf = Buffer.from(cleanB64, 'base64');
    const form = new FormData();
    form.append('image', new Blob([buf], { type: 'image/png' }), `input-${Date.now()}.png`);
    form.append('overwrite', 'true');

    const res = await fetch(`${this.comfyUrl}/upload/image`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`ComfyUI /upload/image failed (${res.status}): ${errText}`);
    }
    const data = (await res.json()) as { name?: string };
    if (!data?.name) {
      throw new Error('ComfyUI /upload/image did not return a filename.');
    }
    return data.name;
  }

  private buildFluxSchnellWorkflow(
    prompt: string,
    width: number,
    height: number,
    steps: number,
    initImageName?: string,
    denoise = 0.45,
  ): Record<string, any> {
    const ckpt = process.env.FLUX_CHECKPOINT || 'flux1-schnell-fp8.safetensors';
    const seed = Math.floor(Math.random() * 2_147_483_647);
    const workflow: Record<string, any> = {
      '1': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: ckpt } },
      '2': { class_type: 'CLIPTextEncode', inputs: { text: prompt, clip: ['1', 1] } },
      '3': { class_type: 'CLIPTextEncode', inputs: { text: '', clip: ['1', 1] } },
      '5': {
        class_type: 'KSampler',
        inputs: {
          seed,
          steps,
          cfg: 1.0,
          sampler_name: 'euler',
          scheduler: 'simple',
          denoise: initImageName ? denoise : 1.0,
          model: ['1', 0],
          positive: ['2', 0],
          negative: ['3', 0],
          latent_image: initImageName ? ['9', 0] : ['4', 0],
        },
      },
      '6': { class_type: 'VAEDecode', inputs: { samples: ['5', 0], vae: ['1', 2] } },
      '7': { class_type: 'SaveImage', inputs: { filename_prefix: 'northmoon_flux', images: ['6', 0] } },
    };

    if (initImageName) {
      workflow['8'] = { class_type: 'LoadImage', inputs: { image: initImageName } };
      workflow['10'] = {
        class_type: 'ImageScaleToTotalPixels',
        inputs: { image: ['8', 0], upscale_method: 'lanczos', megapixels: 1.0, resolution_steps: 1 },
      };
      workflow['9'] = { class_type: 'VAEEncode', inputs: { pixels: ['10', 0], vae: ['1', 2] } };
    } else {
      workflow['4'] = { class_type: 'EmptyLatentImage', inputs: { width, height, batch_size: 1 } };
    }

    return workflow;
  }
}
