import { Injectable } from '@nestjs/common';
import { DocumentsService } from '../documents/documents.service';
import { PdfGenerationService } from '../pdf-generation/pdf-generation.service';
import type { OllamaToolDefinition } from '../ollama/ollama.types';
import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * Executes local assistant tools (`calculator`, `document_search`, `write_file`, and `generate_pdf`)
 * and provides native Ollama tool schemas for autonomous function calling.
 */
@Injectable()
export class ToolsService {
  constructor(
    private readonly documentsService: DocumentsService,
    private readonly pdfGenerationService: PdfGenerationService,
  ) {}

  /**
   * Returns JSON tool definitions passed to Ollama `/api/chat` for safe,
   * read-only/deterministic tools (`calculator` and `document_search`).
   */
  getToolDefinitions(options?: { includeDocumentSearch?: boolean }): OllamaToolDefinition[] {
    const includeDocSearch = options?.includeDocumentSearch !== false;
    const tools: OllamaToolDefinition[] = [
      {
        type: 'function',
        function: {
          name: 'calculator',
          description:
            'Evaluates a mathematical expression accurately (e.g. arithmetic sums, percentages, averages). Use this whenever exact math calculations are needed.',
          parameters: {
            type: 'object',
            properties: {
              expression: {
                type: 'string',
                description: 'Arithmetic expression to evaluate, e.g. "(560 + 617 + 470) / 2500 * 100"',
              },
            },
            required: ['expression'],
          },
        },
      },
    ];

    if (includeDocSearch) {
      tools.push({
        type: 'function',
        function: {
          name: 'document_search',
          description:
            'Searches the local LanceDB knowledge base for passages matching a query.',
          parameters: {
            type: 'object',
            properties: {
              query: {
                type: 'string',
                description: 'Semantic search query for finding relevant document passages',
              },
            },
            required: ['query'],
          },
        },
      });
    }

    return tools;
  }

  /** Dispatches a tool invocation by name and returns a human-readable result string. */
  async execute(
    toolName: string,
    args: any,
  ): Promise<{ result: string; pdfUrl?: string; filename?: string }> {
    switch (toolName) {
      case 'calculator': {
        try {
          // Strip everything except arithmetic operators and digits before evaluating
          const expr = String(args.expression || '').replace(/[^0-9+\-*/().%^ ]/g, '');
          const val = new Function(`return (${expr})`)();
          return { result: `${args.expression} = ${val}` };
        } catch {
          return { result: `Error evaluating expression: ${args.expression}` };
        }
      }

      case 'document_search': {
        const citations = await this.documentsService.search(args.query || '');
        if (citations.length === 0) {
          return { result: 'No matching document passages found.' };
        }
        return {
          result: citations.map((c) => `- ${c.excerpt}`).join('\n'),
        };
      }

      case 'write_file': {
        try {
          const notesDir = path.resolve(process.cwd(), 'notes');
          if (!fs.existsSync(notesDir)) {
            fs.mkdirSync(notesDir, { recursive: true });
          }
          // Restrict writes to the sandboxed `notes/` directory via `path.basename`
          const safePath = path.join(notesDir, path.basename(args.path || 'notes.md'));
          fs.writeFileSync(safePath, args.content || '# Notes\n', 'utf-8');
          return { result: `Saved file to ${args.path || 'notes.md'}` };
        } catch (err: any) {
          return { result: `Failed to write file: ${err.message}` };
        }
      }

      case 'generate_pdf': {
        try {
          const pdf = await this.pdfGenerationService.generatePdf({
            title: args.title ? String(args.title) : 'NorthMoon Studio Document',
            content: String(args.content || ''),
            format: args.format === 'html' ? 'html' : 'markdown',
          });
          return {
            result: `Generated PDF '${pdf.filename}' (${pdf.sizeBytes} bytes) at ${pdf.pdfUrl}`,
            pdfUrl: pdf.pdfUrl,
            filename: pdf.filename,
          };
        } catch (err: any) {
          return { result: `Failed to generate PDF: ${err.message}` };
        }
      }

      default:
        return { result: `Unknown tool: ${toolName}` };
    }
  }
}
