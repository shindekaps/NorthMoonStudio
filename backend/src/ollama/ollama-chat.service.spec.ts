import { afterEach, describe, expect, it, vi } from 'vitest';
import { OllamaChatService } from './ollama-chat.service';
import { GpuPriority } from './gpu-scheduler.service';
import type { OllamaToolDefinition } from './ollama.types';

describe('OllamaChatService.extractTextToolCall', () => {
  const service = new OllamaChatService({} as any, {} as any, {} as any);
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

describe('OllamaChatService.completeDetailed & streamChat', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns telemetry and flags outputCut & promptTruncated', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          message: { content: '  {"ok":true}  ' },
          done_reason: 'length',
          prompt_eval_count: 4070,
          eval_count: 128,
        }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const runOnGpu = vi.fn((_m, _p, _l, fn) => fn());
    const service = new OllamaChatService({} as any, {} as any, { runOnGpu } as any);

    const schema = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] };
    const result = await service.completeDetailed({
      model: 'qwen3:14b',
      messages: [{ role: 'user', content: 'test' }],
      numCtx: 4096,
      numPredict: 128,
      temperature: 0.3,
      repeatPenalty: 1.0,
      think: false,
      format: schema,
      priority: GpuPriority.INTERACTIVE,
      label: 'test-call',
    });

    expect(result).toEqual({
      text: '{"ok":true}',
      doneReason: 'length',
      promptTokens: 4070,
      outputTokens: 128,
      outputCut: true,
      promptTruncated: true,
    });
    expect(runOnGpu).toHaveBeenCalledTimes(1);

    const sentBody = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sentBody.format).toEqual(schema);
    expect(sentBody.think).toBe(false);
    expect(sentBody.options).toEqual({
      temperature: 0.3,
      num_ctx: 4096,
      num_predict: 128,
      repeat_penalty: 1.0,
    });
  });

  it('bypasses gpuScheduler when numGpu === 0 and complete() returns text', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          message: { content: 'routed' },
          done_reason: 'stop',
          prompt_eval_count: 200,
          eval_count: 10,
        }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const runOnGpu = vi.fn();
    const service = new OllamaChatService({} as any, {} as any, { runOnGpu } as any);

    const text = await service.complete({
      model: 'qwen3:4b',
      messages: [{ role: 'user', content: 'hi' }],
      numGpu: 0,
      numCtx: 4096,
      numPredict: 128,
      temperature: 0,
      repeatPenalty: 1.0,
    });

    expect(text).toBe('routed');
    expect(runOnGpu).not.toHaveBeenCalled();
    const sentBody = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sentBody.options.num_gpu).toBe(0);
  });

  it('forwards optional numCtx, numPredict, repeatPenalty, think in streamChat', async () => {
    const encoder = new TextEncoder();
    const ndjson =
      JSON.stringify({ message: { content: '<div>hi</div>' }, done: false }) +
      '\n' +
      JSON.stringify({
        message: { content: '' },
        done: true,
        done_reason: 'stop',
        prompt_eval_count: 100,
        eval_count: 12,
      }) +
      '\n';

    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(ndjson));
        controller.close();
      },
    });

    const fetchMock = vi.fn().mockResolvedValue({ ok: true, body: stream });
    vi.stubGlobal('fetch', fetchMock);

    const runOnGpu = vi.fn((_m, _p, _l, fn) => fn());
    const service = new OllamaChatService({} as any, {} as any, { runOnGpu } as any);

    let chunks = '';
    let doneCalled = false;
    await service.streamChat({
      model: 'qwen2.5-coder:14b',
      messages: [{ role: 'user', content: 'make button' }],
      temperature: 0.2,
      numCtx: 8192,
      numPredict: 3000,
      repeatPenalty: 1.0,
      think: false,
      onChunk: (d) => {
        chunks += d;
      },
      onDone: () => {
        doneCalled = true;
      },
      onError: (err) => {
        throw err;
      },
    });

    expect(chunks).toBe('<div>hi</div>');
    expect(doneCalled).toBe(true);
    const sentBody = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sentBody.options).toEqual({
      temperature: 0.2,
      num_ctx: 8192,
      num_predict: 3000,
      repeat_penalty: 1.0,
    });
    expect(sentBody.think).toBe(false);
  });
});
