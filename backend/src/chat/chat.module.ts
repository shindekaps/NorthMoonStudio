import { Module } from '@nestjs/common';
import { ChatService } from './chat.service';
import { ChatController } from './chat.controller';
import { ConversationsService } from './conversations.service';
import { AttachmentExtractorService } from './attachment-extractor.service';
import { DocumentsModule } from '../documents/documents.module';
import { MemoryModule } from '../memory/memory.module';
import { ToolsModule } from '../tools/tools.module';
import { PdfGenerationModule } from '../pdf-generation/pdf-generation.module';
import { SkillsModule } from '../skills/skills.module';

/**
 * Feature module handling conversation history, model listing, attachment extraction,
 * and SSE chat streaming.
 */
@Module({
  imports: [DocumentsModule, MemoryModule, ToolsModule, PdfGenerationModule, SkillsModule],
  controllers: [ChatController],
  providers: [ChatService, ConversationsService, AttachmentExtractorService],
  exports: [ChatService, ConversationsService, AttachmentExtractorService],
})
export class ChatModule {}
