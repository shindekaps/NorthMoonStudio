import { Module } from '@nestjs/common';
import { ImageGenerationService } from './image-generation.service';
import { ImageGenerationController } from './image-generation.controller';

/**
 * Feature module providing queued FLUX.1 schnell / ComfyUI image generation
 * and local image file serving under `/api/images`.
 */
@Module({
  controllers: [ImageGenerationController],
  providers: [ImageGenerationService],
  exports: [ImageGenerationService],
})
export class ImageGenerationModule {}
