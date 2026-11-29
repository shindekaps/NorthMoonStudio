import { Module } from '@nestjs/common';
import { PdfGenerationController } from './pdf-generation.controller';
import { PdfGenerationService } from './pdf-generation.service';

/**
 * Feature module providing Markdown/HTML-to-PDF compilation via `marked` and `puppeteer`.
 */
@Module({
  controllers: [PdfGenerationController],
  providers: [PdfGenerationService],
  exports: [PdfGenerationService],
})
export class PdfGenerationModule {}
