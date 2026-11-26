import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import Database from 'better-sqlite3';
import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * Manages the local SQLite database (`data/myai.db`) using `better-sqlite3`
 * for relational persistence of conversations, messages, document metadata,
 * memory rules, and fine-tuning feedback.
 */
@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
  private db: Database.Database;

  /** Initializes the SQLite connection in WAL mode, creates tables, and seeds defaults. */
  onModuleInit() {
    const dataDir = path.resolve(process.cwd(), 'data');
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }

    const dbPath = path.join(dataDir, 'myai.db');
    this.db = new Database(dbPath);
    // WAL mode improves concurrent read/write performance during streaming
    this.db.pragma('journal_mode = WAL');

    this.initTables();
    this.seedDefaultPreferences();
  }

  /** Closes the SQLite handle cleanly when the NestJS module shuts down. */
  onModuleDestroy() {
    if (this.db) {
      this.db.close();
    }
  }

  /** Returns the active `better-sqlite3` database instance. */
  getDb(): Database.Database {
    return this.db;
  }

  /** Creates all relational tables if they do not already exist. */
  private initTables() {
    // 1. Conversations table
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'Today',
        model TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);

    // 2. Messages table
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        attachments TEXT,
        citations TEXT,
        tool_calls TEXT,
        feedback TEXT,
        FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
      );
    `);

    // Migrate existing databases that predate the attachments column
    const msgCols = this.db.prepare('PRAGMA table_info(messages)').all() as Array<{ name: string }>;
    if (!msgCols.some((c) => c.name === 'attachments')) {
      this.db.exec('ALTER TABLE messages ADD COLUMN attachments TEXT');
    }

    // 3. Documents metadata table (relational)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        size TEXT NOT NULL,
        upload_date TEXT NOT NULL,
        status TEXT NOT NULL,
        pages INTEGER NOT NULL DEFAULT 1
      );
    `);

    // 4. Memory rules (Roadmap Week 9+, Route A)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS memory_rules (
        id TEXT PRIMARY KEY,
        rule TEXT NOT NULL,
        created_at TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1
      );
    `);

    // 5. Feedback table (Roadmap Week 9, Page 9)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS feedback (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        conversation_id TEXT NOT NULL,
        message_id TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        model TEXT NOT NULL,
        prompt_version TEXT,
        system_prompt TEXT,
        user_prompt TEXT NOT NULL,
        model_answer TEXT NOT NULL,
        rating INTEGER,
        corrected_answer TEXT,
        comment TEXT,
        approved_for_training INTEGER NOT NULL DEFAULT 0,
        contains_sensitive INTEGER NOT NULL DEFAULT 0
      );
    `);
  }

  private seedDefaultPreferences() {
    const memCount = this.db.prepare('SELECT COUNT(*) as count FROM memory_rules').get() as { count: number };
    if (memCount.count === 0) {
      const now = new Date().toISOString();
      const insert = this.db.prepare(`
        INSERT INTO memory_rules (id, rule, created_at, enabled)
        VALUES (?, ?, ?, 1)
      `);
      insert.run('mem-1', 'Use TypeScript with strict type annotations', now);
      insert.run('mem-2', 'Prefer functional components and clean modular architecture', now);
    }
  }
}
