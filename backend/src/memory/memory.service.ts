import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';

export interface MemoryRuleItem {
  id: string;
  rule: string;
  createdAt: string;
  enabled: boolean;
}

/**
 * Manages persistent user preference rules stored in SQLite and injected
 * into the system prompt across conversations.
 */
@Injectable()
export class MemoryService {
  constructor(private readonly databaseService: DatabaseService) {}

  /** Returns all memory rules ordered from newest to oldest. */
  getAll(): MemoryRuleItem[] {
    const db = this.databaseService.getDb();
    const rows = db.prepare('SELECT * FROM memory_rules ORDER BY created_at DESC').all() as any[];
    return rows.map((r) => ({
      id: r.id,
      rule: r.rule,
      createdAt: r.created_at,
      enabled: Boolean(r.enabled),
    }));
  }

  /** Returns only the rule strings currently enabled for prompt injection. */
  getActiveRules(): string[] {
    const db = this.databaseService.getDb();
    const rows = db.prepare('SELECT rule FROM memory_rules WHERE enabled = 1').all() as any[];
    return rows.map((r) => r.rule);
  }

  /** Persists a new memory rule (enabled by default). */
  create(rule: string): MemoryRuleItem {
    const db = this.databaseService.getDb();
    const id = `mem-${Date.now()}`;
    const createdAt = new Date().toISOString();

    db.prepare(`
      INSERT INTO memory_rules (id, rule, created_at, enabled)
      VALUES (?, ?, ?, 1)
    `).run(id, rule, createdAt);

    return { id, rule, createdAt, enabled: true };
  }

  /** Flips the enabled state of a memory rule and returns the new state. */
  toggle(id: string): boolean {
    const db = this.databaseService.getDb();
    db.prepare('UPDATE memory_rules SET enabled = 1 - enabled WHERE id = ?').run(id);
    const row = db.prepare('SELECT enabled FROM memory_rules WHERE id = ?').get(id) as any;
    return Boolean(row?.enabled);
  }

  /** Deletes a memory rule by ID. */
  delete(id: string): void {
    const db = this.databaseService.getDb();
    db.prepare('DELETE FROM memory_rules WHERE id = ?').run(id);
  }
}
