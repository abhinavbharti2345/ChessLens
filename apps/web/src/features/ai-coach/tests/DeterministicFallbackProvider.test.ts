import { describe, expect, it } from 'vitest';
import { STANDARD_START_FEN } from '@chesslens/chess-core';
import { DeterministicFallbackProvider } from '../services/DeterministicFallbackProvider';

describe('DeterministicFallbackProvider', () => {
  it('generates a Stockfish-grounded fallback explanation', async () => {
    const provider = new DeterministicFallbackProvider();
    let streamed = '';
    const result = await provider.streamCompletion(
      {
        mode: 'explain_move',
        skillLevel: 'intermediate',
        moveContext: {
          fenBefore: STANDARD_START_FEN,
          fenAfter: STANDARD_START_FEN,
          ply: 1,
          moveNumber: 1,
          sideToMove: 'w',
          movingSide: 'White',
          opponentSide: 'Black',
          playerMoveSan: 'h4',
          playerMoveUci: 'h2h4',
          bestMoveSan: 'e4',
          bestMoveUci: 'e2e4',
          classification: 'inaccuracy',
          evalBefore: { type: 'cp', value: 25 },
          evalAfter: { type: 'cp', value: -40 },
          evalBeforeText: '+0.25 (White advantage)',
          evalAfterText: '-0.40 (Black advantage)',
          winProbBefore: 52,
          winProbAfter: 46,
          winChanceSummary: "White's win chance: 52.0% -> 46.0%",
          centipawnLoss: 65,
          winProbLoss: 6,
          principalVariations: [
            { multipv: 1, score: { type: 'cp', value: 25 }, pvSan: ['e4', 'e5', 'Nf3'] },
          ],
          tacticalPatterns: [],
          recentMoveHistorySan: [],
        },
      },
      (chunk) => {
        streamed += chunk.text;
      }
    );

    expect(result.isFallback).toBe(true);
    expect(streamed).toContain('inaccuracy');
    expect(streamed).toContain('e4');
  });
});
