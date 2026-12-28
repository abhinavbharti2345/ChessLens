import type {
  AIHealthStatus,
  AIStreamChunk,
  AIStreamResult,
  CoachPromptRequest,
} from '@chesslens/shared-types';
import { OllamaDirectProvider } from '@/services/ai/OllamaProvider';
import { DeterministicFallbackProvider } from './DeterministicFallbackProvider';
import { FastAPIAIProvider } from './FastAPIAIProvider';

export class CoachOrchestrator {
  private readonly fallback = new DeterministicFallbackProvider();

  constructor(
    private readonly ollamaBaseUrl: string,
    private readonly model: string
  ) {}

  async checkHealth(signal?: AbortSignal): Promise<AIHealthStatus> {
    const fastapi = new FastAPIAIProvider();
    const backendHealth = await fastapi.checkHealth(signal);
    if (backendHealth.reachable && backendHealth.modelAvailable) {
      return backendHealth;
    }
    const direct = new OllamaDirectProvider(this.ollamaBaseUrl, this.model);
    return direct.checkHealth(signal);
  }

  async streamWithFallback(
    request: CoachPromptRequest,
    onChunk: (chunk: AIStreamChunk) => void,
    signal?: AbortSignal
  ): Promise<AIStreamResult> {
    const direct = new OllamaDirectProvider(this.ollamaBaseUrl, this.model);
    const fastapi = new FastAPIAIProvider();

    // Try FastAPI proxy first if available; otherwise try direct Ollama; otherwise fallback
    try {
      const apiHealth = await fastapi.checkHealth(signal);
      if (apiHealth.reachable && apiHealth.modelAvailable) {
        return await fastapi.streamCompletion(request, onChunk, signal);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
    }

    try {
      return await direct.streamCompletion(request, onChunk, signal);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      return this.fallback.streamCompletion(request, onChunk);
    }
  }
}
