import { Controller, Post, Body } from '@nestjs/common';
import { ToolsService } from './tools.service';

/**
 * Exposes local tool execution endpoints under `/api/tools`.
 */
@Controller('api/tools')
export class ToolsController {
  constructor(private readonly toolsService: ToolsService) {}

  /** Executes a named tool (`calculator`, `document_search`, or `write_file`). */
  @Post('execute')
  execute(@Body() body: { toolName: string; args: any }) {
    return this.toolsService.execute(body.toolName, body.args);
  }
}
