import { describe, expect, it } from 'vitest';
import type { EvalResult } from '@chesslens/shared-types';
import { generateDeterministicHint } from './hints';

function makeEval(fen: string, uci: string, san: string, score: EvalResult['lines'][number]['score']): EvalResult {
  return {
    fen,
    normalizedFen: fen,
    depth: 16,
    bestMoveUci: uci,
    bestMoveSan: san,
    timestamp: 0,
    source: 'wasm-st',
    lines: [
      {
        multipv: 1,
        depth: 16,
        nodes: 1000,
        nps: 50000,
        score,
        pvUci: [uci],
        pvSan: [san],
      },
    ],
  };
}

describe('generateDeterministicHint', () => {
  it('generates 4 progressive levels for a White tactical forced mate without spoiling Levels 1, 2, or 3', () => {
    const fen = 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4';
    const hint = generateDeterministicHint({
      fen,
      evalResult: makeEval(fen, 'h5f7', 'Qxf7#', { type: 'mate', value: 1 }),
    });

    expect(hint.isTerminal).toBe(false);
    expect(hint.sideToMove).toBe('w');

    // Level 1: Direction — no SAN move, no origin/dest square
    expect(hint.themeHint.toLowerCase()).toContain('checkmate');
    expect(hint.themeHint).not.toContain('Qxf7');
    expect(hint.themeHint).not.toContain('h5');
    expect(hint.themeHint).not.toContain('f7');

    // Level 2: Piece & origin only — no target square
    expect(hint.pieceHint?.pieceName).toBe('Queen');
    expect(hint.pieceHint?.originSquare).toBe('h5');
    expect(hint.pieceHint?.message).not.toContain('f7');

    // Level 3: Tactical idea without naming move or squares
    expect(hint.tacticalIdeaHint.toLowerCase()).toContain('escape');
    expect(hint.tacticalIdeaHint).not.toContain('Qxf7');
    expect(hint.tacticalIdeaHint).not.toContain('h5');
    expect(hint.tacticalIdeaHint).not.toContain('f7');

    // Level 4: Reveal
    expect(hint.reveal?.bestMoveSan).toBe('Qxf7#');
    expect(hint.reveal?.from).toBe('h5');
    expect(hint.reveal?.to).toBe('f7');
  });

  it('supports Black perspective and quiet positions without leaking destination', () => {
    const fen = 'r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 4 4';
    const hint = generateDeterministicHint({
      fen,
      evalResult: makeEval(fen, 'f8c5', 'Bc5', { type: 'cp', value: -10 }),
    });

    expect(hint.sideToMove).toBe('b');
    expect(hint.themeHint.toLowerCase()).toContain('quiet');
    expect(hint.pieceHint?.pieceName).toBe('Bishop');
    expect(hint.pieceHint?.originSquare).toBe('f8');
    expect(hint.tacticalIdeaHint).not.toContain('Bc5');
    expect(hint.tacticalIdeaHint).not.toContain('c5');
    expect(hint.reveal?.bestMoveSan).toBe('Bc5');
  });

  it('handles castling without spoiling destination square', () => {
    const fen = 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4';
    const hint = generateDeterministicHint({
      fen,
      evalResult: makeEval(fen, 'e1g1', 'O-O', { type: 'cp', value: 25 }),
    });

    expect(hint.pieceHint?.pieceName).toBe('King');
    expect(hint.pieceHint?.originSquare).toBe('e1');
    expect(hint.pieceHint?.message).not.toContain('g1');
    expect(hint.themeHint.toLowerCase()).toContain('king safety');
    expect(hint.tacticalIdeaHint.toLowerCase()).toContain('rook');
    expect(hint.tacticalIdeaHint).not.toContain('O-O');
    expect(hint.reveal?.isCastling).toBe(true);
    expect(hint.reveal?.bestMoveSan).toBe('O-O');
  });

  it('handles pawn promotions cleanly across all 4 levels', () => {
    const fen = '8/4P3/8/8/8/8/6k1/4K3 w - - 0 1';
    const hint = generateDeterministicHint({
      fen,
      evalResult: makeEval(fen, 'e7e8q', 'e8=Q', { type: 'mate', value: 5 }),
    });

    expect(hint.pieceHint?.pieceName).toBe('Pawn');
    expect(hint.pieceHint?.originSquare).toBe('e7');
    expect(hint.tacticalIdeaHint).not.toContain('e8=Q');
    expect(hint.tacticalIdeaHint).not.toContain('e8');
    expect(hint.reveal?.isPromotion).toBe(true);
    expect(hint.reveal?.promotion).toBe('q');
    expect(hint.reveal?.bestMoveSan).toBe('e8=Q');
  });

  it('handles terminal checkmate, stalemate, and unavailable evals gracefully', () => {
    const mateFen = 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3';
    const mateHint = generateDeterministicHint({ fen: mateFen, evalResult: null });
    expect(mateHint.isTerminal).toBe(true);
    expect(mateHint.terminalReason).toBe('checkmate');

    const stalemateFen = '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1';
    const stalemateHint = generateDeterministicHint({ fen: stalemateFen, evalResult: null });
    expect(stalemateHint.isTerminal).toBe(true);
    expect(stalemateHint.terminalReason).toBe('stalemate');

    const normalFen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
    const loadingHint = generateDeterministicHint({ fen: normalFen, evalResult: null });
    expect(loadingHint.isTerminal).toBe(false);
    expect(loadingHint.unavailableReason).toBe('unavailable');
  });
});
