import { Injectable, Logger } from '@nestjs/common';
import { isCpuResidentModel } from './model-roles.config';
import type { OllamaModelInfo } from './ollama.types';

/**
 * Discovers locally pulled Ollama models via `/api/tags` and classifies
 * each model's capabilities (chat/completion vs. embedding-only, vision, coding, thinking).
 */
@Injectable()
export class OllamaModelsService {
  private readonly logger = new Logger(OllamaModelsService.name);
  private readonly baseUrl = process.env.OLLAMA_URL || 'http://127.0.0.1:11434';

  /** Queries Ollama `/api/tags` and `/api/ps` and maps raw entries into `OllamaModelInfo` records. */
  async listModels(): Promise<{ models: OllamaModelInfo[]; isConnected: boolean }> {
    try {
      const [res, psRes] = await Promise.all([
        fetch(`${this.baseUrl}/api/tags`),
        fetch(`${this.baseUrl}/api/ps`).catch(() => null),
      ]);
      if (!res.ok) {
        throw new Error(`Ollama returned status ${res.status}`);
      }
      const data = await res.json();
      const loadedNames = new Set<string>();
      if (psRes?.ok) {
        const psData = await psRes.json().catch(() => null);
        if (Array.isArray(psData?.models)) {
          for (const lm of psData.models) {
            if (lm?.name) loadedNames.add(lm.name);
          }
        }
      }
      if (Array.isArray(data.models)) {
        const models: OllamaModelInfo[] = data.models.map((m: any) => {
          const caps: string[] = Array.isArray(m.capabilities) ? m.capabilities : [];
          const name = (m.name || '').toLowerCase();
          // Exclude pure embedding/reranker models (e.g. bge-m3, nomic-embed-text) from the chat dropdown
          const isEmbedOnly =
            (caps.includes('embedding') && !caps.includes('completion')) ||
            isCpuResidentModel(name);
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
            isLoaded: loadedNames.has(m.name),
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

  /**
   * Unloads any currently loaded Ollama chat/vision models from GPU VRAM except
   * `keepModel` (and tiny embedding models), using `keep_alive: 0`.
   */
  async unloadOtherModels(keepModel?: string): Promise<string[]> {
    try {
      const psRes = await fetch(`${this.baseUrl}/api/ps`, {
        signal: AbortSignal.timeout(5_000),
      });
      if (!psRes.ok) return [];
      const psData = await psRes.json();
      const loaded: Array<{ name?: string }> = Array.isArray(psData?.models) ? psData.models : [];

      const toUnload = loaded
        .map((m) => m.name || '')
        .filter(
          (name) =>
            Boolean(name) &&
            name !== keepModel &&
            !isCpuResidentModel(name),
        );

      if (toUnload.length === 0) return [];

      await Promise.all(
        toUnload.map(async (modelName) => {
          try {
            await fetch(`${this.baseUrl}/api/generate`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ model: modelName, keep_alive: 0 }),
              signal: AbortSignal.timeout(5_000),
            });
            this.logger.log(`Unloaded previous model '${modelName}' from GPU VRAM`);
          } catch (err: any) {
            this.logger.warn(`Failed to unload model '${modelName}': ${err.message}`);
          }
        }),
      );

      return toUnload;
    } catch {
      return [];
    }
  }
}
