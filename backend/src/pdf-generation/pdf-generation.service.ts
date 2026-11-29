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
import { renderDesignSpecHtml, type VisualDesignSpecJson } from './design-spec.template';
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

    const isFullHtml =
      dto.format === 'html' || /^<!doctype\s+html/i.test(raw) || /^<html[\s>]/i.test(raw);
    if (isFullHtml) {
      return raw;
    }

    const title = this.escapeHtml((dto.title || 'NorthMoon Studio Document').trim());
    const bodyHtml = await marked.parse(raw, { gfm: true, breaks: false });

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${title}</title>
  <style>
    @page {
      size: ${dto.pageSize || 'A4'};
      margin: 18mm 16mm;
    }
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      font-size: 11pt;
      line-height: 1.55;
      color: #1c1b18;
      margin: 0;
      padding: 0;
    }
    h1, h2, h3, h4 {
      color: #111827;
      margin-top: 1.25em;
      margin-bottom: 0.45em;
      page-break-after: avoid;
    }
    h1 { font-size: 18pt; border-bottom: 2px solid #0f766e; padding-bottom: 6px; margin-top: 0; }
    h2 { font-size: 14pt; border-bottom: 1px solid #e5e7eb; padding-bottom: 4px; }
    h3 { font-size: 12pt; }
    p { margin: 0 0 0.75em; }
    ul, ol { margin: 0.4em 0 0.85em; padding-left: 1.5em; }
    li { margin-bottom: 0.3em; }
    blockquote {
      margin: 0.8em 0;
      padding: 8px 14px;
      border-left: 4px solid #0f766e;
      background: #f8fafc;
      color: #334155;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin: 1em 0;
      font-size: 10pt;
      page-break-inside: avoid;
    }
    th, td {
      border: 1px solid #d1d5db;
      padding: 6px 10px;
      text-align: left;
      vertical-align: top;
    }
    th {
      background: #f1f5f9;
      font-weight: 600;
    }
    pre, code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 9.5pt;
    }
    code {
      background: #f3f4f6;
      padding: 1px 4px;
      border-radius: 3px;
    }
    pre {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 10px 12px;
      overflow-x: auto;
      white-space: pre-wrap;
      page-break-inside: avoid;
    }
    pre code { background: transparent; padding: 0; }
    hr { border: none; border-top: 1px solid #e5e7eb; margin: 1.2em 0; }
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

  /** Compiles a structured `VisualDesignSpecJson` into a styled HTML/SVG PDF. */
  async generateDesignSpecPdf(spec: VisualDesignSpecJson): Promise<GeneratedPdfResult> {
    const html = renderDesignSpecHtml(spec);
    return this.generatePdf({
      title: `${spec.appName} — Visual Design Specification`,
      content: html,
      format: 'html',
      pageSize: 'A4',
    });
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
