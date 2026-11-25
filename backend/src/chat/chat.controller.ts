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

@Controller('api')
export class ChatController {
  constructor(
    private readonly chatService: ChatService,
    private readonly ollamaService: OllamaService,
  ) {}

  @Get('models')
  getModels() {
    return this.ollamaService.listModels();
  }

  @Get('conversations')
  getConversations() {
    return this.chatService.getConversations();
  }

  @Post('conversations')
  createConversation(@Body() body: { id?: string; title?: string; model?: string; category?: string }) {
    return this.chatService.createConversation(body.id, body.title, body.model, body.category);
  }

  @Get('conversations/:id')
  getConversation(@Param('id') id: string) {
    return this.chatService.getConversation(id);
  }

  @Delete('conversations/:id')
  deleteConversation(@Param('id') id: string) {
    this.chatService.deleteConversation(id);
    return { success: true, id };
  }

  @Patch('conversations/:id')
  updateConversation(
    @Param('id') id: string,
    @Body() body: { title?: string; model?: string; category?: string },
  ) {
    this.chatService.updateConversation(id, body);
    return { success: true, id };
  }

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
    },
    @Res() res: Response,
  ) {
    return this.chatService.streamChat(res, body);
  }
}
