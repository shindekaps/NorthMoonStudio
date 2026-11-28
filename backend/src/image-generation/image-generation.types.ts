/**
 * Supported image generation backend provider (local Python Diffusers server).
 */
export type ImageProviderType = 'python';

/**
 * Per-request or user-configured image generation settings.
 */
export interface ImageGenerationConfig {
  provider?: ImageProviderType;
  endpointUrl?: string;
  model?: string;
  width?: number;
  height?: number;
  steps?: number;
}

/**
 * Request payload for `POST /api/images/generate`.
 */
export interface GenerateImageDto extends ImageGenerationConfig {
  prompt: string;
  negativePrompt?: string;
  initImageBase64?: string;
  denoisingStrength?: number;
}

/**
 * Result returned after generating and persisting an image.
 */
export interface GeneratedImageResult {
  id: string;
  filename: string;
  imageUrl: string;
  mimeType: string;
  prompt: string;
  provider: ImageProviderType;
  model?: string;
  width: number;
  height: number;
}

/**
 * Metadata describing the image generation provider.
 */
export interface ImageProviderInfo {
  id: ImageProviderType;
  name: string;
  description: string;
  defaultEndpoint: string;
}
