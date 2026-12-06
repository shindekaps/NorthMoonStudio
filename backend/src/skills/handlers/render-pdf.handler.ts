import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { marked } from 'marked';
import * as fs from 'node:fs';
import * as path from 'node:path';
import puppeteer, { type Browser } from 'puppeteer';
import type { Skill } from '../skills.types';
import { OutputFilesService } from './output-files.service';
import type {
  DocumentThemeName,
  HandlerContext,
  HandlerResult,
  SkillOutputHandler,
} from './output-handler.types';

@Injectable()
export class RenderPdfHandler implements SkillOutputHandler, OnModuleDestroy {
  readonly name = 'render_pdf' as const;
  private readonly logger = new Logger(RenderPdfHandler.name);
  private browserPromise: Promise<Browser> | null = null;
  private readonly templatesDir = (() => {
    if (process.env.TEMPLATES_DIR) {
      return path.resolve(process.cwd(), process.env.TEMPLATES_DIR);
    }
    const direct = path.resolve(process.cwd(), 'templates');
    if (fs.existsSync(direct)) return direct;
    const nested = path.resolve(process.cwd(), 'backend', 'templates');
    return fs.existsSync(nested) ? nested : direct;
  })();

  constructor(private readonly filesService: OutputFilesService) {}

  async onModuleDestroy(): Promise<void> {
    if (this.browserPromise) {
      try {
        const browser = await this.browserPromise;
        await browser.close();
      } catch (err) {
        this.logger.warn('Failed closing Puppeteer browser', err);
      } finally {
        this.browserPromise = null;
      }
    }
  }

  private getBrowser(): Promise<Browser> {
    if (!this.browserPromise) {
      const executablePath = [
        process.env.PUPPETEER_EXECUTABLE_PATH,
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        '/usr/bin/chromium',
        '/usr/bin/chromium-browser',
        '/usr/bin/google-chrome',
      ].find((p): p is string => Boolean(p && fs.existsSync(p)));

      this.browserPromise = puppeteer.launch({
        headless: true,
        ...(executablePath ? { executablePath } : {}),
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
      });
    }
    return this.browserPromise;
  }

  private loadThemeCss(themeName?: DocumentThemeName): string {
    const themesPath = path.join(this.templatesDir, 'themes.json');
    if (!fs.existsSync(themesPath)) return '';
    try {
      const themes = JSON.parse(fs.readFileSync(themesPath, 'utf8')) as Record<
        string,
        Record<string, string>
      >;
      const vars = themes[themeName || 'clean'] ?? themes.clean ?? Object.values(themes)[0];
      if (!vars || typeof vars !== 'object') return '';
      const entries = Object.entries(vars)
        .map(([k, v]) => `  ${k}: ${v};`)
        .join('\n');
      return `:root {\n${entries}\n}`;
    } catch {
      return '';
    }
  }

  private loadTemplate(templateName?: string): string {
    const safeName = (templateName || 'plain').replace(/[^a-z0-9_-]/gi, '');
    const templatePath = path.join(this.templatesDir, `${safeName}.html`);
    const docPath = path.join(this.templatesDir, 'document.html');
    const fallbackPath = path.join(this.templatesDir, 'plain.html');

    if (fs.existsSync(templatePath)) {
      return fs.readFileSync(templatePath, 'utf8');
    }
    if (fs.existsSync(docPath)) {
      return fs.readFileSync(docPath, 'utf8');
    }
    if (fs.existsSync(fallbackPath)) {
      return fs.readFileSync(fallbackPath, 'utf8');
    }
    return '<!DOCTYPE html><html><head><meta charset="UTF-8"/></head><body>{{BODY}}</body></html>';
  }

  async handle(
    content: string,
    skill: Skill,
    ctx: HandlerContext,
  ): Promise<HandlerResult> {
    let bodyHtml = content;
    if (skill.output_type === 'markdown' || skill.output_type === 'text') {
      bodyHtml = await marked.parse(content, { gfm: true, breaks: false });
    } else if (skill.output_type === 'json') {
      bodyHtml = this.formatJsonBody(content);
    }

    const template = this.loadTemplate(skill.template);
    const tokensCss = ctx.tokensCss ?? this.loadThemeCss(ctx.theme);
    const fullHtml = template
      .replace('{{TOKENS_CSS}}', tokensCss)
      .replace('{{BODY}}', bodyHtml);

    const browser = await this.getBrowser();
    const page = await browser.newPage();
    try {
      await page.setContent(fullHtml, { waitUntil: 'load' });
      const pdfBytes = await page.pdf({
        format: 'A4',
        printBackground: true,
        margin: { top: '14mm', right: '14mm', bottom: '14mm', left: '14mm' },
      });
      const buffer = Buffer.from(pdfBytes);
      const stored = this.filesService.saveFile(
        buffer,
        'pdf',
        'application/pdf',
        ctx.userId,
      );
      return {
        type: 'file',
        url: `/api/files/${stored.id}`,
        mime: stored.mime,
        fileName: stored.fileName,
        sizeBytes: stored.sizeBytes ?? buffer.length,
      };
    } finally {
      await page.close();
    }
  }

  private formatJsonBody(jsonText: string): string {
    try {
      const data = JSON.parse(jsonText) as Record<string, unknown>;
      if (Array.isArray(data.sections)) {
        const title = data.title ? `<h1>${this.esc(String(data.title))}</h1>` : '';
        const meta = data.meta
          ? `<div class="meta-row">${this.esc(String(data.meta))}</div>`
          : '';
        const sections = data.sections
          .map((sec: Record<string, unknown>) => {
            const heading = sec.title ? `<h2>${this.esc(String(sec.title))}</h2>` : '';
            const items = Array.isArray(sec.questions)
              ? sec.questions
                  .map(
                    (q: Record<string, unknown>, idx: number) =>
                      `<div class="question-row"><div class="q-text"><strong>${idx + 1}.</strong> ${this.esc(String(q.text ?? q.question ?? ''))}</div><div class="q-marks">${this.esc(String(q.marks ?? ''))}</div></div>`,
                  )
                  .join('')
              : `<p>${this.esc(String(sec.content ?? ''))}</p>`;
            return `<section class="exam-section">${heading}${items}</section>`;
          })
          .join('');
        return `${title}${meta}${sections}`;
      }
      return `<pre>${this.esc(JSON.stringify(data, null, 2))}</pre>`;
    } catch {
      return `<pre>${this.esc(jsonText)}</pre>`;
    }
  }

  private esc(s: string): string {
    return s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
}
