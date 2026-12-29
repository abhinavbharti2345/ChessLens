import { describe, expect, it } from 'vitest';
import { STANDARD_START_FEN } from '@chesslens/chess-core';
import { parseAndValidateCoachMoves } from '../services/moveValidator';

describe('moveValidator', () => {
  it('marks legal SANs as clickable move pills and leaves illegal moves as plain text', () => {
    const text = 'Try playing Nf3 or e4 instead of Qh5 or Kxe8 here.';
    const segments = parseAndValidateCoachMoves(text, STANDARD_START_FEN);

    const movePills = segments.filter((s) => s.type === 'move').map((s) => s.content);
    expect(movePills).toEqual(['Nf3', 'e4']);
    expect(movePills).not.toContain('Qh5');
    expect(movePills).not.toContain('Kxe8');
  });

  it('validates sequential moves inside continuation lines and catches illegal mid-line jumps', () => {
    const text = 'Consider 1. **e4** e5 2. Nf3 Nc6 instead of 1. e4 Qxe5 here.';
    const segments = parseAndValidateCoachMoves(text, STANDARD_START_FEN);

    const moveSegs = segments.filter((s) => s.type === 'move');
    expect(moveSegs.map((s) => s.content)).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'e4']);
    // Qxe5 is illegal after 1. e4 and must remain plain text with its own FEN not valid
    expect(moveSegs.map((s) => s.content)).not.toContain('Qxe5');
    // Each sequential move carries the stepped FEN where it is legal
    expect(moveSegs[0]?.fen).toBe(STANDARD_START_FEN);
    expect(moveSegs[1]?.fen).not.toBe(STANDARD_START_FEN);
    expect(moveSegs[2]?.fen).not.toBe(moveSegs[1]?.fen);
  });

  it('validates alternative best lines referencing alternateFen (fenBefore)', () => {
    // After 1. e4 e5, fenAfter has White to move; alternateFen (after 1. e4) has Black to move (e5, c5)
    const fenAfterE4 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
    const fenBeforeE5 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
    const segments = parseAndValidateCoachMoves(
      'Instead, 1... c5 2. Nf3 would have reached a Sicilian.',
      fenAfterE4,
      { alternateFen: fenBeforeE5 }
    );
    expect(segments.filter((s) => s.type === 'move').map((s) => s.content)).toEqual(['c5', 'Nf3']);
  });
});
