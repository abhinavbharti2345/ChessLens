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
