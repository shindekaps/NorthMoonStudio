import {
  Controller,
  Get,
  Post,
  Delete,
  Patch,
  Param,
  Body,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { ChatService } from './chat.service';
import { OllamaService } from '../ollama/ollama.service';

/**
 * Exposes model discovery, conversation CRUD, and SSE chat streaming endpoints under `/api`.
 */
@Controller('api')
export class ChatController {
  constructor(
    private readonly chatService: ChatService,
    private readonly ollamaService: OllamaService,
  ) {}

  /** Lists all locally pulled Ollama models along with capability metadata. */
  @Get('models')
  getModels() {
    return this.ollamaService.listModels();
  }

  /** Returns all saved conversations ordered by most recently updated. */
  @Get('conversations')
  getConversations() {
    return this.chatService.getConversations();
  }

  /** Creates (or replaces) a conversation record in SQLite. */
  @Post('conversations')
  createConversation(@Body() body: { id?: string; title?: string; model?: string; category?: string }) {
    return this.chatService.createConversation(body.id, body.title, body.model, body.category);
  }

  /** Fetches a single conversation and its ordered message history by ID. */
  @Get('conversations/:id')
  getConversation(@Param('id') id: string) {
    return this.chatService.getConversation(id);
  }

  /** Deletes a conversation and all of its associated messages. */
  @Delete('conversations/:id')
  deleteConversation(@Param('id') id: string) {
    this.chatService.deleteConversation(id);
    return { success: true, id };
  }

  /** Updates mutable metadata (title, model, or category) for a conversation. */
  @Patch('conversations/:id')
  updateConversation(
    @Param('id') id: string,
    @Body() body: { title?: string; model?: string; category?: string },
  ) {
    this.chatService.updateConversation(id, body);
    return { success: true, id };
  }

  /** Streams assistant tokens, tool calls, and optional RAG citations over Server-Sent Events (SSE). */
  @Post('chat/stream')
  streamChat(
    @Body()
    body: {
      conversationId: string;
      message: string;
      model?: string;
      temperature?: number;
      systemPrompt?: string;
      ragEnabled?: boolean;
      attachments?: Array<{
        name: string;
        mimeType: string;
        size: number;
        base64: string;
      }>;
    },
    @Res() res: Response,
  ) {
    return this.chatService.streamChat(res, body);
  }
}
