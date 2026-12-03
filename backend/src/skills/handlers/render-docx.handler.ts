import { Injectable } from '@nestjs/common';
import HTMLtoDOCX from 'html-to-docx';
import { marked } from 'marked';
import type { Skill } from '../skills.types';
import { OutputFilesService } from './output-files.service';
import type {
  HandlerContext,
  HandlerResult,
  SkillOutputHandler,
} from './output-handler.types';

@Injectable()
export class RenderDocxHandler implements SkillOutputHandler {
  readonly name = 'render_docx' as const;

  constructor(private readonly filesService: OutputFilesService) {}

  async handle(
    content: string,
    skill: Skill,
    ctx: HandlerContext,
  ): Promise<HandlerResult> {
    let html = content;
    if (skill.output_type !== 'html') {
      html = await marked.parse(content, { gfm: true, breaks: false });
    }

    const buffer = await HTMLtoDOCX(html, null, {
      table: { row: { cantSplit: true } },
      footer: true,
      pageNumber: true,
    });

    const nodeBuffer = Buffer.isBuffer(buffer)
      ? buffer
      : buffer instanceof Blob
        ? Buffer.from(await buffer.arrayBuffer())
        : Buffer.from(buffer as ArrayBuffer);

    const stored = this.filesService.saveFile(
      nodeBuffer,
      'docx',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      ctx.userId,
    );

    return {
      type: 'file',
      url: `/api/files/${stored.id}`,
      mime: stored.mime,
      fileName: stored.fileName,
      sizeBytes: stored.sizeBytes ?? nodeBuffer.length,
    };
  }
}
