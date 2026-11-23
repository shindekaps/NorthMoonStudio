import { Injectable, Logger } from '@nestjs/common';

export interface OllamaModelInfo {
  id: string;
  name: string;
  purpose: string;
  size?: number;
  isLoaded: boolean;
}

@Injectable()
export class OllamaService {
  private readonly logger = new Logger(OllamaService.name);
  private readonly baseUrl = process.env.OLLAMA_URL || 'http://127.0.0.1:11434';

  async listModels(): Promise<{ models: OllamaModelInfo[]; isConnected: boolean }> {
    try {
      const res = await fetch(`${this.baseUrl}/api/tags`);
      if (!res.ok) {
        throw new Error(`Ollama returned status ${res.status}`);
      }
      const data = await res.json();
      if (Array.isArray(data.models)) {
        const models: OllamaModelInfo[] = data.models.map((m: any) => ({
          id: m.name,
          name: m.name,
          purpose: m.name.includes('embed')
            ? 'Text embeddings model'
            : m.name.includes('coder')
            ? 'Coding specialist'
            : m.name.includes('gemma')
            ? 'Multimodal & vision'
            : 'General chat & reasoning',
          size: m.size,
          isLoaded: true,
        }));
        return { models, isConnected: true };
      }
      return { models: [], isConnected: true };
    } catch (err: any) {
      this.logger.error(`Ollama connection error: ${err.message}`);
      return { models: [], isConnected: false };
    }
  }

  async generateEmbedding(text: string, model = 'nomic-embed-text'): Promise<number[]> {
    const res = await fetch(`${this.baseUrl}/api/embeddings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, prompt: text }),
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
    messages: Array<{ role: string; content: string }>;
    systemPrompt?: string;
    temperature?: number;
    onChunk: (delta: string) => void;
    onDone: () => void;
    onError: (err: Error) => void;
  }) {
    const chatPayload = {
      model,
      messages: systemPrompt
        ? [{ role: 'system', content: systemPrompt }, ...messages]
        : messages,
      stream: true,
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
}
