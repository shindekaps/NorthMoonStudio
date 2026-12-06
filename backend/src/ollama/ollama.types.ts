import type { GpuPriority } from './gpu-scheduler.service';

/**
 * Metadata and capability summary for a locally pulled Ollama model.
 */
export interface OllamaModelInfo {
  id: string;
  name: string;
  purpose: string;
  size?: number;
  parameterSize?: string;
  quantization?: string;
  family?: string;
  capabilities: string[];
  isChatModel: boolean;
  isLoaded: boolean;
}

/**
 * Function-calling schema passed in the `tools` array to Ollama `/api/chat`.
 */
export interface OllamaToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: {
      type: 'object';
      properties: Record<string, { type: string; description: string }>;
      required?: string[];
    };
  };
}

/**
 * Structured tool invocation returned by an Ollama model in `message.tool_calls`.
 */
export interface OllamaToolCall {
  function: {
    name: string;
    arguments: Record<string, any>;
  };
}

/**
 * Single message turn passed to Ollama `/api/chat`.
 */
export interface OllamaChatMessage {
  role: string;
  content: string;
  images?: string[];
  tool_calls?: OllamaToolCall[];
}

/**
 * Output format passed to Ollama `/api/chat` (`'json'` or a JSON Schema object).
 */
export type OllamaFormat = 'json' | Record<string, unknown>;

/**
 * Low-level Ollama `options` payload fields.
 */
export interface OllamaOptions {
  num_ctx?: number;
  num_predict?: number;
  temperature?: number;
  repeat_penalty?: number;
  top_p?: number;
  num_gpu?: number;
}

/**
 * Input parameters for non-streaming Ollama `/api/chat` calls (`complete` / `completeDetailed`).
 */
export interface CompleteParams {
  model: string;
  messages: OllamaChatMessage[];
  temperature?: number;
  numPredict?: number;
  numCtx?: number;
  repeatPenalty?: number;
  topP?: number;
  think?: boolean;
  format?: OllamaFormat;
  options?: Partial<OllamaOptions>;
  priority?: GpuPriority;
  label?: string;
  timeoutMs?: number;
  numGpu?: number;
}

/**
 * Detailed completion result exposing truncation and token-usage telemetry.
 */
export interface CompleteResult {
  text: string;
  doneReason?: string;
  promptTokens?: number;
  outputTokens?: number;
  outputCut: boolean;
  promptTruncated: boolean;
}

/**
 * Input parameters and streaming callbacks for `streamChat`.
 */
export interface StreamChatParams {
  model: string;
  messages: OllamaChatMessage[];
  systemPrompt?: string;
  temperature?: number;
  numCtx?: number;
  numPredict?: number;
  repeatPenalty?: number;
  topP?: number;
  think?: boolean;
  format?: OllamaFormat;
  tools?: OllamaToolDefinition[];
  onToolCalls?: (toolCalls: OllamaToolCall[]) => Promise<string[]>;
  onChunk: (delta: string) => void;
  onDone: () => void;
  onError: (err: Error) => void;
}
