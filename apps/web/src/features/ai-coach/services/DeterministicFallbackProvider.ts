import { formatEngineScore } from '@chesslens/engine-core';
import type {
  AIHealthStatus,
  AIProvider,
  AIStreamChunk,
  AIStreamResult,
  CoachPromptRequest,
} from '@chesslens/shared-types';

export class DeterministicFallbackProvider implements AIProvider {
  readonly id = 'deterministic-fallback';
  readonly name = 'Engine Summary (Offline Fallback)';

  async checkHealth(): Promise<AIHealthStatus> {
    return {
      reachable: true,
      providerId: this.id,
      model: 'stockfish-summary',
      modelAvailable: true,
    };
  }

  async streamCompletion(
    request: CoachPromptRequest,
    onChunk: (chunk: AIStreamChunk) => void
  ): Promise<AIStreamResult> {
    const start = performance.now();
    const ctx = request.moveContext;

    let text: string;
    if (!ctx) {
      text =
        'Ollama (Qwen3 8B) is currently offline. Stockfish remains active for position evaluation and best-move arrows.';
    } else {
      const beforeStr = ctx.evalBefore ? formatEngineScore(ctx.evalBefore) : ctx.evalBeforeText;
      const afterStr = ctx.evalAfter ? formatEngineScore(ctx.evalAfter) : ctx.evalAfterText;
      const pvText =
        ctx.principalVariations[0]?.pvSan.slice(0, 5).join(' ') ?? ctx.bestMoveSan;
      const tacticsText =
        ctx.tacticalPatterns.length > 0
          ? ` Tactical motifs: ${ctx.tacticalPatterns.join(', ')}.`
          : '';

      if (request.mode === 'what_if') {
        text = `What if ${ctx.moveNumber}${ctx.sideToMove === 'w' ? '.' : '...'} ${ctx.playerMoveSan}? Stockfish evaluates this as ${ctx.classification} (eval ${beforeStr} -> ${afterStr}).${tacticsText} Refutation / continuation: ${pvText}.`;
      } else if (ctx.playerMoveUci === ctx.bestMoveUci) {
        text = `${ctx.moveNumber}${ctx.sideToMove === 'w' ? '.' : '...'} ${ctx.playerMoveSan} is classified as ${ctx.classification} (eval ${beforeStr} -> ${afterStr}).${tacticsText} Top continuation: ${pvText}.`;
      } else {
        text = `${ctx.moveNumber}${ctx.sideToMove === 'w' ? '.' : '...'} ${ctx.playerMoveSan} is classified as ${ctx.classification} (${ctx.centipawnLoss} cp loss, eval ${beforeStr} -> ${afterStr}). Stockfish preferred ${ctx.bestMoveSan} (line: ${pvText}).${tacticsText}`;
      }
    }

    onChunk({ text });
    return {
      fullText: text,
      model: 'stockfish-summary',
      durationMs: Math.round(performance.now() - start),
      isFallback: true,
    };
  }
}
