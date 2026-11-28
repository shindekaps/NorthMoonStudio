import { describe, expect, it } from 'vitest';
import { OllamaChatService } from './ollama-chat.service';
import type { OllamaToolDefinition } from './ollama.types';

describe('OllamaChatService.extractTextToolCall', () => {
  const service = new OllamaChatService({} as any, {} as any);
  const tools: OllamaToolDefinition[] = [
    {
      type: 'function',
      function: {
        name: 'calculator',
        description: 'Evaluates math',
        parameters: { type: 'object', properties: { expression: { type: 'string' } }, required: ['expression'] },
      },
    },
  ];

  it('extracts raw JSON tool call emitted as message content', () => {
    const raw = '{ "name": "calculator", "arguments": { "expression": "(180.00 + 190.00) / 2" } }';
    expect(service.extractTextToolCall(raw, tools)).toEqual({
      function: {
        name: 'calculator',
        arguments: { expression: '(180.00 + 190.00) / 2' },
      },
    });
  });

  it('extracts markdown-fenced JSON tool call', () => {
    const raw = '```json\n{"name": "calculator", "arguments": {"expression": "2 + 2"}}\n```';
    expect(service.extractTextToolCall(raw, tools)).toEqual({
      function: {
        name: 'calculator',
        arguments: { expression: '2 + 2' },
      },
    });
  });

  it('ignores unknown tool names and normal prose', () => {
    expect(
      service.extractTextToolCall('{"name": "unknown_tool", "arguments": {"x": 1}}', tools),
    ).toBeNull();
    expect(service.extractTextToolCall('The average is 185.00.', tools)).toBeNull();
  });
});
