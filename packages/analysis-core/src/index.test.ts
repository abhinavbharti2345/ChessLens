import { describe, expect, it } from 'vitest';
import {
  analyzePly,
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

  it('classifies a delivered checkmate with empty evalAfter lines as best with 100% win prob', () => {
    const res = analyzePly({
      move: {
        ply: 4,
        moveNumber: 2,
        side: 'b',
        san: 'Qh4#',
        uci: 'd8h4',
        from: 'd8',
        to: 'h4',
        fenBefore: 'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2',
        fenAfter: 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3',
        isCapture: false,
        isCheck: true,
      },
      evalBefore: {
        fen: 'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2',
        normalizedFen: 'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2',
        depth: 14,
        lines: [
          {
            multipv: 1,
            depth: 14,
            nodes: 100,
            nps: 1000,
            score: { type: 'mate', value: -1 },
            pvUci: ['d8h4'],
            pvSan: ['Qh4#'],
          },
        ],
        bestMoveUci: 'd8h4',
        bestMoveSan: 'Qh4#',
        timestamp: 0,
        source: 'wasm-st',
      },
      evalAfter: {
        fen: 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3',
        normalizedFen: 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3',
        depth: 14,
        lines: [],
        bestMoveUci: '',
        bestMoveSan: '',
        timestamp: 0,
        source: 'wasm-st',
      },
      isBook: false,
      legalMoveCount: 20,
    });

    expect(res.classification).toBe('best');
    expect(res.winProbAfter).toBe(100);
    expect(res.winProbLoss).toBe(0);
    expect(res.evalAfter).toEqual({ type: 'mate', value: -1, isCheckmate: true });
  });

  it('never classifies a move that delays an available mate in 1 as best', () => {
    expect(
      classifyMove({
        side: 'w',
        isBook: false,
        legalMoveCount: 25,
        isBestMove: false,
        winProbLoss: 0,
        centipawnLoss: 0,
        evalBefore: { type: 'mate', value: 1 },
        evalAfter: { type: 'mate', value: 2 },
        winProbBefore: 100,
        winProbAfter: 100,
      })
    ).toBe('inaccuracy');

    expect(
      classifyMove({
        side: 'b',
        isBook: false,
        legalMoveCount: 20,
        isBestMove: false,
        winProbLoss: 0,
        centipawnLoss: 0,
        evalBefore: { type: 'mate', value: -1 },
        evalAfter: { type: 'mate', value: -3 },
        winProbBefore: 100,
        winProbAfter: 100,
      })
    ).toBe('mistake');
  });

  it('classifies delayed forced mates longer than mate in 1 accurately for White and Black', () => {
    // White had mate in 2, delayed to mate in 4 -> inaccuracy (never best)
    expect(
      classifyMove({
        side: 'w',
        isBook: false,
        legalMoveCount: 22,
        isBestMove: false,
        winProbLoss: 0,
        centipawnLoss: 0,
        evalBefore: { type: 'mate', value: 2 },
        evalAfter: { type: 'mate', value: 4 },
        winProbBefore: 100,
        winProbAfter: 100,
      })
    ).toBe('inaccuracy');

    // White had mate in 3, delayed to mate in 7 -> mistake
    expect(
      classifyMove({
        side: 'w',
        isBook: false,
        legalMoveCount: 22,
        isBestMove: false,
        winProbLoss: 0,
        centipawnLoss: 0,
        evalBefore: { type: 'mate', value: 3 },
        evalAfter: { type: 'mate', value: 7 },
        winProbBefore: 100,
        winProbAfter: 100,
      })
    ).toBe('mistake');

    // White had mate in 3, non-best still mates in 3 -> excellent (never best)
    expect(
      classifyMove({
        side: 'w',
        isBook: false,
        legalMoveCount: 22,
        isBestMove: false,
        winProbLoss: 0,
        centipawnLoss: 0,
        evalBefore: { type: 'mate', value: 3 },
        evalAfter: { type: 'mate', value: 3 },
        winProbBefore: 100,
        winProbAfter: 100,
      })
    ).toBe('excellent');

    // Black had mate in 2 (-2), delayed to mate in 4 (-4) -> inaccuracy
    expect(
      classifyMove({
        side: 'b',
        isBook: false,
        legalMoveCount: 20,
        isBestMove: false,
        winProbLoss: 0,
        centipawnLoss: 0,
        evalBefore: { type: 'mate', value: -2 },
        evalAfter: { type: 'mate', value: -4 },
        winProbBefore: 100,
        winProbAfter: 100,
      })
    ).toBe('inaccuracy');

    // Black had mate in 3 (-3), delayed to mate in 7 (-7) -> mistake
    expect(
      classifyMove({
        side: 'b',
        isBook: false,
        legalMoveCount: 20,
        isBestMove: false,
        winProbLoss: 0,
        centipawnLoss: 0,
        evalBefore: { type: 'mate', value: -3 },
        evalAfter: { type: 'mate', value: -7 },
        winProbBefore: 100,
        winProbAfter: 100,
      })
    ).toBe('mistake');

    // Black had mate in 3 (-3), still mates in 3 (-3) -> excellent
    expect(
      classifyMove({
        side: 'b',
        isBook: false,
        legalMoveCount: 20,
        isBestMove: false,
        winProbLoss: 0,
        centipawnLoss: 0,
        evalBefore: { type: 'mate', value: -3 },
        evalAfter: { type: 'mate', value: -3 },
        winProbBefore: 100,
        winProbAfter: 100,
      })
    ).toBe('excellent');
  });

  it('handles stalemate from winning and equal positions properly', () => {
    expect(
      classifyMove({
        side: 'w',
        isBook: false,
        legalMoveCount: 15,
        isBestMove: false,
        winProbLoss: 50,
        centipawnLoss: 1500,
        evalBefore: { type: 'mate', value: 2 },
        evalAfter: { type: 'cp', value: 0 },
        winProbBefore: 100,
        winProbAfter: 50,
      })
    ).toBe('blunder');

    expect(
      classifyMove({
        side: 'w',
        isBook: false,
        legalMoveCount: 10,
        isBestMove: true,
        winProbLoss: 0,
        centipawnLoss: 0,
        evalBefore: { type: 'cp', value: 0 },
        evalAfter: { type: 'cp', value: 0 },
        winProbBefore: 50,
        winProbAfter: 50,
      })
    ).toBe('best');
  });
});
