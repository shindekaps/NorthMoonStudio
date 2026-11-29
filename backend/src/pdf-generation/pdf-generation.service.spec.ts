import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { PdfGenerationService } from './pdf-generation.service';

describe('PdfGenerationService', () => {
  const service = new PdfGenerationService();

  it('converts Markdown content into a styled printable HTML document', async () => {
    const html = await service.buildPrintableHtml({
      title: 'CBSE Science Paper',
      content: '# Section A\n\n1. What is **ATP**?\n\n| Col A | Col B |\n| --- | --- |\n| 1 | 2 |',
    });

    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('<title>CBSE Science Paper</title>');
    expect(html).toContain('<h1>Section A</h1>');
    expect(html).toContain('<strong>ATP</strong>');
    expect(html).toContain('<table>');
  });

  it('passes through full HTML documents unchanged', async () => {
    const rawHtml = '<!DOCTYPE html><html><body><h1>Design Spec</h1></body></html>';
    const result = await service.buildPrintableHtml({ content: rawHtml, format: 'html' });
    expect(result).toBe(rawHtml);
  });

  it('throws BadRequestException when content is empty', async () => {
    await expect(service.buildPrintableHtml({ content: '   ' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
