import {
  BadRequestException,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { DatabaseService } from '../database/database.service';

export type ArtifactKind = 'html' | 'pdf' | 'docx' | 'pptx' | 'image';

export interface ArtifactRecord {
  id: string;
  conversationId?: string;
  messageId?: string;
  kind: ArtifactKind;
  name: string;
  title?: string;
  path: string;
  mime: string;
  size: number;
  status: 'generating' | 'ready' | 'failed';
  currentVersion: number;
  openedAt?: string;
  createdAt: string;
}

export interface ArtifactVersionRecord<TSource = Record<string, unknown>> {
  id: string;
  artifactId: string;
  version: number;
  parentVersion?: number;
  source: TSource;
  renderedPath: string;
  changeSummary?: string;
  createdAt: string;
}

export interface ArtifactVersionSummary {
  id: string;
  artifactId: string;
  version: number;
  parentVersion?: number;
  changeSummary?: string;
  createdAt: string;
  isCurrent: boolean;
}

const SAFE_ARTIFACT_ID = /^[a-zA-Z0-9_-]{4,64}$/;
const MAX_ARTIFACT_BYTES = 25 * 1024 * 1024; // 25 MB
const MAX_VERSIONS_PER_ARTIFACT = 20;
const ALLOWED_MIME_PREFIXES = [
  'text/html',
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.',
  'image/',
];

@Injectable()
export class ArtifactsService {
  readonly artifactsDir = path.resolve(process.cwd(), 'data', 'artifacts');

  constructor(private readonly databaseService: DatabaseService) {}

  private ensureDir(): void {
    if (!fs.existsSync(this.artifactsDir)) {
      fs.mkdirSync(this.artifactsDir, { recursive: true });
    }
  }

  private mapArtifactRow(row: any): ArtifactRecord {
    return {
      id: row.id,
      conversationId: row.conversation_id ?? undefined,
      messageId: row.message_id ?? undefined,
      kind: row.kind as ArtifactKind,
      name: row.name,
      title: row.title ?? undefined,
      path: row.path,
      mime: row.mime,
      size: Number(row.size ?? 0),
      status: row.status,
      currentVersion: Number(row.current_version ?? 1),
      openedAt: row.opened_at ?? undefined,
      createdAt: row.created_at,
    };
  }

  private validateMimeAndBuffer(mime: string, buffer: Buffer): string {
    const cleanMime = (mime || 'application/octet-stream').trim();
    if (!ALLOWED_MIME_PREFIXES.some((prefix) => cleanMime.startsWith(prefix))) {
      throw new BadRequestException(`Unsupported artifact MIME type: ${cleanMime}`);
    }
    if (buffer.length > MAX_ARTIFACT_BYTES) {
      throw new PayloadTooLargeException(
        `Artifact exceeds max size of ${MAX_ARTIFACT_BYTES} bytes`,
      );
    }
    return cleanMime;
  }

  /** Saves a new artifact (and optional initial structured `sourceJson` as v1) and sets it active. */
  saveArtifact(params: {
    id?: string;
    conversationId?: string;
    messageId?: string;
    kind: ArtifactKind;
    name: string;
    title?: string;
    mime: string;
    buffer: Buffer;
    sourceJson?: Record<string, unknown>;
    changeSummary?: string;
  }): ArtifactRecord {
    const mime = this.validateMimeAndBuffer(params.mime, params.buffer);

    this.ensureDir();
    const id =
      params.id && SAFE_ARTIFACT_ID.test(params.id)
        ? params.id
        : `art-${randomUUID().slice(0, 12)}`;
    const safeName = path.basename(params.name || `${id}.${params.kind}`);
    const ext = path.extname(safeName) || `.${params.kind}`;
    const filePath = path.join(this.artifactsDir, `${id}_v1${ext}`);
    fs.writeFileSync(filePath, params.buffer);

    const createdAt = new Date().toISOString();
    const title = params.title || safeName;
    const db = this.databaseService.getDb();
    db.prepare(`
      INSERT OR REPLACE INTO artifacts (
        id, conversation_id, message_id, kind, name, title, path, mime, size, status, current_version, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ready', 1, ?)
    `).run(
      id,
      params.conversationId ?? null,
      params.messageId ?? null,
      params.kind,
      safeName,
      title,
      filePath,
      mime,
      params.buffer.length,
      createdAt,
    );

    if (params.sourceJson) {
      db.prepare(`
        INSERT OR REPLACE INTO artifact_versions (
          id, artifact_id, version, parent_version, source_json, rendered_path, change_summary, created_at
        ) VALUES (?, ?, 1, NULL, ?, ?, ?, ?)
      `).run(
        `${id}-v1`,
        id,
        JSON.stringify(params.sourceJson),
        filePath,
        params.changeSummary || 'Initial version',
        createdAt,
      );
    }

    if (params.conversationId) {
      this.setActiveArtifact(params.conversationId, id);
    }

    return {
      id,
      conversationId: params.conversationId,
      messageId: params.messageId,
      kind: params.kind,
      name: safeName,
      title,
      path: filePath,
      mime,
      size: params.buffer.length,
      status: 'ready',
      currentVersion: 1,
      createdAt,
    };
  }

  /**
   * Appends a new version (`n + 1`) to an existing artifact, updates its head file/metadata,
   * prunes older versions past `MAX_VERSIONS_PER_ARTIFACT`, and marks it active.
   */
  saveRevision(params: {
    artifactId: string;
    buffer: Buffer;
    name?: string;
    title?: string;
    mime?: string;
    sourceJson: Record<string, unknown>;
    changeSummary: string;
  }): ArtifactRecord {
    const existing = this.getArtifact(params.artifactId);
    const mime = this.validateMimeAndBuffer(params.mime || existing.mime, params.buffer);
    const db = this.databaseService.getDb();

    const maxRow = db
      .prepare('SELECT MAX(version) as max_v FROM artifact_versions WHERE artifact_id = ?')
      .get(existing.id) as { max_v: number | null } | undefined;
    const prevVersion = existing.currentVersion || 1;
    const nextVersion = Math.max(prevVersion, Number(maxRow?.max_v ?? 1)) + 1;

    this.ensureDir();
    const safeName = path.basename(params.name || existing.name);
    const ext = path.extname(safeName) || path.extname(existing.path) || `.${existing.kind}`;
    const filePath = path.join(this.artifactsDir, `${existing.id}_v${nextVersion}${ext}`);
    fs.writeFileSync(filePath, params.buffer);

    const createdAt = new Date().toISOString();
    const nextTitle = params.title || existing.title || safeName;

    db.prepare(`
      UPDATE artifacts
      SET name = ?, title = ?, path = ?, mime = ?, size = ?, current_version = ?
      WHERE id = ?
    `).run(
      safeName,
      nextTitle,
      filePath,
      mime,
      params.buffer.length,
      nextVersion,
      existing.id,
    );

    db.prepare(`
      INSERT INTO artifact_versions (
        id, artifact_id, version, parent_version, source_json, rendered_path, change_summary, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      `${existing.id}-v${nextVersion}`,
      existing.id,
      nextVersion,
      prevVersion,
      JSON.stringify(params.sourceJson),
      filePath,
      params.changeSummary,
      createdAt,
    );

    // Prune versions beyond the most recent 20
    const obsolete = db
      .prepare(
        `SELECT version, rendered_path FROM artifact_versions
         WHERE artifact_id = ?
         ORDER BY version DESC
         LIMIT -1 OFFSET ?`,
      )
      .all(existing.id, MAX_VERSIONS_PER_ARTIFACT) as Array<{
      version: number;
      rendered_path: string;
    }>;

    for (const old of obsolete) {
      db.prepare('DELETE FROM artifact_versions WHERE artifact_id = ? AND version = ?').run(
        existing.id,
        old.version,
      );
      if (old.rendered_path && old.rendered_path !== filePath && fs.existsSync(old.rendered_path)) {
        try {
          fs.unlinkSync(old.rendered_path);
        } catch {
          // Non-fatal cleanup failure
        }
      }
    }

    if (existing.conversationId) {
      this.setActiveArtifact(existing.conversationId, existing.id);
    }

    return this.getArtifact(existing.id);
  }

  getArtifact(id: string): ArtifactRecord {
    if (!SAFE_ARTIFACT_ID.test(id)) {
      throw new NotFoundException('Artifact not found');
    }
    const db = this.databaseService.getDb();
    const row = db.prepare('SELECT * FROM artifacts WHERE id = ?').get(id) as any;
    if (!row || !row.path || !fs.existsSync(row.path)) {
      throw new NotFoundException('Artifact not found');
    }
    return this.mapArtifactRow(row);
  }

  /** Returns the latest stored structured source (`source_json`) for an artifact, or `null`. */
  getLatestVersion<TSource = Record<string, unknown>>(
    artifactId: string,
  ): ArtifactVersionRecord<TSource> | null {
    if (!SAFE_ARTIFACT_ID.test(artifactId)) return null;
    const db = this.databaseService.getDb();
    const artifact = db
      .prepare('SELECT current_version FROM artifacts WHERE id = ?')
      .get(artifactId) as { current_version?: number } | undefined;

    const targetVer = artifact?.current_version;
    const row = (
      typeof targetVer === 'number'
        ? db
            .prepare('SELECT * FROM artifact_versions WHERE artifact_id = ? AND version = ?')
            .get(artifactId, targetVer)
        : null
    ) ||
      (db
        .prepare(
          'SELECT * FROM artifact_versions WHERE artifact_id = ? ORDER BY version DESC LIMIT 1',
        )
        .get(artifactId) as any);

    if (!row) return null;
    return {
      id: row.id,
      artifactId: row.artifact_id,
      version: Number(row.version),
      parentVersion: row.parent_version != null ? Number(row.parent_version) : undefined,
      source: JSON.parse(row.source_json) as TSource,
      renderedPath: row.rendered_path,
      changeSummary: row.change_summary ?? undefined,
      createdAt: row.created_at,
    };
  }

  /** Lists saved versions for an artifact sorted newest first. */
  listVersions(artifactId: string): ArtifactVersionSummary[] {
    const artifact = this.getArtifact(artifactId);
    const db = this.databaseService.getDb();
    const rows = db
      .prepare(
        `SELECT id, artifact_id, version, parent_version, change_summary, created_at
         FROM artifact_versions
         WHERE artifact_id = ?
         ORDER BY version DESC`,
      )
      .all(artifact.id) as any[];

    return rows.map((r) => ({
      id: r.id,
      artifactId: r.artifact_id,
      version: Number(r.version),
      parentVersion: r.parent_version != null ? Number(r.parent_version) : undefined,
      changeSummary: r.change_summary ?? undefined,
      createdAt: r.created_at,
      isCurrent: Number(r.version) === artifact.currentVersion,
    }));
  }

  /** Restores an artifact's head pointer (`path`, `size`, `current_version`) to a saved version. */
  restoreVersion(artifactId: string, version: number): ArtifactRecord {
    const existing = this.getArtifact(artifactId);
    const db = this.databaseService.getDb();
    const row = db
      .prepare('SELECT * FROM artifact_versions WHERE artifact_id = ? AND version = ?')
      .get(existing.id, version) as any;

    if (!row || !row.rendered_path || !fs.existsSync(row.rendered_path)) {
      throw new NotFoundException(`Version v${version} not found for artifact ${artifactId}`);
    }

    const size = fs.statSync(row.rendered_path).size;
    db.prepare(`
      UPDATE artifacts
      SET path = ?, size = ?, current_version = ?
      WHERE id = ?
    `).run(row.rendered_path, size, Number(row.version), existing.id);

    if (existing.conversationId) {
      this.setActiveArtifact(existing.conversationId, existing.id);
    }

    return this.getArtifact(existing.id);
  }

  /** Sets the active artifact pointer for a conversation. */
  setActiveArtifact(conversationId: string, artifactId: string): void {
    if (!conversationId || !SAFE_ARTIFACT_ID.test(artifactId)) return;
    const db = this.databaseService.getDb();
    db.prepare('UPDATE conversations SET active_artifact_id = ? WHERE id = ?').run(
      artifactId,
      conversationId,
    );
  }

  /** Returns the active artifact for a conversation (falling back to most recently created). */
  getActiveArtifact(conversationId: string, preferredArtifactId?: string): ArtifactRecord | null {
    const db = this.databaseService.getDb();
    if (preferredArtifactId && SAFE_ARTIFACT_ID.test(preferredArtifactId)) {
      const row = db
        .prepare('SELECT * FROM artifacts WHERE id = ? AND conversation_id = ?')
        .get(preferredArtifactId, conversationId) as any;
      if (row && row.path && fs.existsSync(row.path)) {
        return this.mapArtifactRow(row);
      }
    }

    const conv = db
      .prepare('SELECT active_artifact_id FROM conversations WHERE id = ?')
      .get(conversationId) as { active_artifact_id?: string } | undefined;

    if (conv?.active_artifact_id) {
      const row = db
        .prepare('SELECT * FROM artifacts WHERE id = ?')
        .get(conv.active_artifact_id) as any;
      if (row && row.path && fs.existsSync(row.path)) {
        return this.mapArtifactRow(row);
      }
    }

    const latest = db
      .prepare(
        `SELECT * FROM artifacts WHERE conversation_id = ? ORDER BY rowid DESC LIMIT 1`,
      )
      .get(conversationId) as any;
    if (latest && latest.path && fs.existsSync(latest.path)) {
      return this.mapArtifactRow(latest);
    }
    return null;
  }

  /** Lists all ready artifacts belonging to a conversation, newest first. */
  listArtifactsForConversation(conversationId: string): ArtifactRecord[] {
    const db = this.databaseService.getDb();
    const rows = db
      .prepare('SELECT * FROM artifacts WHERE conversation_id = ? ORDER BY rowid DESC')
      .all(conversationId) as any[];
    return rows
      .filter((r) => r.path && fs.existsSync(r.path))
      .map((r) => this.mapArtifactRow(r));
  }

  readHtml(id: string): string {
    const rec = this.getArtifact(id);
    return fs.readFileSync(rec.path, 'utf8');
  }

  markOpened(id: string): void {
    if (!SAFE_ARTIFACT_ID.test(id)) return;
    const db = this.databaseService.getDb();
    db.prepare(
      `UPDATE artifacts SET opened_at = COALESCE(opened_at, datetime('now')) WHERE id = ?`,
    ).run(id);
    const row = db
      .prepare('SELECT conversation_id FROM artifacts WHERE id = ?')
      .get(id) as { conversation_id?: string } | undefined;
    if (row?.conversation_id) {
      this.setActiveArtifact(row.conversation_id, id);
    }
  }

  linkMessage(id: string, messageId: string): void {
    if (!SAFE_ARTIFACT_ID.test(id)) return;
    const db = this.databaseService.getDb();
    db.prepare('UPDATE artifacts SET message_id = ? WHERE id = ?').run(messageId, id);
  }
}
