import { Controller, Post, Body, Get, Param, Res, NotFoundException } from '@nestjs/common';
import type { Response } from 'express';
import { ToolsService } from './tools.service';
import { ImageGenerationService } from './image-generation.service';

/**
 * Exposes local tool execution and generated image serving endpoints under `/api/tools`.
 */
@Controller('api/tools')
export class ToolsController {
  constructor(
    private readonly toolsService: ToolsService,
    private readonly imageGenerationService: ImageGenerationService,
  ) {}

  /** Executes a named tool (`calculator`, `document_search`, `write_file`, `generate_pdf`, `write_code`, or `generate_image`). */
  @Post('execute')
  execute(@Body() body: { toolName: string; args: any }) {
    return this.toolsService.execute(body.toolName, body.args);
  }

  /** Serves a generated image file from `data/generated-images/`. */
  @Get('image/:filename')
  getGeneratedImage(@Param('filename') filename: string, @Res() res: Response) {
    const filePath = this.imageGenerationService.getImageFilePath(filename);
    if (!filePath) {
      throw new NotFoundException(`Generated image '${filename}' not found`);
    }
    return res.sendFile(filePath);
  }
}
