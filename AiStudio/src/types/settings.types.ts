/**
 * Active top-level workspace view tab.
 */
export type AppTab = "chat" | "documents" | "memory" | "feedback" | "settings" | "design";

/**
 * Supported application color themes.
 */
export type ThemeMode = "light" | "dark";

/**
 * Transient toast notification payload.
 */
export interface ToastNotification {
  status: "success" | "warning" | "error" | "info";
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

/**
 * Supported image generation backend provider (local Python Diffusers server).
 */
export type ImageProviderType = "python";

/**
 * Configurable image generation provider settings.
 */
export interface ImageGenerationSettings {
  provider: ImageProviderType;
  endpointUrl?: string;
  model?: string;
  width?: number;
  height?: number;
}

/**
 * Global runtime and model configuration persisted in localStorage.
 */
export interface AppSettings {
  ollamaUrl: string;
  defaultModel: string;
  temperature: number;
  contextLength: number;
  theme: ThemeMode;
  memoryEnabled: boolean;
  ragEnabled?: boolean;
  systemPrompt: string;
  imageGeneration?: ImageGenerationSettings;
}
