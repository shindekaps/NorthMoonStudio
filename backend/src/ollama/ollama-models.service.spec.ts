import { afterEach, describe, expect, it, vi } from 'vitest';
import { OllamaModelsService } from './ollama-models.service';

describe('OllamaModelsService.unloadOtherModels', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('unloads other loaded chat models while keeping active and embedding models', async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.endsWith('/api/ps')) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              models: [
                { name: 'qwen2.5-coder:7b' },
                { name: 'gemma4:e4b' },
                { name: 'nomic-embed-text:latest' },
              ],
            }),
        });
      }
      return Promise.resolve({ ok: true });
    });
    vi.stubGlobal('fetch', fetchMock);

    const service = new OllamaModelsService();
    const unloaded = await service.unloadOtherModels('gemma4:e4b');

    expect(unloaded).toEqual(['qwen2.5-coder:7b']);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenLastCalledWith(
      expect.stringMatching(/\/api\/generate$/),
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ model: 'qwen2.5-coder:7b', keep_alive: 0 }),
      }),
    );
  });
});
