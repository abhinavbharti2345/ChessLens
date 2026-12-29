import type {
  AIHealthStatus,
  AIProvider,
  AIStreamChunk,
  AIStreamResult,
  CoachPromptRequest,
} from '@chesslens/shared-types';
import { buildCoachSystemPrompt } from '@chesslens/shared-config';
import { APP_ENV } from '@/config/env';
import {
  serializeMoveContextForLlm,
  trimCoachConversationHistory,
} from './coachContextLabels';

export class LocalEngineBusyError extends Error {}

export class FastAPIAIProvider implements AIProvider {
  readonly id = 'fastapi-proxy';
  readonly name = 'FastAPI Coach Proxy';

  constructor(private readonly apiBaseUrl: string = APP_ENV.apiBaseUrl) {}

  async checkHealth(signal?: AbortSignal): Promise<AIHealthStatus> {
    try {
      const res = await fetch(`${this.apiBaseUrl}/health`, { signal });
      if (!res.ok) {
        return {
          reachable: false,
          providerId: this.id,
          model: APP_ENV.defaultAiModel,
          modelAvailable: false,
          message: `HTTP ${res.status}`,
        };
      }
      const data = (await res.json()) as {
        ollama?: { reachable: boolean; configured_model: string; model_available: boolean };
      };
      return {
        reachable: Boolean(data.ollama?.reachable),
        providerId: this.id,
        model: data.ollama?.configured_model ?? APP_ENV.defaultAiModel,
        modelAvailable: Boolean(data.ollama?.model_available),
      };
    } catch (err) {
      return {
        reachable: false,
        providerId: this.id,
        model: APP_ENV.defaultAiModel,
        modelAvailable: false,
        message: err instanceof Error ? err.message : 'Backend unreachable',
      };
    }
  }

  async streamCompletion(
    request: CoachPromptRequest,
    onChunk: (chunk: AIStreamChunk) => void,
    signal?: AbortSignal
  ): Promise<AIStreamResult> {
    const start = performance.now();
    const serializedContext = serializeMoveContextForLlm(request.moveContext);
    const systemPrompt = buildCoachSystemPrompt(request.skillLevel, request.mode);
    const userPrompt = JSON.stringify({
      mode: request.mode,
      user_message: request.userMessage,
      move_context: serializedContext,
    });
    const trimmedHistory = trimCoachConversationHistory(request.conversationHistory, {
      systemPrompt,
      userPrompt,
    });
    const res = await fetch(`${this.apiBaseUrl}/coach/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: request.mode,
        skill_level: request.skillLevel,
        user_message: request.userMessage,
        move_context: serializedContext,
        conversation_history: trimmedHistory,
      }),
      signal,
    });

    if (!res.ok || !res.body) {
      throw new Error(`FastAPI stream returned HTTP ${res.status}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let fullText = '';
    let model = APP_ENV.defaultAiModel;
    let currentEvent = 'token';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (line.startsWith('event:')) {
          currentEvent = line.slice(6).trim();
          continue;
        }
        if (!line.startsWith('data:')) continue;
        const jsonStr = line.slice(5).trim();
        if (!jsonStr) continue;

        const payload = JSON.parse(jsonStr) as {
          text?: string;
          model?: string;
          message?: string;
          code?: string;
        };

        if (currentEvent === 'error') {
          if (payload.code === 'ENGINE_BUSY') {
            throw new LocalEngineBusyError(payload.message ?? 'Native review is using the desktop engine budget.');
          }
          throw new Error(payload.message ?? 'Backend AI stream error');
        }
        if (currentEvent === 'done' && payload.model) {
          model = payload.model;
          continue;
        }
        if (currentEvent === 'token' && payload.text) {
          fullText += payload.text;
          onChunk({ text: payload.text });
        }
      }
    }

    return {
      fullText: fullText.trim(),
      model,
      durationMs: Math.round(performance.now() - start),
      isFallback: false,
    };
  }
}
