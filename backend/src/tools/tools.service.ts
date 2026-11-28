import { Injectable } from '@nestjs/common';
import { DocumentsService } from '../documents/documents.service';
import { ImageGenerationService } from '../image-generation/image-generation.service';
import type { ImageGenerationConfig } from '../image-generation/image-generation.types';
import type { OllamaToolDefinition } from '../ollama/ollama.types';
import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * Executes local assistant tools (`calculator`, `document_search`, `write_file`, and `generate_image`)
 * and provides native Ollama tool schemas for autonomous function calling.
 */
@Injectable()
export class ToolsService {
  constructor(
    private readonly documentsService: DocumentsService,
    private readonly imageGenerationService: ImageGenerationService,
  ) {}

  /**
   * Returns JSON tool definitions passed to Ollama `/api/chat` for safe,
   * read-only/deterministic tools (`calculator`, `document_search`, `generate_image`).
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
      {
        type: 'function',
        function: {
          name: 'generate_image',
          description:
            'Generates an image from a detailed visual text description when the user asks to create, draw, paint, or generate an image, picture, or illustration.',
          parameters: {
            type: 'object',
            properties: {
              prompt: {
                type: 'string',
                description: 'Detailed visual prompt describing the image to generate',
              },
              negativePrompt: {
                type: 'string',
                description: 'Optional elements to exclude from the generated image',
              },
            },
            required: ['prompt'],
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
    imageConfig?: ImageGenerationConfig,
  ): Promise<{ result: string; imageUrl?: string }> {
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

      case 'generate_image': {
        try {
          const generated = await this.imageGenerationService.generateImage({
            ...imageConfig,
            prompt: String(args.prompt || ''),
            negativePrompt: args.negativePrompt ? String(args.negativePrompt) : undefined,
          });
          return {
            result: `Generated image (${generated.provider}, ${generated.width}x${generated.height}) at ${generated.imageUrl}`,
            imageUrl: generated.imageUrl,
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
