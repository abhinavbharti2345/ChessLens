import { db } from '@/database/db';

export interface LocalStorageStats {
  games: number;
  analyses: number;
  positionCache: number;
  aiCache: number;
  puzzles: number;
}

export async function getStorageStats(): Promise<LocalStorageStats> {
  const [games, analyses, positionCache, aiCache, puzzles] = await Promise.all([
    db.games.count(),
    db.analyses.count(),
    db.positionCache.count(),
    db.aiCache.count(),
    db.puzzles.count(),
  ]);
  return { games, analyses, positionCache, aiCache, puzzles };
}

export async function clearPositionCache(): Promise<void> {
  await db.positionCache.clear();
}

export async function clearAllLocalData(): Promise<void> {
  await Promise.all([
    db.games.clear(),
    db.analyses.clear(),
    db.positionCache.clear(),
    db.aiCache.clear(),
    db.puzzles.clear(),
  ]);
}

export async function requestPersistentStorage(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
    return navigator.storage.persist();
  }
  return false;
}
