export interface OllamaModel {
  id: string;
  name: string;
  purpose: string;
  size?: number;
  parameterSize?: string;
  quantization?: string;
  family?: string;
  modifiedAt?: string;
  capabilities?: string[];
  isChatModel?: boolean;
  isLoaded: boolean;
}

export const ollamaService = {
  async fetchModels(baseUrl = "/ollama"): Promise<{ models: OllamaModel[]; isConnected: boolean }> {
    try {
      const res = await fetch(`${baseUrl}/api/tags`, {
        method: "GET",
        headers: { "Content-Type": "application/json" },
      });

      if (!res.ok) {
        throw new Error(`Ollama responded with HTTP ${res.status}`);
      }

      const data = await res.json();
      if (Array.isArray(data.models)) {
        const loadedModels: OllamaModel[] = data.models.map((m: any) => {
          const caps: string[] = Array.isArray(m.capabilities) ? m.capabilities : [];
          const name = (m.name || "").toLowerCase();
          const isEmbedOnly = (caps.includes("embedding") && !caps.includes("completion")) || name.includes("embed");
          const isChatModel = !isEmbedOnly;
          const paramSize = m.details?.parameter_size ? ` (${m.details.parameter_size})` : "";

          let purpose = "General chat & reasoning";
          if (isEmbedOnly) {
            purpose = "Text embeddings (RAG vector index)";
          } else if (name.includes("coder") || name.includes("code")) {
            purpose = `Code & software engineering${paramSize}`;
          } else if (caps.includes("vision") || name.includes("vision") || name.includes("gemma")) {
            purpose = `Vision & multimodal${paramSize}`;
          } else if (caps.includes("thinking")) {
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
            modifiedAt: m.modified_at,
            capabilities: caps,
            isChatModel,
            isLoaded: true,
          };
        });
        return { models: loadedModels, isConnected: true };
      }

      return { models: [], isConnected: true };
    } catch {
      return { models: [], isConnected: false };
    }
  },

  async streamChat({
    model,
    messages,
    systemPrompt,
    temperature = 0.7,
    baseUrl = "/ollama",
    signal,
    onChunk,
    onDone,
    onError,
  }: {
    model: string;
    messages: Array<{ role: string; content: string }>;
    systemPrompt?: string;
    temperature?: number;
    baseUrl?: string;
    signal?: AbortSignal;
    onChunk: (delta: string) => void;
    onDone: () => void;
    onError: (err: Error) => void;
  }) {
    const chatPayload = {
      model,
      messages: systemPrompt
        ? [{ role: "system", content: systemPrompt }, ...messages]
        : messages,
      stream: true,
      options: {
        temperature,
      },
    };

    try {
      const response = await fetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(chatPayload),
        signal,
      });

      if (!response.ok || !response.body) {
        throw new Error(`Ollama error: HTTP ${response.status} ${response.statusText}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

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
            // Wait for rest of chunk
          }
        }
      }

      onDone();
    } catch (err: unknown) {
      if ((err as Error)?.name === "AbortError") {
        onDone();
        return;
      }
      onError(err as Error);
    }
  },
};
