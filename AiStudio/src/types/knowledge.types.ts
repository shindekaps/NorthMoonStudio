/**
 * Extracted text chunk from an indexed local document.
 */
export interface DocumentChunk {
  id: string;
  page: number;
  text: string;
}

/**
 * Indexed document metadata and its parsed chunks for RAG retrieval.
 */
export interface DocumentItem {
  id: string;
  name: string;
  size: string;
  uploadDate: string;
  status: "indexing" | "indexed" | "failed";
  pages: number;
  chunks: DocumentChunk[];
  hasFile?: boolean;
  fileUrl?: string;
}

/**
 * Persistent user preference or instruction injected into system prompts.
 */
export interface MemoryRule {
  id: string;
  rule: string;
  createdAt: string;
  enabled: boolean;
}
