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
      active_artifact_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  const convCols = db.prepare('PRAGMA table_info(conversations)').all() as Array<{ name: string }>;
  if (!convCols.some((c) => c.name === 'active_artifact_id')) {
    db.exec('ALTER TABLE conversations ADD COLUMN active_artifact_id TEXT');
  }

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
      topics TEXT,
      file_path TEXT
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
  if (!docColNames.has('file_path')) {
    db.exec('ALTER TABLE documents ADD COLUMN file_path TEXT');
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
      contains_sensitive INTEGER NOT NULL DEFAULT 0,
      skill_id TEXT,
      injected_chunks TEXT
    );
  `);

  const fbCols = db.prepare('PRAGMA table_info(feedback)').all() as Array<{ name: string }>;
  const fbColNames = new Set(fbCols.map((c) => c.name));
  if (!fbColNames.has('skill_id')) {
    db.exec('ALTER TABLE feedback ADD COLUMN skill_id TEXT');
  }
  if (!fbColNames.has('injected_chunks')) {
    db.exec('ALTER TABLE feedback ADD COLUMN injected_chunks TEXT');
  }

  // 5b. UI / design preferences (remembers preferred navigation style & palette across sessions)
  db.exec(`
    CREATE TABLE IF NOT EXISTS ui_preferences (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  // 6. Pipeline runs table (tracks plan, per-unit status, retries, token counts)
  db.exec(`
    CREATE TABLE IF NOT EXISTS pipeline_runs (
      id TEXT PRIMARY KEY,
      conversation_id TEXT,
      skill_id TEXT NOT NULL,
      document_type TEXT,
      plan_json TEXT,
      units_json TEXT,
      status TEXT NOT NULL,
      retries INTEGER NOT NULL DEFAULT 0,
      prompt_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  // 7. Artifacts table (generated HTML prototypes, documents, and images)
  db.exec(`
    CREATE TABLE IF NOT EXISTS artifacts (
      id TEXT PRIMARY KEY,
      conversation_id TEXT,
      message_id TEXT,
      kind TEXT NOT NULL,
      name TEXT NOT NULL,
      title TEXT,
      path TEXT NOT NULL,
      mime TEXT NOT NULL,
      size INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'ready',
      current_version INTEGER NOT NULL DEFAULT 1,
      opened_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const artCols = db.prepare('PRAGMA table_info(artifacts)').all() as Array<{ name: string }>;
  const artColNames = new Set(artCols.map((c) => c.name));
  if (!artColNames.has('title')) {
    db.exec('ALTER TABLE artifacts ADD COLUMN title TEXT');
  }
  if (!artColNames.has('current_version')) {
    db.exec('ALTER TABLE artifacts ADD COLUMN current_version INTEGER NOT NULL DEFAULT 1');
  }

  // 8. Artifact versions table (stores structured source_json for incremental revisions)
  db.exec(`
    CREATE TABLE IF NOT EXISTS artifact_versions (
      id TEXT PRIMARY KEY,
      artifact_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      parent_version INTEGER,
      source_json TEXT NOT NULL,
      rendered_path TEXT NOT NULL,
      change_summary TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (artifact_id, version)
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
