import { Controller, Get, NotFoundException, Param, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ImageGenerationService } from './image-generation.service';

/**
 * Serves generated images persisted in `data/generated-images/`.
 */
@Controller('api/images')
export class ImageGenerationController {
  constructor(private readonly imageService: ImageGenerationService) {}

  @Get('file/:filename')
  getImageFile(@Param('filename') filename: string, @Res() res: Response) {
    const filePath = this.imageService.getImageFilePath(filename);
    if (!filePath) {
      throw new NotFoundException(`Image '${filename}' not found.`);
    }
    res.sendFile(filePath);
  }
}
