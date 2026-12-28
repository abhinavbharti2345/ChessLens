import { describe, expect, it } from 'vitest';
import { parsePgnTextToRecords, splitMultiPgn } from '../services/pgnImportService';

describe('pgnImportService', () => {
  it('splits multi-game PGNs and parses metadata', () => {
    const multi = `[Event "Game 1"]
[White "Alice"]
[Black "Bob"]
[Result "1-0"]

1. e4 e5 1-0

[Event "Game 2"]
[White "Carol"]
[Black "Dave"]
[Result "0-1"]

1. d4 d5 0-1`;

    expect(splitMultiPgn(multi)).toHaveLength(2);
    const records = parsePgnTextToRecords(multi);
    expect(records).toHaveLength(2);
    expect(records[0]?.whiteName).toBe('Alice');
    expect(records[1]?.blackName).toBe('Dave');
  });

  it('throws on empty PGN', () => {
    expect(() => parsePgnTextToRecords('   ')).toThrow();
  });
});
