import { Injectable, Logger } from '@nestjs/common';
import { OllamaModelsService } from './ollama-models.service';
import { OllamaVisionService } from './ollama-vision.service';
import { GpuPriority, GpuSchedulerService } from './gpu-scheduler.service';
import type {
  OllamaChatMessage,
  OllamaToolCall,
  OllamaToolDefinition,
  StreamChatParams,
} from './ollama.types';

/**
 * Streams chat completions from Ollama `/api/chat` over NDJSON, supporting:
 * - Multi-turn native Ollama tool calling (`tools` + `tool_calls` loop)
 * - Automatic Vision OCR context extraction when images are sent to non-vision models
 */
@Injectable()
export class OllamaChatService {
  private readonly logger = new Logger(OllamaChatService.name);
  private readonly baseUrl = process.env.OLLAMA_URL || 'http://127.0.0.1:11434';

  constructor(
    private readonly modelsService: OllamaModelsService,
    private readonly visionService: OllamaVisionService,
    private readonly gpuScheduler: GpuSchedulerService,
  ) {}

  /**
   * Runs a non-streaming completion through the GPU priority scheduler
   * (used for query rewriting, RAG judgment, doc card summaries, and coder delegation).
   */
  async complete(params: {
    model: string;
    messages: OllamaChatMessage[];
    temperature?: number;
    numPredict?: number;
    numCtx?: number;
    format?: 'json';
    priority?: GpuPriority;
    label?: string;
    timeoutMs?: number;
    numGpu?: number;
  }): Promise<string> {
    const {
      model,
      messages,
      temperature = 0.2,
      numPredict = 1024,
      numCtx = 16384,
      format,
      priority = GpuPriority.TOOL,
      label = 'complete',
      timeoutMs = 120_000,
      numGpu,
    } = params;

    const runRequest = async () => {
      const res = await fetch(`${this.baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          ...(format ? { format } : {}),
          stream: false,
          think: false,
          keep_alive: '30m',
          options: {
            temperature,
            num_ctx: numCtx,
            num_predict: numPredict,
            repeat_penalty: 1.1,
            ...(numGpu !== undefined ? { num_gpu: numGpu } : {}),
          },
          messages,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`Ollama /api/chat ${res.status}: ${errText}`);
      }
      const data = await res.json();
      return (data?.message?.content || '').trim();
    };

    if (numGpu === 0) {
      return runRequest();
    }
    return this.gpuScheduler.runOnGpu(model, priority, label, runRequest);
  }

  /**
   * Streams chat completion tokens from Ollama `/api/chat` and handles native tool-call rounds.
   * Ollama emits one JSON object per newline; partial lines across TCP chunks are buffered until `\n`.
   */
  async streamChat({
    model,
    messages,
    systemPrompt,
    temperature = 0.7,
    tools,
    onToolCalls,
    onChunk,
    onDone,
    onError,
  }: StreamChatParams) {
    // Check model capabilities once for both vision and native tool-calling support
    const hasImages = messages.some((m) => Array.isArray(m.images) && m.images.length > 0);
    const needsCapCheck = hasImages || (Array.isArray(tools) && tools.length > 0);
    let supportsVision = true;
    let supportsTools = false;

    if (needsCapCheck) {
      const { models } = await this.modelsService.listModels();
      const current = models.find((m) => m.id === model);
      supportsVision = Boolean(
        current?.capabilities?.includes('vision') ||
          model.toLowerCase().includes('vl') ||
          model.toLowerCase().includes('gemma') ||
          model.toLowerCase().includes('vision') ||
          model.toLowerCase().includes('llava'),
      );
      supportsTools = Boolean(current?.capabilities?.includes('tools'));
    }

    // If any message carries images and the chosen model lacks vision, extract text/details
    // via `OllamaVisionService` (which acquires the GPU scheduler at TOOL priority) first.
    let preparedMessages: OllamaChatMessage[] = [...messages];
    if (hasImages && !supportsVision) {
      preparedMessages = await Promise.all(
        preparedMessages.map(async (m) => {
          if (!m.images || m.images.length === 0) return m;
          const descriptions = await Promise.all(
            m.images.map((img) => this.visionService.extractTextFromImage(img)),
          );
          const valid = descriptions.filter(Boolean);
          const extra =
            valid.length > 0 ? `\n\n[Attached Image Content]:\n${valid.join('\n---\n')}` : '';
          return { role: m.role, content: `${m.content}${extra}` };
        }),
      );
    }

    const activeTools = supportsTools && tools && tools.length > 0 ? tools : undefined;

    await this.executeStreamLoop({
      model,
      preparedMessages,
      systemPrompt,
      temperature,
      activeTools,
      onToolCalls,
      onChunk,
      onDone,
      onError,
    });
  }

  private async executeStreamLoop({
    model,
    preparedMessages,
    systemPrompt,
    temperature,
    activeTools,
    onToolCalls,
    onChunk,
    onDone,
    onError,
  }: {
    model: string;
    preparedMessages: OllamaChatMessage[];
    systemPrompt?: string;
    temperature: number;
    activeTools?: OllamaToolDefinition[];
    onToolCalls?: StreamChatParams['onToolCalls'];
    onChunk: StreamChatParams['onChunk'];
    onDone: StreamChatParams['onDone'];
    onError: StreamChatParams['onError'];
  }) {
    const maxToolRounds = 3;

    try {
      for (let round = 0; round <= maxToolRounds; round++) {
        const chatPayload: Record<string, any> = {
          model,
          messages: systemPrompt
            ? [{ role: 'system', content: systemPrompt }, ...preparedMessages]
            : preparedMessages,
          stream: true,
          think: false,
          keep_alive: '30m',
          options: {
            temperature,
            num_ctx: 16384,
            repeat_penalty: 1.15,
          },
        };

        // Pass native tool schemas only on rounds before the final answer
        if (activeTools && round < maxToolRounds) {
          chatPayload.tools = activeTools;
        }

        let assistantContent = '';
        let bufferingPotentialToolJson = Boolean(activeTools && round < maxToolRounds);
        let flushedBuffer = false;
        const pendingToolCalls: OllamaToolCall[] = [];

        // Acquire the GPU lock ONLY for the Ollama HTTP inference round, releasing it
        // before running `onToolCalls` (so GPU tools like `generate_image` or `write_code`
        // can acquire `GpuSchedulerService` without deadlocking).
        await this.gpuScheduler.runOnGpu(
          model,
          GpuPriority.INTERACTIVE,
          'streamChat',
          async () => {
            const response = await fetch(`${this.baseUrl}/api/chat`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(chatPayload),
            });

            if (!response.ok || !response.body) {
              throw new Error(`Ollama chat error: HTTP ${response.status} ${response.statusText}`);
            }

            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';

            while (true) {
              const { done, value } = await reader.read();
              if (done) break;

              buffer += decoder.decode(value, { stream: true });
              const lines = buffer.split('\n');
              buffer = lines.pop() || '';

              for (const line of lines) {
                const trimmed = line.trim();
                if (!trimmed) continue;
                try {
                  const parsed = JSON.parse(trimmed);
                  if (Array.isArray(parsed.message?.tool_calls) && parsed.message.tool_calls.length > 0) {
                    pendingToolCalls.push(...parsed.message.tool_calls);
                  }
                  if (parsed.message?.content) {
                    assistantContent += parsed.message.content;
                    if (bufferingPotentialToolJson && !flushedBuffer) {
                      const lead = assistantContent.trimStart();
                      const mightBeJsonTool =
                        lead.startsWith('{') ||
                        (lead.startsWith('```') && (lead.length < 16 || /^```(?:json)?\s*\{/i.test(lead)));
                      if (lead.length > 0 && !mightBeJsonTool) {
                        flushedBuffer = true;
                        onChunk(assistantContent);
                      }
                    } else {
                      onChunk(parsed.message.content);
                    }
                  }
                  if (parsed.done) {
                    break;
                  }
                } catch {
                  // Wait for rest of JSON chunk
                }
              }
            }
          },
        );

        // Handle models that emit tool calls as plain JSON text inside `message.content`
        if (pendingToolCalls.length === 0 && activeTools && round < maxToolRounds) {
          const textToolCall = this.extractTextToolCall(assistantContent, activeTools);
          if (textToolCall) {
            pendingToolCalls.push(textToolCall);
          } else if (bufferingPotentialToolJson && !flushedBuffer && assistantContent) {
            onChunk(assistantContent);
          }
        } else if (bufferingPotentialToolJson && !flushedBuffer && assistantContent && pendingToolCalls.length === 0) {
          onChunk(assistantContent);
        }

        // If the model emitted native or text-based tool_calls, execute them and feed results back
        if (pendingToolCalls.length > 0 && onToolCalls && round < maxToolRounds) {
          const toolResults = await onToolCalls(pendingToolCalls);
          preparedMessages.push({
            role: 'assistant',
            content: assistantContent,
            tool_calls: pendingToolCalls,
          });
          for (const resultText of toolResults) {
            preparedMessages.push({
              role: 'tool',
              content: resultText,
            });
          }
          continue;
        }

        onDone();
        return;
      }

      onDone();
    } catch (err: any) {
      this.logger.error(`Stream chat error: ${err.message}`);
      onError(err);
    }
  }

  /**
   * Detects when a model emits a tool call as raw JSON (or ```json fenced block)
   * inside `message.content` instead of using Ollama's structured `tool_calls` field.
   */
  extractTextToolCall(
    content: string,
    activeTools: OllamaToolDefinition[],
  ): OllamaToolCall | null {
    const trimmed = (content || '').trim();
    if (!trimmed) return null;

    const fencedMatch = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
    const candidate = fencedMatch ? fencedMatch[1].trim() : trimmed;
    if (!candidate.startsWith('{') || !candidate.endsWith('}')) {
      return null;
    }

    try {
      const parsed = JSON.parse(candidate);
      if (
        parsed &&
        typeof parsed.name === 'string' &&
        parsed.arguments &&
        typeof parsed.arguments === 'object' &&
        activeTools.some((t) => t.function.name === parsed.name)
      ) {
        return {
          function: {
            name: parsed.name,
            arguments: parsed.arguments,
          },
        };
      }
    } catch {
      return null;
    }
    return null;
  }
}
