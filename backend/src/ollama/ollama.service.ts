import { Injectable } from '@nestjs/common';
import { OllamaModelsService } from './ollama-models.service';
import { OllamaEmbeddingsService } from './ollama-embeddings.service';
import { OllamaVisionService } from './ollama-vision.service';
import { OllamaChatService } from './ollama-chat.service';
import type { GpuPriority } from './gpu-scheduler.service';
import type { OllamaChatMessage, OllamaModelInfo, StreamChatParams } from './ollama.types';

export type { OllamaModelInfo, OllamaChatMessage, StreamChatParams } from './ollama.types';

/**
 * Facade service for the local Ollama runtime (`OLLAMA_URL`, default `http://127.0.0.1:11434`).
 * Delegates to focused sub-services for model discovery, embeddings, vision OCR, and chat streaming.
 */
@Injectable()
export class OllamaService {
  constructor(
    private readonly modelsService: OllamaModelsService,
    private readonly embeddingsService: OllamaEmbeddingsService,
    private readonly visionService: OllamaVisionService,
    private readonly chatService: OllamaChatService,
  ) {}

  /** Queries Ollama `/api/tags` and classifies pulled models into chat vs. embedding roles. */
  listModels(): Promise<{ models: OllamaModelInfo[]; isConnected: boolean }> {
    return this.modelsService.listModels();
  }

  /** Generates a 768-dimensional float embedding vector for RAG indexing or search. */
  generateEmbedding(text: string, model = 'nomic-embed-text'): Promise<number[]> {
    return this.embeddingsService.generateEmbedding(text, model);
  }

  /** Streams chat completion tokens from Ollama `/api/chat`. */
  streamChat(params: StreamChatParams) {
    return this.chatService.streamChat(params);
  }

  /** Extracts text/tables from a base64 image via a vision-capable Ollama model. */
  extractTextFromImage(base64Image: string): Promise<string> {
    return this.visionService.extractTextFromImage(base64Image);
  }

  /** Unloads any loaded non-embedding Ollama models from GPU VRAM except `keepModel`. */
  unloadOtherModels(keepModel?: string): Promise<string[]> {
    return this.modelsService.unloadOtherModels(keepModel);
  }

  /** Runs a non-streaming completion through the GPU priority scheduler (or CPU if `numGpu: 0`). */
  complete(params: {
    model: string;
    messages: OllamaChatMessage[];
    temperature?: number;
    numPredict?: number;
    numCtx?: number;
    format?: 'json';
    priority?: GpuPriority;
    label?: string;
    timeoutMs?: number;
    numGpu?: number;
  }): Promise<string> {
    return this.chatService.complete(params);
  }
}
