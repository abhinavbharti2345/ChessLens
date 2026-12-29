import { afterEach, describe, expect, it, vi } from 'vitest';
import { CACHE_VERSIONS } from '@chesslens/shared-config';
import { db, type StoredAnalysisRecord } from '@/database/db';
import { getGameAnalysis, saveGameAnalysis } from '@/database/analysisRepository';
import { buildPositionCacheKey } from '@/database/positionCacheRepository';

describe('analysis and position cache versioning', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('rejects legacy StoredAnalysisRecord entries without the current classificationVersion', async () => {
    const legacyRecord: StoredAnalysisRecord = {
      gameId: 10,
      analyzedAt: 1000,
      preset: 'standard',
      depth: 18,
      multipv: 2,
      whiteAccuracy: 80,
      blackAccuracy: 75,
      whiteEPR: 400,
      blackEPR: 400,
      plies: [],
    };
    const getSpy = vi.spyOn(db.analyses, 'get').mockResolvedValueOnce(legacyRecord);
    expect(await getGameAnalysis(10)).toBeUndefined();
    expect(getSpy).toHaveBeenCalledWith(10);

    const currentRecord: StoredAnalysisRecord = {
      ...legacyRecord,
      classificationVersion: CACHE_VERSIONS.ANALYSIS_CLASSIFICATION_VERSION,
    };
    vi.spyOn(db.analyses, 'get').mockResolvedValueOnce(currentRecord);
    expect(await getGameAnalysis(10)).toEqual(currentRecord);
  });

  it('writes current classificationVersion on saveGameAnalysis', async () => {
    const putSpy = vi.spyOn(db.analyses, 'put').mockResolvedValue(1);
    await saveGameAnalysis({
      gameId: 11,
      analyzedAt: 2000,
      preset: 'standard',
      depth: 18,
      multipv: 2,
      whiteAccuracy: 90,
      blackAccuracy: 88,
      whiteEPR: 1800,
      blackEPR: 1700,
      plies: [],
    });
    expect(putSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        gameId: 11,
        classificationVersion: CACHE_VERSIONS.ANALYSIS_CLASSIFICATION_VERSION,
      })
    );
  });

  it('includes engine ID and position cache version alongside variant and multipv', () => {
    const key = buildPositionCacheKey('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -', 2, 'full');
    expect(key).toContain(`${CACHE_VERSIONS.ENGINE_ID}-v${CACHE_VERSIONS.POSITION_CACHE_VERSION}`);
    expect(key).toContain('::full::mpv2');
  });
});
