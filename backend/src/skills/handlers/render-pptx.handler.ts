import { Injectable } from '@nestjs/common';
import PptxGenJS from 'pptxgenjs';
import { z } from 'zod';
import type { Skill } from '../skills.types';
import { OutputFilesService } from './output-files.service';
import type {
  HandlerContext,
  HandlerResult,
  SkillOutputHandler,
} from './output-handler.types';
import { OutputValidationError } from './output-validator';

const PresentationSchema = z.object({
  title: z.string().min(1),
  slides: z
    .array(
      z.object({
        layout: z.string().optional(),
        title: z.string().min(1),
        bullets: z.array(z.string()).optional().default([]),
        notes: z.string().optional(),
      }),
    )
    .min(1),
});

@Injectable()
export class RenderPptxHandler implements SkillOutputHandler {
  readonly name = 'render_pptx' as const;

  constructor(private readonly filesService: OutputFilesService) {}

  async handle(
    content: string,
    _skill: Skill,
    ctx: HandlerContext,
  ): Promise<HandlerResult> {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(content);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new OutputValidationError(`Invalid PPTX JSON: ${msg}`);
    }

    const validated = PresentationSchema.safeParse(parsedJson);
    if (!validated.success) {
      throw new OutputValidationError(
        `Invalid presentation schema: ${validated.error.issues.map((i) => i.message).join('; ')}`,
      );
    }

    const deck = new PptxGenJS();
    deck.layout = 'LAYOUT_16x9';

    // Title slide
    const titleSlide = deck.addSlide();
    titleSlide.addText(validated.data.title, {
      x: 0.8,
      y: 2.2,
      w: 8.4,
      h: 1.5,
      fontSize: 32,
      bold: true,
      align: 'center',
    });

    for (const s of validated.data.slides) {
      const slide = deck.addSlide();
      slide.addText(s.title, {
        x: 0.6,
        y: 0.4,
        w: 8.8,
        h: 0.8,
        fontSize: 24,
        bold: true,
      });

      if (s.bullets.length > 0) {
        slide.addText(
          s.bullets.map((b) => ({ text: b, options: { bullet: true } })),
          {
            x: 0.8,
            y: 1.4,
            w: 8.4,
            h: 3.6,
            fontSize: 16,
            valign: 'top',
          },
        );
      }

      if (s.notes) {
        slide.addNotes(s.notes);
      }
    }

    const output = (await deck.write({ outputType: 'nodebuffer' })) as Buffer;
    const stored = this.filesService.saveFile(
      output,
      'pptx',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      ctx.userId,
    );

    return {
      type: 'file',
      url: `/api/files/${stored.id}`,
      mime: stored.mime,
      fileName: stored.fileName,
      sizeBytes: stored.sizeBytes ?? output.length,
    };
  }
}
