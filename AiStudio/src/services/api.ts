import type {
  Conversation,
  DocumentItem,
  MemoryRule,
  FeedbackLogItem,
  Citation,
  ToolCall,
  ChatAttachment,
  GeneratedAttachment,
} from "../types";
import type { OllamaModel } from "./ollama";

const API_BASE = "/api";

export const apiService = {
  async isBackendAvailable(): Promise<boolean> {
    try {
      const res = await fetch(`${API_BASE}/models`, { method: "GET" });
      return res.ok;
    } catch {
      return false;
    }
  },

  async getModels(): Promise<{ models: OllamaModel[]; isConnected: boolean }> {
    try {
      const res = await fetch(`${API_BASE}/models`);
      if (!res.ok) throw new Error("Failed to fetch models from backend");
      return res.json();
    } catch {
      return { models: [], isConnected: false };
    }
  },

  // Conversations
  async getConversations(): Promise<Conversation[]> {
    const res = await fetch(`${API_BASE}/conversations`);
    if (!res.ok) throw new Error("Failed to fetch conversations");
    return res.json();
  },

  async createConversation(data: { id?: string; title?: string; model?: string; category?: string }): Promise<Conversation> {
    const res = await fetch(`${API_BASE}/conversations`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    if (!res.ok) throw new Error("Failed to create conversation");
    return res.json();
  },

  async getArtifactVersions(artifactId: string): Promise<{
    artifactId: string;
    currentVersion: number;
    versions: Array<{
      id: string;
      artifactId: string;
      version: number;
      parentVersion?: number;
      changeSummary?: string;
      createdAt: string;
      isCurrent: boolean;
    }>;
  }> {
    const res = await fetch(`${API_BASE}/artifacts/${encodeURIComponent(artifactId)}/versions`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  },

  async restoreArtifactVersion(artifactId: string, version: number): Promise<{
    artifact: { id: string; name: string; size: number; currentVersion: number };
  }> {
    const res = await fetch(
      `${API_BASE}/artifacts/${encodeURIComponent(artifactId)}/restore/${version}`,
      { method: "POST" },
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  },

  async deleteConversation(id: string): Promise<void> {
    const res = await fetch(`${API_BASE}/conversations/${id}`, { method: "DELETE" });
    if (!res.ok) throw new Error("Failed to delete conversation");
  },

  async updateConversation(id: string, updates: { title?: string; model?: string; category?: string }): Promise<void> {
    const res = await fetch(`${API_BASE}/conversations/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(updates),
    });
    if (!res.ok) throw new Error("Failed to update conversation");
  },

  /**
   * Streams chat responses from the NestJS backend (`POST /api/chat/stream`) via Server-Sent Events (SSE).
   *
   * Uses `fetch()` + `ReadableStream` instead of native `EventSource` because `EventSource`
   * only supports `GET` requests, whereas we send JSON payloads (prompt, `ragEnabled`, base64 `attachments`).
   *
   * Server emits `\n\n`-delimited `data: <JSON>` frames with `event.type`:
   * - `tool_call`: inline tool execution result (e.g. calculator)
   * - `citations`: matched LanceDB RAG chunks for the Sources panel
   * - `chunk`: incremental assistant text token (`event.delta`)
   * - `done` / `error`: stream completion or failure
   *
   * Pass an `AbortSignal` (`signal`) to cancel generation mid-stream; `AbortError` resolves cleanly via `onDone()`.
   */
  async streamChat({
    conversationId,
    message,
    model,
    temperature,
    systemPrompt,
    ragEnabled = true,
    imageGeneration = false,
    activeArtifactId,
    selectedDocumentIds,
    attachments,
    signal,
    onChunk,
    onStatus,
    onCitations,
    onToolCall,
    onAttachment,
    onDocumentsUpdated,
    onDone,
    onError,
  }: {
    conversationId: string;
    message: string;
    model?: string;
    temperature?: number;
    systemPrompt?: string;
    ragEnabled?: boolean;
    imageGeneration?: boolean;
    activeArtifactId?: string;
    selectedDocumentIds?: string[];
    attachments?: ChatAttachment[];
    signal?: AbortSignal;
    onChunk: (delta: string) => void;
    onStatus?: (message: string) => void;
    onCitations?: (citations: Citation[]) => void;
    onToolCall?: (tool: ToolCall) => void;
    onAttachment?: (attachment: GeneratedAttachment) => void;
    onDocumentsUpdated?: (documents: DocumentItem[]) => void;
    onDone: () => void;
    onError: (err: Error) => void;
  }) {
    try {
      const payloadAttachments = attachments?.map(({ name, mimeType, size, base64 }) => ({
        name,
        mimeType,
        size,
        base64,
      }));

      const response = await fetch(`${API_BASE}/chat/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId,
          message,
          model,
          temperature,
          systemPrompt,
          ragEnabled,
          ...(imageGeneration ? { imageGeneration: true } : {}),
          ...(activeArtifactId ? { activeArtifactId } : {}),
          ...(selectedDocumentIds && selectedDocumentIds.length > 0
            ? { selectedDocumentIds }
            : {}),
          ...(payloadAttachments && payloadAttachments.length > 0
            ? { attachments: payloadAttachments }
            : {}),
        }),
        signal,
      });

      if (!response.ok || !response.body) {
        throw new Error(`Chat stream error: ${response.statusText}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      // Accumulates partial TCP chunks until a full `\n\n` SSE event boundary arrives
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n\n");
        // Keep any incomplete trailing frame in the buffer for the next read
        buffer = lines.pop() || "";

        for (const line of lines) {
          const trimmed = line.replace(/^data:\s*/, "").trim();
          if (!trimmed) continue;

          try {
            const event = JSON.parse(trimmed);
            if (event.type === "chunk" && event.delta) {
              onChunk(event.delta);
            } else if (event.type === "status" && event.message) {
              onStatus?.(event.message);
            } else if (event.type === "citations" && event.citations) {
              onCitations?.(event.citations);
            } else if (event.type === "tool_call" && event.tool) {
              onToolCall?.(event.tool);
            } else if (event.type === "attachment" && event.attachment) {
              onAttachment?.(event.attachment);
            } else if (event.type === "documents_updated" && Array.isArray(event.documents)) {
              onDocumentsUpdated?.(event.documents);
            } else if (event.type === "done") {
              onDone();
              return;
            } else if (event.type === "error") {
              onError(new Error(event.error));
              return;
            }
          } catch {
            // Partial JSON
          }
        }
      }

      onDone();
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") {
        onDone();
        return;
      }
      onError(err instanceof Error ? err : new Error(String(err)));
    }
  },

  // Documents
  async getDocuments(): Promise<DocumentItem[]> {
    const res = await fetch(`${API_BASE}/documents`);
    if (!res.ok) throw new Error("Failed to fetch documents");
    return res.json();
  },

  async uploadDocument(file: File): Promise<DocumentItem> {
    const formData = new FormData();
    formData.append("file", file);

    const res = await fetch(`${API_BASE}/documents/upload`, {
      method: "POST",
      body: formData,
    });
    if (!res.ok) {
      let msg = "Failed to upload document";
      try {
        const errBody = await res.json();
        if (errBody?.message) msg = Array.isArray(errBody.message) ? errBody.message.join(", ") : errBody.message;
      } catch {
        // fallback to default message
      }
      throw new Error(msg);
    }
    return res.json();
  },

  async addTextDocument(title: string, content: string): Promise<DocumentItem> {
    const res = await fetch(`${API_BASE}/documents/text`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, content }),
    });
    if (!res.ok) throw new Error("Failed to index text document");
    return res.json();
  },

  async getRagStats(): Promise<{
    totalDocuments: number;
    totalChunks: number;
    embeddingModel: string;
    embeddingDimension: number;
    vectorStore: string;
    storagePath: string;
    activeGrounding: boolean;
  }> {
    const res = await fetch(`${API_BASE}/documents/stats`);
    if (!res.ok) throw new Error("Failed to fetch RAG stats");
    return res.json();
  },

  async searchRag(query: string): Promise<Citation[]> {
    const res = await fetch(`${API_BASE}/documents/search`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query }),
    });
    if (!res.ok) throw new Error("Failed to search RAG index");
    return res.json();
  },

  async deleteDocument(id: string): Promise<void> {
    const res = await fetch(`${API_BASE}/documents/${id}`, { method: "DELETE" });
    if (!res.ok) throw new Error("Failed to delete document");
  },

  // Memory
  async getMemoryRules(): Promise<MemoryRule[]> {
    const res = await fetch(`${API_BASE}/memory`);
    if (!res.ok) throw new Error("Failed to fetch memory rules");
    return res.json();
  },

  async createMemoryRule(rule: string): Promise<MemoryRule> {
    const res = await fetch(`${API_BASE}/memory`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rule }),
    });
    if (!res.ok) throw new Error("Failed to create memory rule");
    return res.json();
  },

  async toggleMemoryRule(id: string): Promise<{ id: string; enabled: boolean }> {
    const res = await fetch(`${API_BASE}/memory/${id}/toggle`, { method: "PATCH" });
    if (!res.ok) throw new Error("Failed to toggle memory rule");
    return res.json();
  },

  async deleteMemoryRule(id: string): Promise<void> {
    const res = await fetch(`${API_BASE}/memory/${id}`, { method: "DELETE" });
    if (!res.ok) throw new Error("Failed to delete memory rule");
  },

  // Feedback
  async getFeedbackLogs(): Promise<FeedbackLogItem[]> {
    const res = await fetch(`${API_BASE}/feedback`);
    if (!res.ok) throw new Error("Failed to fetch feedback");
    return res.json();
  },

  async createFeedback(data: Record<string, unknown>): Promise<FeedbackLogItem> {
    const res = await fetch(`${API_BASE}/feedback`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    if (!res.ok) throw new Error("Failed to submit feedback");
    return res.json();
  },

  async toggleFeedbackApproved(id: string | number): Promise<void> {
    await fetch(`${API_BASE}/feedback/${id}/approve`, { method: "PATCH" });
  },

  async toggleFeedbackSensitive(id: string | number): Promise<void> {
    await fetch(`${API_BASE}/feedback/${id}/sensitive`, { method: "PATCH" });
  },

  // PDF Generation
  async generatePdf(data: {
    title?: string;
    content: string;
    format?: "markdown" | "html";
    pageSize?: "A4" | "Letter";
  }): Promise<{ id: string; filename: string; pdfUrl: string; title: string; sizeBytes: number }> {
    const res = await fetch(`${API_BASE}/pdf/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    if (!res.ok) throw new Error("Failed to generate PDF");
    return res.json();
  },
};
