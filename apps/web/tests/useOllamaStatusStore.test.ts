import { afterEach, describe, expect, it, vi } from 'vitest';
import { useOllamaStatusStore } from '@/stores/useOllamaStatusStore';

describe('useOllamaStatusStore', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    useOllamaStatusStore.setState({ status: 'unknown', error: null });
    vi.restoreAllMocks();
  });

  it('marks Ollama online when /health returns nested ollama.reachable: true', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        status: 'ok',
        ollama: {
          reachable: true,
          base_url: 'http://localhost:11434',
          configured_model: 'qwen3:8b',
          model_available: true,
        },
      }),
    }) as unknown as typeof fetch;

    await useOllamaStatusStore.getState().checkStatus();
    expect(useOllamaStatusStore.getState().status).toBe('online');
  });

  it('marks Ollama offline when /health returns nested ollama.reachable: false', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        status: 'ok',
        ollama: {
          reachable: false,
          base_url: 'http://localhost:11434',
          configured_model: 'qwen3:8b',
          model_available: false,
        },
      }),
    }) as unknown as typeof fetch;

    await useOllamaStatusStore.getState().checkStatus();
    expect(useOllamaStatusStore.getState().status).toBe('offline');
  });
});
