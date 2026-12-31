import { afterEach, describe, expect, it, vi } from 'vitest';
import { STANDARD_START_FEN } from '@chesslens/chess-core';
import type { AnalyzedPly } from '@chesslens/shared-types';
import { db } from '@/database/db';
import {
  classifyPuzzleDifficulty,
  deletePuzzle,
  deletePuzzlesForGame,
  extractMistakePuzzles,
} from '@/database/puzzleRepository';

describe('puzzleRepository.extractMistakePuzzles', () => {
  it('extracts easy, medium, and hard puzzles matching userSide', () => {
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

    const mistakeWhite: AnalyzedPly = {
      ...basePly,
      ply: 7,
      side: 'w',
      san: 'a3',
      uci: 'a2a3',
      bestMoveUci: 'd2d4',
      bestMoveSan: 'd4',
      winProbLoss: 13.0,
      classification: 'mistake',
    };

    const inaccuracyWhite: AnalyzedPly = {
      ...basePly,
      ply: 9,
      side: 'w',
      san: 'h3',
      uci: 'h2h3',
      bestMoveUci: 'c2c3',
      bestMoveSan: 'c3',
      winProbLoss: 6.5,
      classification: 'inaccuracy',
    };

    const blunderBlack: AnalyzedPly = {
      ...blunderWhite,
      ply: 6,
      side: 'b',
    };

    expect(classifyPuzzleDifficulty(blunderWhite)).toBe('easy');
    expect(classifyPuzzleDifficulty(mistakeWhite)).toBe('medium');
    expect(classifyPuzzleDifficulty(inaccuracyWhite)).toBe('hard');

    const puzzles = extractMistakePuzzles(
      1,
      [basePly, blunderWhite, mistakeWhite, inaccuracyWhite, blunderBlack],
      'w'
    );
    expect(puzzles).toHaveLength(3);
    expect(puzzles.map((p) => p.difficulty)).toEqual(['easy', 'medium', 'hard']);
  });
});

describe('puzzleRepository delete helpers', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('deletes a single created puzzle or all puzzles for a game', async () => {
    const deleteSpy = vi.spyOn(db.puzzles, 'delete').mockResolvedValue(undefined);
    const whereDeleteSpy = vi.fn().mockResolvedValue(3);
    const equalsSpy = vi.fn().mockReturnValue({ delete: whereDeleteSpy });
    const whereSpy = vi.spyOn(db.puzzles, 'where').mockReturnValue({
      equals: equalsSpy,
    } as unknown as ReturnType<typeof db.puzzles.where>);

    await deletePuzzle(42);
    expect(deleteSpy).toHaveBeenCalledWith(42);

    const deletedCount = await deletePuzzlesForGame(10);
    expect(whereSpy).toHaveBeenCalledWith('gameId');
    expect(equalsSpy).toHaveBeenCalledWith(10);
    expect(whereDeleteSpy).toHaveBeenCalledTimes(1);
    expect(deletedCount).toBe(3);
  });
});
