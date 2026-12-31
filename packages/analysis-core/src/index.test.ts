import { parsePgnGame } from '@chesslens/chess-core';
import { describe, expect, it } from 'vitest';
import {
  analyzePly,
  classifyMove,
  computeEstimatedPerformanceRating,
  computeGameAccuracy,
  computeMoveAccuracy,
  isMaterialSacrifice,
  mateMovesToPlies,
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

  it('catches mate-in-2 delayed to mate-in-3 and shorter forced mate defense', () => {
    // M2 delayed by 1 extra move -> mate +3 after move (total M4) is inaccuracy, not excellent
    expect(
      classifyMove({
        side: 'w',
        isBook: false,
        legalMoveCount: 20,
        isBestMove: false,
        winProbLoss: 0,
        centipawnLoss: 0,
        evalBefore: { type: 'mate', value: 2 },
        evalAfter: { type: 'mate', value: 3 },
        winProbBefore: 100,
        winProbAfter: 100,
      })
    ).toBe('inaccuracy');

    // Defending against M2 and allowing immediate M1 (-2 -> -1) is inaccuracy, not good
    expect(
      classifyMove({
        side: 'w',
        isBook: false,
        legalMoveCount: 10,
        isBestMove: false,
        winProbLoss: 0,
        centipawnLoss: 0,
        evalBefore: { type: 'mate', value: -2 },
        evalAfter: { type: 'mate', value: -1 },
        winProbBefore: 0,
        winProbAfter: 0,
      })
    ).toBe('inaccuracy');
  });

  it('detects genuine material sacrifices for brilliant moves without flagging equal trades', () => {
    const morphy = parsePgnGame(
      '1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5'
    );
    const sacMove = morphy.moves[morphy.moves.length - 1]!;
    expect(sacMove.san).toBe('Nxb5');

    const res = analyzePly({
      move: sacMove,
      evalBefore: {
        fen: sacMove.fenBefore,
        normalizedFen: sacMove.fenBefore,
        depth: 18,
        lines: [
          {
            multipv: 1,
            depth: 18,
            score: { type: 'cp', value: 420 },
            pvUci: ['c3b5'],
            pvSan: ['Nxb5'],
            nodes: 100,
            nps: 1000,
          },
          {
            multipv: 2,
            depth: 18,
            score: { type: 'cp', value: 260 },
            pvUci: ['c4d3'],
            pvSan: ['Bd3'],
            nodes: 100,
            nps: 1000,
          },
        ],
        bestMoveUci: 'c3b5',
        bestMoveSan: 'Nxb5',
        timestamp: 0,
        source: 'wasm-st',
      },
      evalAfter: {
        fen: sacMove.fenAfter,
        normalizedFen: sacMove.fenAfter,
        depth: 18,
        lines: [
          {
            multipv: 1,
            depth: 18,
            score: { type: 'cp', value: 450 },
            pvUci: ['c6b5', 'c4b5'],
            pvSan: ['cxb5', 'Bxb5+'],
            nodes: 100,
            nps: 1000,
          },
        ],
        bestMoveUci: 'c6b5',
        bestMoveSan: 'cxb5',
        timestamp: 0,
        source: 'wasm-st',
      },
      isBook: false,
      legalMoveCount: 35,
    });
    expect(res.classification).toBe('brilliant');

    // Equal exchange trade (1.e4 d5 2.exd5) where opponent recaptures Qxd5 cleanly is NOT a sacrifice
    const eqGame = parsePgnGame('1. e4 d5 2. exd5');
    const eqMove = eqGame.moves[eqGame.moves.length - 1]!;
    expect(
      isMaterialSacrifice(eqMove, {
        fen: eqMove.fenAfter,
        normalizedFen: eqMove.fenAfter,
        depth: 18,
        lines: [
          {
            multipv: 1,
            depth: 18,
            score: { type: 'cp', value: 20 },
            pvUci: ['d8d5', 'b1c3'],
            pvSan: ['Qxd5', 'Nc3'],
            nodes: 100,
            nps: 1000,
          },
        ],
        bestMoveUci: 'd8d5',
        bestMoveSan: 'Qxd5',
        timestamp: 0,
        source: 'wasm-st',
      })
    ).toBe(false);
  });

  it('maintains White/Black symmetry for identical relative evaluations', () => {
    const wScore = { type: 'cp' as const, value: 180 };
    const bScore = { type: 'cp' as const, value: -180 };
    const wAfter = { type: 'cp' as const, value: 80 };
    const bAfter = { type: 'cp' as const, value: -80 };

    const wWinBefore = scoreToWhiteWinProbability(wScore);
    const bWinBefore = 100 - scoreToWhiteWinProbability(bScore);
    expect(wWinBefore).toBeCloseTo(bWinBefore, 6);

    const wLoss = wWinBefore - scoreToWhiteWinProbability(wAfter);
    const bLoss = bWinBefore - (100 - scoreToWhiteWinProbability(bAfter));
    expect(wLoss).toBeCloseTo(bLoss, 6);
    expect(computeMoveAccuracy(wLoss)).toBeCloseTo(computeMoveAccuracy(bLoss), 6);
  });

  it('enforces explicit move/ply mate distance semantics symmetrically for White and Black', () => {
    expect(mateMovesToPlies(2, true)).toBe(3); // Attacker M2: W-B-W = 3 plies
    expect(mateMovesToPlies(2, false)).toBe(4); // Defender against M2: W-B-W-B = 4 plies

    // Black defending M3 keeps M3 -> good; shortens to M2 -> inaccuracy
    expect(
      classifyMove({
        side: 'b',
        isBook: false,
        legalMoveCount: 10,
        isBestMove: false,
        winProbLoss: 0,
        centipawnLoss: 0,
        evalBefore: { type: 'mate', value: 3 },
        evalAfter: { type: 'mate', value: 3 },
        winProbBefore: 0,
        winProbAfter: 0,
      })
    ).toBe('good');

    expect(
      classifyMove({
        side: 'b',
        isBook: false,
        legalMoveCount: 10,
        isBestMove: false,
        winProbLoss: 0,
        centipawnLoss: 0,
        evalBefore: { type: 'mate', value: 3 },
        evalAfter: { type: 'mate', value: 2 },
        winProbBefore: 0,
        winProbAfter: 0,
      })
    ).toBe('inaccuracy');

    // Black delaying M2 to M3 (total M4) -> inaccuracy; finding faster M2 from M4 -> best
    expect(
      classifyMove({
        side: 'b',
        isBook: false,
        legalMoveCount: 18,
        isBestMove: false,
        winProbLoss: 0,
        centipawnLoss: 0,
        evalBefore: { type: 'mate', value: -2 },
        evalAfter: { type: 'mate', value: -3 },
        winProbBefore: 100,
        winProbAfter: 100,
      })
    ).toBe('inaccuracy');

    expect(
      classifyMove({
        side: 'b',
        isBook: false,
        legalMoveCount: 18,
        isBestMove: false,
        winProbLoss: 0,
        centipawnLoss: 0,
        evalBefore: { type: 'mate', value: -4 },
        evalAfter: { type: 'mate', value: -2 },
        winProbBefore: 100,
        winProbAfter: 100,
      })
    ).toBe('best');
  });

  it('handles declined sacrifices, Black sacrifices, already-crushing games, and unsound sacs', () => {
    // Legal's Trap declined Queen sac (5. Nxe5, PV 5...dxe5) exposes Qd1 -> brilliant
    const legal = parsePgnGame('1. e4 e5 2. Nf3 d6 3. Bc4 Bg4 4. Nc3 g6 5. Nxe5');
    const legalMove = legal.moves[legal.moves.length - 1]!;
    const legalRes = analyzePly({
      move: legalMove,
      evalBefore: {
        fen: legalMove.fenBefore,
        normalizedFen: legalMove.fenBefore,
        depth: 18,
        lines: [
          {
            multipv: 1,
            depth: 18,
            score: { type: 'cp', value: 245 },
            pvUci: ['f3e5'],
            pvSan: ['Nxe5'],
            nodes: 100,
            nps: 1000,
          },
        ],
        bestMoveUci: 'f3e5',
        bestMoveSan: 'Nxe5',
        timestamp: 0,
        source: 'wasm-st',
      },
      evalAfter: {
        fen: legalMove.fenAfter,
        normalizedFen: legalMove.fenAfter,
        depth: 18,
        lines: [
          {
            multipv: 1,
            depth: 18,
            score: { type: 'cp', value: 245 },
            pvUci: ['d6e5'],
            pvSan: ['dxe5'],
            nodes: 100,
            nps: 1000,
          },
        ],
        bestMoveUci: 'd6e5',
        bestMoveSan: 'dxe5',
        timestamp: 0,
        source: 'wasm-st',
      },
      isBook: false,
      legalMoveCount: 30,
    });
    expect(legalRes.classification).toBe('brilliant');

    // Unsound sac (WPL > 1.5%) must NOT be brilliant
    expect(
      classifyMove({
        side: 'b',
        isBook: false,
        legalMoveCount: 25,
        isBestMove: false,
        winProbLoss: 25,
        centipawnLoss: 400,
        isSacrifice: true,
        winProbBefore: 55,
        winProbAfter: 30,
      })
    ).toBe('blunder');

    // Already crushing position (winBefore >= 92%) must NOT be brilliant
    expect(
      classifyMove({
        side: 'b',
        isBook: false,
        legalMoveCount: 25,
        isBestMove: true,
        winProbLoss: 0,
        centipawnLoss: 0,
        isSacrifice: true,
        winProbBefore: 95,
        winProbAfter: 95,
      })
    ).toBe('best');
  });

  it('classifies alternate mate-in-1 checkmate as best while delaying M1 remains inaccuracy', () => {
    // Alternate M1 (e.g., Black plays 63... Qeg2# when engine preferred 63... Qgg2#)
    expect(
      classifyMove({
        side: 'b',
        isBook: false,
        legalMoveCount: 30,
        isBestMove: false,
        winProbLoss: 0,
        centipawnLoss: 0,
        evalBefore: { type: 'mate', value: -1 },
        evalAfter: { type: 'mate', value: -1, isCheckmate: true },
        winProbBefore: 100,
        winProbAfter: 100,
      })
    ).toBe('best');

    // White alternate M1
    expect(
      classifyMove({
        side: 'w',
        isBook: false,
        legalMoveCount: 30,
        isBestMove: false,
        winProbLoss: 0,
        centipawnLoss: 0,
        evalBefore: { type: 'mate', value: 1 },
        evalAfter: { type: 'mate', value: 1, isCheckmate: true },
        winProbBefore: 100,
        winProbAfter: 100,
      })
    ).toBe('best');

    // Non-mating delay from M1 to M2 still classifies as inaccuracy
    expect(
      classifyMove({
        side: 'b',
        isBook: false,
        legalMoveCount: 30,
        isBestMove: false,
        winProbLoss: 0,
        centipawnLoss: 0,
        evalBefore: { type: 'mate', value: -1 },
        evalAfter: { type: 'mate', value: -2 },
        winProbBefore: 100,
        winProbAfter: 100,
      })
    ).toBe('inaccuracy');
  });
});
