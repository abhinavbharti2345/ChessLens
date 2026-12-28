import { parsePgnGame } from '@chesslens/chess-core';
import type { StoredGameRecord } from '@/database/db';

const MAX_PGN_BYTES = 2 * 1024 * 1024; // 2 MB

/**
 * Splits a multi-game PGN string into individual game blocks.
 */
export function splitMultiPgn(rawPgn: string): string[] {
  const normalized = rawPgn.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];
  const blocks = normalized.split(/\n{2,}(?=\[Event\s)/g);
  return blocks.map((b) => b.trim()).filter(Boolean);
}

export function parsePgnTextToRecords(rawPgn: string): Array<Omit<StoredGameRecord, 'id'>> {
  if (new Blob([rawPgn]).size > MAX_PGN_BYTES) {
    throw new Error('PGN exceeds maximum allowed size of 2 MB.');
  }
  const chunks = splitMultiPgn(rawPgn);
  const now = Date.now();
  const records: Array<Omit<StoredGameRecord, 'id'>> = [];

  for (const chunk of chunks) {
    const parsed = parsePgnGame(chunk);
    records.push({
      source: 'pgn',
      pgn: chunk,
      initialFen: parsed.initialFen,
      whiteName: parsed.whiteName,
      blackName: parsed.blackName,
      whiteElo: parsed.whiteElo,
      blackElo: parsed.blackElo,
      result: parsed.result,
      playedAt: now,
      importedAt: now,
      eco: parsed.eco,
      tags: [],
    });
  }

  if (records.length === 0) {
    throw new Error('No valid chess games found in the provided PGN.');
  }
  return records;
}
