import { db, type StoredGameRecord } from '@/database/db';

export async function saveGame(game: Omit<StoredGameRecord, 'id'>): Promise<number> {
  if (game.externalId) {
    const existing = await db.games.where('externalId').equals(game.externalId).first();
    if (existing?.id !== undefined) {
      return existing.id;
    }
  }
  return db.games.add(game);
}

export async function saveGamesBulk(games: Array<Omit<StoredGameRecord, 'id'>>): Promise<number[]> {
  const ids: number[] = [];
  for (const game of games) {
    const id = await saveGame(game);
    ids.push(id);
  }
  return ids;
}

export async function listGames(limit = 100): Promise<StoredGameRecord[]> {
  return db.games.orderBy('playedAt').reverse().limit(limit).toArray();
}

export async function countGames(): Promise<number> {
  return db.games.count();
}

export async function getGameById(id: number): Promise<StoredGameRecord | undefined> {
  return db.games.get(id);
}

export async function getLatestGame(): Promise<StoredGameRecord | undefined> {
  return db.games.orderBy('importedAt').reverse().first();
}

export async function deleteGame(id: number): Promise<void> {
  await db.games.delete(id);
}

export async function toggleFavoriteGame(id: number): Promise<boolean> {
  const game = await db.games.get(id);
  if (!game) return false;
  const isFav = game.tags.includes('favorite');
  const nextTags = isFav
    ? game.tags.filter((t) => t !== 'favorite')
    : [...game.tags, 'favorite'];
  await db.games.update(id, { tags: nextTags });
  return !isFav;
}

export interface AccuracyPair {
  white: number;
  black: number;
}

export async function listAnalysisAccuracies(): Promise<{
  byGameId: Record<number, AccuracyPair>;
  byExternalId: Record<string, AccuracyPair>;
}> {
  const [analyses, games] = await Promise.all([db.analyses.toArray(), db.games.toArray()]);
  const byGameId: Record<number, AccuracyPair> = {};
  for (const a of analyses) {
    byGameId[a.gameId] = {
      white: Number(a.whiteAccuracy.toFixed(1)),
      black: Number(a.blackAccuracy.toFixed(1)),
    };
  }
  const byExternalId: Record<string, AccuracyPair> = {};
  for (const g of games) {
    if (g.id !== undefined && g.externalId && byGameId[g.id]) {
      byExternalId[g.externalId] = byGameId[g.id]!;
    }
  }
  return { byGameId, byExternalId };
}
