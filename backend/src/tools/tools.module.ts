import { Module } from '@nestjs/common';
import { ToolsService } from './tools.service';
import { ToolsController } from './tools.controller';
import { DocumentsModule } from '../documents/documents.module';

/**
 * Feature module providing local tool execution (calculator, document search, file writes).
 */
@Module({
  imports: [DocumentsModule],
  controllers: [ToolsController],
  providers: [ToolsService],
  exports: [ToolsService],
})
export class ToolsModule {}
