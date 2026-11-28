import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type {
  GeneratedImageResult,
  GenerateImageDto,
  ImageProviderInfo,
} from './image-generation.types';

const CODE_OR_HOWTO_EXCLUSIONS =
  /\b(how\s+to|explain|what\s+is|code|function|script|program|python|javascript|typescript|react|css|html|api|library|algorithm|tutorial|example\s+of)\b/i;

const SLASH_IMAGE_RE = /^\/(?:image|imagine)\s+([\s\S]+)$/i;

const NATURAL_IMAGE_PATTERNS: RegExp[] = [
  /^(?:(?:please|i\s+(?:want|would\s+like|need)\s+to|can\s+you)\s+)*(?:generate|create|make|render|produce|design)\s+(?:me\s+)?(?:an?\s+)?(?:image|picture|photo|photograph|illustration|artwork|drawing|painting|portrait|logo|icon|wallpaper|sketch|avatar|scene|landscape|visual|poster|banner)\s*(?:of|for|showing|with|depicting|that\s+includes|using(?:\s+below\s+details)?|from|based\s+on)?[\s:,-]*([\s\S]+)$/i,
  /^(?:(?:please|i\s+(?:want|would\s+like|need)\s+to|can\s+you)\s+)*(?:generate|create|make|render|produce|design)\s+(?:me\s+)?(?:an?\s+)(.+?\s+(?:image|picture|photo|photograph|illustration|artwork|drawing|painting|portrait|logo|icon|wallpaper|sketch|avatar|scene|landscape)[\s\S]*)$/i,
  /^(?:(?:please|i\s+(?:want|would\s+like|need)\s+to|can\s+you)\s+)*(?:generate|create|make|render|produce|design)\s+(?:me\s+)?(?:an?\s+)?(?:[\w-]+\s+){1,3}(?:image|picture|photo|photograph|illustration|artwork|drawing|painting|portrait|logo|icon|wallpaper|sketch|avatar|scene|landscape|visual|poster|banner)\s*(?:of|for|showing|with|depicting|that\s+includes|using(?:\s+below\s+details)?|from|based\s+on)?[\s:,-]*([\s\S]+)$/i,
  /^(?:(?:please|i\s+(?:want|would\s+like|need)\s+to|can\s+you)\s+)*(?:draw|paint|sketch)\s+(?:me\s+)?(?:an?\s+)?([\s\S]+)$/i,
];

const IMG2IMG_RESTYLE_PATTERNS: RegExp[] = [
  /^(?:(?:please|i\s+(?:want|would\s+like|need)\s+to|can\s+you)\s+)*(?:convert|transform|turn|change|restyle|edit|make)\s+(?:this\s+|the\s+|same\s+)?(?:image|photo|picture|portrait|it)?\s*(?:look\s+like\s+|into\s+|to\s+|in\s+|as\s+)([\s\S]+)$/i,
  /^(?:(?:please|can\s+you)\s+)?apply\s+([\s\S]+?)\s*(?:style|filter|effect)?(?:\s+to\s+(?:this|the|same)(?:\s+image|\s+photo)?)?$/i,
];

const FOLLOWUP_EDIT_PATTERNS: RegExp[] = [
  /^(?:(?:please|can\s+you)\s+)?(?:add|remove|replace|update|modify|fix|adjust|put|give)\s+([\s\S]+)$/i,
  /^(?:in\s+(?:this|the|same)\s+(?:image|picture|photo)[,\s]+)([\s\S]+)$/i,
];

/**
 * Routes all AI image generation (`txt2img` and `img2img`) to the local Python
 * FastAPI + Diffusers server (`PYTHON_AI_URL`, default `http://127.0.0.1:7860`)
 * and persists outputs to `data/generated-images/`.
 */
@Injectable()
export class ImageGenerationService {
  private readonly logger = new Logger(ImageGenerationService.name);
  private readonly outputDir = path.resolve(process.cwd(), 'data', 'generated-images');
  private readonly defaultPythonUrl = (
    process.env.PYTHON_AI_URL ||
    process.env.SD_WEBUI_URL ||
    'http://127.0.0.1:7860'
  ).replace(/\/+$/, '');
  private readonly defaultWidth = Number(process.env.IMAGE_DEFAULT_WIDTH) || 1024;
  private readonly defaultHeight = Number(process.env.IMAGE_DEFAULT_HEIGHT) || 1024;

  private ensureOutputDir(): void {
    if (!fs.existsSync(this.outputDir)) {
      fs.mkdirSync(this.outputDir, { recursive: true });
    }
  }

  /** Returns metadata for the configured Python image generation service. */
  listProviders(): ImageProviderInfo[] {
    return [
      {
        id: 'python',
        name: 'Python Diffusers Server (Local GPU)',
        description: 'Local FastAPI + Diffusers server (/sdapi/v1/txt2img & /sdapi/v1/img2img).',
        defaultEndpoint: this.defaultPythonUrl,
      },
    ];
  }

  /**
   * Detects whether a user chat message is an explicit `/image` command, a
   * natural-language request to generate an image, or a follow-up edit/restyle
   * on an attached or previously generated image.
   */
  detectImageGenerationIntent(
    message: string,
    hasImageAttachments = false,
    hasPreviousGeneratedImage = false,
  ): { isImageRequest: boolean; prompt: string; isEdit?: boolean } {
    const trimmed = (message || '').trim();
    if (!trimmed) {
      return { isImageRequest: false, prompt: '' };
    }

    const slashMatch = SLASH_IMAGE_RE.exec(trimmed);
    if (slashMatch?.[1]?.trim()) {
      return { isImageRequest: true, prompt: slashMatch[1].trim(), isEdit: hasImageAttachments };
    }

    if (CODE_OR_HOWTO_EXCLUSIONS.test(trimmed)) {
      return { isImageRequest: false, prompt: '' };
    }

    for (const pattern of NATURAL_IMAGE_PATTERNS) {
      const match = pattern.exec(trimmed);
      if (match?.[1]?.trim()) {
        const mentionsSame = /\b(this|same)\s+(image|picture|photo)\b/i.test(trimmed);
        return {
          isImageRequest: true,
          prompt: match[1].trim(),
          isEdit: hasImageAttachments || (hasPreviousGeneratedImage && mentionsSame),
        };
      }
    }

    if (hasImageAttachments || hasPreviousGeneratedImage) {
      for (const pattern of IMG2IMG_RESTYLE_PATTERNS) {
        const match = pattern.exec(trimmed);
        if (match?.[1]?.trim()) {
          return { isImageRequest: true, prompt: match[1].trim(), isEdit: true };
        }
      }
    }

    if (hasPreviousGeneratedImage) {
      for (const pattern of FOLLOWUP_EDIT_PATTERNS) {
        const match = pattern.exec(trimmed);
        if (match?.[1]?.trim()) {
          return { isImageRequest: true, prompt: trimmed, isEdit: true };
        }
      }
    }

    return { isImageRequest: false, prompt: '' };
  }

  /** Generates an image via the local Python Diffusers server and saves it to disk. */
  async generateImage(dto: GenerateImageDto): Promise<GeneratedImageResult> {
    const prompt = (dto.prompt || '').trim();
    if (!prompt) {
      throw new BadRequestException('Image generation prompt is required.');
    }

    const width = this.clampDimension(dto.width, this.defaultWidth);
    const height = this.clampDimension(dto.height, this.defaultHeight);
    const baseUrl = (dto.endpointUrl || this.defaultPythonUrl).replace(/\/+$/, '');
    const isImg2Img = Boolean(dto.initImageBase64);
    const endpoint = isImg2Img ? `${baseUrl}/sdapi/v1/img2img` : `${baseUrl}/sdapi/v1/txt2img`;

    const payload: Record<string, unknown> = {
      prompt,
      negative_prompt: dto.negativePrompt || '',
      width,
      height,
      steps: dto.steps || 20,
    };
    if (isImg2Img && dto.initImageBase64) {
      payload.init_images = [dto.initImageBase64];
      payload.denoising_strength = dto.denoisingStrength ?? 0.55;
    }

    let buffer: Buffer;
    const startedAt = Date.now();
    try {
      this.logger.log(
        `Forwarding ${isImg2Img ? 'img2img' : 'txt2img'} request to Python server at ${endpoint}`,
      );
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(180_000),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => res.statusText);
        throw new Error(`Python server returned ${res.status}: ${errText}`);
      }
      const data = await res.json();
      const b64 = data?.images?.[0];
      if (!b64) {
        throw new Error('Python server response did not contain any images');
      }
      buffer = Buffer.from(b64, 'base64');
    } catch (err: any) {
      this.logger.error(`Image generation failed: ${err.message}`);
      throw new InternalServerErrorException(
        `Could not generate image via Python server at ${baseUrl}: ${err.message}`,
      );
    }

    this.ensureOutputDir();
    const id = `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const filename = `${id}.png`;
    const filePath = path.join(this.outputDir, filename);
    fs.writeFileSync(filePath, buffer);

    this.logger.log(
      `Image generated via Python server (${filename}, ${width}x${height}) in ${((Date.now() - startedAt) / 1000).toFixed(2)}s`,
    );

    return {
      id,
      filename,
      imageUrl: `/api/images/file/${filename}`,
      mimeType: 'image/png',
      prompt,
      provider: 'python',
      model: dto.model,
      width,
      height,
    };
  }

  /** Resolves a safe local file path for a generated image filename, or `null` if not found. */
  getImageFilePath(filename: string): string | null {
    const safeName = path.basename(filename);
    const fullPath = path.join(this.outputDir, safeName);
    if (!fs.existsSync(fullPath)) {
      return null;
    }
    return fullPath;
  }

  /** Reads a previously generated image from disk as a base64 string, or `null` if missing. */
  getImageBase64(filename: string): string | null {
    const filePath = this.getImageFilePath(filename);
    if (!filePath) return null;
    return fs.readFileSync(filePath).toString('base64');
  }

  private clampDimension(val: number | undefined, fallback: number): number {
    if (!val || Number.isNaN(val)) return fallback;
    return Math.max(256, Math.min(2048, Math.round(val)));
  }
}
