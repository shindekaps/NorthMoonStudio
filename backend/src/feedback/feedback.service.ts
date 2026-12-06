import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';

export interface FeedbackRecord {
  id: number;
  conversationId: string;
  messageId: string;
  createdAt: string;
  model: string;
  systemPrompt?: string;
  userPrompt: string;
  modelAnswer: string;
  rating: number;
  correctedAnswer?: string;
  comment?: string;
  approvedForTraining: boolean;
  containsSensitive: boolean;
  skillId?: string;
  injectedChunks?: string[];
}

/**
 * Stores user ratings and corrected assistant answers in SQLite
 * and exports curated chat-completion training pairs as `train.jsonl`.
 */
@Injectable()
export class FeedbackService {
  constructor(private readonly databaseService: DatabaseService) {}

  /** Returns all feedback records ordered by creation time descending. */
  getAll(): FeedbackRecord[] {
    const db = this.databaseService.getDb();
    const rows = db.prepare('SELECT * FROM feedback ORDER BY created_at DESC').all() as any[];
    return rows.map((r) => ({
      id: r.id,
      conversationId: r.conversation_id,
      messageId: r.message_id,
      createdAt: r.created_at,
      model: r.model,
      systemPrompt: r.system_prompt,
      userPrompt: r.user_prompt,
      modelAnswer: r.model_answer,
      rating: r.rating,
      correctedAnswer: r.corrected_answer,
      comment: r.comment,
      approvedForTraining: Boolean(r.approved_for_training),
      containsSensitive: Boolean(r.contains_sensitive),
      skillId: r.skill_id ?? undefined,
      injectedChunks: r.injected_chunks ? JSON.parse(r.injected_chunks) : undefined,
    }));
  }

  /** Records user feedback; positive ratings (`rating === 1`) are auto-approved for training. */
  create(data: {
    conversationId: string;
    messageId: string;
    model: string;
    systemPrompt?: string;
    userPrompt: string;
    modelAnswer: string;
    rating: number;
    correctedAnswer?: string;
    comment?: string;
    skillId?: string;
    injectedChunks?: string[];
  }): FeedbackRecord {
    const db = this.databaseService.getDb();
    const approved = data.rating === 1 ? 1 : 0;
    const chunksJson =
      data.injectedChunks && data.injectedChunks.length > 0
        ? JSON.stringify(data.injectedChunks)
        : null;

    const res = db.prepare(`
      INSERT INTO feedback (
        conversation_id, message_id, model, system_prompt, user_prompt,
        model_answer, rating, corrected_answer, comment, approved_for_training, contains_sensitive,
        skill_id, injected_chunks
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
    `).run(
      data.conversationId,
      data.messageId,
      data.model,
      data.systemPrompt || '',
      data.userPrompt,
      data.modelAnswer,
      data.rating,
      data.correctedAnswer || null,
      data.comment || null,
      approved,
      data.skillId ?? null,
      chunksJson,
    );

    return {
      id: Number(res.lastInsertRowid),
      conversationId: data.conversationId,
      messageId: data.messageId,
      createdAt: new Date().toISOString(),
      model: data.model,
      systemPrompt: data.systemPrompt,
      userPrompt: data.userPrompt,
      modelAnswer: data.modelAnswer,
      rating: data.rating,
      correctedAnswer: data.correctedAnswer,
      comment: data.comment,
      approvedForTraining: Boolean(approved),
      containsSensitive: false,
      skillId: data.skillId,
      injectedChunks: data.injectedChunks,
    };
  }

  /** Aggregates thumbs-down counts per `skill_id` so weak skills show up in data. */
  getWeakSkillsSummary(): Array<{ skillId: string; thumbsDownCount: number }> {
    const db = this.databaseService.getDb();
    return db
      .prepare(`
        SELECT skill_id as skillId, COUNT(*) as thumbsDownCount
        FROM feedback
        WHERE rating = -1 AND skill_id IS NOT NULL
        GROUP BY skill_id
        ORDER BY thumbsDownCount DESC
      `)
      .all() as Array<{ skillId: string; thumbsDownCount: number }>;
  }

  /** Toggles the `approved_for_training` flag for a feedback row. */
  toggleApproved(id: number): boolean {
    const db = this.databaseService.getDb();
    db.prepare('UPDATE feedback SET approved_for_training = 1 - approved_for_training WHERE id = ?').run(id);
    const row = db.prepare('SELECT approved_for_training FROM feedback WHERE id = ?').get(id) as any;
    return Boolean(row?.approved_for_training);
  }

  /** Toggles the `contains_sensitive` flag to exclude private rows from export. */
  toggleSensitive(id: number): boolean {
    const db = this.databaseService.getDb();
    db.prepare('UPDATE feedback SET contains_sensitive = 1 - contains_sensitive WHERE id = ?').run(id);
    const row = db.prepare('SELECT contains_sensitive FROM feedback WHERE id = ?').get(id) as any;
    return Boolean(row?.contains_sensitive);
  }

  /** Serializes approved, non-sensitive feedback rows into newline-delimited JSONL for fine-tuning. */
  exportJsonl(): string {
    const db = this.databaseService.getDb();
    // Only rows where approved_for_training = 1 and contains_sensitive = 0 (Roadmap Page 9)
    const rows = db.prepare(`
      SELECT system_prompt, user_prompt, COALESCE(corrected_answer, model_answer) as answer
      FROM feedback
      WHERE approved_for_training = 1 AND contains_sensitive = 0
    `).all() as any[];

    return rows.map((r) => {
      const msgs = [];
      if (r.system_prompt) {
        msgs.push({ role: 'system', content: r.system_prompt });
      }
      msgs.push({ role: 'user', content: r.user_prompt });
      msgs.push({ role: 'assistant', content: r.answer });
      return JSON.stringify({ messages: msgs });
    }).join('\n');
  }
}
