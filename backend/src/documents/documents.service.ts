import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { OllamaService } from '../ollama/ollama.service';
import { VectorStoreService, type VectorChunkRecord } from './vector-store.service';
import { PdfExtractorService } from './pdf-extractor.service';
import type {
  UploadedFileType,
  DocumentDto,
  SearchCitation,
  ExtractedPdfResult,
} from './documents.types';

export type {
  UploadedFileType,
  DocumentDto,
  SearchCitation,
  ExtractedPdfResult,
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
      embeddingModel: 'nomic-embed-text:latest',
      embeddingDimension: 768,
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

  /** Embeds a natural-language query and returns the top matching chunks from LanceDB. */
  async search(query: string, limit = 6): Promise<SearchCitation[]> {
    const cleanQuery = query.trim();
    if (!cleanQuery) return [];

    try {
      const queryVector = await this.ollamaService.generateEmbedding(cleanQuery, 'nomic-embed-text');
      const results = await this.vectorStoreService.search(queryVector, limit);

      return results.map((r, idx) => ({
        index: idx + 1,
        source: r.documentName,
        page: r.page,
        excerpt: r.text,
        distance: r.distance,
      }));
    } catch (err: any) {
      this.logger.error(`Search error: ${err.message}`);
      return [];
    }
  }

  /** Shared helper that embeds chunks via Ollama, inserts into LanceDB, and records metadata in SQLite. */
  private async indexChunksAndSaveDoc(
    fileName: string,
    fileSize: string,
    pageCount: number,
    chunks: Array<{ page: number; text: string }>,
  ): Promise<DocumentDto> {
    const db = this.databaseService.getDb();
    const docId = `doc-${Date.now()}`;
    const now = new Date().toISOString();

    this.logger.log(`Generating embeddings for ${chunks.length} chunks via nomic-embed-text...`);
    const vectorRecords: VectorChunkRecord[] = [];

    for (let idx = 0; idx < chunks.length; idx++) {
      const chunk = chunks[idx];
      const vector = await this.ollamaService.generateEmbedding(chunk.text, 'nomic-embed-text');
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

    db.prepare(`
      INSERT INTO documents (id, name, size, upload_date, status, pages)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(docId, fileName, fileSize, now, 'indexed', pageCount);

    return {
      id: docId,
      name: fileName,
      size: fileSize,
      uploadDate: now,
      status: 'indexed',
      pages: pageCount,
    };
  }

  /** Extracts OCR text from a base64-encoded image via the Python RapidOCR service. */
  extractTextFromImage(base64Image: string): Promise<string> {
    return this.pdfExtractorService.extractTextFromImage(base64Image);
  }
}
