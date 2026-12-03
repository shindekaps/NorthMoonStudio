import { Injectable, Logger, BadRequestException } from '@nestjs/common';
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

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly ollamaService: OllamaService,
    private readonly vectorStoreService: VectorStoreService,
    private readonly pdfExtractorService: PdfExtractorService,
  ) {}

  /** Returns all indexed document metadata rows ordered newest first. */
  getAll(): DocumentDto[] {
    const db = this.databaseService.getDb();
    const docs = db.prepare('SELECT * FROM documents ORDER BY upload_date DESC').all() as any[];
    return docs.map((doc) => ({
      id: doc.id,
      name: doc.name,
      size: doc.size,
      uploadDate: doc.upload_date,
      status: doc.status,
      pages: doc.pages,
      summary: doc.summary || undefined,
      topics: this.parseTopics(doc.topics),
    }));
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

  /** Extracts text from an uploaded PDF, embeds chunks via Ollama, and stores vectors in LanceDB. */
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

    return this.indexChunksAndSaveDoc(file.originalname, fileSize, pageCount, extractedChunks);
  }

  /** Removes a document from SQLite and deletes all of its chunk vectors from LanceDB. */
  async delete(id: string): Promise<void> {
    const db = this.databaseService.getDb();
    db.prepare('DELETE FROM documents WHERE id = ?').run(id);
    await this.vectorStoreService.deleteByDocumentId(id);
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
  ): Promise<DocumentDto> {
    const db = this.databaseService.getDb();
    const docId = `doc-${Date.now()}`;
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
      INSERT INTO documents (id, name, size, upload_date, status, pages, summary, topics)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      docId,
      fileName,
      fileSize,
      now,
      'indexed',
      pageCount,
      docCard.summary,
      JSON.stringify(docCard.topics),
    );

    return {
      id: docId,
      name: fileName,
      size: fileSize,
      uploadDate: now,
      status: 'indexed',
      pages: pageCount,
      summary: docCard.summary,
      topics: docCard.topics,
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
