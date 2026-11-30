import { Injectable } from '@nestjs/common';
import { MODEL_ROLES } from './model-roles.config';

/**
 * Generates dense vector embeddings from local Ollama embedding models
 * (default `bge-m3`, 1024 dimensions) forced onto CPU (`num_gpu: 0`) so
 * always-on embeddings never evict the active GPU chat/coder/vision model.
 */
@Injectable()
export class OllamaEmbeddingsService {
  private readonly baseUrl = process.env.OLLAMA_URL || 'http://127.0.0.1:11434';

  /**
   * Generates a float embedding vector on CPU (`num_gpu: 0`) for RAG indexing or search.
   * Uses `keep_alive: '30m'` so the embedding model stays hot in 32 GB system RAM.
   */
  async generateEmbedding(text: string, model = MODEL_ROLES.embed): Promise<number[]> {
    const res = await fetch(`${this.baseUrl}/api/embeddings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        prompt: text,
        keep_alive: '30m',
        options: { num_gpu: 0 },
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Failed to generate embeddings from Ollama (${model}): ${res.status} ${errText}`);
    }

    const data = await res.json();
    if (!data.embedding || !Array.isArray(data.embedding)) {
      throw new Error(`Invalid embedding vector returned from Ollama for model ${model}`);
    }

    return data.embedding;
  }
}
