import { Body, Controller, Get, NotFoundException, Param, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ImageGenerationService } from './image-generation.service';
import type { GenerateImageDto } from './image-generation.types';

/**
 * REST endpoints for generating images and serving persisted image files.
 */
@Controller('api/images')
export class ImageGenerationController {
  constructor(private readonly imageGenerationService: ImageGenerationService) {}

  @Get('providers')
  listProviders() {
    return { providers: this.imageGenerationService.listProviders() };
  }

  @Post('generate')
  async generateImage(@Body() dto: GenerateImageDto) {
    return this.imageGenerationService.generateImage(dto);
  }

  @Get('file/:filename')
  serveImage(@Param('filename') filename: string, @Res() res: Response) {
    const filePath = this.imageGenerationService.getImageFilePath(filename);
    if (!filePath) {
      throw new NotFoundException('Generated image not found');
    }
    return res.sendFile(filePath);
  }
}
