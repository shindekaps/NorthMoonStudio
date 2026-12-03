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
  path: string;
  mime: string;
  size: number;
  status: 'generating' | 'ready' | 'failed';
  openedAt?: string;
  createdAt: string;
}

const SAFE_ARTIFACT_ID = /^[a-zA-Z0-9_-]{4,64}$/;
const MAX_ARTIFACT_BYTES = 25 * 1024 * 1024; // 25 MB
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

  saveArtifact(params: {
    id?: string;
    conversationId?: string;
    messageId?: string;
    kind: ArtifactKind;
    name: string;
    mime: string;
    buffer: Buffer;
  }): ArtifactRecord {
    const mime = (params.mime || 'application/octet-stream').trim();
    if (!ALLOWED_MIME_PREFIXES.some((prefix) => mime.startsWith(prefix))) {
      throw new BadRequestException(`Unsupported artifact MIME type: ${mime}`);
    }
    if (params.buffer.length > MAX_ARTIFACT_BYTES) {
      throw new PayloadTooLargeException(
        `Artifact exceeds max size of ${MAX_ARTIFACT_BYTES} bytes`,
      );
    }

    this.ensureDir();
    const id = params.id && SAFE_ARTIFACT_ID.test(params.id)
      ? params.id
      : `art-${randomUUID().slice(0, 12)}`;
    const safeName = path.basename(params.name || `${id}.${params.kind}`);
    const ext = path.extname(safeName) || `.${params.kind}`;
    const filePath = path.join(this.artifactsDir, `${id}${ext}`);
    fs.writeFileSync(filePath, params.buffer);

    const createdAt = new Date().toISOString();
    const db = this.databaseService.getDb();
    db.prepare(`
      INSERT OR REPLACE INTO artifacts (
        id, conversation_id, message_id, kind, name, path, mime, size, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ready', ?)
    `).run(
      id,
      params.conversationId ?? null,
      params.messageId ?? null,
      params.kind,
      safeName,
      filePath,
      mime,
      params.buffer.length,
      createdAt,
    );

    return {
      id,
      conversationId: params.conversationId,
      messageId: params.messageId,
      kind: params.kind,
      name: safeName,
      path: filePath,
      mime,
      size: params.buffer.length,
      status: 'ready',
      createdAt,
    };
  }

  getArtifact(id: string): ArtifactRecord {
    if (!SAFE_ARTIFACT_ID.test(id)) {
      throw new NotFoundException('Artifact not found');
    }
    const db = this.databaseService.getDb();
    const row = db
      .prepare('SELECT * FROM artifacts WHERE id = ?')
      .get(id) as any;
    if (!row || !row.path || !fs.existsSync(row.path)) {
      throw new NotFoundException('Artifact not found');
    }
    return {
      id: row.id,
      conversationId: row.conversation_id ?? undefined,
      messageId: row.message_id ?? undefined,
      kind: row.kind as ArtifactKind,
      name: row.name,
      path: row.path,
      mime: row.mime,
      size: Number(row.size ?? 0),
      status: row.status,
      openedAt: row.opened_at ?? undefined,
      createdAt: row.created_at,
    };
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
  }

  linkMessage(id: string, messageId: string): void {
    if (!SAFE_ARTIFACT_ID.test(id)) return;
    const db = this.databaseService.getDb();
    db.prepare(`UPDATE artifacts SET message_id = ? WHERE id = ?`).run(
      messageId,
      id,
    );
  }
}
