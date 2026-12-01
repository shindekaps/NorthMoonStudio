import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { marked } from 'marked';
import * as fs from 'node:fs';
import * as path from 'node:path';
import puppeteer from 'puppeteer';
import type { GeneratedPdfResult, GeneratePdfDto } from './pdf-generation.types';

/**
 * Compiles Markdown or HTML content into print-ready PDF documents using
 * `marked` and headless Chromium (`puppeteer`), persisting outputs to `data/generated-pdfs/`.
 */
@Injectable()
export class PdfGenerationService {
  private readonly logger = new Logger(PdfGenerationService.name);
  private readonly outputDir = path.resolve(process.cwd(), 'data', 'generated-pdfs');

  private ensureOutputDir(): void {
    if (!fs.existsSync(this.outputDir)) {
      fs.mkdirSync(this.outputDir, { recursive: true });
    }
  }

  /** Builds a clean, print-ready HTML document from Markdown or raw HTML. */
  async buildPrintableHtml(dto: GeneratePdfDto): Promise<string> {
    const raw = (dto.content || '').trim();
    if (!raw) {
      throw new BadRequestException('PDF content is required.');
    }

    const fencedHtml = /^```html\s*([\s\S]*?)\s*```$/i.exec(raw);
    const unwrapped = fencedHtml ? fencedHtml[1].trim() : raw;
    const embeddedHtml = /(<!doctype\s+html[\s\S]*<\/html>|<html[\s>][\s\S]*<\/html>)/i.exec(unwrapped);

    const isFullHtml =
      dto.format === 'html' ||
      Boolean(embeddedHtml) ||
      /^<!doctype\s+html/i.test(unwrapped) ||
      /^<html[\s>]/i.test(unwrapped);
    if (isFullHtml) {
      return embeddedHtml ? embeddedHtml[1] : unwrapped;
    }

    const title = this.escapeHtml((dto.title || 'NorthMoon Studio Document').trim());
    const bodyHtml = await marked.parse(unwrapped, { gfm: true, breaks: false });

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${title}</title>
  <style>
    @page { size: ${dto.pageSize || 'A4'}; margin: 16mm 14mm; }
    body { font-family: system-ui, sans-serif; line-height: 1.5; margin: 0; }
    table { width: 100%; border-collapse: collapse; margin: 0.75em 0; }
    th, td { border: 1px solid #ccc; padding: 6px 8px; text-align: left; }
    pre { white-space: pre-wrap; overflow-x: auto; }
  </style>
</head>
<body>
  ${bodyHtml}
</body>
</html>`;
  }

  private resolveBrowserExecutable(): string | undefined {
    const candidates = [
      process.env.PUPPETEER_EXECUTABLE_PATH,
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/usr/bin/google-chrome',
    ];
    return candidates.find((p): p is string => Boolean(p && fs.existsSync(p)));
  }

  /** Compiles Markdown or HTML to a PDF file using Puppeteer and saves it locally. */
  async generatePdf(dto: GeneratePdfDto): Promise<GeneratedPdfResult> {
    const html = await this.buildPrintableHtml(dto);
    const title = (dto.title || 'document').trim();
    const pageSize = dto.pageSize === 'Letter' ? 'Letter' : 'A4';

    this.ensureOutputDir();
    const id = `pdf-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const filename = `${id}.pdf`;
    const filePath = path.join(this.outputDir, filename);

    let browser: Awaited<ReturnType<typeof puppeteer.launch>> | null = null;
    try {
      const executablePath = this.resolveBrowserExecutable();
      this.logger.log(`Generating PDF (${pageSize}) for '${title}'...`);
      browser = await puppeteer.launch({
        headless: true,
        ...(executablePath ? { executablePath } : {}),
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
      });
      const page = await browser.newPage();
      await page.setContent(html, { waitUntil: 'load' });
      const pdfBuffer = await page.pdf({
        format: pageSize,
        printBackground: true,
        preferCSSPageSize: true,
        ...(dto.format === 'html'
          ? {}
          : { margin: { top: '16mm', right: '14mm', bottom: '16mm', left: '14mm' } }),
      });
      fs.writeFileSync(filePath, pdfBuffer);
      this.logger.log(`Generated PDF '${filename}' (${pdfBuffer.length} bytes)`);

      return {
        id,
        filename,
        pdfUrl: `/api/pdf/file/${filename}`,
        title,
        sizeBytes: pdfBuffer.length,
      };
    } catch (err: any) {
      this.logger.error(`PDF generation failed: ${err.message}`);
      throw new InternalServerErrorException(`PDF generation failed: ${err.message}`);
    } finally {
      await browser?.close().catch(() => {});
    }
  }

  /** Resolves a safe local file path for a generated PDF, or `null` if not found. */
  getPdfFilePath(filename: string): string | null {
    const safeName = path.basename(filename);
    const fullPath = path.join(this.outputDir, safeName);
    if (!fs.existsSync(fullPath)) {
      return null;
    }
    return fullPath;
  }

  private escapeHtml(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
}
