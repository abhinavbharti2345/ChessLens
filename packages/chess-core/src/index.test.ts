import { describe, expect, it } from 'vitest';
import {
  STANDARD_START_FEN,
  executeMove,
  getHalfmoveClock,
  getKingInCheckSquare,
  getLegalTargetsForSquare,
  inspectPositionForHint,
  isAutomaticTerminalDraw,
  isClaimableDraw,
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

  it('gives a quiet checkmate precedence over the 75-move boundary', () => {
    const mate = parsePgnGame('[SetUp "1"]\n[FEN "7k/5K2/6Q1/8/8/8/8/8 w - - 149 75"]\n\n75. Qg7# 1-0');
    const fen = mate.moves[0]!.fenAfter;
    expect(getHalfmoveClock(fen)).toBe(150);
    expect(isAutomaticTerminalDraw(fen)).toBe(false);
    expect(isClaimableDraw(fen)).toBe(false);
    expect(inspectPositionForHint(fen, undefined)).toMatchObject({ isCheckmate: true, isDraw: false });
  });

  it('distinguishes claimable 50-move/3-fold draws from automatic terminal draws', () => {
    const claimable50 = '4k3/8/8/8/8/8/R7/4K3 w - - 100 99';
    const automatic75 = '4k3/8/8/8/8/8/R7/4K3 w - - 150 124';
    const kbvk = '4k3/8/8/8/8/8/4B3/4K3 w - - 0 1';

    expect(getHalfmoveClock(claimable50)).toBe(100);
    expect(isClaimableDraw(claimable50)).toBe(true);
    expect(isAutomaticTerminalDraw(claimable50)).toBe(false);

    expect(isClaimableDraw(automatic75)).toBe(false);
    expect(isAutomaticTerminalDraw(automatic75)).toBe(true);
    expect(isAutomaticTerminalDraw(kbvk)).toBe(true);

    const hintOn50Move = inspectPositionForHint(claimable50, 'a2a8');
    expect(hintOn50Move.isDraw).toBe(false);
    expect(hintOn50Move.move?.san).toBe('Ra8+');

    const hintOn75Move = inspectPositionForHint(automatic75, 'a2a8');
    expect(hintOn75Move.isDraw).toBe(true);
    expect(hintOn75Move.move).toBeNull();
  });
});
