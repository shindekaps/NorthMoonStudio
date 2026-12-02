import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import type { Skill } from '../skills.types';
import type {
  HandlerContext,
  HandlerResult,
  SkillOutputHandler,
} from './output-handler.types';
import { OutputValidationError } from './output-validator';

export interface ImageGenerationRequest {
  prompt: string;
  width: number;
  height: number;
  userId?: string;
}

export interface ImageService {
  generate(request: ImageGenerationRequest): Promise<HandlerResult>;
}

@Injectable()
export class StubImageService implements ImageService {
  private readonly logger = new Logger(StubImageService.name);
  private readonly comfyUiUrl =
    process.env.COMFYUI_URL || 'http://127.0.0.1:8188';

  async generate(request: ImageGenerationRequest): Promise<HandlerResult> {
    this.logger.log(
      `[ComfyUI stub @ ${this.comfyUiUrl}] queued prompt (${request.width}x${request.height}): ${request.prompt.slice(0, 80)}`,
    );
    return {
      type: 'text',
      text: JSON.stringify({
        status: 'queued_stub',
        comfyUiUrl: this.comfyUiUrl,
        prompt: request.prompt,
        width: request.width,
        height: request.height,
      }),
    };
  }
}

const ComfyPayloadSchema = z.object({
  prompt: z.string().trim().min(1, 'prompt is required'),
  width: z.number().int().min(128).max(2048).default(1024),
  height: z.number().int().min(128).max(2048).default(1024),
});

@Injectable()
export class ComfyUiStubHandler implements SkillOutputHandler {
  readonly name = 'send_to_comfyui' as const;

  constructor(private readonly imageService: StubImageService) {}

  async handle(
    content: string,
    _skill: Skill,
    ctx: HandlerContext,
  ): Promise<HandlerResult> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new OutputValidationError(`Invalid image_prompt JSON: ${msg}`);
    }

    const validated = ComfyPayloadSchema.safeParse(parsed);
    if (!validated.success) {
      throw new OutputValidationError(
        `Invalid image_prompt payload: ${validated.error.issues.map((i) => i.message).join('; ')}`,
      );
    }

    return this.imageService.generate({
      ...validated.data,
      userId: ctx.userId,
    });
  }
}
