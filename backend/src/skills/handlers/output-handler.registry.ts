import { Injectable } from '@nestjs/common';
import type { Skill, SkillPostAction } from '../skills.types';
import { wrapHtmlFragmentIfNeeded } from '../output-routing';
import { ComfyUiStubHandler } from './comfyui-stub.handler';
import { NoneOutputHandler } from './none.handler';
import { OutputFilesService } from './output-files.service';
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
    private readonly filesService?: OutputFilesService,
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

  /** Saves a standalone HTML artifact (wrapping fragments if needed) and returns a file HandlerResult. */
  saveHtmlArtifact(html: string, title = 'UI Prototype', userId?: string): HandlerResult {
    if (!this.filesService) {
      throw new Error('OutputFilesService is not available to save HTML artifacts');
    }
    const fullHtml = wrapHtmlFragmentIfNeeded(html, title);
    const buffer = Buffer.from(fullHtml, 'utf8');
    const stored = this.filesService.saveFile(
      buffer,
      'html',
      'text/html; charset=utf-8',
      userId,
    );
    return {
      type: 'file',
      url: `/api/files/${stored.id}`,
      mime: stored.mime,
      fileName: stored.fileName,
      sizeBytes: stored.sizeBytes ?? buffer.length,
    };
  }

  /**
   * Validates/normalizes raw output and runs the appropriate handler.
   * Respects `ctx.documentIntent` and `skill.output` routing when supplied.
   */
  async execute(
    rawContent: string,
    skill: Skill,
    ctx: HandlerContext = {},
  ): Promise<HandlerResult> {
    const normalized = validateAndNormalizeOutput(rawContent, skill);
    const action = this.resolveEffectivePostAction(skill, ctx);

    if (
      action === 'none' &&
      skill.output?.default === 'html_file' &&
      this.filesService
    ) {
      return this.saveHtmlArtifact(normalized, ctx.title || skill.name, ctx.userId);
    }

    const handler = this.get(action);
    return handler.handle(normalized, skill, ctx);
  }

  private resolveEffectivePostAction(
    skill: Skill,
    ctx: HandlerContext,
  ): SkillPostAction {
    if (ctx.overridePostAction) {
      return ctx.overridePostAction;
    }
    if (skill.post_action === 'send_to_comfyui') {
      return 'send_to_comfyui';
    }
    if (ctx.documentIntent === 'no') {
      return 'none';
    }
    if (ctx.documentIntent === 'yes') {
      return skill.output?.on_document_request &&
        skill.output.on_document_request !== 'none'
        ? skill.output.on_document_request
        : skill.post_action;
    }
    return skill.post_action;
  }
}
