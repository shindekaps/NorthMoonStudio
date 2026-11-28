import { Module } from '@nestjs/common';
import { ImageGenerationController } from './image-generation.controller';
import { ImageGenerationService } from './image-generation.service';

/**
 * Feature module providing multi-provider AI image generation and local file serving.
 */
@Module({
  controllers: [ImageGenerationController],
  providers: [ImageGenerationService],
  exports: [ImageGenerationService],
})
export class ImageGenerationModule {}
