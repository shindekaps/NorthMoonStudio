/**
 * Citation reference linking an assistant claim to an indexed document chunk.
 */
export interface Citation {
  index: number;
  source: string;
  page?: number | string;
  excerpt?: string;
}

/**
 * Formatted source item displayed in the collapsible SourcesPanel.
 */
export interface SourceItem {
  id: string;
  index: number;
  fileName: string;
  page: number;
  highlightedSnippet: string;
}

/**
 * Execution state and payload of a local assistant tool call.
 */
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

/**
 * User feedback metadata attached to an assistant message.
 */
export interface FeedbackData {
  rating: 1 | -1;
  comment?: string;
  correctedAnswer?: string;
  approvedForTraining?: boolean;
  containsSensitive?: boolean;
  submittedAt: string;
}

/**
 * File or image attachment sent alongside a chat prompt.
 */
export interface ChatAttachment {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  base64: string;
  previewUrl?: string;
}

/**
 * Single message within a conversation thread.
 */
export interface Message {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  statusText?: string;
  timestamp: string;
  attachments?: ChatAttachment[];
  citations?: Citation[];
  toolCalls?: ToolCall[];
  feedback?: FeedbackData;
}

/**
 * Persistent chat thread containing metadata and ordered messages.
 */
export interface Conversation {
  id: string;
  title: string;
  category: string; // e.g. "Today", "Yesterday", "Previous"
  model: string;
  createdAt: string;
  updatedAt: string;
  messages: Message[];
}
