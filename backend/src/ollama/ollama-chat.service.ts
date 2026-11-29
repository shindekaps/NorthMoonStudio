import { Injectable, Logger } from '@nestjs/common';
import { OllamaModelsService } from './ollama-models.service';
import { OllamaVisionService } from './ollama-vision.service';
import type { VisualDesignSpecJson } from '../pdf-generation/design-spec.template';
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
    // Ensure any previously loaded chat model is unloaded from GPU VRAM before loading `model`
    await this.modelsService.unloadOtherModels(model);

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
        let bufferingPotentialToolJson = Boolean(activeTools && round < maxToolRounds);
        let flushedBuffer = false;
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
                if (bufferingPotentialToolJson && !flushedBuffer) {
                  const lead = assistantContent.trimStart();
                  if (lead.length > 0 && !lead.startsWith('{') && !lead.startsWith('```')) {
                    // Clearly normal prose, not a JSON tool call — flush buffered prefix and stream live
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

  /**
   * Prompts Ollama in structured JSON mode (`format: "json"`) to invent a fresh,
   * domain-specific visual design specification (custom color palette, brief,
   * typography, screens, components, interactions, and accessibility rules).
   */
  async generateVisualDesignSpecJson(
    userPrompt: string,
    model: string,
    conversationContext?: string,
  ): Promise<VisualDesignSpecJson | null> {
    const schemaInstruction = `You are a senior product & UI/UX designer. Invent a fresh, original, domain-specific Visual Design Specification as a single valid JSON object (no markdown fences, JSON only).
Choose an original color palette, typography, principles, screen breakdown, components, and accessibility rules specifically tailored to the user's request—do NOT copy generic defaults.
If the user asks for changes, improvements, or more color scheme options, you MUST change the primary palette to a distinctly different scheme AND populate "alternativePalettes" with 3–4 distinct color scheme options.

Required JSON schema:
{
  "appName": "string",
  "subtitle": "string",
  "version": "Version 1.0",
  "platforms": "string",
  "brief": {
    "product": "2-3 sentences",
    "audience": "Target users and environment",
    "primaryJob": "Core user goal",
    "designIdea": "Original visual metaphor and tone",
    "principles": [{"title": "string", "detail": "string"}],
    "avoided": "Visual clichés to avoid"
  },
  "palette": [
    {"token": "--color-paper", "lightHex": "#...", "darkHex": "#...", "usedFor": "Page background"},
    {"token": "--color-surface", "lightHex": "#...", "darkHex": "#...", "usedFor": "Cards and sheets"},
    {"token": "--color-primary", "lightHex": "#...", "darkHex": "#...", "usedFor": "Primary actions"},
    {"token": "--color-accent", "lightHex": "#...", "darkHex": "#...", "usedFor": "Highlights and badges"},
    {"token": "--color-ink", "lightHex": "#...", "darkHex": "#...", "usedFor": "Primary text"},
    {"token": "--color-muted", "lightHex": "#...", "darkHex": "#...", "usedFor": "Secondary text"},
    {"token": "--color-border", "lightHex": "#...", "darkHex": "#...", "usedFor": "Dividers and borders"},
    {"token": "--color-danger", "lightHex": "#...", "darkHex": "#...", "usedFor": "Errors and warnings"}
  ],
  "alternativePalettes": [
    {
      "name": "Option Name (e.g. Terracotta Harvest)",
      "mood": "Warm, earthy, high-contrast",
      "colors": [
        {"label": "Paper", "hex": "#..."},
        {"label": "Surface", "hex": "#..."},
        {"label": "Primary", "hex": "#..."},
        {"label": "Accent", "hex": "#..."},
        {"label": "Ink", "hex": "#..."},
        {"label": "Border", "hex": "#..."}
      ]
    }
  ],
  "typography": {
    "interfaceFont": "Font name and weights",
    "readingFont": "Font name and weights",
    "monoFont": "Monospace font",
    "rules": ["Rule 1", "Rule 2"]
  },
  "screens": [
    {"name": "Screen Name", "purpose": "What it does", "keyElements": ["Element 1", "Element 2", "Element 3", "Element 4"]}
  ],
  "components": [
    {"name": "Component", "anatomy": "Sizes, padding, radius", "colors": "Token names", "behavior": "States & feedback"}
  ],
  "interactions": [
    {"moment": "Interaction", "duration": "150 ms", "behavior": "Animation/feedback"}
  ],
  "accessibility": ["WCAG AA rule", "Touch target rule", "Screen reader / high-contrast rule"]
}

${conversationContext ? `Previous conversation context:\n${conversationContext}\n\n` : ''}Latest User Request:
${userPrompt}`;

    try {
      const res = await fetch(`${this.baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          format: 'json',
          stream: false,
          think: false,
          keep_alive: '30m',
          options: { temperature: 0.45, num_ctx: 16384, num_predict: 3200 },
          messages: [{ role: 'user', content: schemaInstruction }],
        }),
        signal: AbortSignal.timeout(120_000),
      });
      if (!res.ok) {
        this.logger.warn(`generateVisualDesignSpecJson HTTP ${res.status}`);
        return null;
      }
      const data = await res.json();
      const parsed = JSON.parse((data?.message?.content || '').trim()) as VisualDesignSpecJson;
      if (!parsed?.appName || !Array.isArray(parsed?.screens)) {
        return null;
      }
      return parsed;
    } catch (err: any) {
      this.logger.warn(`generateVisualDesignSpecJson failed: ${err.message}`);
      return null;
    }
  }
}
