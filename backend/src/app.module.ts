import { Module } from '@nestjs/common';
import { DatabaseModule } from './database/database.module';
import { OllamaModule } from './ollama/ollama.module';
import { DocumentsModule } from './documents/documents.module';
import { MemoryModule } from './memory/memory.module';
import { FeedbackModule } from './feedback/feedback.module';
import { ToolsModule } from './tools/tools.module';
import { ChatModule } from './chat/chat.module';

@Module({
  imports: [
    DatabaseModule,
    OllamaModule,
    DocumentsModule,
    MemoryModule,
    FeedbackModule,
    ToolsModule,
    ChatModule,
  ],
})
export class AppModule {}
