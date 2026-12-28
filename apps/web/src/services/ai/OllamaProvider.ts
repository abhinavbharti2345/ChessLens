import type {
  AIHealthStatus,
  AIProvider,
  AIStreamChunk,
  AIStreamResult,
  CoachPromptRequest,
} from '@chesslens/shared-types';
import { APP_ENV } from '@/config/env';

function buildSystemPrompt(skillLevel: CoachPromptRequest['skillLevel']): string {
  const guidance: Record<CoachPromptRequest['skillLevel'], string> = {
    beginner: 'Use simple, encouraging language. Focus on hanging pieces, basic checkmates, and development.',
    intermediate: 'Explain tactical motifs, pawn structure, king safety, and 2-3 move variations.',
    advanced: 'Discuss concrete variations, prophylaxis, piece activity, and endgame technique.',
    master: 'Be concise and variation-dense, focusing on subtle positional trade-offs.',
  };
  return (
    'You are ChessLens Coach. Stockfish evaluations provided in the JSON context are ' +
    'authoritative ground truth. Never invent evaluations or contradict Stockfish. ' +
    'Only cite legal moves from the position or provided principal variations. ' +
    `Keep move explanations concise (3-5 sentences).\n\nTarget level (${skillLevel}): ${guidance[skillLevel]}`
  );
}

export class OllamaDirectProvider implements AIProvider {
  readonly id = 'ollama-direct';
  readonly name = 'Ollama (Local Qwen3 8B)';

  constructor(
    private readonly baseUrl: string = APP_ENV.ollamaBaseUrl,
    private readonly model: string = APP_ENV.defaultAiModel
  ) {}

  async checkHealth(signal?: AbortSignal): Promise<AIHealthStatus> {
    try {
      const res = await fetch(`${this.baseUrl}/api/tags`, { signal });
      if (!res.ok) {
        return {
          reachable: false,
          providerId: this.id,
          model: this.model,
          modelAvailable: false,
          message: `HTTP ${res.status}`,
        };
      }
      const data = (await res.json()) as { models?: Array<{ name: string }> };
      const prefix = this.model.split(':')[0] ?? this.model;
      const available = data.models?.some((m) => m.name.startsWith(prefix)) ?? false;
      return {
        reachable: true,
        providerId: this.id,
        model: this.model,
        modelAvailable: available,
      };
    } catch (err) {
      return {
        reachable: false,
        providerId: this.id,
        model: this.model,
        modelAvailable: false,
        message: err instanceof Error ? err.message : 'Connection failed',
      };
    }
  }

  async streamCompletion(
    request: CoachPromptRequest,
    onChunk: (chunk: AIStreamChunk) => void,
    signal?: AbortSignal
  ): Promise<AIStreamResult> {
    const start = performance.now();
    const messages = [
      { role: 'system', content: buildSystemPrompt(request.skillLevel) },
      ...(request.conversationHistory ?? []),
      {
        role: 'user',
        content: JSON.stringify({
          mode: request.mode,
          userMessage: request.userMessage,
          moveContext: request.moveContext,
        }),
      },
    ];

    const res = await fetch(`${this.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: this.model,
        stream: true,
        think: false,
        messages,
      }),
      signal,
    });

    if (!res.ok || !res.body) {
      throw new Error(`Ollama returned HTTP ${res.status}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let fullText = '';
    let insideThink = false;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const parsed = JSON.parse(trimmed) as { message?: { content?: string } };
          let token = parsed.message?.content ?? '';
          if (!token) continue;

          if (token.includes('<think>')) {
            insideThink = true;
            token = token.split('<think>')[0] ?? '';
          }
          if (insideThink) {
            if (token.includes('</think>')) {
              insideThink = false;
              token = token.split('</think>')[1] ?? '';
            } else {
              onChunk({ text: '', isThinking: true });
              continue;
            }
          }

          if (token) {
            fullText += token;
            onChunk({ text: token, isThinking: false });
          }
        } catch {
          // Ignore partial JSON lines
        }
      }
    }

    return {
      fullText: fullText.trim(),
      model: this.model,
      durationMs: Math.round(performance.now() - start),
      isFallback: false,
    };
  }
}
