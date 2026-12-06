/**
 * Shape of an uploaded file buffer provided by Multer (`FileInterceptor`).
 */
export interface UploadedFileType {
  fieldname: string;
  originalname: string;
  encoding: string;
  mimetype: string;
  buffer: Buffer;
  size: number;
}

/**
 * Document metadata record stored in SQLite and returned by `/api/documents`.
 */
export interface DocumentDto {
  id: string;
  name: string;
  size: string;
  uploadDate: string;
  status: string;
  pages: number;
  summary?: string;
  topics?: string[];
  hasFile?: boolean;
  fileUrl?: string;
}

/**
 * Compact Knowledge Base manifest entry used by the RAG score-gate judge.
 */
export interface KbManifestEntry {
  id: string;
  name: string;
  pages: number;
  summary: string;
  topics: string[];
}

/**
 * Result of probing the Knowledge Base with the score gate.
 */
export interface RagProbeResult {
  decision: 'rag' | 'direct';
  band: 'high' | 'borderline' | 'low';
  topDistance?: number;
  citations: SearchCitation[];
}

/**
 * Ranked vector search match returned by RAG retrieval.
 */
export interface SearchCitation {
  index: number;
  source: string;
  page: number;
  excerpt: string;
  distance?: number;
  /** Cosine similarity match accuracy percentage (`0`–`100`). */
  accuracy?: number;
}

/**
 * Extracted per-page text output from a PDF buffer.
 */
export interface ExtractedPdfResult {
  pageCount: number;
  pages: Array<{ page: number; text: string }>;
}
