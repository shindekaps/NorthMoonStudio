/**
 * Centralized model role configuration for the 16 GB VRAM + 32 GB RAM local stack.
 * Every role can be overridden via environment variables without code changes.
 */
export const MODEL_ROLES = {
  /** Default resident orchestrator / general chat model on GPU (~9.3 GB). */
  chat: process.env.CHAT_MODEL || 'qwen3:14b',
  /** On-demand coding / HTML-CSS UI specialist on GPU (~9.0 GB). */
  coder: process.env.CODER_MODEL || 'qwen2.5-coder:14b',
  /** On-demand vision / OCR / screenshot model on GPU (~6.0 GB). */
  vision: process.env.VISION_MODEL || 'qwen2.5vl:7b',
  /** On-demand image generation model via ComfyUI on GPU (~12-17 GB, queued exclusively). */
  image: process.env.IMAGE_MODEL || 'flux.1-schnell',
  /** Optional fast router / small judge model if installed. */
  router: process.env.ROUTER_MODEL || 'qwen3:4b',
  /** Always-on CPU embedding model (1024-dim). */
  embed: process.env.EMBED_MODEL || 'bge-m3',
  /** Always-on CPU reranker model (optional Python/ONNX endpoint or Ollama). */
  rerank: process.env.RERANK_MODEL || 'bge-reranker-v2-m3',
} as const;

export type ModelRole = keyof typeof MODEL_ROLES;

export interface RoleCallOptions {
  num_ctx: number;
  temperature: number;
  num_predict?: number;
  repeat_penalty?: number;
  think?: boolean;
}

/**
 * Default per-role inference options so every Ollama call gets explicit
 * context, output limits, temperature, repeat penalty, and thinking settings.
 */
export const ROLE_OPTIONS = {
  router: { num_ctx: 4096, temperature: 0, num_predict: 128, repeat_penalty: 1.0, think: false },
  chat: { num_ctx: 16384, temperature: 0.3, num_predict: 4096, repeat_penalty: 1.05, think: false },
  coder: { num_ctx: 16384, temperature: 0.2, num_predict: 8192, repeat_penalty: 1.0, think: false },
  vision: { num_ctx: 8192, temperature: 0.1, num_predict: 800, repeat_penalty: 1.0, think: false },
} as const satisfies Record<'router' | 'chat' | 'coder' | 'vision', RoleCallOptions>;

/** Returns true if the given model name is an always-on CPU embedding/reranker model. */
export function isCpuResidentModel(modelName: string): boolean {
  const lower = modelName.toLowerCase();
  return (
    lower.includes('embed') ||
    lower.includes('bge-m3') ||
    lower.includes('bge-reranker') ||
    lower.includes('nomic') ||
    lower.includes('minilm')
  );
}
