import type { AnalyzedPly, Side } from '@chesslens/shared-types';
import { db, type MistakePuzzleRecord } from '@/database/db';

export function extractMistakePuzzles(
  gameId: number,
  plies: AnalyzedPly[],
  userSide?: Side
): Array<Omit<MistakePuzzleRecord, 'id'>> {
  const now = Date.now();
  return plies
    .filter((p) => {
      if (userSide && p.side !== userSide) return false;
      return (
        (p.classification === 'mistake' || p.classification === 'blunder') &&
        p.winProbLoss >= 8 &&
        p.uci !== p.bestMoveUci
      );
    })
    .map((p) => ({
      gameId,
      ply: p.ply,
      fen: p.fenBefore,
      playedMoveSan: p.san,
      bestMoveSan: p.bestMoveSan,
      bestMoveUci: p.bestMoveUci,
      wpl: Number(p.winProbLoss.toFixed(1)),
      theme: p.tacticalPatterns.length > 0 ? p.tacticalPatterns : [p.classification],
      status: 'new',
      attempts: 0,
      nextReviewAt: now,
    }));
}

export async function savePuzzlesForGame(
  gameId: number,
  plies: AnalyzedPly[],
  userSide?: Side
): Promise<number> {
  const candidates = extractMistakePuzzles(gameId, plies, userSide);
  const existing = await db.puzzles.where('gameId').equals(gameId).toArray();
  const existingPlies = new Set(existing.map((e) => e.ply));
  const fresh = candidates.filter((c) => !existingPlies.has(c.ply));
  if (fresh.length > 0) {
    await db.puzzles.bulkAdd(fresh);
  }
  return fresh.length;
}

export async function listDuePuzzles(limit = 50): Promise<MistakePuzzleRecord[]> {
  const now = Date.now();
  return db.puzzles
    .where('nextReviewAt')
    .belowOrEqual(now)
    .limit(limit)
    .toArray();
}

export async function countDuePuzzles(): Promise<number> {
  return db.puzzles.where('nextReviewAt').belowOrEqual(Date.now()).count();
}

export async function markPuzzleAttempt(id: number, solved: boolean): Promise<void> {
  const existing = await db.puzzles.get(id);
  if (!existing) return;
  const attempts = existing.attempts + 1;
  const intervalMs = solved
    ? Math.min(7, attempts) * 24 * 60 * 60 * 1000
    : 10 * 60 * 1000;
  await db.puzzles.update(id, {
    attempts,
    status: solved ? 'solved' : 'learning',
    nextReviewAt: Date.now() + intervalMs,
  });
}
