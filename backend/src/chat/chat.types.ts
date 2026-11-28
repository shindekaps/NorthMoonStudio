import type { ImageGenerationConfig } from '../image-generation/image-generation.types';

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
  attachments?: StoredAttachmentMeta[];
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
  attachments?: ChatAttachmentDto[];
  forceImageGeneration?: boolean;
  imageConfig?: ImageGenerationConfig;
}
