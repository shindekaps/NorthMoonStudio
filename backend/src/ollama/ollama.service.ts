import { Injectable, Logger } from '@nestjs/common';

export interface OllamaModelInfo {
  id: string;
  name: string;
  purpose: string;
  size?: number;
  parameterSize?: string;
  quantization?: string;
  family?: string;
  capabilities: string[];
  isChatModel: boolean;
  isLoaded: boolean;
}

/**
 * Client service for the local Ollama runtime (`OLLAMA_URL`, default `http://127.0.0.1:11434`).
 * Handles model tag discovery, embedding generation, streaming chat completions,
 * and Vision OCR for scanned PDFs.
 */
@Injectable()
export class OllamaService {
  private readonly logger = new Logger(OllamaService.name);
  private readonly baseUrl = process.env.OLLAMA_URL || 'http://127.0.0.1:11434';

  /** Queries Ollama `/api/tags` and classifies pulled models into chat vs. embedding roles. */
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
          const isEmbedOnly = (caps.includes('embedding') && !caps.includes('completion')) || name.includes('embed');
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

  /**
   * Streams chat completion tokens from Ollama `/api/chat` and invokes callbacks per NDJSON line.
   * Ollama emits one JSON object per newline; partial lines across TCP chunks are buffered until `\n`.
   */
  async streamChat({
    model,
    messages,
    systemPrompt,
    temperature = 0.7,
    onChunk,
    onDone,
    onError,
  }: {
    model: string;
    messages: Array<{ role: string; content: string; images?: string[] }>;
    systemPrompt?: string;
    temperature?: number;
    onChunk: (delta: string) => void;
    onDone: () => void;
    onError: (err: Error) => void;
  }) {
    // If any message carries images and the chosen model lacks vision, extract text/details
    // using a vision-capable model (e.g. gemma4:e4b) so non-vision models still understand them.
    let preparedMessages = messages;
    const hasImages = messages.some((m) => Array.isArray(m.images) && m.images.length > 0);
    if (hasImages) {
      const { models } = await this.listModels();
      const current = models.find((m) => m.id === model);
      const supportsVision =
        current?.capabilities?.includes('vision') ||
        model.toLowerCase().includes('gemma') ||
        model.toLowerCase().includes('vision') ||
        model.toLowerCase().includes('llava');

      if (!supportsVision) {
        preparedMessages = await Promise.all(
          messages.map(async (m) => {
            if (!m.images || m.images.length === 0) return m;
            const descriptions = await Promise.all(
              m.images.map((img) => this.extractTextFromImage(img)),
            );
            const valid = descriptions.filter(Boolean);
            const extra = valid.length > 0 ? `\n\n[Attached Image Content]:\n${valid.join('\n---\n')}` : '';
            return { role: m.role, content: `${m.content}${extra}` };
          }),
        );
      }
    }

    const chatPayload = {
      model,
      messages: systemPrompt
        ? [{ role: 'system', content: systemPrompt }, ...preparedMessages]
        : preparedMessages,
      stream: true,
      keep_alive: '30m',
      options: { temperature },
    };

    try {
      const response = await fetch(`${this.baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(chatPayload),
      });

      if (!response.ok || !response.body) {
        throw new Error(`Ollama chat error: HTTP ${response.status} ${response.statusText}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            const parsed = JSON.parse(trimmed);
            if (parsed.message?.content) {
              onChunk(parsed.message.content);
            }
            if (parsed.done) {
              onDone();
              return;
            }
          } catch {
            // Wait for rest of JSON chunk
          }
        }
      }

      onDone();
    } catch (err: any) {
      this.logger.error(`Stream chat error: ${err.message}`);
      onError(err);
    }
  }

  /**
   * Runs local Vision OCR on a base64-encoded page image using the first available
   * vision-capable chat model (e.g. `gemma4:e4b`).
   * `think: false` and `temperature: 0` prevent thinking-token latency and number hallucination.
   */
  async extractTextFromImage(base64Image: string): Promise<string> {
    const { models, isConnected } = await this.listModels();
    if (!isConnected) return '';

    const visionModel = models.find(
      (m) =>
        m.isChatModel &&
        (m.capabilities.includes('vision') || m.name.toLowerCase().includes('gemma') || m.name.toLowerCase().includes('vision')),
    );
    if (!visionModel) return '';

    const res = await fetch(`${this.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: visionModel.id,
        stream: false,
        think: false,
        keep_alive: '30m',
        options: { temperature: 0 },
        messages: [
          {
            role: 'user',
            content:
              'Extract all visible text, headers, numbers, dates, totals, and tables from this document image verbatim. Format tables as Markdown tables preserving exact column headers (such as Max, Min, Obt) and row alignment. Never guess or invent numbers.',
            images: [base64Image],
          },
        ],
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      this.logger.warn(`Vision OCR failed (${visionModel.id}): ${res.status} ${errText}`);
      return '';
    }

    const data = await res.json();
    return (data.message?.content || '').trim();
  }
}
