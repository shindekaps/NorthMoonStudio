import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import type {
  ChatMessageDto,
  ConversationDto,
  GeneratedAttachmentDto,
  StoredAttachmentMeta,
} from './chat.types';

/**
 * Handles SQLite persistence for conversations and messages
 * (`conversations` and `messages` tables in `data/myai.db`).
 */
@Injectable()
export class ConversationsService {
  constructor(private readonly databaseService: DatabaseService) {}

  private mapMessageRow(m: any): ChatMessageDto {
    return {
      id: m.id,
      conversationId: m.conversation_id,
      role: m.role,
      content: m.content,
      timestamp: m.timestamp,
      attachments: m.attachments ? JSON.parse(m.attachments) : undefined,
      citations: m.citations ? JSON.parse(m.citations) : undefined,
      toolCalls: m.tool_calls ? JSON.parse(m.tool_calls) : undefined,
      feedback: m.feedback ? JSON.parse(m.feedback) : undefined,
    };
  }

  /** Returns all conversations with their nested message histories ordered by `updated_at` DESC. */
  getConversations(): ConversationDto[] {
    const db = this.databaseService.getDb();
    const convRows = db
      .prepare('SELECT * FROM conversations ORDER BY updated_at DESC')
      .all() as any[];

    return convRows.map((conv) => {
      const msgRows = db
        .prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY rowid ASC')
        .all(conv.id) as any[];
      return {
        id: conv.id,
        title: conv.title,
        category: conv.category,
        model: conv.model,
        createdAt: conv.created_at,
        updatedAt: conv.updated_at,
        messages: msgRows.map((m) => this.mapMessageRow(m)),
      };
    });
  }

  /** Returns a single conversation and its messages, or `null` if not found. */
  getConversation(id: string): ConversationDto | null {
    const db = this.databaseService.getDb();
    const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(id) as any;
    if (!conv) return null;

    const msgRows = db
      .prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY rowid ASC')
      .all(id) as any[];
    return {
      id: conv.id,
      title: conv.title,
      category: conv.category,
      model: conv.model,
      createdAt: conv.created_at,
      updatedAt: conv.updated_at,
      messages: msgRows.map((m) => this.mapMessageRow(m)),
    };
  }

  /** Creates or replaces a conversation row in SQLite. */
  createConversation(
    id?: string,
    title = 'New chat',
    model = 'qwen2.5-coder:7b',
    category = 'Today',
  ): ConversationDto {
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

  /** Ensures a conversation row exists before inserting messages into it. */
  ensureConversation(convId: string, model: string): void {
    const db = this.databaseService.getDb();
    const existing = db.prepare('SELECT id FROM conversations WHERE id = ?').get(convId);
    if (!existing) {
      this.createConversation(convId, 'New chat', model, 'Today');
    }
  }

  /** Deletes a conversation and its associated messages from SQLite. */
  deleteConversation(id: string): void {
    const db = this.databaseService.getDb();
    db.prepare('DELETE FROM messages WHERE conversation_id = ?').run(id);
    db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
  }

  /** Updates conversation metadata (`title`, `model`, `category`) and refreshes `updated_at`. */
  updateConversation(
    id: string,
    updates: { title?: string; model?: string; category?: string },
  ): void {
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

  /** Persists a user or assistant message row into SQLite. */
  saveMessage(params: {
    id: string;
    conversationId: string;
    role: 'user' | 'assistant' | 'system';
    content: string;
    timestamp: string;
    attachments?: Array<StoredAttachmentMeta | GeneratedAttachmentDto>;
    citations?: any[];
    toolCalls?: any[];
  }): void {
    const db = this.databaseService.getDb();
    db.prepare(`
      INSERT INTO messages (id, conversation_id, role, content, timestamp, attachments, citations, tool_calls)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      params.id,
      params.conversationId,
      params.role,
      params.content,
      params.timestamp,
      params.attachments && params.attachments.length > 0
        ? JSON.stringify(params.attachments)
        : null,
      params.citations && params.citations.length > 0 ? JSON.stringify(params.citations) : null,
      params.toolCalls && params.toolCalls.length > 0 ? JSON.stringify(params.toolCalls) : null,
    );
  }

  /**
   * Updates an existing attachment (matching `id`) across saved messages in a conversation
   * so FileCards reflect the latest version (`v2`, `v3`) and size after revisions.
   */
  updateMessageAttachment(convId: string, updated: GeneratedAttachmentDto): void {
    const db = this.databaseService.getDb();
    const rows = db
      .prepare('SELECT id, attachments FROM messages WHERE conversation_id = ? AND attachments IS NOT NULL')
      .all(convId) as Array<{ id: string; attachments: string }>;

    for (const row of rows) {
      try {
        const list = JSON.parse(row.attachments) as Array<StoredAttachmentMeta | GeneratedAttachmentDto>;
        let changed = false;
        const nextList = list.map((item) => {
          if (item.id === updated.id) {
            changed = true;
            return { ...item, ...updated };
          }
          return item;
        });
        if (changed) {
          db.prepare('UPDATE messages SET attachments = ? WHERE id = ?').run(
            JSON.stringify(nextList),
            row.id,
          );
        }
      } catch {
        // Ignore malformed JSON rows
      }
    }
  }

  /** Returns ordered `{ role, content }` turns for a conversation. */
  getMessageHistory(convId: string): Array<{ role: string; content: string }> {
    const db = this.databaseService.getDb();
    return db
      .prepare('SELECT role, content FROM messages WHERE conversation_id = ? ORDER BY rowid ASC')
      .all(convId) as Array<{ role: string; content: string }>;
  }

  /** Auto-titles a new conversation from its first user prompt. */
  autoTitleIfNeeded(convId: string, firstMessage: string): void {
    const db = this.databaseService.getDb();
    const conv = db
      .prepare(
        'SELECT title, (SELECT COUNT(*) FROM messages WHERE conversation_id = ?) as msg_count FROM conversations WHERE id = ?',
      )
      .get(convId, convId) as any;

    if (conv && (conv.title === 'New chat' || conv.msg_count <= 2)) {
      const newTitle =
        firstMessage.length > 36 ? `${firstMessage.slice(0, 36)}...` : firstMessage;
      db.prepare('UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?').run(
        newTitle,
        new Date().toISOString(),
        convId,
      );
    }
  }
}
