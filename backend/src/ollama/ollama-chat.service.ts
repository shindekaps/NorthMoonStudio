import { Injectable, Logger } from '@nestjs/common';
import { OllamaModelsService } from './ollama-models.service';
import { OllamaVisionService } from './ollama-vision.service';
import type { OllamaChatMessage, OllamaToolCall, StreamChatParams } from './ollama.types';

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
  ) {}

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
          model.toLowerCase().includes('gemma') ||
          model.toLowerCase().includes('vision') ||
          model.toLowerCase().includes('llava'),
      );
      supportsTools = Boolean(current?.capabilities?.includes('tools'));
    }

    // If any message carries images and the chosen model lacks vision, extract text/details
    // using a vision-capable model (e.g. gemma4:e4b) so non-vision models still understand them.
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
    const maxToolRounds = 3;

    try {
      for (let round = 0; round <= maxToolRounds; round++) {
        const chatPayload: Record<string, any> = {
          model,
          messages: systemPrompt
            ? [{ role: 'system', content: systemPrompt }, ...preparedMessages]
            : preparedMessages,
          stream: true,
          keep_alive: '30m',
          options: { temperature },
        };

        // Pass native tool schemas only on rounds before the final answer
        if (activeTools && round < maxToolRounds) {
          chatPayload.tools = activeTools;
        }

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
        let assistantContent = '';
        const pendingToolCalls: OllamaToolCall[] = [];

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
                onChunk(parsed.message.content);
              }
              if (parsed.done) {
                break;
              }
            } catch {
              // Wait for rest of JSON chunk
            }
          }
        }

        // If the model emitted native tool_calls, execute them and feed tool results back for the next turn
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
}
