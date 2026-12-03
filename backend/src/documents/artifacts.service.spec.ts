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
});
