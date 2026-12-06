import { Injectable, Logger, BadRequestException, NotFoundException } from '@nestjs/common';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { DatabaseService } from '../database/database.service';
import { OllamaService } from '../ollama/ollama.service';
import { GpuPriority } from '../ollama/gpu-scheduler.service';
import { MODEL_ROLES } from '../ollama/model-roles.config';
import { VectorStoreService, type VectorChunkRecord } from './vector-store.service';
import { PdfExtractorService } from './pdf-extractor.service';
import type {
  UploadedFileType,
  DocumentDto,
  SearchCitation,
  ExtractedPdfResult,
  KbManifestEntry,
  RagProbeResult,
} from './documents.types';

export type {
  UploadedFileType,
  DocumentDto,
  SearchCitation,
  ExtractedPdfResult,
  KbManifestEntry,
  RagProbeResult,
} from './documents.types';

/**
 * Orchestrates RAG document management: SQLite metadata CRUD, vector stats,
 * embedding & indexing of PDF/text documents into LanceDB, and semantic search.
 */
@Injectable()
export class DocumentsService {
  private readonly logger = new Logger(DocumentsService.name);
  readonly uploadedDocsDir = path.resolve(process.cwd(), 'data', 'uploaded-docs');

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly ollamaService: OllamaService,
    private readonly vectorStoreService: VectorStoreService,
    private readonly pdfExtractorService: PdfExtractorService,
  ) {}

  private mapDocumentRow(doc: any): DocumentDto {
    const hasFile = Boolean(doc.file_path && fs.existsSync(doc.file_path));
    return {
      id: doc.id,
      name: doc.name,
      size: doc.size,
      uploadDate: doc.upload_date,
      status: doc.status,
      pages: doc.pages,
      summary: doc.summary || undefined,
      topics: this.parseTopics(doc.topics),
      hasFile,
      ...(hasFile ? { fileUrl: `/api/documents/${doc.id}/file` } : {}),
    };
  }

  /** Returns all indexed document metadata rows ordered newest first. */
  getAll(): DocumentDto[] {
    const db = this.databaseService.getDb();
    const docs = db.prepare('SELECT * FROM documents ORDER BY upload_date DESC').all() as any[];
    return docs.map((doc) => this.mapDocumentRow(doc));
  }

  /** Returns a compact Knowledge Base manifest (title, summary, topics) for all indexed docs. */
  getKbManifest(): KbManifestEntry[] {
    const db = this.databaseService.getDb();
    const docs = db
      .prepare('SELECT id, name, pages, summary, topics FROM documents ORDER BY upload_date DESC')
      .all() as any[];

    return docs.map((doc) => ({
      id: doc.id,
      name: doc.name,
      pages: doc.pages,
      summary: doc.summary || `Uploaded document: ${doc.name}`,
      topics: this.parseTopics(doc.topics),
    }));
  }

  /** Returns aggregate document/chunk counts and vector store configuration metadata. */
  async getStats() {
    const db = this.databaseService.getDb();
    const docCountRow = db.prepare('SELECT COUNT(*) as count FROM documents').get() as any;
    const chunkCount = await this.vectorStoreService.getChunkCount();
    return {
      totalDocuments: docCountRow?.count || 0,
      totalChunks: chunkCount,
      embeddingModel: MODEL_ROLES.embed,
      embeddingDimension: MODEL_ROLES.embed.includes('bge-m3') ? 1024 : 768,
      vectorStore: 'LanceDB (Native Disk ANN)',
      storagePath: 'backend/data/lancedb',
      activeGrounding: true,
    };
  }

  /** Delegates ephemeral PDF page extraction for chat attachments. */
  extractPdfPages(buffer: Buffer, fileName: string): Promise<ExtractedPdfResult> {
    return this.pdfExtractorService.extractPdfPages(buffer, fileName);
  }

  /** Chunks raw Markdown or plain text, computes embeddings, and indexes into LanceDB + SQLite. */
  async processAndSaveText(title: string, content: string): Promise<DocumentDto> {
    const cleanTitle = (title || 'Technical Notes').trim();
    const fileName =
      cleanTitle.endsWith('.md') || cleanTitle.endsWith('.txt') ? cleanTitle : `${cleanTitle}.md`;
    const cleanText = (content || '').trim();
    if (!cleanText) {
      throw new BadRequestException('Text content cannot be empty.');
    }

    const bytes = Buffer.byteLength(cleanText, 'utf8');
    const fileSize = `${(bytes / 1024).toFixed(1)} KB`;
    const chunks = this.pdfExtractorService.chunkPageText(1, cleanText);

    return this.indexChunksAndSaveDoc(fileName, fileSize, 1, chunks);
  }

  private persistPdfFile(docId: string, originalName: string, buffer: Buffer): string {
    if (!fs.existsSync(this.uploadedDocsDir)) {
      fs.mkdirSync(this.uploadedDocsDir, { recursive: true });
    }
    const safeName = path.basename(originalName || `${docId}.pdf`).replace(/[^a-zA-Z0-9._-]/g, '_');
    const filePath = path.join(this.uploadedDocsDir, `${docId}_${safeName}`);
    fs.writeFileSync(filePath, buffer);
    return filePath;
  }

  /** Returns the stored original PDF file path and filename for a document ID. */
  getDocumentFile(id: string): { filePath: string; name: string } {
    const db = this.databaseService.getDb();
    const row = db
      .prepare('SELECT id, name, file_path FROM documents WHERE id = ?')
      .get(id) as { id: string; name: string; file_path?: string } | undefined;
    if (!row || !row.file_path || !fs.existsSync(row.file_path)) {
      throw new NotFoundException(`Saved PDF file for document '${id}' not found`);
    }
    return { filePath: row.file_path, name: row.name };
  }

  /** Extracts text from an uploaded PDF, saves the raw PDF, embeds chunks, and stores in LanceDB. */
  async processAndSavePdf(file: UploadedFileType): Promise<DocumentDto> {
    const fileSize = `${(file.size / (1024 * 1024)).toFixed(1)} MB`;
    let pageCount = 1;
    const extractedChunks: Array<{ page: number; text: string }> = [];

    try {
      const pdfData = await this.pdfExtractorService.extractPdfPages(
        file.buffer,
        file.originalname,
      );
      pageCount = pdfData.pageCount;
      for (const p of pdfData.pages) {
        extractedChunks.push(...this.pdfExtractorService.chunkPageText(p.page, p.text));
      }
    } catch (err: any) {
      this.logger.error(`Error parsing PDF ${file.originalname}: ${err.message}`);
      throw new BadRequestException(`Failed to extract text from PDF: ${err.message}`);
    }

    if (extractedChunks.length === 0) {
      throw new BadRequestException(
        `No extractable text found in "${file.originalname}". It may be a scanned/image-only PDF without an available vision OCR model.`,
      );
    }

    const docId = `doc-${Date.now()}`;
    const filePath = this.persistPdfFile(docId, file.originalname, file.buffer);
    return this.indexChunksAndSaveDoc(
      file.originalname,
      fileSize,
      pageCount,
      extractedChunks,
      filePath,
      docId,
    );
  }

  /**
   * Saves a PDF uploaded inside chat to disk and ensures it is indexed in SQLite + LanceDB
   * so it can be reused across future conversations (e.g. syllabus selection).
   */
  async ensurePdfIndexedFromChat(
    fileName: string,
    buffer: Buffer,
    pages: Array<{ page: number; text: string }>,
    pageCount?: number,
  ): Promise<DocumentDto> {
    const cleanName = path.basename(fileName || 'uploaded.pdf');
    const fileSize = `${Math.max(buffer.length / (1024 * 1024), 0.1).toFixed(1)} MB`;
    const db = this.databaseService.getDb();

    const existing = db
      .prepare('SELECT * FROM documents WHERE name = ? AND size = ? ORDER BY upload_date DESC LIMIT 1')
      .get(cleanName, fileSize) as any;

    if (existing) {
      if (!existing.file_path || !fs.existsSync(existing.file_path)) {
        const savedPath = this.persistPdfFile(existing.id, cleanName, buffer);
        db.prepare('UPDATE documents SET file_path = ? WHERE id = ?').run(savedPath, existing.id);
        existing.file_path = savedPath;
      }
      return this.mapDocumentRow(existing);
    }

    const chunks: Array<{ page: number; text: string }> = [];
    for (const p of pages) {
      chunks.push(...this.pdfExtractorService.chunkPageText(p.page, p.text));
    }
    if (chunks.length === 0) {
      chunks.push({ page: 1, text: `Uploaded PDF document: ${cleanName}` });
    }

    const docId = `doc-${Date.now()}`;
    const filePath = this.persistPdfFile(docId, cleanName, buffer);
    return this.indexChunksAndSaveDoc(
      cleanName,
      fileSize,
      pageCount || pages.length || 1,
      chunks,
      filePath,
      docId,
    );
  }

  /**
   * Retrieves relevant chunks specifically from user-selected KB documents
   * (e.g. selecting a saved syllabus PDF in a new conversation).
   */
  async getChunksForDocumentIds(docIds: string[], query: string): Promise<SearchCitation[]> {
    const cleanIds = Array.from(new Set(docIds.map((id) => String(id).trim()).filter(Boolean)));
    if (cleanIds.length === 0) return [];

    let queryVector: number[] | undefined;
    const cleanQuery = (query || '').trim();
    if (cleanQuery) {
      try {
        queryVector = await this.ollamaService.generateEmbedding(cleanQuery, MODEL_ROLES.embed);
      } catch {
        queryVector = undefined;
      }
    }

    const citations: SearchCitation[] = [];
    const perDocLimit = cleanIds.length === 1 ? 10 : 5;

    for (const docId of cleanIds) {
      const results = await this.vectorStoreService.getChunksByDocumentId(
        docId,
        queryVector,
        perDocLimit,
      );
      if (results.length > 0) {
        for (const r of results) {
          citations.push({
            index: citations.length + 1,
            source: r.documentName,
            page: r.page,
            excerpt: r.text,
            distance: r.distance,
            accuracy: this.distanceToAccuracy(r.distance) ?? 90,
          });
        }
        continue;
      }

      // Fallback if LanceDB vectors are empty/unavailable: read from saved PDF file on disk
      try {
        const saved = this.getDocumentFile(docId);
        const buf = fs.readFileSync(saved.filePath);
        const extracted = await this.pdfExtractorService.extractPdfPages(buf, saved.name);
        for (const p of extracted.pages.slice(0, perDocLimit)) {
          if (!p.text.trim()) continue;
          citations.push({
            index: citations.length + 1,
            source: saved.name,
            page: p.page,
            excerpt: p.text.slice(0, 1200),
            accuracy: 95,
          });
        }
      } catch {
        // Ignore missing disk fallback
      }
    }

    return citations;
  }

  /** Removes a document from SQLite, deletes its saved PDF file, and purges LanceDB vectors. */
  async delete(id: string): Promise<void> {
    const db = this.databaseService.getDb();
    const row = db
      .prepare('SELECT file_path FROM documents WHERE id = ?')
      .get(id) as { file_path?: string } | undefined;
    db.prepare('DELETE FROM documents WHERE id = ?').run(id);
    await this.vectorStoreService.deleteByDocumentId(id);
    if (row?.file_path && fs.existsSync(row.file_path)) {
      try {
        fs.unlinkSync(row.file_path);
      } catch {
        // Non-fatal cleanup
      }
    }
  }

  /**
   * Converts LanceDB squared L2 distance (`2 * (1 - cos)`) for unit-normalized
   * embeddings into a bounded `0`–`100` match accuracy percentage.
   */
  private distanceToAccuracy(distance: number | undefined): number | undefined {
    if (typeof distance !== 'number' || !Number.isFinite(distance)) {
      return undefined;
    }
    return Math.max(0, Math.min(100, Math.round((1 - distance / 2) * 100)));
  }

  /** Embeds a natural-language query and returns the top matching chunks from LanceDB. */
  async search(query: string, limit = 6): Promise<SearchCitation[]> {
    const cleanQuery = query.trim();
    if (!cleanQuery) return [];

    try {
      const queryVector = await this.ollamaService.generateEmbedding(cleanQuery, MODEL_ROLES.embed);
      const results = await this.vectorStoreService.search(queryVector, limit);

      return results.map((r, idx) => ({
        index: idx + 1,
        source: r.documentName,
        page: r.page,
        excerpt: r.text,
        distance: r.distance,
        accuracy: this.distanceToAccuracy(r.distance),
      }));
    } catch (err: any) {
      this.logger.error(`Search error: ${err.message}`);
      return [];
    }
  }

  /**
   * Probes the Knowledge Base using CPU `bge-m3` embeddings + fast KB manifest check:
   * - High match (`topDistance <= highThreshold` or manifest keyword match): attach RAG excerpts immediately (<100ms).
   * - Low match (`topDistance > lowThreshold` and no manifest match): direct answer without RAG.
   */
  async probeKnowledgeBase(query: string, _judgeModel?: string): Promise<RagProbeResult> {
    const manifest = this.getKbManifest();
    if (manifest.length === 0) {
      return { decision: 'direct', band: 'low', citations: [] };
    }

    const citations = await this.search(query, 6);
    if (citations.length === 0) {
      return { decision: 'direct', band: 'low', citations: [] };
    }

    const topDistance = citations[0].distance ?? 999;
    const highThreshold = Number(process.env.RAG_HIGH_DISTANCE ?? 0.85);
    const borderlineMaxDistance = Number(process.env.RAG_BORDERLINE_MAX_DISTANCE ?? 1.25);

    const filterRelevantCitations = (items: SearchCitation[]): SearchCitation[] => {
      const maxChunkDistance = Math.max(highThreshold * 1.15, topDistance + 0.35);
      const kept = items.filter((c) => (c.distance ?? 0) <= maxChunkDistance);
      return (kept.length > 0 ? kept : items.slice(0, 1)).map((c, idx) => ({
        ...c,
        index: idx + 1,
      }));
    };

    if (topDistance <= highThreshold) {
      return {
        decision: 'rag',
        band: 'high',
        topDistance,
        citations: filterRelevantCitations(citations),
      };
    }

    // Fast keyword overlap against KB manifest (name, summary, topics), ignoring generic stopwords
    const STOPWORDS = new Set([
      'the', 'and', 'for', 'with', 'from', 'that', 'this', 'these', 'those',
      'into', 'your', 'about', 'what', 'when', 'where', 'which', 'who', 'how',
      'can', 'could', 'would', 'should', 'will', 'are', 'was', 'were', 'been',
      'have', 'has', 'had', 'make', 'create', 'generate', 'build', 'show',
      'draw', 'design', 'write', 'give', 'using', 'use', 'image', 'picture',
      'photo', 'illustration', 'document', 'file', 'page', 'pdf', 'app',
    ]);
    const tokens = query
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 3 && !STOPWORDS.has(t));
    const manifestWords = new Set(
      manifest
        .map((d) => `${d.name} ${d.summary} ${d.topics.join(' ')}`.toLowerCase())
        .join(' ')
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 3),
    );
    const hasManifestMatch =
      tokens.length > 0 && tokens.some((t) => manifestWords.has(t));

    if (hasManifestMatch && topDistance <= borderlineMaxDistance) {
      return {
        decision: 'rag',
        band: 'borderline',
        topDistance,
        citations: filterRelevantCitations(citations),
      };
    }

    return { decision: 'direct', band: 'low', topDistance, citations: [] };
  }

  /** Shared helper that embeds chunks via Ollama, generates a doc card, and saves to LanceDB + SQLite. */
  private async indexChunksAndSaveDoc(
    fileName: string,
    fileSize: string,
    pageCount: number,
    chunks: Array<{ page: number; text: string }>,
    filePath?: string,
    explicitDocId?: string,
  ): Promise<DocumentDto> {
    const db = this.databaseService.getDb();
    const docId = explicitDocId || `doc-${Date.now()}`;
    const now = new Date().toISOString();

    this.logger.log(`Generating embeddings for ${chunks.length} chunks via ${MODEL_ROLES.embed}...`);
    const vectorRecords: VectorChunkRecord[] = [];

    for (let idx = 0; idx < chunks.length; idx++) {
      const chunk = chunks[idx];
      const vector = await this.ollamaService.generateEmbedding(chunk.text, MODEL_ROLES.embed);
      vectorRecords.push({
        id: `chk-${docId}-${idx + 1}`,
        documentId: docId,
        documentName: fileName,
        page: chunk.page,
        text: chunk.text,
        vector,
      });
    }

    await this.vectorStoreService.addChunks(vectorRecords);

    const docCard = await this.generateDocCard(fileName, chunks);

    db.prepare(`
      INSERT INTO documents (id, name, size, upload_date, status, pages, summary, topics, file_path)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      docId,
      fileName,
      fileSize,
      now,
      'indexed',
      pageCount,
      docCard.summary,
      JSON.stringify(docCard.topics),
      filePath ?? null,
    );

    const hasFile = Boolean(filePath && fs.existsSync(filePath));
    return {
      id: docId,
      name: fileName,
      size: fileSize,
      uploadDate: now,
      status: 'indexed',
      pages: pageCount,
      summary: docCard.summary,
      topics: docCard.topics,
      hasFile,
      ...(hasFile ? { fileUrl: `/api/documents/${docId}/file` } : {}),
    };
  }

  private async generateDocCard(
    fileName: string,
    chunks: Array<{ page: number; text: string }>,
  ): Promise<{ summary: string; topics: string[] }> {
    const sample = chunks
      .slice(0, 3)
      .map((c) => c.text)
      .join('\n\n')
      .slice(0, 2400);

    try {
      const raw = await this.ollamaService.complete({
        model: MODEL_ROLES.chat,
        priority: GpuPriority.BACKGROUND,
        format: 'json',
        temperature: 0.1,
        numCtx: 8192,
        numPredict: 200,
        repeatPenalty: 1.05,
        think: false,
        label: 'doc-card',
        timeoutMs: 30_000,
        messages: [
          {
            role: 'system',
            content:
              'Summarize the uploaded document in 1-2 sentences and list 3-6 short topic keywords. Reply ONLY with JSON: {"summary":"...","topics":["..."]}.',
          },
          {
            role: 'user',
            content: `Filename: ${fileName}\n\nExcerpt:\n${sample}`,
          },
        ],
      });
      const parsed = JSON.parse(raw) as { summary?: string; topics?: unknown };
      const summary =
        typeof parsed?.summary === 'string' && parsed.summary.trim()
          ? parsed.summary.trim()
          : sample.slice(0, 180).replace(/\s+/g, ' ');
      const topics = Array.isArray(parsed?.topics)
        ? parsed.topics.map((t) => String(t).trim()).filter(Boolean).slice(0, 6)
        : [];
      return { summary, topics };
    } catch {
      return {
        summary: sample.slice(0, 180).replace(/\s+/g, ' ') || `Document: ${fileName}`,
        topics: [],
      };
    }
  }

  private parseTopics(raw: unknown): string[] {
    if (typeof raw !== 'string' || !raw.trim()) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return [];
    }
  }

  /** Extracts OCR text from a base64-encoded image via the Python RapidOCR service. */
  extractTextFromImage(base64Image: string): Promise<string> {
    return this.pdfExtractorService.extractTextFromImage(base64Image);
  }
}
