import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { ImageGenerationService } from './image-generation.service';

describe('ImageGenerationService', () => {
  const service = new ImageGenerationService();

  it('detects explicit /image and /imagine commands', () => {
    expect(service.detectImageGenerationIntent('/image a futuristic city at sunset')).toEqual({
      isImageRequest: true,
      prompt: 'a futuristic city at sunset',
      isEdit: false,
    });
    expect(service.detectImageGenerationIntent('/imagine watercolor mountain')).toEqual({
      isImageRequest: true,
      prompt: 'watercolor mountain',
      isEdit: false,
    });
  });

  it('detects natural language image generation prompts', () => {
    expect(service.detectImageGenerationIntent('generate an image of a red fox in snow')).toEqual({
      isImageRequest: true,
      prompt: 'a red fox in snow',
      isEdit: false,
    });
    expect(service.detectImageGenerationIntent('draw me a cyberpunk cat')).toEqual({
      isImageRequest: true,
      prompt: 'cyberpunk cat',
      isEdit: false,
    });
    expect(
      service.detectImageGenerationIntent('create a nature scene with rivers and mountains'),
    ).toEqual({
      isImageRequest: true,
      prompt: 'nature scene with rivers and mountains',
      isEdit: false,
    });
    expect(
      service.detectImageGenerationIntent(
        'i want to generate image of nature include all required nature like river mountain etc',
      ),
    ).toEqual({
      isImageRequest: true,
      prompt: 'nature include all required nature like river mountain etc',
      isEdit: false,
    });
    expect(
      service.detectImageGenerationIntent(
        'Generate animated image using below details\n1. One big red panda\n2. He is inside the deep sea',
      ),
    ).toEqual({
      isImageRequest: true,
      prompt: '1. One big red panda\n2. He is inside the deep sea',
      isEdit: false,
    });
  });

  it('does not trigger on code or how-to questions', () => {
    expect(
      service.detectImageGenerationIntent('how to generate an image in python using pillow'),
    ).toEqual({
      isImageRequest: false,
      prompt: '',
    });
    expect(
      service.detectImageGenerationIntent('write a react component to draw an image'),
    ).toEqual({
      isImageRequest: false,
      prompt: '',
    });
  });

  it('detects img2img restyle prompts only when an image is attached', () => {
    expect(
      service.detectImageGenerationIntent("convert this photo to 80's style", false),
    ).toEqual({
      isImageRequest: false,
      prompt: '',
    });
    expect(
      service.detectImageGenerationIntent("convert this photo to 80's style", true),
    ).toEqual({
      isImageRequest: true,
      prompt: "80's style",
      isEdit: true,
    });
    expect(service.detectImageGenerationIntent('describe what is in this image', true)).toEqual({
      isImageRequest: false,
      prompt: '',
    });
  });

  it('detects follow-up edit prompts when a previous generated image exists', () => {
    expect(service.detectImageGenerationIntent('add rain and sunset sky', false, true)).toEqual({
      isImageRequest: true,
      prompt: 'add rain and sunset sky',
      isEdit: true,
    });
    expect(service.detectImageGenerationIntent('make it look like watercolor', false, true)).toEqual({
      isImageRequest: true,
      prompt: 'watercolor',
      isEdit: true,
    });
  });

  it('lists the Python image provider', () => {
    const providers = service.listProviders();
    const ids = providers.map((p) => p.id);
    expect(ids).toEqual(['python']);
  });

  it('throws BadRequestException when prompt is empty', async () => {
    await expect(service.generateImage({ prompt: '   ' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
