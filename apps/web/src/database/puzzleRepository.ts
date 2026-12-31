import type { AnalyzedPly, Side } from '@chesslens/shared-types';
import {
  db,
  type MistakePuzzleRecord,
  type PuzzleDifficulty,
  type StoredGameRecord,
} from '@/database/db';

/**
 * Deterministically classify a puzzle's difficulty from Stockfish's AnalyzedPly.
 */
export function classifyPuzzleDifficulty(ply: AnalyzedPly): PuzzleDifficulty {
  const isMateBefore =
    ply.evalBefore.type === 'mate' &&
    (ply.side === 'w' ? ply.evalBefore.value > 0 : ply.evalBefore.value < 0) &&
    Math.abs(ply.evalBefore.value) <= 2;
  const isForcing =
    ply.bestMoveSan.includes('+') ||
    ply.bestMoveSan.includes('#') ||
    ply.bestMoveSan.includes('x');

  if (isMateBefore || ply.winProbLoss >= 20 || (ply.winProbLoss >= 12 && isForcing)) {
    return 'easy';
  }
  if (ply.classification === 'mistake' || ply.winProbLoss >= 10) {
    return 'medium';
  }
  return 'hard';
}

/**
 * Fallback difficulty inference for existing IndexedDB puzzles that predate `difficulty`.
 */
export function inferPuzzleDifficulty(puzzle: MistakePuzzleRecord): PuzzleDifficulty {
  if (puzzle.difficulty) return puzzle.difficulty;
  const isForcing =
    puzzle.bestMoveSan.includes('+') ||
    puzzle.bestMoveSan.includes('#') ||
    puzzle.bestMoveSan.includes('x');
  if (puzzle.wpl >= 20 || (puzzle.wpl >= 12 && isForcing)) return 'easy';
  if (puzzle.wpl >= 10) return 'medium';
  return 'hard';
}

export function extractMistakePuzzles(
  gameId: number,
  plies: AnalyzedPly[],
  userSide?: Side
): Array<Omit<MistakePuzzleRecord, 'id'>> {
  const now = Date.now();
  return plies
    .filter((p) => {
      if (userSide && p.side !== userSide) return false;
      const isMistakeOrBlunder =
        (p.classification === 'mistake' ||
          p.classification === 'blunder' ||
          p.classification === 'inaccuracy') &&
        p.winProbLoss >= 5 &&
        p.uci !== p.bestMoveUci;
      const isOnlyMoveGreat = p.classification === 'great';
      return isMistakeOrBlunder || isOnlyMoveGreat;
    })
    .map((p) => ({
      gameId,
      ply: p.ply,
      fen: p.fenBefore,
      playedMoveSan: p.san,
      bestMoveSan: p.bestMoveSan,
      bestMoveUci: p.bestMoveUci,
      wpl: Number(p.winProbLoss.toFixed(1)),
      difficulty: classifyPuzzleDifficulty(p),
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

export async function listPuzzlesWithGames(opts?: {
  dueOnly?: boolean;
  limit?: number;
}): Promise<{
  puzzles: MistakePuzzleRecord[];
  gamesById: Record<number, StoredGameRecord>;
}> {
  const limit = opts?.limit ?? 200;
  const now = Date.now();
  const puzzles = opts?.dueOnly
    ? await db.puzzles.where('nextReviewAt').belowOrEqual(now).limit(limit).toArray()
    : await db.puzzles.limit(limit).toArray();

  const gameIds = Array.from(new Set(puzzles.map((p) => p.gameId)));
  const games = gameIds.length > 0 ? await db.games.bulkGet(gameIds) : [];
  const gamesById: Record<number, StoredGameRecord> = {};
  for (const g of games) {
    if (g && g.id !== undefined) {
      gamesById[g.id] = g;
    }
  }
  return { puzzles, gamesById };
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

/**
 * Delete a single mistake puzzle by its IndexedDB primary key.
 */
export async function deletePuzzle(id: number): Promise<void> {
  await db.puzzles.delete(id);
}

/**
 * Delete all mistake puzzles created for a given reviewed game.
 */
export async function deletePuzzlesForGame(gameId: number): Promise<number> {
  return db.puzzles.where('gameId').equals(gameId).delete();
}
