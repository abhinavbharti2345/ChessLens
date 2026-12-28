import { db, type StoredAnalysisRecord } from '@/database/db';

export async function getGameAnalysis(gameId: number): Promise<StoredAnalysisRecord | undefined> {
  return db.analyses.get(gameId);
}

export async function listAllAnalyses(): Promise<StoredAnalysisRecord[]> {
  return db.analyses.toArray();
}

export async function saveGameAnalysis(analysis: StoredAnalysisRecord): Promise<void> {
  await db.analyses.put(analysis);
}
