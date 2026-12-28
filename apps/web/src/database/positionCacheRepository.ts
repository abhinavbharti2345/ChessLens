import { normalizeFen } from '@chesslens/chess-core';
import { CACHE_LIMITS } from '@chesslens/shared-config';
import type { EvalResult } from '@chesslens/shared-types';
import { db } from '@/database/db';

function buildCacheKey(normalizedFen: string, multipv: number): string {
  return `${normalizedFen}::mpv${multipv}`;
}

export async function getCachedPositionEval(
  fen: string,
  minDepth: number,
  minMultiPV: number
): Promise<EvalResult | null> {
  try {
    const norm = normalizeFen(fen);
    const key = buildCacheKey(norm, minMultiPV);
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

export async function setCachedPositionEval(result: EvalResult, multipv: number): Promise<void> {
  try {
    const norm = normalizeFen(result.fen);
    const key = buildCacheKey(norm, multipv);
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
