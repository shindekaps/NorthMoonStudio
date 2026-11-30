import { Module, Global } from '@nestjs/common';
import { OllamaService } from './ollama.service';
import { OllamaModelsService } from './ollama-models.service';
import { OllamaEmbeddingsService } from './ollama-embeddings.service';
import { OllamaVisionService } from './ollama-vision.service';
import { OllamaChatService } from './ollama-chat.service';
import { GpuSchedulerService } from './gpu-scheduler.service';

/**
 * Global module exposing `OllamaService`, `GpuSchedulerService`, and its focused
 * sub-services for model discovery, embeddings, chat streaming, and local Vision OCR.
 */
@Global()
@Module({
  providers: [
    OllamaModelsService,
    GpuSchedulerService,
    OllamaEmbeddingsService,
    OllamaVisionService,
    OllamaChatService,
    OllamaService,
  ],
  exports: [
    OllamaService,
    OllamaModelsService,
    GpuSchedulerService,
    OllamaEmbeddingsService,
    OllamaVisionService,
    OllamaChatService,
  ],
})
export class OllamaModule {}
