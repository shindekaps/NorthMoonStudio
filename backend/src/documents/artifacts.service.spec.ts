import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { initializeDatabaseSchema } from '../database/database.schema';
import type { DatabaseService } from '../database/database.service';
import { ArtifactsController } from './artifacts.controller';
import { ArtifactsService } from './artifacts.service';

describe('ArtifactsService & ArtifactsController', () => {
  let db: Database.Database;
  let origCwd: string;
  let tempDir: string;
  let service: ArtifactsService;
  let controller: ArtifactsController;

  beforeEach(() => {
    origCwd = process.cwd();
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'artifacts-test-'));
    process.chdir(tempDir);

    db = new Database(':memory:');
    initializeDatabaseSchema(db);
    service = new ArtifactsService({ getDb: () => db } as unknown as DatabaseService);
    controller = new ArtifactsController(service);
  });

  afterEach(() => {
    process.chdir(origCwd);
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('saves, links, reads, and marks HTML artifacts opened with strict CSP preview', () => {
    const rec = service.saveArtifact({
      conversationId: 'conv-1',
      kind: 'html',
      name: 'habit-tracker.html',
      mime: 'text/html; charset=utf-8',
      buffer: Buffer.from('<!DOCTYPE html><html><body><h1>HabitFlow</h1></body></html>'),
    });

    expect(rec.id).toMatch(/^art-/);
    service.linkMessage(rec.id, 'msg-1');

    const headers: Record<string, string> = {};
    let sentType = '';
    let sentBody = '';
    const mockRes = {
      setHeader: vi.fn((k: string, v: string) => {
        headers[k] = v;
      }),
      type: vi.fn((t: string) => {
        sentType = t;
        return mockRes;
      }),
      send: vi.fn((body: string) => {
        sentBody = body;
      }),
    };

    controller.preview(rec.id, mockRes as any);

    expect(headers['Content-Security-Policy']).toContain("default-src 'none'");
    expect(headers['Content-Security-Policy']).toContain("script-src 'unsafe-inline'");
    expect(sentType).toContain('text/html');
    expect(sentBody).toContain('<h1>HabitFlow</h1>');

    const codeRes = controller.getCode(rec.id);
    expect(codeRes.code).toContain('<h1>HabitFlow</h1>');

    const updated = service.getArtifact(rec.id);
    expect(updated.messageId).toBe('msg-1');
    expect(updated.openedAt).toBeTruthy();
  });

  it('tracks artifact versions, active conversation pointer, and restores prior versions', () => {
    db.prepare(
      `INSERT INTO conversations (id, title, category, model, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run('conv-rev', 'Rev test', 'Today', 'qwen3:14b', '2026-01-01', '2026-01-01');

    const v1 = service.saveArtifact({
      conversationId: 'conv-rev',
      kind: 'html',
      name: 'app.html',
      title: 'Habit App',
      mime: 'text/html; charset=utf-8',
      buffer: Buffer.from('<section data-screen="home">V1</section>'),
      sourceJson: { kind: 'ui', screens: { home: 'v1' } },
      changeSummary: 'Initial v1',
    });
    expect(v1.currentVersion).toBe(1);
    expect(service.getActiveArtifact('conv-rev')?.id).toBe(v1.id);

    const v2 = service.saveRevision({
      artifactId: v1.id,
      buffer: Buffer.from('<section data-screen="home">V2</section>'),
      sourceJson: { kind: 'ui', screens: { home: 'v2' } },
      changeSummary: 'Updated home copy',
    });
    expect(v2.currentVersion).toBe(2);
    expect(service.readHtml(v1.id)).toContain('V2');
    expect(service.listVersions(v1.id)).toHaveLength(2);

    const restored = controller.restoreVersion(v1.id, '1');
    expect(restored.artifact.currentVersion).toBe(1);
    expect(service.readHtml(v1.id)).toContain('V1');
  });
});
