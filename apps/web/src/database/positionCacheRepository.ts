import { normalizeFen } from '@chesslens/chess-core';
import { CACHE_LIMITS, CACHE_VERSIONS } from '@chesslens/shared-config';
import type { EngineVariant, EvalResult } from '@chesslens/shared-types';
import { db } from '@/database/db';

export function buildPositionCacheKey(
  normalizedFen: string,
  multipv: number,
  engineVariant: EngineVariant = 'lite'
): string {
  return `${CACHE_VERSIONS.ENGINE_ID}-v${CACHE_VERSIONS.POSITION_CACHE_VERSION}::${normalizedFen}::${engineVariant}::mpv${multipv}`;
}

export async function getCachedPositionEval(
  fen: string,
  minDepth: number,
  minMultiPV: number,
  engineVariant: EngineVariant = 'lite'
): Promise<EvalResult | null> {
  try {
    const norm = normalizeFen(fen);
    const key = buildPositionCacheKey(norm, minMultiPV, engineVariant);
    const record = await db.positionCache.get(key);
    if (!record || record.depth < minDepth) return null;

    const parsed = JSON.parse(record.payloadJson) as EvalResult;
    if (parsed.lines.length < minMultiPV) return null;

    void db.positionCache.update(key, { lastAccessedAt: Date.now() });
    return parsed;
  } catch {
    return null;
  }
}

export async function setCachedPositionEval(
  result: EvalResult,
  multipv: number,
  engineVariant: EngineVariant = 'lite'
): Promise<void> {
  try {
    const norm = normalizeFen(result.fen);
    const key = buildPositionCacheKey(norm, multipv, engineVariant);
    await db.positionCache.put({
      cacheKey: key,
      normalizedFen: norm,
      depth: result.depth,
      lastAccessedAt: Date.now(),
      payloadJson: JSON.stringify(result),
    });

    const total = await db.positionCache.count();
    if (total > CACHE_LIMITS.MAX_POSITION_CACHE_ENTRIES) {
      const overflow = total - CACHE_LIMITS.MAX_POSITION_CACHE_ENTRIES;
      const oldest = await db.positionCache.orderBy('lastAccessedAt').limit(overflow).primaryKeys();
      await db.positionCache.bulkDelete(oldest);
    }
  } catch {
    // Non-fatal: cache write failure should not interrupt analysis
  }
}
