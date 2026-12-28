import { describe, expect, it } from 'vitest';
import { STANDARD_START_FEN } from '@chesslens/chess-core';
import type { AnalyzedPly } from '@chesslens/shared-types';
import { extractMistakePuzzles } from '@/database/puzzleRepository';

describe('puzzleRepository.extractMistakePuzzles', () => {
  it('extracts only mistake/blunder plies with WPL >= 8 and matching userSide', () => {
    const basePly: AnalyzedPly = {
      ply: 1,
      moveNumber: 1,
      side: 'w',
      san: 'e4',
      uci: 'e2e4',
      fenBefore: STANDARD_START_FEN,
      fenAfter: STANDARD_START_FEN,
      evalBefore: { type: 'cp', value: 20 },
      evalAfter: { type: 'cp', value: 20 },
      winProbBefore: 52,
      winProbAfter: 52,
      winProbLoss: 0,
      centipawnLoss: 0,
      accuracy: 100,
      classification: 'best',
      bestMoveUci: 'e2e4',
      bestMoveSan: 'e4',
      tacticalPatterns: [],
    };

    const blunderWhite: AnalyzedPly = {
      ...basePly,
      ply: 5,
      side: 'w',
      san: 'Qh5',
      uci: 'd1h5',
      bestMoveUci: 'g1f3',
      bestMoveSan: 'Nf3',
      winProbLoss: 24.5,
      classification: 'blunder',
    };

    const blunderBlack: AnalyzedPly = {
      ...blunderWhite,
      ply: 6,
      side: 'b',
    };

    const puzzles = extractMistakePuzzles(1, [basePly, blunderWhite, blunderBlack], 'w');
    expect(puzzles).toHaveLength(1);
    expect(puzzles[0]?.ply).toBe(5);
    expect(puzzles[0]?.bestMoveSan).toBe('Nf3');
  });
});
