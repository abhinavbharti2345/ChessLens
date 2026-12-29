import { CACHE_VERSIONS } from '@chesslens/shared-config';
import { db, type StoredAnalysisRecord } from '@/database/db';

export async function getGameAnalysis(gameId: number): Promise<StoredAnalysisRecord | undefined> {
  const record = await db.analyses.get(gameId);
  if (!record) return undefined;
  // Invalidate pre-Phase-5A/5B cached analyses so stale accuracy/classifications are never reused
  if (record.classificationVersion !== CACHE_VERSIONS.ANALYSIS_CLASSIFICATION_VERSION) {
    return undefined;
  }
  return record;
}

export async function listAllAnalyses(): Promise<StoredAnalysisRecord[]> {
  const all = await db.analyses.toArray();
  return all.filter(
    (record) => record.classificationVersion === CACHE_VERSIONS.ANALYSIS_CLASSIFICATION_VERSION
  );
}

export async function saveGameAnalysis(analysis: StoredAnalysisRecord): Promise<void> {
  await db.analyses.put({
    ...analysis,
    classificationVersion: CACHE_VERSIONS.ANALYSIS_CLASSIFICATION_VERSION,
  });
}
