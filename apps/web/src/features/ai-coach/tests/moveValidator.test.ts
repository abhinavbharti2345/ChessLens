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
});
