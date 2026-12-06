/**
 * Incoming base64 attachment sent from the chat composer.
 */
export interface ChatAttachmentDto {
  name: string;
  mimeType: string;
  size: number;
  base64: string;
}

/**
 * Lightweight attachment metadata persisted in SQLite for UI rendering.
 */
export interface StoredAttachmentMeta {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  previewUrl?: string;
  documentId?: string;
  fileUrl?: string;
}

/**
 * Generated artifact attachment shape (HTML, PDF, DOCX, PPTX, image) per Section 13.4.
 */
export interface GeneratedAttachmentDto {
  id: string;
  kind: 'html' | 'pdf' | 'docx' | 'pptx' | 'image';
  name: string;
  mime: string;
  size: number;
  status: 'generating' | 'ready' | 'failed';
  version?: number;
  changeSummary?: string;
  progress?: { done: number; total: number };
  url?: string;
  previewUrl?: string;
  codeUrl?: string;
}

/**
 * Single persisted chat message returned to the frontend.
 */
export interface ChatMessageDto {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: string;
  attachments?: Array<StoredAttachmentMeta | GeneratedAttachmentDto>;
  citations?: any[];
  toolCalls?: any[];
  feedback?: any;
}

/**
 * Conversation metadata and ordered message history.
 */
export interface ConversationDto {
  id: string;
  title: string;
  category: string;
  model: string;
  createdAt: string;
  updatedAt: string;
  messages: ChatMessageDto[];
}

/**
 * Request payload for `POST /api/chat/stream`.
 */
export interface StreamChatDto {
  conversationId: string;
  message: string;
  model?: string;
  temperature?: number;
  systemPrompt?: string;
  ragEnabled?: boolean;
  imageGeneration?: boolean;
  activeArtifactId?: string;
  selectedDocumentIds?: string[];
  attachments?: ChatAttachmentDto[];
}
