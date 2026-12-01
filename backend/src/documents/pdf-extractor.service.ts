import { Injectable, Logger } from '@nestjs/common';
import { PDFParse } from 'pdf-parse';
import { OllamaVisionService } from '../ollama/ollama-vision.service';
import type { ExtractedPdfResult } from './documents.types';

/**
 * Extracts per-page PDF text and scanned-page/image OCR directly in Node.js using
 * `pdf-parse` (`PDFParse`) and local Ollama Vision (`qwen2.5vl:7b` via `OllamaVisionService`),
 * eliminating any external Python PDF/OCR server dependency.
 */
@Injectable()
export class PdfExtractorService {
  private readonly logger = new Logger(PdfExtractorService.name);

  constructor(private readonly ollamaVision: OllamaVisionService) {}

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
   * Extracts visible text and Markdown tables from a base64-encoded image
   * using local Ollama Vision (`qwen2.5vl:7b`).
   */
  async extractTextFromImage(base64Image: string): Promise<string> {
    this.logger.log('Running local image OCR via OllamaVisionService...');
    return this.ollamaVision.extractTextFromImage(base64Image);
  }

  /**
   * Extracts per-page text from an in-memory PDF buffer via `pdf-parse`.
   * Any page with minimal/no selectable text (< 40 chars) is rendered to PNG and
   * OCR'd via `OllamaVisionService` (`qwen2.5vl:7b`).
   */
  async extractPdfPages(buffer: Buffer, fileName: string): Promise<ExtractedPdfResult> {
    this.logger.log(`Extracting PDF pages in Node.js for '${fileName}'...`);
    const parser = new PDFParse({ data: buffer });

    try {
      const textResult = await parser.getText();
      const rawPages = Array.isArray(textResult?.pages) ? textResult.pages : [];
      const pageCount = textResult?.total || rawPages.length || 1;

      const pages: Array<{ page: number; text: string }> = [];
      const scannedPageNums: number[] = [];

      for (let i = 0; i < rawPages.length; i++) {
        const p = rawPages[i];
        const pageNum = p.num || i + 1;
        const cleanText = (p.text || '').trim();
        pages.push({ page: pageNum, text: cleanText });
        if (cleanText.length < 40) {
          scannedPageNums.push(pageNum);
        }
      }

      if (scannedPageNums.length > 0) {
        this.logger.log(
          `OCR fallback via qwen2.5vl for ${scannedPageNums.length} scanned page(s) in '${fileName}'...`,
        );
        const shots = await parser.getScreenshot({ partial: scannedPageNums, scale: 2 });
        const shotByPage = new Map<number, Uint8Array>();
        for (const sp of shots?.pages || []) {
          if (sp?.data && sp.pageNumber) {
            shotByPage.set(sp.pageNumber, sp.data);
          }
        }

        for (const pageObj of pages) {
          if (pageObj.text.length < 40) {
            const pngBytes = shotByPage.get(pageObj.page);
            if (pngBytes) {
              const ocrText = await this.ollamaVision.extractTextFromImage(
                Buffer.from(pngBytes).toString('base64'),
              );
              if (ocrText) {
                pageObj.text = ocrText;
              }
            }
          }
        }
      }

      const nonEmptyPages = pages.filter((p) => p.text.trim().length > 0);
      this.logger.log(
        `Extracted ${nonEmptyPages.length}/${pageCount} non-empty pages from '${fileName}'`,
      );
      return { pageCount, pages: nonEmptyPages };
    } finally {
      await parser.destroy().catch(() => {});
    }
  }
}
