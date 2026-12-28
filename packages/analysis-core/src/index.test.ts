import { describe, expect, it } from 'vitest';
import {
  classifyMove,
  computeEstimatedPerformanceRating,
  computeGameAccuracy,
  computeMoveAccuracy,
  scoreToWhiteWinProbability,
} from './index';

describe('analysis-core', () => {
  it('maps 0 cp to 50% win probability', () => {
    expect(scoreToWhiteWinProbability({ type: 'cp', value: 0 })).toBeCloseTo(50, 5);
  });

  it('maintains win probability symmetry', () => {
    const pos = scoreToWhiteWinProbability({ type: 'cp', value: 250 });
    const neg = scoreToWhiteWinProbability({ type: 'cp', value: -250 });
    expect(pos + neg).toBeCloseTo(100, 5);
  });

  it('computes 100% accuracy at 0 WPL and decreases monotonically', () => {
    const a0 = computeMoveAccuracy(0);
    const a5 = computeMoveAccuracy(5);
    const a20 = computeMoveAccuracy(20);
    expect(a0).toBeCloseTo(100, 3);
    expect(a0).toBeGreaterThan(a5);
    expect(a5).toBeGreaterThan(a20);
  });

  it('classifies forced and book moves with top priority', () => {
    expect(
      classifyMove({
        isBook: true,
        legalMoveCount: 20,
        isBestMove: false,
        winProbLoss: 15,
        centipawnLoss: 200,
      })
    ).toBe('book');

    expect(
      classifyMove({
        isBook: false,
        legalMoveCount: 1,
        isBestMove: true,
        winProbLoss: 0,
        centipawnLoss: 0,
      })
    ).toBe('forced');
  });

  it('handles mate edge cases without nonsensical blunders', () => {
    // Missing mate while still +95% winning -> inaccuracy, not blunder
    expect(
      classifyMove({
        side: 'w',
        isBook: false,
        legalMoveCount: 25,
        isBestMove: false,
        winProbLoss: 5,
        centipawnLoss: 200,
        evalBefore: { type: 'mate', value: 3 },
        evalAfter: { type: 'cp', value: 750 },
        winProbBefore: 100,
        winProbAfter: 94,
      })
    ).toBe('inaccuracy');

    // Walking into forced mate from equal position -> blunder
    expect(
      classifyMove({
        side: 'w',
        isBook: false,
        legalMoveCount: 25,
        isBestMove: false,
        winProbLoss: 50,
        centipawnLoss: 1000,
        evalBefore: { type: 'cp', value: 0 },
        evalAfter: { type: 'mate', value: -2 },
        winProbBefore: 50,
        winProbAfter: 0,
      })
    ).toBe('blunder');
  });

  it('computes game accuracy and EPR within valid bounds', () => {
    expect(computeGameAccuracy([95, 90, 85])).toBeGreaterThan(85);
    const epr = computeEstimatedPerformanceRating({
      opponentElo: 1600,
      result: '1-0',
      side: 'w',
      gameAccuracy: 88,
    });
    expect(epr).toBeGreaterThanOrEqual(400);
    expect(epr).toBeLessThanOrEqual(3000);
  });
});
