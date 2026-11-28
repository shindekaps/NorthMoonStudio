import { Module } from '@nestjs/common';
import { ToolsService } from './tools.service';
import { ToolsController } from './tools.controller';
import { DocumentsModule } from '../documents/documents.module';
import { ImageGenerationModule } from '../image-generation/image-generation.module';

/**
 * Feature module providing local tool execution (calculator, document search, file writes, image generation).
 */
@Module({
  imports: [DocumentsModule, ImageGenerationModule],
  controllers: [ToolsController],
  providers: [ToolsService],
  exports: [ToolsService],
})
export class ToolsModule {}
