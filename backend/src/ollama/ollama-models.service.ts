import { Injectable, Logger } from '@nestjs/common';
import type { OllamaModelInfo } from './ollama.types';

/**
 * Discovers locally pulled Ollama models via `/api/tags` and classifies
 * each model's capabilities (chat/completion vs. embedding-only, vision, coding, thinking).
 */
@Injectable()
export class OllamaModelsService {
  private readonly logger = new Logger(OllamaModelsService.name);
  private readonly baseUrl = process.env.OLLAMA_URL || 'http://127.0.0.1:11434';

  /** Queries Ollama `/api/tags` and maps raw entries into `OllamaModelInfo` records. */
  async listModels(): Promise<{ models: OllamaModelInfo[]; isConnected: boolean }> {
    try {
      const res = await fetch(`${this.baseUrl}/api/tags`);
      if (!res.ok) {
        throw new Error(`Ollama returned status ${res.status}`);
      }
      const data = await res.json();
      if (Array.isArray(data.models)) {
        const models: OllamaModelInfo[] = data.models.map((m: any) => {
          const caps: string[] = Array.isArray(m.capabilities) ? m.capabilities : [];
          const name = (m.name || '').toLowerCase();
          // Exclude pure embedding models (e.g. nomic-embed-text) from the chat model dropdown
          const isEmbedOnly =
            (caps.includes('embedding') && !caps.includes('completion')) || name.includes('embed');
          const isChatModel = !isEmbedOnly;
          const paramSize = m.details?.parameter_size ? ` (${m.details.parameter_size})` : '';

          // Infer a human-readable capability label from Ollama's metadata and model name
          let purpose = 'General chat & reasoning';
          if (isEmbedOnly) {
            purpose = 'Text embeddings (RAG vector index)';
          } else if (name.includes('coder') || name.includes('code')) {
            purpose = `Code & software engineering${paramSize}`;
          } else if (caps.includes('vision') || name.includes('vision') || name.includes('gemma')) {
            purpose = `Vision & multimodal${paramSize}`;
          } else if (caps.includes('thinking')) {
            purpose = `Reasoning & thinking${paramSize}`;
          } else if (m.details?.parameter_size) {
            purpose = `General assistant${paramSize}`;
          }

          return {
            id: m.name,
            name: m.name,
            purpose,
            size: m.size,
            parameterSize: m.details?.parameter_size,
            quantization: m.details?.quantization_level,
            family: m.details?.family,
            capabilities: caps,
            isChatModel,
            isLoaded: true,
          };
        });
        return { models, isConnected: true };
      }
      return { models: [], isConnected: true };
    } catch (err: any) {
      this.logger.error(`Ollama connection error: ${err.message}`);
      return { models: [], isConnected: false };
    }
  }
}
