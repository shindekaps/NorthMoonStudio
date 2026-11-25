import { Injectable } from '@nestjs/common';
import { DocumentsService } from '../documents/documents.service';
import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * Executes local assistant tools (`calculator`, `document_search`, and `write_file`).
 */
@Injectable()
export class ToolsService {
  constructor(private readonly documentsService: DocumentsService) {}

  /** Dispatches a tool invocation by name and returns a human-readable result string. */
  async execute(toolName: string, args: any): Promise<{ result: string }> {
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
          result: `Found ${citations.length} matching passages across indexed documents.`,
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

      default:
        return { result: `Unknown tool: ${toolName}` };
    }
  }
}
