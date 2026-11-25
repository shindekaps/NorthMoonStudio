import { Module, Global } from '@nestjs/common';
import { OllamaService } from './ollama.service';

/**
 * Global module exposing `OllamaService` for model discovery,
 * embeddings, chat streaming, and local Vision OCR.
 */
@Global()
@Module({
  providers: [OllamaService],
  exports: [OllamaService],
})
export class OllamaModule {}
