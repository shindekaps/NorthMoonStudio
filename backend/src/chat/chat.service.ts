import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { OllamaService } from '../ollama/ollama.service';
import { DocumentsService } from '../documents/documents.service';
import { MemoryService } from '../memory/memory.service';
import { ToolsService } from '../tools/tools.service';
import type { Response } from 'express';

export interface ChatMessageDto {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: string;
  attachments?: Array<{
    id: string;
    name: string;
    mimeType: string;
    size: number;
    previewUrl?: string;
  }>;
  citations?: any[];
  toolCalls?: any[];
  feedback?: any;
}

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
 * Manages conversation persistence in SQLite and orchestrates SSE chat streaming
 * with optional tool execution, LanceDB RAG grounding, and memory rule injection.
 */
@Injectable()
export class ChatService {
  constructor(
    private readonly databaseService: DatabaseService,
    private readonly ollamaService: OllamaService,
    private readonly documentsService: DocumentsService,
    private readonly memoryService: MemoryService,
    private readonly toolsService: ToolsService,
  ) {}

  /** Returns all conversations with their nested message histories. */
  getConversations(): ConversationDto[] {
    const db = this.databaseService.getDb();
    const convRows = db.prepare('SELECT * FROM conversations ORDER BY updated_at DESC').all() as any[];

    return convRows.map((conv) => {
      const msgRows = db.prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY rowid ASC').all(conv.id) as any[];
      return {
        id: conv.id,
        title: conv.title,
        category: conv.category,
        model: conv.model,
        createdAt: conv.created_at,
        updatedAt: conv.updated_at,
        messages: msgRows.map((m) => ({
          id: m.id,
          conversationId: m.conversation_id,
          role: m.role,
          content: m.content,
          timestamp: m.timestamp,
          attachments: m.attachments ? JSON.parse(m.attachments) : undefined,
          citations: m.citations ? JSON.parse(m.citations) : undefined,
          toolCalls: m.tool_calls ? JSON.parse(m.tool_calls) : undefined,
          feedback: m.feedback ? JSON.parse(m.feedback) : undefined,
        })),
      };
    });
  }

  /** Returns a single conversation and its messages, or `null` if not found. */
  getConversation(id: string): ConversationDto | null {
    const db = this.databaseService.getDb();
    const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(id) as any;
    if (!conv) return null;

    const msgRows = db.prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY rowid ASC').all(id) as any[];
    return {
      id: conv.id,
      title: conv.title,
      category: conv.category,
      model: conv.model,
      createdAt: conv.created_at,
      updatedAt: conv.updated_at,
      messages: msgRows.map((m) => ({
        id: m.id,
        conversationId: m.conversation_id,
        role: m.role,
        content: m.content,
        timestamp: m.timestamp,
        citations: m.citations ? JSON.parse(m.citations) : undefined,
        toolCalls: m.tool_calls ? JSON.parse(m.tool_calls) : undefined,
        feedback: m.feedback ? JSON.parse(m.feedback) : undefined,
      })),
    };
  }

  /** Creates or replaces a conversation row in SQLite. */
  createConversation(id?: string, title = 'New chat', model = 'qwen2.5-coder:7b', category = 'Today'): ConversationDto {
    const db = this.databaseService.getDb();
    const finalId = id || `conv-${Date.now()}`;
    const now = new Date().toISOString();

    db.prepare(`
      INSERT OR REPLACE INTO conversations (id, title, category, model, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(finalId, title, category, model, now, now);

    return {
      id: finalId,
      title,
      category,
      model,
      createdAt: now,
      updatedAt: now,
      messages: [],
    };
  }

  /** Deletes a conversation and its associated messages from SQLite. */
  deleteConversation(id: string): void {
    const db = this.databaseService.getDb();
    db.prepare('DELETE FROM messages WHERE conversation_id = ?').run(id);
    db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
  }

  /** Updates conversation metadata (`title`, `model`, `category`) and refreshes `updated_at`. */
  updateConversation(id: string, updates: { title?: string; model?: string; category?: string }): void {
    const db = this.databaseService.getDb();
    const now = new Date().toISOString();
    const existing = db.prepare('SELECT * FROM conversations WHERE id = ?').get(id) as any;
    if (!existing) return;

    db.prepare(`
      UPDATE conversations
      SET title = ?, model = ?, category = ?, updated_at = ?
      WHERE id = ?
    `).run(
      updates.title ?? existing.title,
      updates.model ?? existing.model,
      updates.category ?? existing.category,
      now,
      id,
    );
  }

  /**
   * Streams an Ollama chat response over SSE while persisting user/assistant messages,
   * running safe inline tools, and optionally grounding on LanceDB RAG results.
   */
  async streamChat(
    res: Response,
    dto: {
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
  ) {
    const db = this.databaseService.getDb();
    const convId = dto.conversationId;
    const model = dto.model || 'qwen2.5-coder:7b';
    const nowStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    // Set SSE headers and flush immediately so Vite proxy and Cloudflare/SSH tunnels stream tokens live
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    // Auto-create the conversation row if the client started streaming before syncing a new chat ID
    const existing = db.prepare('SELECT id FROM conversations WHERE id = ?').get(convId);
    if (!existing) {
      this.createConversation(convId, 'New chat', model, 'Today');
    }

    // 1. Extract ephemeral per-message context from attached files (images, PDFs, text/code)
    const attachedImages: string[] = [];
    const attachedTextContexts: string[] = [];
    const storedAttachments: Array<{
      id: string;
      name: string;
      mimeType: string;
      size: number;
      previewUrl?: string;
    }> = [];

    if (Array.isArray(dto.attachments) && dto.attachments.length > 0) {
      for (let i = 0; i < dto.attachments.length; i++) {
        const att = dto.attachments[i];
        if (!att?.base64) continue;
        const mime = (att.mimeType || '').toLowerCase();
        const lowerName = (att.name || '').toLowerCase();

        storedAttachments.push({
          id: `att-${Date.now()}-${i}`,
          name: att.name,
          mimeType: att.mimeType || 'application/octet-stream',
          size: att.size || 0,
          previewUrl: mime.startsWith('image/')
            ? `data:${att.mimeType || 'image/png'};base64,${att.base64}`
            : undefined,
        });

        if (mime.startsWith('image/')) {
          attachedImages.push(att.base64);
        } else if (mime === 'application/pdf' || lowerName.endsWith('.pdf')) {
          try {
            const pdfBuf = Buffer.from(att.base64, 'base64');
            const extracted = await this.documentsService.extractPdfPages(pdfBuf, att.name);
            const combined = extracted.pages
              .map((p) => `[Page ${p.page}]\n${p.text}`)
              .join('\n\n');
            if (combined.trim()) {
              attachedTextContexts.push(`[Attached PDF: ${att.name}]\n${combined}`);
            }
          } catch (err: any) {
            attachedTextContexts.push(`[Attached PDF: ${att.name} - extraction error: ${err.message}]`);
          }
        } else {
          // Plain text, Markdown, JSON, CSV, source code, logs, etc.
          const textContent = Buffer.from(att.base64, 'base64').toString('utf-8').trim();
          if (textContent) {
            attachedTextContexts.push(`[Attached File: ${att.name}]\n${textContent}`);
          }
        }
      }
    }

    // 2. Persist the user message (with attachment metadata/image previews) before starting inference
    const userMsgId = `msg-${Date.now()}`;
    db.prepare(`
      INSERT INTO messages (id, conversation_id, role, content, timestamp, attachments)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      userMsgId,
      convId,
      'user',
      dto.message,
      nowStr,
      storedAttachments.length > 0 ? JSON.stringify(storedAttachments) : null,
    );

    res.write(`data: ${JSON.stringify({ type: 'user_message_saved', messageId: userMsgId })}\n\n`);

    // 2. Detect and execute safe inline tools (currently arithmetic via calculator)
    let toolCallData: any = null;
    const calcMatch = dto.message.match(/calculate\s+([0-9+\-*/(). ]+)/i) || dto.message.match(/what is\s+([0-9+\-*/(). ]+)/i);
    if (calcMatch && calcMatch[1]) {
      const toolRes = await this.toolsService.execute('calculator', { expression: calcMatch[1].trim() });
      toolCallData = {
        id: `tool-${Date.now()}`,
        toolName: 'calculator',
        status: 'done',
        duration: '0.15 s',
        args: { expression: calcMatch[1].trim() },
        result: toolRes.result,
      };
      res.write(`data: ${JSON.stringify({ type: 'tool_call', tool: toolCallData })}\n\n`);
    }

    // 3. Query LanceDB for relevant document chunks unless RAG is off or the user attached files for this turn
    const hasAttachments = attachedImages.length > 0 || attachedTextContexts.length > 0;
    const citations =
      dto.ragEnabled !== false && !hasAttachments
        ? await this.documentsService.search(dto.message)
        : [];
    if (citations.length > 0) {
      res.write(`data: ${JSON.stringify({ type: 'citations', citations })}\n\n`);
    }

    // 4. Build the system prompt with active memory rules and retrieved RAG / attachment context
    const activeRules = this.memoryService.getActiveRules();
    let prompt = dto.systemPrompt || 'You are NorthMoon Studio, a private engineering assistant.';
    if (activeRules.length > 0) {
      prompt += `\n\nUser Preferences:\n- ${activeRules.join('\n- ')}`;
    }
    if (citations.length > 0) {
      prompt += `\n\nReference Context (answer strictly using ONLY the facts and numbers below without mentioning file names; if something is missing, say so instead of guessing):\n${citations
        .map((c) => `- ${c.excerpt}`)
        .join('\n')}`;
    }

    if (attachedImages.length > 0) {
      prompt += `\n\nThe user has attached ${attachedImages.length} image(s) to this message. Inspect the attached image(s) directly to answer the user's request.`;
    }

    if (attachedTextContexts.length > 0) {
      prompt += `\n\nAttached File Context for this message (use this directly to answer the user's request):\n${attachedTextContexts.join('\n\n')}`;
    }

    // 5. Load ordered conversation history (including the newly saved user turn) for multi-turn context
    const historyRows = db.prepare('SELECT role, content FROM messages WHERE conversation_id = ? ORDER BY rowid ASC').all(convId) as any[];
    const messages: Array<{ role: string; content: string; images?: string[] }> = historyRows.map(
      (r, idx) =>
        idx === historyRows.length - 1 && attachedImages.length > 0
          ? { role: r.role, content: r.content, images: attachedImages }
          : { role: r.role, content: r.content },
    );

    let fullAssistantResponse = '';

    await this.ollamaService.streamChat({
      model,
      messages,
      systemPrompt: prompt,
      temperature: dto.temperature ?? 0.7,
      onChunk: (chunk: string) => {
        fullAssistantResponse += chunk;
        res.write(`data: ${JSON.stringify({ type: 'chunk', delta: chunk })}\n\n`);
      },
      onDone: () => {
        // Save Assistant Message in Database
        const assistantMsgId = `msg-${Date.now() + 1}`;
        db.prepare(`
          INSERT INTO messages (id, conversation_id, role, content, timestamp, citations, tool_calls)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(
          assistantMsgId,
          convId,
          'assistant',
          fullAssistantResponse,
          nowStr,
          citations.length > 0 ? JSON.stringify(citations) : null,
          toolCallData ? JSON.stringify([toolCallData]) : null,
        );

        // Update conversation title if needed
        const conv = db.prepare('SELECT title, (SELECT COUNT(*) FROM messages WHERE conversation_id = ?) as msg_count FROM conversations WHERE id = ?').get(convId, convId) as any;
        if (conv && (conv.title === 'New chat' || conv.msg_count <= 2)) {
          const newTitle = dto.message.length > 36 ? dto.message.slice(0, 36) + '...' : dto.message;
          db.prepare('UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?').run(newTitle, new Date().toISOString(), convId);
        }

        res.write(`data: ${JSON.stringify({ type: 'done', messageId: assistantMsgId })}\n\n`);
        res.end();
      },
      onError: (err: Error) => {
        res.write(`data: ${JSON.stringify({ type: 'error', error: err.message })}\n\n`);
        res.end();
      },
    });
  }
}
