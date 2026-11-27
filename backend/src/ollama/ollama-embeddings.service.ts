import { Injectable } from '@nestjs/common';

/**
 * Generates dense vector embeddings from local Ollama embedding models
 * (default `nomic-embed-text`, 768 dimensions) for LanceDB indexing and search.
 */
@Injectable()
export class OllamaEmbeddingsService {
  private readonly baseUrl = process.env.OLLAMA_URL || 'http://127.0.0.1:11434';

  /**
   * Generates a 768-dimensional float embedding vector for RAG indexing or search.
   * Uses `keep_alive: '30m'` so the embedding model stays hot in VRAM between queries.
   */
  async generateEmbedding(text: string, model = 'nomic-embed-text'): Promise<number[]> {
    const res = await fetch(`${this.baseUrl}/api/embeddings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, prompt: text, keep_alive: '30m' }),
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
