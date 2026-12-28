import { describe, expect, it } from 'vitest';
import type { ParsedMove } from '@chesslens/chess-core';
import { buildBackwardsChunks, computeRequiredEvalPlies } from '../utils/planReviewEvaluations';

function makeMove(ply: number): ParsedMove {
  return {
    ply,
    moveNumber: Math.ceil(ply / 2),
    side: ply % 2 === 1 ? 'w' : 'b',
    san: 'e4',
    uci: 'e2e4',
    from: 'e2',
    to: 'e4',
    isCapture: false,
    isCheck: false,
    fenBefore: `fen-${ply - 1}`,
    fenAfter: `fen-${ply}`,
  };
}

describe('planReviewEvaluations', () => {
  it('skips intermediate book plies and forced moves while seeding prevEval', () => {
    const moves = [makeMove(1), makeMove(2), makeMove(3), makeMove(4), makeMove(5)];
    // Plies 1..2 are book, ply 3 is forced (1 legal move), plies 4..5 are normal
    const required = computeRequiredEvalPlies('fen-0', moves, 2, [20, 20, 1, 20, 20]);

    // Only plies 3, 4, 5 are needed (ply 0, 1, 2 are skipped; ply 3 seeds ply 4)
    expect(required.map((r) => r.ply)).toEqual([3, 4, 5]);
    expect(required[0]!.fen).toBe('fen-3');
  });

  it('splits into contiguous chunks and reverses each chunk for backwards analysis', () => {
    const positions = [1, 2, 3, 4, 5, 6].map((ply) => ({ ply, fen: `fen-${ply}` }));
    const chunks = buildBackwardsChunks(positions, 2);

    expect(chunks).toHaveLength(2);
    expect(chunks[0]!.map((p) => p.ply)).toEqual([3, 2, 1]);
    expect(chunks[1]!.map((p) => p.ply)).toEqual([6, 5, 4]);
  });

  it('returns empty list when all moves are book or forced', () => {
    const moves = [makeMove(1), makeMove(2), makeMove(3)];
    const required = computeRequiredEvalPlies('fen-0', moves, 2, [20, 20, 1]);
    expect(required).toEqual([]);
    expect(buildBackwardsChunks(required, 3)).toEqual([]);
  });

  it('skips consecutive forced moves while preserving boundary evals', () => {
    const moves = [makeMove(1), makeMove(2), makeMove(3), makeMove(4)];
    // Plies 2 and 3 are consecutive forced moves; plies 1 and 4 are normal
    const required = computeRequiredEvalPlies('fen-0', moves, 0, [20, 1, 1, 20]);
    expect(required.map((r) => r.ply)).toEqual([0, 1, 3, 4]);
  });
});
