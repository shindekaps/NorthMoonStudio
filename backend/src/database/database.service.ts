import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import Database from 'better-sqlite3';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { initializeDatabaseSchema, seedDefaultPreferences } from './database.schema';

/**
 * Manages the local SQLite connection (`data/myai.db`) using `better-sqlite3`
 * and delegates schema creation/migrations to `database.schema.ts`.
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

    initializeDatabaseSchema(this.db);
    seedDefaultPreferences(this.db);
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
}
