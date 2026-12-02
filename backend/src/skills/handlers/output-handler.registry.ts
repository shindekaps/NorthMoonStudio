import { Injectable } from '@nestjs/common';
import type { Skill, SkillPostAction } from '../skills.types';
import { ComfyUiStubHandler } from './comfyui-stub.handler';
import { NoneOutputHandler } from './none.handler';
import type {
  HandlerContext,
  HandlerResult,
  SkillOutputHandler,
} from './output-handler.types';
import { validateAndNormalizeOutput } from './output-validator';
import { RenderDocxHandler } from './render-docx.handler';
import { RenderPdfHandler } from './render-pdf.handler';
import { RenderPptxHandler } from './render-pptx.handler';

@Injectable()
export class OutputHandlerRegistry {
  private readonly handlers = new Map<SkillPostAction, SkillOutputHandler>();

  constructor(
    noneHandler: NoneOutputHandler,
    renderPdfHandler: RenderPdfHandler,
    renderDocxHandler: RenderDocxHandler,
    renderPptxHandler: RenderPptxHandler,
    comfyUiHandler: ComfyUiStubHandler,
  ) {
    this.register(noneHandler);
    this.register(renderPdfHandler);
    this.register(renderDocxHandler);
    this.register(renderPptxHandler);
    this.register(comfyUiHandler);
  }

  register(handler: SkillOutputHandler): void {
    this.handlers.set(handler.name, handler);
  }

  get(postAction: SkillPostAction): SkillOutputHandler {
    const handler = this.handlers.get(postAction);
    if (!handler) {
      throw new Error(`No output handler registered for "${postAction}"`);
    }
    return handler;
  }

  async execute(
    rawContent: string,
    skill: Skill,
    ctx: HandlerContext = {},
  ): Promise<HandlerResult> {
    const normalized = validateAndNormalizeOutput(rawContent, skill);
    const handler = this.get(skill.post_action);
    return handler.handle(normalized, skill, ctx);
  }
}
