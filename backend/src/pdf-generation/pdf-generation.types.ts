/**
 * Supported input formats for PDF compilation.
 */
export type PdfInputFormat = 'markdown' | 'html';

/**
 * Request payload for `POST /api/pdf/generate`.
 */
export interface GeneratePdfDto {
  title?: string;
  content: string;
  format?: PdfInputFormat;
  pageSize?: 'A4' | 'Letter';
}

/**
 * Result returned after compiling and saving a PDF file.
 */
export interface GeneratedPdfResult {
  id: string;
  filename: string;
  pdfUrl: string;
  title: string;
  sizeBytes: number;
}
