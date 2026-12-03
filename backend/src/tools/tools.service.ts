import { Injectable } from '@nestjs/common';
import { DocumentsService } from '../documents/documents.service';
import { PdfGenerationService } from '../pdf-generation/pdf-generation.service';
import { ImageGenerationService } from './image-generation.service';
import { OllamaService } from '../ollama/ollama.service';
import { GpuPriority } from '../ollama/gpu-scheduler.service';
import { MODEL_ROLES, ROLE_OPTIONS } from '../ollama/model-roles.config';
import type { OllamaToolDefinition } from '../ollama/ollama.types';
import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * Executes local assistant tools (`calculator`, `document_search`, `write_file`,
 * `generate_pdf`, and `write_code`) and provides native Ollama tool schemas.
 */
@Injectable()
export class ToolsService {
  constructor(
    private readonly documentsService: DocumentsService,
    private readonly pdfGenerationService: PdfGenerationService,
    private readonly imageGenerationService: ImageGenerationService,
    private readonly ollamaService: OllamaService,
  ) {}

  /**
   * Returns JSON tool definitions passed to Ollama `/api/chat`.
   */
  getToolDefinitions(options?: {
    includeDocumentSearch?: boolean;
    includePdf?: boolean;
    includeCoder?: boolean;
    includeImageGen?: boolean;
  }): OllamaToolDefinition[] {
    const includeDocSearch = options?.includeDocumentSearch !== false;
    const includePdf = options?.includePdf !== false;
    const includeCoder = options?.includeCoder !== false;
    const includeImageGen = options?.includeImageGen !== false;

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

    if (includePdf) {
      tools.push({
        type: 'function',
        function: {
          name: 'generate_pdf',
          description:
            'Compiles free-form Markdown or standalone HTML/CSS/SVG content into a downloadable PDF file.',
          parameters: {
            type: 'object',
            properties: {
              title: { type: 'string', description: 'Document title' },
              format: {
                type: 'string',
                description: '"markdown" or "html"',
              },
              content: {
                type: 'string',
                description: 'Full Markdown or HTML/CSS/SVG content to render into PDF',
              },
            },
            required: ['title', 'content'],
          },
        },
      });
    }

    if (includeCoder) {
      tools.push({
        type: 'function',
        function: {
          name: 'write_code',
          description:
            'Delegates a large coding, debugging, or HTML/CSS UI generation task to the specialized coding model.',
          parameters: {
            type: 'object',
            properties: {
              task: {
                type: 'string',
                description: 'Detailed coding or HTML/CSS UI specification',
              },
              language: {
                type: 'string',
                description: 'Primary language or stack (e.g. TypeScript, Python, HTML/CSS)',
              },
            },
            required: ['task'],
          },
        },
      });
    }

    if (includeImageGen) {
      tools.push({
        type: 'function',
        function: {
          name: 'generate_image',
          description:
            'Generates an image from a detailed visual prompt using FLUX.1 schnell (queued safely on GPU).',
          parameters: {
            type: 'object',
            properties: {
              prompt: {
                type: 'string',
                description: 'Detailed image generation prompt describing subject, style, lighting, and composition',
              },
              width: { type: 'number', description: 'Image width in pixels (default 1024)' },
              height: { type: 'number', description: 'Image height in pixels (default 1024)' },
            },
            required: ['prompt'],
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
  ): Promise<{
    result: string;
    pdfUrl?: string;
    imageUrl?: string;
    filename?: string;
    seed?: number;
    width?: number;
    height?: number;
    steps?: number;
    denoise?: number;
    strategy?: string;
    prompt?: string;
  }> {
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

      case 'write_code': {
        try {
          const lang = args.language ? ` (${args.language})` : '';
          const code = await this.ollamaService.complete({
            model: MODEL_ROLES.coder,
            priority: GpuPriority.TOOL,
            temperature: ROLE_OPTIONS.coder.temperature,
            numCtx: ROLE_OPTIONS.coder.num_ctx,
            numPredict: ROLE_OPTIONS.coder.num_predict,
            repeatPenalty: ROLE_OPTIONS.coder.repeat_penalty,
            think: ROLE_OPTIONS.coder.think,
            label: 'write_code',
            timeoutMs: 180_000,
            messages: [
              {
                role: 'system',
                content:
                  'You are an expert software and senior UI engineer. Write clean, complete, production-ready code with no placeholders.',
              },
              {
                role: 'user',
                content: `Task${lang}:\n${String(args.task || '')}`,
              },
            ],
          });
          return { result: code };
        } catch (err: any) {
          return { result: `Failed to run write_code: ${err.message}` };
        }
      }

      case 'generate_image': {
        try {
          const img = await this.imageGenerationService.generateImage({
            prompt: String(args.prompt || ''),
            width: args.width ? Number(args.width) : undefined,
            height: args.height ? Number(args.height) : undefined,
            steps: args.steps ? Number(args.steps) : undefined,
            seed: args.seed ? Number(args.seed) : undefined,
            initImageBase64: args.initImageBase64 ? String(args.initImageBase64) : undefined,
            maskBox: args.maskBox,
            denoise: args.denoise ? Number(args.denoise) : undefined,
            strategy: args.strategy ? String(args.strategy) : undefined,
            transform: args.transform,
          });
          return {
            result: `Generated image '${img.filename}' (${img.sizeBytes} bytes) at ${img.imageUrl}`,
            imageUrl: img.imageUrl,
            filename: img.filename,
            seed: img.seed,
            width: img.width,
            height: img.height,
            steps: img.steps,
            denoise: img.denoise,
            strategy: img.strategy,
            prompt: img.prompt,
          };
        } catch (err: any) {
          return { result: `Failed to generate image: ${err.message}` };
        }
      }

      default:
        return { result: `Unknown tool: ${toolName}` };
    }
  }
}
