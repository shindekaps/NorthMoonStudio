import { Module } from '@nestjs/common';
import { ToolsService } from './tools.service';
import { ToolsController } from './tools.controller';
import { DocumentsModule } from '../documents/documents.module';
import { PdfGenerationModule } from '../pdf-generation/pdf-generation.module';

/**
 * Feature module providing local tool execution (calculator, document search, file writes, PDF generation).
 */
@Module({
  imports: [DocumentsModule, PdfGenerationModule],
  controllers: [ToolsController],
  providers: [ToolsService],
  exports: [ToolsService],
})
export class ToolsModule {}
