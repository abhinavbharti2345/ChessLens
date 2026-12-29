import type {
  AIHealthStatus,
  AIStreamChunk,
  AIStreamResult,
  CoachPromptRequest,
} from '@chesslens/shared-types';
import { engineResourceCoordinator } from '@chesslens/engine-core';
import { OllamaDirectProvider } from '@/services/ai/OllamaProvider';
import { DeterministicFallbackProvider } from './DeterministicFallbackProvider';
import { FastAPIAIProvider, LocalEngineBusyError } from './FastAPIAIProvider';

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
    if (engineResourceCoordinator.getActiveTasks().includes('review')) {
      return this.fallback.streamCompletion(request, onChunk);
    }
    const release = engineResourceCoordinator.beginCoachRequest();
    try {
      const direct = new OllamaDirectProvider(this.ollamaBaseUrl, this.model);
      const fastapi = new FastAPIAIProvider();
      try {
        const apiHealth = await fastapi.checkHealth(signal);
        if (apiHealth.reachable && apiHealth.modelAvailable) {
          return await fastapi.streamCompletion(request, onChunk, signal);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') throw err;
        if (err instanceof LocalEngineBusyError) return this.fallback.streamCompletion(request, onChunk);
      }

      try {
        return await direct.streamCompletion(request, onChunk, signal);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') throw err;
        return this.fallback.streamCompletion(request, onChunk);
      }
    } finally {
      release();
    }
  }
}
