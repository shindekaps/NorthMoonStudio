/**
 * Citation reference linking an assistant claim to an indexed document chunk.
 */
export interface Citation {
  index: number;
  source: string;
  page?: number | string;
  excerpt?: string;
  distance?: number;
  accuracy?: number;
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
  accuracy?: number;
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
 * Generated artifact attachment emitted by skills/pipelines (HTML, PDF, DOCX, PPTX, image).
 */
export interface GeneratedAttachment {
  id: string;
  kind: "html" | "pdf" | "docx" | "pptx" | "image";
  name: string;
  mime: string;
  size: number;
  status: "generating" | "ready" | "failed";
  version?: number;
  changeSummary?: string;
  progress?: { done: number; total: number };
  url?: string;
  previewUrl?: string;
  codeUrl?: string;
}

export interface ArtifactVersionInfo {
  id: string;
  artifactId: string;
  version: number;
  parentVersion?: number;
  changeSummary?: string;
  createdAt: string;
  isCurrent: boolean;
}

export function isGeneratedAttachment(
  att: ChatAttachment | GeneratedAttachment,
): att is GeneratedAttachment {
  return "kind" in att && "status" in att;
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
  attachments?: Array<ChatAttachment | GeneratedAttachment>;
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
