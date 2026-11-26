export interface Citation {
  index: number;
  source: string;
  page?: number | string;
  excerpt?: string;
}

export interface ToolCall {
  id: string;
  toolName: string;
  status: "running" | "done" | "failed";
  duration?: string;
  errorMessage?: string;
  args?: Record<string, unknown> | string;
  result?: string;
  requiresApproval?: boolean;
}

export interface FeedbackData {
  rating: 1 | -1;
  comment?: string;
  correctedAnswer?: string;
  approvedForTraining?: boolean;
  containsSensitive?: boolean;
  submittedAt: string;
}

export interface ChatAttachment {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  base64: string;
  previewUrl?: string;
}

export interface Message {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  timestamp: string;
  attachments?: ChatAttachment[];
  citations?: Citation[];
  toolCalls?: ToolCall[];
  feedback?: FeedbackData;
}

export interface Conversation {
  id: string;
  title: string;
  category: string; // e.g. "Today", "Yesterday", "Previous"
  model: string;
  createdAt: string;
  updatedAt: string;
  messages: Message[];
}

export interface DocumentChunk {
  id: string;
  page: number;
  text: string;
}

export interface DocumentItem {
  id: string;
  name: string;
  size: string;
  uploadDate: string;
  status: "indexing" | "indexed" | "failed";
  pages: number;
  chunks: DocumentChunk[];
}

export interface MemoryRule {
  id: string;
  rule: string;
  createdAt: string;
  enabled: boolean;
}

export interface FeedbackLogItem {
  id: string;
  conversationId: string;
  messageId: string;
  createdAt: string;
  model: string;
  systemPrompt?: string;
  userPrompt: string;
  modelAnswer: string;
  rating: 1 | -1;
  correctedAnswer?: string;
  approvedForTraining: boolean;
  containsSensitive: boolean;
}

export interface AppSettings {
  ollamaUrl: string;
  defaultModel: string;
  temperature: number;
  contextLength: number;
  theme: "light" | "dark";
  memoryEnabled: boolean;
  ragEnabled?: boolean;
  systemPrompt: string;
}
