import { Injectable, Logger } from '@nestjs/common';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { GpuPriority, GpuSchedulerService } from '../ollama/gpu-scheduler.service';
import { MODEL_ROLES } from '../ollama/model-roles.config';
import type { VisionMaskBox } from '../ollama/ollama.service';
import type { CodeTransformCommand } from '../chat/image-edit';

const execFileAsync = promisify(execFile);

export interface GeneratedImageResult {
  filename: string;
  imageUrl: string;
  sizeBytes: number;
  prompt: string;
  seed: number;
  width: number;
  height: number;
  steps: number;
  denoise: number;
  strategy: string;
}

/**
 * Generates and edits images on demand via ComfyUI (`COMFYUI_URL`, default `http://127.0.0.1:8188`)
 * running `FLUX.1 schnell`, plus deterministic Pillow transforms and masked inpainting.
 *
 * Scheduled through `GpuSchedulerService` so any loaded Ollama LLM (`qwen3:14b`, etc.)
 * is unloaded from GPU VRAM before diffusion runs.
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
   * Generates or edits an image (deterministic Pillow transform when `transform` is provided,
   * `SetLatentNoiseMask` inpainting when `maskBox` is provided, or FLUX.1 schnell txt2img/img2img).
   */
  async generateImage(params: {
    prompt: string;
    width?: number;
    height?: number;
    steps?: number;
    seed?: number;
    initImageBase64?: string;
    maskBox?: VisionMaskBox;
    denoise?: number;
    strategy?: string;
    transform?: CodeTransformCommand;
  }): Promise<GeneratedImageResult> {
    const cleanPrompt = (params.prompt || '').trim();
    if (!cleanPrompt && !params.transform) {
      throw new Error('Image prompt cannot be empty.');
    }

    if (params.transform && params.initImageBase64) {
      return this.transformImageWithPillow(
        params.initImageBase64,
        params.transform,
        cleanPrompt || `Image transform: ${params.transform.op}`,
      );
    }

    const isEdit = Boolean(params.initImageBase64);
    const hasMask = Boolean(isEdit && params.maskBox);
    const width = Math.min(Math.max(Number(params.width) || 1024, 512), 1536);
    const height = Math.min(Math.max(Number(params.height) || 1024, 512), 1536);
    const steps = params.steps
      ? Math.min(Math.max(Number(params.steps), 1), 30)
      : isEdit
        ? 20
        : 4;
    const denoise = 1.0;
    const seed =
      typeof params.seed === 'number' && Number.isFinite(params.seed) && params.seed > 0
        ? Math.floor(params.seed)
        : Math.floor(Math.random() * 2_147_483_647) + 1;
    const strategy = params.strategy || (hasMask ? 'inpaint' : isEdit ? 'kontext' : 'new');

    return this.gpuScheduler.runOnGpu(
      MODEL_ROLES.image,
      GpuPriority.TOOL,
      isEdit ? 'flux-image-edit' : 'flux-image-gen',
      () =>
        this.generateViaComfyUi({
          prompt: cleanPrompt,
          width,
          height,
          steps,
          seed,
          initImageBase64: params.initImageBase64,
          maskBox: params.maskBox,
          denoise,
          strategy,
        }),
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

  /** Reads a previously generated image from `data/generated-images/` as a base64 string. */
  readImageAsBase64(filename: string): string | null {
    const filePath = this.getImageFilePath(filename);
    if (!filePath) return null;
    return fs.readFileSync(filePath).toString('base64');
  }

  private resolvePythonExe(): string {
    if (process.env.PYTHON_EXE && fs.existsSync(process.env.PYTHON_EXE)) {
      return process.env.PYTHON_EXE;
    }
    const candidates = [
      path.resolve(process.cwd(), '..', 'python', '.venv', 'Scripts', 'python.exe'),
      path.resolve(process.cwd(), 'python', '.venv', 'Scripts', 'python.exe'),
      'python',
    ];
    return candidates.find((p) => p === 'python' || fs.existsSync(p)) || 'python';
  }

  private async transformImageWithPillow(
    base64Image: string,
    transform: CodeTransformCommand,
    promptLabel: string,
  ): Promise<GeneratedImageResult> {
    const cleanB64 = base64Image.includes(',') ? base64Image.split(',', 2)[1] : base64Image;
    const srcBuf = Buffer.from(cleanB64, 'base64');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-img-'));
    const inPath = path.join(tmpDir, 'input.png');
    const outPath = path.join(tmpDir, 'output.png');

    try {
      fs.writeFileSync(inPath, srcBuf);
      const pythonCode = [
        'import json, sys',
        'from PIL import Image, ImageOps, ImageEnhance, ImageFilter',
        'in_p, out_p, cfg_json = sys.argv[1], sys.argv[2], sys.argv[3]',
        'cfg = json.loads(cfg_json)',
        'img = ImageOps.exif_transpose(Image.open(in_p))',
        'op = cfg.get("op")',
        'if op == "rotate": img = img.rotate(-float(cfg.get("degrees", 90)), expand=True)',
        'elif op == "flip_h": img = ImageOps.mirror(img)',
        'elif op == "flip_v": img = ImageOps.flip(img)',
        'elif op == "grayscale": img = ImageOps.grayscale(img).convert("RGB")',
        'elif op == "blur": img = img.filter(ImageFilter.GaussianBlur(radius=4))',
        'elif op == "sharpen": img = img.filter(ImageFilter.SHARPEN)',
        'elif op == "brighten": img = ImageEnhance.Brightness(img).enhance(1.25)',
        'elif op == "darken": img = ImageEnhance.Brightness(img).enhance(0.75)',
        'elif op == "resize": img = img.resize((max(64, int(cfg.get("width", 512))), max(64, int(cfg.get("height", 512)))), Image.Resampling.LANCZOS)',
        'img.save(out_p, format="PNG")',
        'print(json.dumps({"w": img.width, "h": img.height}))',
      ].join('\n');

      const { stdout } = await execFileAsync(
        this.resolvePythonExe(),
        ['-c', pythonCode, inPath, outPath, JSON.stringify(transform)],
        { timeout: 20_000 },
      );

      const dims = JSON.parse(stdout.trim() || '{"w":1024,"h":1024}') as {
        w: number;
        h: number;
      };
      const outBuf = fs.readFileSync(outPath);
      this.ensureOutputDir();
      const safeFilename = `img-${Date.now()}-edit.png`;
      fs.writeFileSync(path.join(this.outputDir, safeFilename), outBuf);

      this.logger.log(
        `Applied Pillow transform '${transform.op}' -> '${safeFilename}' (${outBuf.length} bytes)`,
      );

      return {
        filename: safeFilename,
        imageUrl: `/api/tools/image/${safeFilename}`,
        sizeBytes: outBuf.length,
        prompt: promptLabel,
        seed: 0,
        width: dims.w,
        height: dims.h,
        steps: 0,
        denoise: 0,
        strategy: 'transform',
      };
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  /**
   * EXIF-orients and scales an input image to ~1 MP (sides divisible by 16) via Pillow,
   * optionally generating a soft-feathered RGB mask PNG of identical dimensions.
   */
  private async prepareEditInputsWithPillow(
    base64Image: string,
    maskBox?: VisionMaskBox,
  ): Promise<{ sourceBuf: Buffer; maskBuf?: Buffer; width: number; height: number }> {
    const cleanB64 = base64Image.includes(',') ? base64Image.split(',', 2)[1] : base64Image;
    const rawBuf = Buffer.from(cleanB64, 'base64');
    if (rawBuf.length === 0) {
      throw new Error('Cannot edit empty image buffer.');
    }

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-prep-'));
    const inPath = path.join(tmpDir, 'raw.img');
    const normPath = path.join(tmpDir, 'norm.png');
    const maskPath = path.join(tmpDir, 'mask.png');

    try {
      fs.writeFileSync(inPath, rawBuf);
      const script = [
        'import json, math, sys',
        'from PIL import Image, ImageOps, ImageDraw, ImageFilter',
        'in_p, norm_p, mask_p, box_json = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]',
        'img = ImageOps.exif_transpose(Image.open(in_p)).convert("RGB")',
        'ow, oh = img.size',
        'scale = math.sqrt((1024 * 1024) / max(1, ow * oh))',
        'tw = max(512, min(1408, int(round((ow * scale) / 16.0) * 16)))',
        'th = max(512, min(1408, int(round((oh * scale) / 16.0) * 16)))',
        'if (tw, th) != (ow, oh): img = img.resize((tw, th), Image.Resampling.LANCZOS)',
        'img.save(norm_p, format="PNG")',
        'box = json.loads(box_json) if box_json != "null" else None',
        'if box:',
        '  m = Image.new("L", (tw, th), 0)',
        '  draw = ImageDraw.Draw(m)',
        '  x1 = max(0, min(tw - 16, int(box["x1"] * tw / 1000.0)))',
        '  y1 = max(0, min(th - 16, int(box["y1"] * th / 1000.0)))',
        '  x2 = max(x1 + 16, min(tw, int(box["x2"] * tw / 1000.0)))',
        '  y2 = max(y1 + 16, min(th, int(box["y2"] * th / 1000.0)))',
        '  draw.rounded_rectangle([x1, y1, x2, y2], radius=min(64, (x2 - x1)//4, (y2 - y1)//4), fill=255)',
        '  m = m.filter(ImageFilter.GaussianBlur(radius=24))',
        '  m.convert("RGB").save(mask_p, format="PNG")',
        'print(json.dumps({"w": tw, "h": th, "hasMask": bool(box)}))',
      ].join('\n');

      const { stdout } = await execFileAsync(
        this.resolvePythonExe(),
        ['-c', script, inPath, normPath, maskPath, maskBox ? JSON.stringify(maskBox) : 'null'],
        { timeout: 20_000 },
      );

      const meta = JSON.parse(stdout.trim()) as { w: number; h: number; hasMask: boolean };
      return {
        sourceBuf: fs.readFileSync(normPath),
        ...(meta.hasMask && fs.existsSync(maskPath)
          ? { maskBuf: fs.readFileSync(maskPath) }
          : {}),
        width: meta.w,
        height: meta.h,
      };
    } catch (err: any) {
      this.logger.warn(`Pillow input prep skipped (${err?.message ?? err}); using raw buffer`);
      return { sourceBuf: rawBuf, width: 1024, height: 1024 };
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  /** Measures mean pixel difference (`0..255`) between two images to detect no-op edits. */
  private async measureMeanPixelDiff(bufA: Buffer, bufB: Buffer): Promise<number> {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nm-diff-'));
    const pA = path.join(tmpDir, 'a.png');
    const pB = path.join(tmpDir, 'b.png');
    try {
      fs.writeFileSync(pA, bufA);
      fs.writeFileSync(pB, bufB);
      const script = [
        'import sys',
        'from PIL import Image, ImageChops, ImageStat',
        'a = Image.open(sys.argv[1]).convert("RGB").resize((256, 256))',
        'b = Image.open(sys.argv[2]).convert("RGB").resize((256, 256))',
        'diff = ImageChops.difference(a, b)',
        'stat = ImageStat.Stat(diff)',
        'print(sum(stat.mean) / 3.0)',
      ].join('\n');
      const { stdout } = await execFileAsync(this.resolvePythonExe(), ['-c', script, pA, pB], {
        timeout: 10_000,
      });
      const val = Number(stdout.trim());
      return Number.isFinite(val) ? val : 99;
    } catch {
      return 99;
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  private async generateViaComfyUi(params: {
    prompt: string;
    width: number;
    height: number;
    steps: number;
    seed: number;
    initImageBase64?: string;
    maskBox?: VisionMaskBox;
    denoise: number;
    strategy: string;
  }): Promise<GeneratedImageResult> {
    let sourceBufForDiff: Buffer | undefined;
    let uploadedImageRef: string | undefined;
    let uploadedMaskRef: string | undefined;
    let targetW = params.width;
    let targetH = params.height;

    if (params.initImageBase64) {
      const prepared = await this.prepareEditInputsWithPillow(
        params.initImageBase64,
        params.maskBox,
      );
      sourceBufForDiff = prepared.sourceBuf;
      targetW = prepared.width;
      targetH = prepared.height;
      uploadedImageRef = await this.uploadImageBufferToComfyUi(prepared.sourceBuf, 'src');
      if (prepared.maskBuf) {
        uploadedMaskRef = await this.uploadImageBufferToComfyUi(prepared.maskBuf, 'mask');
      }
    }

    const executeRun = async (runSeed: number, runDenoise: number): Promise<Buffer> => {
      const workflow = uploadedImageRef
        ? this.buildFluxKontextEditWorkflow({
            prompt: params.prompt,
            steps: params.steps,
            seed: runSeed,
            initImageName: uploadedImageRef,
          })
        : this.buildFluxSchnellWorkflow({
            prompt: params.prompt,
            width: targetW,
            height: targetH,
            steps: params.steps,
            seed: runSeed,
            denoise: runDenoise,
          });

      if (JSON.stringify(workflow).includes('{{')) {
        throw new Error('Unreplaced placeholder detected in ComfyUI workflow.');
      }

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

      const queueJson = (await queueRes.json()) as {
        prompt_id?: string;
        node_errors?: Record<string, unknown>;
      };
      if (queueJson.node_errors && Object.keys(queueJson.node_errors).length > 0) {
        throw new Error(
          `ComfyUI rejected workflow nodes: ${JSON.stringify(queueJson.node_errors)}`,
        );
      }
      const promptId = queueJson.prompt_id;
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
      return Buffer.from(await imgRes.arrayBuffer());
    };

    let activeSeed = params.seed;
    let activeDenoise = params.denoise;
    let buf = await executeRun(activeSeed, activeDenoise);

    // Guard against nearly-identical no-op edits (Section 18.5)
    if (sourceBufForDiff) {
      const meanDiff = await this.measureMeanPixelDiff(sourceBufForDiff, buf);
      if (meanDiff < 3.5 && activeDenoise < 0.96) {
        this.logger.warn(
          `Edit output was nearly identical to input (meanDiff=${meanDiff.toFixed(2)}); retrying with higher denoise...`,
        );
        activeSeed = Math.floor(Math.random() * 2_147_483_647) + 1;
        activeDenoise = uploadedMaskRef ? 0.98 : Math.min(0.92, activeDenoise + 0.14);
        buf = await executeRun(activeSeed, activeDenoise);
      }
    }

    this.ensureOutputDir();
    const safeFilename = `img-${Date.now()}-${uploadedImageRef ? 'edit' : 'gen'}.png`;
    fs.writeFileSync(path.join(this.outputDir, safeFilename), buf);

    this.logger.log(
      `${uploadedImageRef ? (uploadedMaskRef ? 'Inpainted' : 'Edited') : 'Generated'} image '${safeFilename}' (${buf.length} bytes, steps=${params.steps}, denoise=${activeDenoise}, seed=${activeSeed}) via ComfyUI`,
    );
    return {
      filename: safeFilename,
      imageUrl: `/api/tools/image/${safeFilename}`,
      sizeBytes: buf.length,
      prompt: params.prompt,
      seed: activeSeed,
      width: targetW,
      height: targetH,
      steps: params.steps,
      denoise: activeDenoise,
      strategy: params.strategy,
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
        if (entry?.status?.status_str === 'error') {
          throw new Error(
            `ComfyUI execution error: ${JSON.stringify(entry.status.messages ?? 'unknown')}`,
          );
        }
        const saveNodeOutput = entry?.outputs?.['7'];
        if (Array.isArray(saveNodeOutput?.images) && saveNodeOutput.images.length > 0) {
          return saveNodeOutput.images[0];
        }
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

  private async uploadImageBufferToComfyUi(buf: Buffer, prefix: string): Promise<string> {
    if (buf.length === 0) {
      throw new Error('Cannot upload empty image buffer to ComfyUI.');
    }

    const form = new FormData();
    form.append(
      'image',
      new Blob([new Uint8Array(buf)], { type: 'image/png' }),
      `${prefix}-${randomUUID().slice(0, 8)}.png`,
    );
    form.append('type', 'input');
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
    const data = (await res.json()) as { name?: string; subfolder?: string };
    if (!data?.name) {
      throw new Error('ComfyUI /upload/image did not return a filename.');
    }
    return data.subfolder ? `${data.subfolder}/${data.name}` : data.name;
  }

  private buildFluxKontextEditWorkflow(params: {
    prompt: string;
    steps: number;
    seed: number;
    initImageName: string;
  }): Record<string, any> {
    const kontextUnet =
      process.env.FLUX_KONTEXT_MODEL || 'flux1-dev-kontext_fp8_scaled.safetensors';
    const clipL = process.env.FLUX_CLIP_L || 'clip_l.safetensors';
    const t5xxl = process.env.FLUX_T5XXL || 't5xxl_fp8_e4m3fn_scaled.safetensors';
    const vaeName = process.env.FLUX_VAE || 'ae.safetensors';

    return {
      '1': {
        class_type: 'UNETLoader',
        inputs: { unet_name: kontextUnet, weight_dtype: 'default' },
      },
      '2': {
        class_type: 'DualCLIPLoader',
        inputs: { clip_name1: clipL, clip_name2: t5xxl, type: 'flux' },
      },
      '3': {
        class_type: 'VAELoader',
        inputs: { vae_name: vaeName },
      },
      '4': {
        class_type: 'LoadImage',
        inputs: { image: params.initImageName },
      },
      '5': {
        class_type: 'FluxKontextImageScale',
        inputs: { image: ['4', 0] },
      },
      '6': {
        class_type: 'VAEEncode',
        inputs: { pixels: ['5', 0], vae: ['3', 0] },
      },
      '8': {
        class_type: 'CLIPTextEncode',
        inputs: { text: params.prompt, clip: ['2', 0] },
      },
      '9': {
        class_type: 'CLIPTextEncode',
        inputs: { text: '', clip: ['2', 0] },
      },
      '10': {
        class_type: 'ReferenceLatent',
        inputs: { conditioning: ['8', 0], latent: ['6', 0] },
      },
      '11': {
        class_type: 'FluxGuidance',
        inputs: { conditioning: ['10', 0], guidance: 2.5 },
      },
      '12': {
        class_type: 'KSampler',
        inputs: {
          seed: params.seed,
          steps: params.steps,
          cfg: 1.0,
          sampler_name: 'euler',
          scheduler: 'simple',
          denoise: 1.0,
          model: ['1', 0],
          positive: ['11', 0],
          negative: ['9', 0],
          latent_image: ['6', 0],
        },
      },
      '13': {
        class_type: 'VAEDecode',
        inputs: { samples: ['12', 0], vae: ['3', 0] },
      },
      '7': {
        class_type: 'SaveImage',
        inputs: { filename_prefix: 'northmoon_kontext', images: ['13', 0] },
      },
    };
  }

  private buildFluxSchnellWorkflow(params: {
    prompt: string;
    width: number;
    height: number;
    steps: number;
    seed: number;
    initImageName?: string;
    maskImageName?: string;
    denoise: number;
  }): Record<string, any> {
    const ckpt = process.env.FLUX_CHECKPOINT || 'flux1-schnell-fp8.safetensors';
    const isEdit = Boolean(params.initImageName);
    const hasMask = Boolean(isEdit && params.maskImageName);

    const latentSourceRef = hasMask ? ['13', 0] : isEdit ? ['9', 0] : ['4', 0];

    const workflow: Record<string, any> = {
      '1': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: ckpt } },
      '2': { class_type: 'CLIPTextEncode', inputs: { text: params.prompt, clip: ['1', 1] } },
      '3': { class_type: 'CLIPTextEncode', inputs: { text: '', clip: ['1', 1] } },
      '5': {
        class_type: 'KSampler',
        inputs: {
          seed: params.seed,
          steps: params.steps,
          cfg: 1.0,
          sampler_name: 'euler',
          scheduler: 'simple',
          denoise: isEdit ? params.denoise : 1.0,
          model: ['1', 0],
          positive: ['2', 0],
          negative: ['3', 0],
          latent_image: latentSourceRef,
        },
      },
      '6': { class_type: 'VAEDecode', inputs: { samples: ['5', 0], vae: ['1', 2] } },
      '7': {
        class_type: 'SaveImage',
        inputs: { filename_prefix: 'northmoon_flux', images: ['6', 0] },
      },
    };

    if (isEdit && params.initImageName) {
      workflow['8'] = { class_type: 'LoadImage', inputs: { image: params.initImageName } };
      workflow['9'] = {
        class_type: 'VAEEncode',
        inputs: { pixels: ['8', 0], vae: ['1', 2] },
      };
      if (hasMask && params.maskImageName) {
        workflow['11'] = {
          class_type: 'LoadImageMask',
          inputs: { image: params.maskImageName, channel: 'red' },
        };
        workflow['13'] = {
          class_type: 'SetLatentNoiseMask',
          inputs: { samples: ['9', 0], mask: ['11', 0] },
        };
      }
    } else {
      workflow['4'] = {
        class_type: 'EmptyLatentImage',
        inputs: { width: params.width, height: params.height, batch_size: 1 },
      };
    }

    return workflow;
  }
}
