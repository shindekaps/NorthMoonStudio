import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { OllamaService } from '../ollama/ollama.service';
import { VectorStoreService, type VectorChunkRecord } from './vector-store.service';
import { PDFParse } from 'pdf-parse';
import * as path from 'node:path';
import * as fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export interface UploadedFileType {
  fieldname: string;
  originalname: string;
  encoding: string;
  mimetype: string;
  buffer: Buffer;
  size: number;
}

export interface DocumentDto {
  id: string;
  name: string;
  size: string;
  uploadDate: string;
  status: string;
  pages: number;
}

export interface SearchCitation {
  index: number;
  source: string;
  page: number;
  excerpt: string;
  distance?: number;
}

/**
 * Orchestrates RAG document ingestion (PDF text extraction, Vision OCR fallback for
 * scanned pages, Markdown/text notes), `nomic-embed-text` embedding, and LanceDB search.
 */
@Injectable()
export class DocumentsService {
  private readonly logger = new Logger(DocumentsService.name);

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly ollamaService: OllamaService,
    private readonly vectorStoreService: VectorStoreService,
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

  /** Chunks raw Markdown or plain text, computes embeddings, and indexes into LanceDB + SQLite. */
  async processAndSaveText(title: string, content: string): Promise<DocumentDto> {
    const cleanTitle = (title || 'Technical Notes').trim();
    const fileName = cleanTitle.endsWith('.md') || cleanTitle.endsWith('.txt') ? cleanTitle : `${cleanTitle}.md`;
    const cleanText = (content || '').trim();
    if (!cleanText) {
      throw new Error('Text content cannot be empty.');
    }

    const db = this.databaseService.getDb();
    const docId = `doc-${Date.now()}`;
    const bytes = Buffer.byteLength(cleanText, 'utf8');
    const fileSize = `${(bytes / 1024).toFixed(1)} KB`;
    const now = new Date().toISOString();

    // Split text into ~350 character chunks preserving sentence boundaries
    const sentences = cleanText.split(/(?<=[.?!])\s+/);
    const extractedChunks: Array<{ page: number; text: string }> = [];
    let current = '';

    for (const s of sentences) {
      if ((current + ' ' + s).length > 350 && current) {
        extractedChunks.push({ page: 1, text: current.trim() });
        current = s;
      } else {
        current += (current ? ' ' : '') + s;
      }
    }
    if (current.trim()) {
      extractedChunks.push({ page: 1, text: current.trim() });
    }

    if (extractedChunks.length === 0) {
      extractedChunks.push({ page: 1, text: cleanText });
    }

    const vectorRecords: VectorChunkRecord[] = [];
    for (let idx = 0; idx < extractedChunks.length; idx++) {
      const chunk = extractedChunks[idx];
      const vector = await this.ollamaService.generateEmbedding(chunk.text, 'nomic-embed-text');
      vectorRecords.push({
        id: `chk-${docId}-${idx + 1}`,
        documentId: docId,
        documentName: fileName,
        page: 1,
        text: chunk.text,
        vector,
      });
    }

    await this.vectorStoreService.addChunks(vectorRecords);

    db.prepare(`
      INSERT INTO documents (id, name, size, upload_date, status, pages)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(docId, fileName, fileSize, now, 'indexed', 1);

    return {
      id: docId,
      name: fileName,
      size: fileSize,
      uploadDate: now,
      status: 'indexed',
      pages: 1,
    };
  }

  /**
   * Extracts per-page text from an in-memory PDF buffer, falling back to local
   * Vision OCR on scanned or watermark-only pages. Used both for persistent RAG
   * indexing and ephemeral chat PDF attachments.
   */
  async extractPdfPages(
    buffer: Buffer,
    fileName: string,
  ): Promise<{ pageCount: number; pages: Array<{ page: number; text: string }> }> {
    const fontsDir = path.resolve(process.cwd(), 'node_modules', 'pdfjs-dist', 'standard_fonts');
    const standardFontDataUrl = fs.existsSync(fontsDir)
      ? `${pathToFileURL(fontsDir).href}/`
      : undefined;

    const parser = new PDFParse({
      data: new Uint8Array(buffer),
      ...(standardFontDataUrl ? { standardFontDataUrl } : {}),
    });

    const textResult = await parser.getText();
    const pageCount = textResult.total || 1;
    const pages: Array<{ page: number; text: string }> = [];
    const pagesNeedingOcr: number[] = [];

    if (Array.isArray(textResult.pages) && textResult.pages.length > 0) {
      for (let pIdx = 0; pIdx < textResult.pages.length; pIdx++) {
        const pageNum = pIdx + 1;
        const rawPageText = textResult.pages[pIdx].text || '';
        const meaningfulText = rawPageText
          .replace(/scanned\s+(by|with)\s+camscanner/gi, '')
          .replace(/\s+/g, ' ')
          .trim();

        if (meaningfulText.length >= 80) {
          pages.push({ page: pageNum, text: rawPageText });
        } else {
          pagesNeedingOcr.push(pageNum);
        }
      }
    } else {
      for (let p = 1; p <= pageCount; p++) pagesNeedingOcr.push(p);
    }

    if (pagesNeedingOcr.length > 0) {
      this.logger.log(
        `Pages [${pagesNeedingOcr.join(', ')}] in ${fileName} appear scanned/watermark-only; running Vision OCR...`,
      );
      const shots = await parser.getScreenshot({ scale: 2, partial: pagesNeedingOcr });
      if (Array.isArray(shots?.pages)) {
        for (const shot of shots.pages) {
          if (!shot.data) continue;
          const b64 = Buffer.from(shot.data).toString('base64');
          const ocrText = await this.ollamaService.extractTextFromImage(b64);
          if (ocrText) {
            pages.push({ page: shot.pageNumber || 1, text: ocrText });
          }
        }
      }
    }

    await parser.destroy?.();
    pages.sort((a, b) => a.page - b.page);
    return { pageCount, pages };
  }

  /**
   * Extracts text from an uploaded PDF (falling back to Vision OCR on scanned or
   * watermark-only pages), embeds chunks via Ollama, and stores vectors in LanceDB.
   */
  async processAndSavePdf(file: UploadedFileType): Promise<DocumentDto> {
    const db = this.databaseService.getDb();
    const docId = `doc-${Date.now()}`;
    const fileSize = `${(file.size / (1024 * 1024)).toFixed(1)} MB`;
    const now = new Date().toISOString();

    let pageCount = 1;
    const extractedChunks: Array<{ page: number; text: string }> = [];

    const chunkPageText = (page: number, rawText: string) => {
      // Preserve newlines so Markdown tables and row alignment remain intact;
      // 1200-char chunks keep full marksheet/table sections together with their column headers.
      const lines = (rawText || '')
        .split(/\r?\n/)
        .map((l) => l.replace(/[ \t]+/g, ' ').trim())
        .filter(Boolean);
      if (lines.length === 0) return;

      let current = '';
      for (const line of lines) {
        if ((current + '\n' + line).length > 1200 && current) {
          extractedChunks.push({ page, text: current.trim() });
          current = line;
        } else {
          current += (current ? '\n' : '') + line;
        }
      }
      if (current.trim()) {
        extractedChunks.push({ page, text: current.trim() });
      }
    };

    try {
      const pdfData = await this.extractPdfPages(file.buffer, file.originalname);
      pageCount = pdfData.pageCount;
      for (const p of pdfData.pages) {
        chunkPageText(p.page, p.text);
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

    // 1. Compute real 768-dimensional embeddings via Ollama nomic-embed-text
    this.logger.log(`Generating embeddings for ${extractedChunks.length} chunks via nomic-embed-text...`);
    const vectorRecords: VectorChunkRecord[] = [];

    for (let idx = 0; idx < extractedChunks.length; idx++) {
      const chunk = extractedChunks[idx];
      const vector = await this.ollamaService.generateEmbedding(chunk.text, 'nomic-embed-text');
      vectorRecords.push({
        id: `chk-${docId}-${idx + 1}`,
        documentId: docId,
        documentName: file.originalname,
        page: chunk.page,
        text: chunk.text,
        vector,
      });
    }

    // 2. Insert vectors into LanceDB
    await this.vectorStoreService.addChunks(vectorRecords);

    // 3. Insert metadata into SQLite
    db.prepare(`
      INSERT INTO documents (id, name, size, upload_date, status, pages)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(docId, file.originalname, fileSize, now, 'indexed', pageCount);

    return {
      id: docId,
      name: file.originalname,
      size: fileSize,
      uploadDate: now,
      status: 'indexed',
      pages: pageCount,
    };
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
      // 1. Generate query embedding with nomic-embed-text
      const queryVector = await this.ollamaService.generateEmbedding(cleanQuery, 'nomic-embed-text');

      // 2. Query LanceDB vector index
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
}
