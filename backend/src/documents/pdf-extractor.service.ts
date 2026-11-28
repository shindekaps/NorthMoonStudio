import { Injectable, Logger } from '@nestjs/common';
import { PDFParse } from 'pdf-parse';
import * as path from 'node:path';
import * as fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { OllamaService } from '../ollama/ollama.service';
import type { ExtractedPdfResult } from './documents.types';

/**
 * Handles PDF text extraction (via `pdf-parse` + `pdfjs-dist` standard fonts),
 * CamScanner watermark detection, local Vision OCR fallback, and table-preserving chunking.
 */
@Injectable()
export class PdfExtractorService {
  private readonly logger = new Logger(PdfExtractorService.name);

  constructor(private readonly ollamaService: OllamaService) {}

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
   * Extracts per-page text from an in-memory PDF buffer, falling back to local
   * Vision OCR on scanned or watermark-only pages.
   */
  async extractPdfPages(buffer: Buffer, fileName: string): Promise<ExtractedPdfResult> {
    // Provide pdfjs-dist standard font files so PDFs using built-in Type1 fonts parse cleanly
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

    // Inspect each page individually: scanner apps (like CamScanner) embed short watermark
    // text even on image-only pages, so strip watermarks before deciding if OCR is needed.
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

    // Render scanned/watermark-only pages at 1.5x scale for crisp table/number Vision OCR
    if (pagesNeedingOcr.length > 0) {
      this.logger.log(
        `Pages [${pagesNeedingOcr.join(', ')}] in ${fileName} appear scanned/watermark-only; running Vision OCR...`,
      );
      try {
        const shots = await parser.getScreenshot({ scale: 1.5, partial: pagesNeedingOcr });
        if (Array.isArray(shots?.pages)) {
          for (const shot of shots.pages) {
            if (!shot.data) continue;
            try {
              const b64 = Buffer.from(shot.data).toString('base64');
              const ocrText = await this.ollamaService.extractTextFromImage(b64);
              if (ocrText) {
                pages.push({ page: shot.pageNumber || 1, text: ocrText });
              }
            } catch (pageErr: any) {
              this.logger.warn(
                `Vision OCR error on page ${shot.pageNumber || '?'} of ${fileName}: ${pageErr.message}`,
              );
            }
          }
        }
      } catch (shotErr: any) {
        this.logger.warn(`Failed to render scanned PDF pages for ${fileName}: ${shotErr.message}`);
      }
    }

    await parser.destroy?.();
    pages.sort((a, b) => a.page - b.page);
    return { pageCount, pages };
  }
}
