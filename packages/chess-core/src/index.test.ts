import { describe, expect, it } from 'vitest';
import {
  STANDARD_START_FEN,
  executeMove,
  getKingInCheckSquare,
  getLegalTargetsForSquare,
  isLegalMove,
  isPromotionMove,
  isValidFen,
  parsePgnGame,
} from './index';

describe('chess-core', () => {
  it('validates FENs and legal moves', () => {
    expect(isValidFen(STANDARD_START_FEN)).toBe(true);
    expect(isValidFen('invalid-fen')).toBe(false);
    expect(isLegalMove(STANDARD_START_FEN, 'e4')).toBe(true);
    expect(isLegalMove(STANDARD_START_FEN, 'e5')).toBe(false);
  });

  it('computes legal targets and executes moves', () => {
    const targets = getLegalTargetsForSquare(STANDARD_START_FEN, 'e2');
    expect(targets.map((t) => t.to)).toEqual(['e3', 'e4']);

    const res = executeMove(STANDARD_START_FEN, { from: 'e2', to: 'e4' });
    expect(res?.san).toBe('e4');
    expect(res?.uci).toBe('e2e4');
  });

  it('detects promotion moves and king in check', () => {
    const promoFen = '6k1/4P3/8/8/8/8/8/4K3 w - - 0 1';
    expect(isPromotionMove(promoFen, 'e7', 'e8')).toBe(true);
    const promoted = executeMove(promoFen, { from: 'e7', to: 'e8', promotion: 'q' });
    expect(promoted?.san).toBe('e8=Q+');
    expect(promoted?.isCheck).toBe(true);
    expect(getKingInCheckSquare(promoted!.fen)).toBe('g8');
  });

  it('parses PGN headers and moves', () => {
    const pgn = `[Event "Rated Blitz"]
[White "Alice"]
[Black "Bob"]
[WhiteElo "1650"]
[BlackElo "1620"]
[Result "1-0"]

1. e4 e5 2. Nf3 Nc6 1-0`;
    const game = parsePgnGame(pgn);
    expect(game.whiteName).toBe('Alice');
    expect(game.blackElo).toBe(1620);
    expect(game.result).toBe('1-0');
    expect(game.moves).toHaveLength(4);
    expect(game.moves[3]?.uci).toBe('b8c6');
  });
});
