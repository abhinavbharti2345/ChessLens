import { describe, expect, it } from 'vitest';
import {
  countMovesFromPgn,
  getStackedResultParts,
  getUserOutcome,
  parseTimeControlDisplay,
} from '@/utils/gameMetadata';

describe('gameMetadata', () => {
  it('parses PGN TimeControl headers into labels and categories', () => {
    expect(parseTimeControlDisplay('[TimeControl "600+5"]\n1. e4 e5')).toEqual({
      label: '10 + 5',
      category: 'rapid',
    });
    expect(parseTimeControlDisplay('[TimeControl "180+2"]\n1. e4 e5')).toEqual({
      label: '3 + 2',
      category: 'blitz',
    });
    expect(parseTimeControlDisplay('[TimeControl "60"]\n1. e4 e5')).toEqual({
      label: '1 min',
      category: 'bullet',
    });
    expect(parseTimeControlDisplay('[TimeControl "1/259200"]\n1. e4 e5')).toEqual({
      label: 'Daily',
      category: 'daily',
    });
  });

  it('counts full moves from PGN', () => {
    expect(countMovesFromPgn('1. e4 e5 2. Nf3 Nc6 3. Bb5')).toBe(3);
  });

  it('computes user outcome and stacked result parts', () => {
    expect(getUserOutcome('1-0', 'w')).toBe('win');
    expect(getUserOutcome('1-0', 'b')).toBe('loss');
    expect(getUserOutcome('1/2-1/2', 'w')).toBe('draw');
    expect(getStackedResultParts('1-0')).toEqual({ top: '1', bottom: '0' });
    expect(getStackedResultParts('1/2-1/2')).toEqual({ top: '½', bottom: '½' });
  });
});
