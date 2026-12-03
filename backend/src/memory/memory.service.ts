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

  /** Persists a named UI/design preference (e.g. `preferred_navigation`, `preferred_palette`). */
  setUiPreference(key: string, value: string): void {
    const db = this.databaseService.getDb();
    db.prepare(`
      INSERT INTO ui_preferences (key, value, updated_at)
      VALUES (?, ?, datetime('now'))
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `).run(key, value);
  }

  /** Reads a persisted UI/design preference by key, or `null` if unset. */
  getUiPreference(key: string): string | null {
    const db = this.databaseService.getDb();
    const row = db
      .prepare('SELECT value FROM ui_preferences WHERE key = ?')
      .get(key) as { value?: string } | undefined;
    return row?.value ?? null;
  }

  /** Returns the user's remembered preferred navigation style across sessions, if any. */
  getPreferredNavigation(): 'sidebar' | 'topbar' | 'bottom-tabs' | null {
    const val = this.getUiPreference('preferred_navigation');
    if (val === 'sidebar' || val === 'topbar' || val === 'bottom-tabs') {
      return val;
    }
    return null;
  }

  /** Returns the user's remembered preferred color palette/theme note across sessions, if any. */
  getPreferredPalette(): string | null {
    return this.getUiPreference('preferred_palette');
  }

  /**
   * Detects explicit cross-session UI preferences in user prompts (e.g. "always use topbar nav",
   * "prefer warm slate palette") and persists them in `ui_preferences`.
   */
  rememberPreferencesFromMessage(message: string): void {
    const text = (message || '').trim();
    if (!text) return;

    const wantsRemember = /\b(always|prefer|default\s+to|remember)\b/i.test(text);
    if (!wantsRemember) return;

    if (/\b(bottom[- ]tabs?|bottom\s+nav)\b/i.test(text)) {
      this.setUiPreference('preferred_navigation', 'bottom-tabs');
    } else if (/\b(top[- ]?bar|top\s+nav)\b/i.test(text)) {
      this.setUiPreference('preferred_navigation', 'topbar');
    } else if (/\bsidebar\b/i.test(text)) {
      this.setUiPreference('preferred_navigation', 'sidebar');
    }

    const paletteMatch =
      /(?:prefer|always\s+use|default\s+to)\s+(?:a\s+|an\s+)?([a-z0-9#,\s-]{3,40}\s+(?:palette|theme|colors?))/i.exec(
        text,
      );
    if (paletteMatch?.[1]) {
      this.setUiPreference('preferred_palette', paletteMatch[1].trim());
    }
  }
}
