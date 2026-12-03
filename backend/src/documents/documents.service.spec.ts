import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { initializeDatabaseSchema } from '../database/database.schema';
import type { DatabaseService } from '../database/database.service';
import type { OllamaService } from '../ollama/ollama.service';
import type { VectorStoreService } from './vector-store.service';
import type { PdfExtractorService } from './pdf-extractor.service';
import { DocumentsService } from './documents.service';

describe('DocumentsService.probeKnowledgeBase', () => {
  let db: Database.Database;
  let vectorSearchMock: ReturnType<typeof vi.fn>;
  let service: DocumentsService;

  beforeEach(() => {
    db = new Database(':memory:');
    initializeDatabaseSchema(db);
    db.prepare(
      `INSERT INTO documents (id, name, size, upload_date, status, pages, summary, topics)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      'doc-1',
      'cbse_physics.pdf',
      '1.2 MB',
      new Date().toISOString(),
      'indexed',
      12,
      'This document covers Newton laws and rotational dynamics for exams.',
      JSON.stringify(['kinematics', 'torque', 'momentum']),
    );

    vectorSearchMock = vi.fn().mockResolvedValue([]);
    const databaseService = { getDb: () => db } as unknown as DatabaseService;
    const ollamaService = {
      generateEmbedding: vi.fn().mockResolvedValue([0.1, 0.2, 0.3]),
    } as unknown as OllamaService;
    const vectorStoreService = {
      search: vectorSearchMock,
    } as unknown as VectorStoreService;
    const pdfExtractorService = {} as PdfExtractorService;

    service = new DocumentsService(
      databaseService,
      ollamaService,
      vectorStoreService,
      pdfExtractorService,
    );
  });

  afterEach(() => {
    db.close();
  });

  it('ignores stopword overlap on unrelated prompts like image generation', async () => {
    vectorSearchMock.mockResolvedValue([
      {
        id: 'chk-1',
        documentId: 'doc-1',
        documentName: 'cbse_physics.pdf',
        page: 1,
        text: 'Rotational inertia depends on mass distribution.',
        distance: 1.15,
      },
    ]);

    const res = await service.probeKnowledgeBase(
      'generate an image of a sunset mountain for wallpaper',
    );
    expect(res.decision).toBe('direct');
    expect(res.citations).toEqual([]);
  });

  it('uses borderline RAG for real topic matches within distance cap and prunes distant chunks', async () => {
    vectorSearchMock.mockResolvedValue([
      {
        id: 'chk-1',
        documentId: 'doc-1',
        documentName: 'cbse_physics.pdf',
        page: 4,
        text: 'Torque formula tau = r x F.',
        distance: 1.05,
      },
      {
        id: 'chk-2',
        documentId: 'doc-2',
        documentName: 'unrelated_notes.pdf',
        page: 9,
        text: 'Grocery budget list.',
        distance: 1.9,
      },
    ]);

    const res = await service.probeKnowledgeBase('explain torque formula');
    expect(res.decision).toBe('rag');
    expect(res.band).toBe('borderline');
    expect(res.citations).toHaveLength(1);
    expect(res.citations[0].source).toBe('cbse_physics.pdf');
    expect(res.citations[0].index).toBe(1);
    expect(res.citations[0].accuracy).toBe(48);
  });
});

describe('DocumentsService persistent chat PDF saving & selection', () => {
  let db: Database.Database;
  let origCwd: string;
  let tempDir: string;

  beforeEach(() => {
    origCwd = process.cwd();
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-persist-test-'));
    process.chdir(tempDir);
    db = new Database(':memory:');
    initializeDatabaseSchema(db);
  });

  afterEach(() => {
    process.chdir(origCwd);
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('saves chat-uploaded PDFs to disk + KB, deduplicates repeats, and retrieves chunks by documentId', async () => {
    const addChunks = vi.fn().mockResolvedValue(undefined);
    const getChunksByDocumentId = vi.fn().mockResolvedValue([
      {
        id: 'chk-1',
        documentId: 'doc-1',
        documentName: 'cbse_syllabus.pdf',
        page: 1,
        text: 'Unit 1: Electrostatics & Current Electricity (16 Marks).',
        distance: 0.25,
      },
    ]);

    const service = new DocumentsService(
      { getDb: () => db } as unknown as DatabaseService,
      {
        generateEmbedding: vi.fn().mockResolvedValue([0.1, 0.2]),
        complete: vi.fn().mockResolvedValue('{"summary":"CBSE Physics syllabus","topics":["Physics","Syllabus"]}'),
      } as unknown as OllamaService,
      { addChunks, getChunksByDocumentId } as unknown as VectorStoreService,
      {
        chunkPageText: (page: number, text: string) => [{ page, text }],
      } as unknown as PdfExtractorService,
    );

    const pdfBuf = Buffer.from('%PDF-1.4 sample syllabus bytes');
    const saved = await service.ensurePdfIndexedFromChat(
      'cbse_syllabus.pdf',
      pdfBuf,
      [{ page: 1, text: 'Unit 1: Electrostatics & Current Electricity (16 Marks).' }],
      1,
    );

    expect(saved.hasFile).toBe(true);
    expect(saved.fileUrl).toBe(`/api/documents/${saved.id}/file`);
    expect(addChunks).toHaveBeenCalledTimes(1);
    expect(fs.existsSync(service.getDocumentFile(saved.id).filePath)).toBe(true);

    // Repeating same file should reuse existing record without duplicate embedding
    const second = await service.ensurePdfIndexedFromChat(
      'cbse_syllabus.pdf',
      pdfBuf,
      [{ page: 1, text: 'Unit 1: Electrostatics & Current Electricity (16 Marks).' }],
      1,
    );
    expect(second.id).toBe(saved.id);
    expect(addChunks).toHaveBeenCalledTimes(1);

    const citations = await service.getChunksForDocumentIds([saved.id], 'make cbse question paper');
    expect(citations).toHaveLength(1);
    expect(citations[0].source).toBe('cbse_syllabus.pdf');
    expect(citations[0].accuracy).toBe(88);
  });
});
