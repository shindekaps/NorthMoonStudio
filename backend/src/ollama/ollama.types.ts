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
 * Input parameters and streaming callbacks for `streamChat`.
 */
export interface StreamChatParams {
  model: string;
  messages: OllamaChatMessage[];
  systemPrompt?: string;
  temperature?: number;
  tools?: OllamaToolDefinition[];
  onToolCalls?: (toolCalls: OllamaToolCall[]) => Promise<string[]>;
  onChunk: (delta: string) => void;
  onDone: () => void;
  onError: (err: Error) => void;
}
