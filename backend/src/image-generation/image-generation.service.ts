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
  ImageProviderType,
} from './image-generation.types';

const CODE_OR_HOWTO_EXCLUSIONS =
  /\b(how\s+to|explain|what\s+is|code|function|script|program|python|javascript|typescript|react|css|html|api|library|algorithm|tutorial|example\s+of)\b/i;

const SLASH_IMAGE_RE = /^\/(?:image|imagine)\s+([\s\S]+)$/i;

const NATURAL_IMAGE_PATTERNS: RegExp[] = [
  /^(?:(?:please|i\s+(?:want|would\s+like|need)\s+to|can\s+you)\s+)*(?:generate|create|make|render|produce|design)\s+(?:me\s+)?(?:an?\s+)?(?:image|picture|photo|photograph|illustration|artwork|drawing|painting|portrait|logo|icon|wallpaper|sketch|avatar|scene|landscape|visual|poster|banner)\s*(?:of|for|showing|with|depicting|that\s+includes)?\s*(.+)$/i,
  /^(?:(?:please|i\s+(?:want|would\s+like|need)\s+to|can\s+you)\s+)*(?:generate|create|make|render|produce|design)\s+(?:me\s+)?(?:an?\s+)(.+?\s+(?:image|picture|photo|photograph|illustration|artwork|drawing|painting|portrait|logo|icon|wallpaper|sketch|avatar|scene|landscape).*)$/i,
  /^(?:(?:please|i\s+(?:want|would\s+like|need)\s+to|can\s+you)\s+)*(?:draw|paint|sketch)\s+(?:me\s+)?(?:an?\s+)?(.+)$/i,
];

const IMG2IMG_RESTYLE_PATTERNS: RegExp[] = [
  /^(?:(?:please|i\s+(?:want|would\s+like|need)\s+to|can\s+you)\s+)*(?:convert|transform|turn|change|restyle|edit|make)\s+(?:this\s+)?(?:image|photo|picture|portrait|it)?\s*(?:look\s+like\s+|into\s+|to\s+|in\s+|as\s+)(.+)$/i,
  /^(?:(?:please|can\s+you)\s+)?apply\s+(.+?)\s*(?:style|filter|effect)?(?:\s+to\s+this(?:\s+image|\s+photo)?)?$/i,
];

/**
 * Generates images via configurable local or cloud backends (Pollinations,
 * Automatic1111/Forge SD WebUI, OpenAI-compatible `/v1/images/generations`,
 * or Hugging Face Inference API) and persists outputs to `data/generated-images/`.
 */
@Injectable()
export class ImageGenerationService {
  private readonly logger = new Logger(ImageGenerationService.name);
  private readonly outputDir = path.resolve(process.cwd(), 'data', 'generated-images');

  private ensureOutputDir(): void {
    if (!fs.existsSync(this.outputDir)) {
      fs.mkdirSync(this.outputDir, { recursive: true });
    }
  }

  /** Returns metadata for all supported image generation providers. */
  listProviders(): ImageProviderInfo[] {
    return [
      {
        id: 'pollinations',
        name: 'Pollinations.ai (Zero-Config)',
        description: 'Free cloud image generation with no API key required.',
        requiresApiKey: false,
        defaultEndpoint: 'https://image.pollinations.ai',
        defaultModel: 'flux',
      },
      {
        id: 'sd-webui',
        name: 'Stable Diffusion WebUI (Local)',
        description: 'Local Automatic1111 or Forge WebUI (/sdapi/v1/txt2img).',
        requiresApiKey: false,
        defaultEndpoint: 'http://127.0.0.1:7860',
      },
      {
        id: 'openai-compatible',
        name: 'OpenAI-Compatible Images API',
        description: 'OpenAI DALL-E, LocalAI, or any /v1/images/generations endpoint.',
        requiresApiKey: true,
        defaultEndpoint: 'https://api.openai.com/v1/images/generations',
        defaultModel: 'dall-e-3',
      },
      {
        id: 'huggingface',
        name: 'Hugging Face Inference API',
        description: 'Run FLUX, SDXL, or other diffusers models via HF Inference.',
        requiresApiKey: true,
        defaultEndpoint: 'https://api-inference.huggingface.co/models/black-forest-labs/FLUX.1-schnell',
        defaultModel: 'black-forest-labs/FLUX.1-schnell',
      },
    ];
  }

  /**
   * Detects whether a user chat message is an explicit `/image` command, a
   * natural-language request to generate an image, or (when an image is attached)
   * a request to restyle/transform the attached image.
   */
  detectImageGenerationIntent(
    message: string,
    hasImageAttachments = false,
  ): { isImageRequest: boolean; prompt: string } {
    const trimmed = (message || '').trim();
    if (!trimmed) {
      return { isImageRequest: false, prompt: '' };
    }

    const slashMatch = SLASH_IMAGE_RE.exec(trimmed);
    if (slashMatch?.[1]?.trim()) {
      return { isImageRequest: true, prompt: slashMatch[1].trim() };
    }

    if (CODE_OR_HOWTO_EXCLUSIONS.test(trimmed)) {
      return { isImageRequest: false, prompt: '' };
    }

    for (const pattern of NATURAL_IMAGE_PATTERNS) {
      const match = pattern.exec(trimmed);
      if (match?.[1]?.trim()) {
        return { isImageRequest: true, prompt: match[1].trim() };
      }
    }

    if (hasImageAttachments) {
      for (const pattern of IMG2IMG_RESTYLE_PATTERNS) {
        const match = pattern.exec(trimmed);
        if (match?.[1]?.trim()) {
          return { isImageRequest: true, prompt: match[1].trim() };
        }
      }
    }

    return { isImageRequest: false, prompt: '' };
  }

  /** Generates an image using the selected provider and saves it locally. */
  async generateImage(dto: GenerateImageDto): Promise<GeneratedImageResult> {
    const prompt = (dto.prompt || '').trim();
    if (!prompt) {
      throw new BadRequestException('Image generation prompt is required.');
    }

    const provider: ImageProviderType =
      dto.provider || (process.env.IMAGE_PROVIDER as ImageProviderType) || 'sd-webui';
    const width = this.clampDimension(dto.width, 1024);
    const height = this.clampDimension(dto.height, 1024);

    let buffer: Buffer;
    let mimeType = 'image/png';
    let usedModel = dto.model;

    try {
      switch (provider) {
        case 'sd-webui': {
          const res = await this.generateViaSdWebUi({ ...dto, prompt, width, height });
          buffer = res.buffer;
          mimeType = res.mimeType;
          break;
        }
        case 'openai-compatible': {
          const res = await this.generateViaOpenAiCompatible({ ...dto, prompt, width, height });
          buffer = res.buffer;
          mimeType = res.mimeType;
          usedModel = res.model;
          break;
        }
        case 'huggingface': {
          const res = await this.generateViaHuggingFace({ ...dto, prompt, width, height });
          buffer = res.buffer;
          mimeType = res.mimeType;
          usedModel = res.model;
          break;
        }
        case 'pollinations':
        default: {
          const res = await this.generateViaPollinations({ ...dto, prompt, width, height });
          buffer = res.buffer;
          mimeType = res.mimeType;
          usedModel = res.model;
          break;
        }
      }
    } catch (err: any) {
      this.logger.error(`Image generation failed (${provider}): ${err.message}`);
      if (err instanceof BadRequestException) throw err;
      throw new InternalServerErrorException(
        `Image generation failed (${provider}): ${err.message}`,
      );
    }

    this.ensureOutputDir();
    const id = `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const ext = mimeType.includes('jpeg') || mimeType.includes('jpg') ? 'jpg' : mimeType.includes('webp') ? 'webp' : 'png';
    const filename = `${id}.${ext}`;
    const filePath = path.join(this.outputDir, filename);
    fs.writeFileSync(filePath, buffer);

    return {
      id,
      filename,
      imageUrl: `/api/images/file/${filename}`,
      mimeType,
      prompt,
      provider,
      model: usedModel,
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

  private clampDimension(val: number | undefined, fallback: number): number {
    if (!val || Number.isNaN(val)) return fallback;
    return Math.max(256, Math.min(2048, Math.round(val)));
  }

  private async generateViaPollinations(
    dto: GenerateImageDto & { width: number; height: number },
  ): Promise<{ buffer: Buffer; mimeType: string; model?: string }> {
    const base = (dto.endpointUrl || process.env.POLLINATIONS_URL || 'https://image.pollinations.ai').replace(
      /\/+$/,
      '',
    );
    const requestedModel = dto.model || 'flux';
    const attempts = [requestedModel, requestedModel, 'turbo'];
    let lastStatus = 0;

    for (let i = 0; i < attempts.length; i++) {
      const model = attempts[i];
      const url = `${base}/prompt/${encodeURIComponent(dto.prompt)}?width=${dto.width}&height=${dto.height}&nologo=true&model=${encodeURIComponent(model)}`;

      const res = await fetch(url, {
        headers: { 'User-Agent': 'NorthMoonStudio/1.0' },
        signal: AbortSignal.timeout(45_000),
      });

      if (res.ok) {
        const contentType = res.headers.get('content-type') || 'image/jpeg';
        const arrayBuf = await res.arrayBuffer();
        return {
          buffer: Buffer.from(arrayBuf),
          mimeType: contentType.split(';')[0].trim(),
          model,
        };
      }

      lastStatus = res.status;
      const isTransient = res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504;
      if (!isTransient || i === attempts.length - 1) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 1000 * (i + 1)));
    }

    throw new Error(
      `Pollinations returned HTTP ${lastStatus} (service temporarily overloaded; retry or switch to a local SD WebUI provider in Settings)`,
    );
  }

  private async generateViaSdWebUi(
    dto: GenerateImageDto & { width: number; height: number },
  ): Promise<{ buffer: Buffer; mimeType: string }> {
    const baseUrl = (dto.endpointUrl || process.env.SD_WEBUI_URL || 'http://127.0.0.1:7860').replace(
      /\/+$/,
      '',
    );
    const isImg2Img = Boolean(dto.initImageBase64);
    const endpoint = isImg2Img ? `${baseUrl}/sdapi/v1/img2img` : `${baseUrl}/sdapi/v1/txt2img`;
    const payload: Record<string, unknown> = {
      prompt: dto.prompt,
      negative_prompt: dto.negativePrompt || '',
      width: dto.width,
      height: dto.height,
      steps: dto.steps || 20,
    };
    if (isImg2Img && dto.initImageBase64) {
      payload.init_images = [dto.initImageBase64];
      payload.denoising_strength = dto.denoisingStrength ?? 0.55;
    }

    let res: Response;
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    } catch (err: any) {
      throw new Error(
        `Could not connect to SD WebUI at ${baseUrl} (${err.message}). Make sure SD WebUI Forge is running with --api.`,
      );
    }
    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      throw new Error(`SD WebUI returned ${res.status}: ${errText}`);
    }
    const data = await res.json();
    const b64 = data?.images?.[0];
    if (!b64) {
      throw new Error('SD WebUI response did not contain any images');
    }
    return {
      buffer: Buffer.from(b64, 'base64'),
      mimeType: 'image/png',
    };
  }

  private async generateViaOpenAiCompatible(
    dto: GenerateImageDto & { width: number; height: number },
  ): Promise<{ buffer: Buffer; mimeType: string; model: string }> {
    const rawEndpoint =
      dto.endpointUrl ||
      process.env.OPENAI_IMAGE_URL ||
      'https://api.openai.com/v1/images/generations';
    const endpoint = rawEndpoint.includes('/images/generations')
      ? rawEndpoint
      : `${rawEndpoint.replace(/\/+$/, '')}/v1/images/generations`;
    const apiKey = dto.apiKey || process.env.OPENAI_API_KEY || '';
    const model = dto.model || 'dall-e-3';

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) {
      headers['Authorization'] = `Bearer ${apiKey}`;
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        prompt: dto.prompt,
        n: 1,
        size: `${dto.width}x${dto.height}`,
        response_format: 'b64_json',
      }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      throw new Error(`Images API returned ${res.status}: ${errText}`);
    }
    const data = await res.json();
    const item = data?.data?.[0];
    if (item?.b64_json) {
      return {
        buffer: Buffer.from(item.b64_json, 'base64'),
        mimeType: 'image/png',
        model,
      };
    }
    if (item?.url) {
      const imgRes = await fetch(item.url);
      if (!imgRes.ok) {
        throw new Error(`Failed to fetch generated image URL (${imgRes.status})`);
      }
      const contentType = imgRes.headers.get('content-type') || 'image/png';
      return {
        buffer: Buffer.from(await imgRes.arrayBuffer()),
        mimeType: contentType.split(';')[0].trim(),
        model,
      };
    }
    throw new Error('OpenAI-compatible API response did not include b64_json or url');
  }

  private async generateViaHuggingFace(
    dto: GenerateImageDto & { width: number; height: number },
  ): Promise<{ buffer: Buffer; mimeType: string; model: string }> {
    const model = dto.model || 'black-forest-labs/FLUX.1-schnell';
    const endpoint =
      dto.endpointUrl || `https://api-inference.huggingface.co/models/${model}`;
    const apiKey = dto.apiKey || process.env.HF_API_KEY || '';
    if (!apiKey) {
      throw new BadRequestException('Hugging Face API key is required.');
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        inputs: dto.prompt,
        parameters: {
          width: dto.width,
          height: dto.height,
        },
      }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      throw new Error(`Hugging Face API returned ${res.status}: ${errText}`);
    }
    const contentType = res.headers.get('content-type') || 'image/png';
    return {
      buffer: Buffer.from(await res.arrayBuffer()),
      mimeType: contentType.split(';')[0].trim(),
      model,
    };
  }
}
