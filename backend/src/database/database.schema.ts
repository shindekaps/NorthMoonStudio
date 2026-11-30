import type Database from 'better-sqlite3';

/**
 * Creates all relational SQLite tables if they do not exist and runs
 * idempotent column migrations on existing databases.
 */
export function initializeDatabaseSchema(db: Database.Database): void {
  // 1. Conversations table
  db.exec(`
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
  db.exec(`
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
  const msgCols = db.prepare('PRAGMA table_info(messages)').all() as Array<{ name: string }>;
  if (!msgCols.some((c) => c.name === 'attachments')) {
    db.exec('ALTER TABLE messages ADD COLUMN attachments TEXT');
  }

  // 3. Documents metadata table (relational index alongside LanceDB vectors)
  db.exec(`
    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      size TEXT NOT NULL,
      upload_date TEXT NOT NULL,
      status TEXT NOT NULL,
      pages INTEGER NOT NULL DEFAULT 1,
      summary TEXT,
      topics TEXT
    );
  `);

  const docColumns = db.prepare('PRAGMA table_info(documents)').all() as Array<{ name: string }>;
  const docColNames = new Set(docColumns.map((c) => c.name));
  if (!docColNames.has('summary')) {
    db.exec('ALTER TABLE documents ADD COLUMN summary TEXT');
  }
  if (!docColNames.has('topics')) {
    db.exec('ALTER TABLE documents ADD COLUMN topics TEXT');
  }

  // 4. Memory rules (persistent user preferences injected into prompts)
  db.exec(`
    CREATE TABLE IF NOT EXISTS memory_rules (
      id TEXT PRIMARY KEY,
      rule TEXT NOT NULL,
      created_at TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1
    );
  `);

  // 5. Feedback table (RLHF / LoRA training dataset curation)
  db.exec(`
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

/**
 * Seeds starter memory preferences on first launch when `memory_rules` is empty.
 */
export function seedDefaultPreferences(db: Database.Database): void {
  const memCount = db.prepare('SELECT COUNT(*) as count FROM memory_rules').get() as {
    count: number;
  };
  if (memCount.count === 0) {
    const now = new Date().toISOString();
    const insert = db.prepare(`
      INSERT INTO memory_rules (id, rule, created_at, enabled)
      VALUES (?, ?, ?, 1)
    `);
    insert.run('mem-1', 'Use TypeScript with strict type annotations', now);
    insert.run('mem-2', 'Prefer functional components and clean modular architecture', now);
  }
}
