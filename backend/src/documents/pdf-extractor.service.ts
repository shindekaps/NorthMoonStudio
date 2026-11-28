import { Injectable, Logger } from '@nestjs/common';
import type { ExtractedPdfResult } from './documents.types';

/**
 * Delegates PDF text/OCR extraction and image OCR to the Python AI service
 * (`PyMuPDF` + `RapidOCR`) and provides table-preserving text chunking.
 */
@Injectable()
export class PdfExtractorService {
  private readonly logger = new Logger(PdfExtractorService.name);
  private readonly pythonServiceUrl = (
    process.env.PYTHON_AI_URL ||
    process.env.SD_WEBUI_URL ||
    'http://127.0.0.1:7860'
  ).replace(/\/+$/, '');

  /**
   * Splits a page's text into ~1200-character chunks while preserving newlines
   * so Markdown tables and column headers stay aligned with their rows.
   */
  chunkPageText(page: number, rawText: string): Array<{ page: number; text: string }> {
    const lines = (rawText || '')
      .split(/\r?\n/)
      .map((l) => l.replace(/[ \t]+/g, ' ').trim())
      .filter(Boolean);
    if (lines.length === 0) return [];

    const chunks: Array<{ page: number; text: string }> = [];
    let current = '';

    for (const line of lines) {
      if ((current + '\n' + line).length > 1200 && current) {
        chunks.push({ page, text: current.trim() });
        current = line;
      } else {
        current += (current ? '\n' : '') + line;
      }
    }
    if (current.trim()) {
      chunks.push({ page, text: current.trim() });
    }

    return chunks;
  }

  /**
   * Extracts text from a base64-encoded image using the Python RapidOCR service.
   */
  async extractTextFromImage(base64Image: string): Promise<string> {
    this.logger.log(`Forwarding image OCR to Python service at ${this.pythonServiceUrl}/ocr/image`);
    const res = await fetch(`${this.pythonServiceUrl}/ocr/image`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image_base64: base64Image }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      throw new Error(`Python image OCR failed (${res.status}): ${errText}`);
    }
    const data = (await res.json()) as { text?: string };
    return (data.text || '').trim();
  }

  /**
   * Extracts per-page text from an in-memory PDF buffer via the Python
   * PyMuPDF + RapidOCR service.
   */
  async extractPdfPages(buffer: Buffer, fileName: string): Promise<ExtractedPdfResult> {
    this.logger.log(
      `Forwarding PDF extraction for '${fileName}' to Python service at ${this.pythonServiceUrl}/pdf/extract`,
    );
    const res = await fetch(`${this.pythonServiceUrl}/pdf/extract`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pdf_base64: buffer.toString('base64'),
        file_name: fileName,
      }),
      signal: AbortSignal.timeout(180_000),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      throw new Error(`Python PDF extraction failed (${res.status}): ${errText}`);
    }
    const data = (await res.json()) as ExtractedPdfResult;
    if (typeof data.pageCount !== 'number' || !Array.isArray(data.pages)) {
      throw new Error('Python PDF extraction returned an invalid payload');
    }
    this.logger.log(
      `Extracted ${data.pages.length}/${data.pageCount} pages from '${fileName}' via Python PyMuPDF/RapidOCR`,
    );
    return data;
  }
}
