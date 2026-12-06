import { Module } from '@nestjs/common';
import { ToolsService } from './tools.service';
import { ToolsController } from './tools.controller';
import { ImageGenerationService } from './image-generation.service';
import { DocumentsModule } from '../documents/documents.module';
import { PdfGenerationModule } from '../pdf-generation/pdf-generation.module';

/**
 * Feature module providing local tool execution (calculator, document search, file writes,
 * PDF generation, coder delegation, and FLUX.1 schnell image generation).
 */
@Module({
  imports: [DocumentsModule, PdfGenerationModule],
  controllers: [ToolsController],
  providers: [ToolsService, ImageGenerationService],
  exports: [ToolsService, ImageGenerationService],
})
export class ToolsModule {}
