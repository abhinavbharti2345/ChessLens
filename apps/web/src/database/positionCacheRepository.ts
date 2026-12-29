import { normalizeFen } from '@chesslens/chess-core';
import { CACHE_LIMITS, CACHE_VERSIONS } from '@chesslens/shared-config';
import type { EngineVariant, EvalResult } from '@chesslens/shared-types';
import type { EnginePositionHistory } from '@chesslens/engine-core';
import { db } from '@/database/db';

export function buildPositionCacheKey(
  normalizedFen: string,
  multipv: number,
  engineVariant: EngineVariant = 'lite'
): string {
  return `${CACHE_VERSIONS.ENGINE_ID}-v${CACHE_VERSIONS.POSITION_CACHE_VERSION}::${normalizedFen}::${engineVariant}::mpv${multipv}`;
}

export interface PositionCacheContext {
  signature: string;
  source: EvalResult['source'];
  history?: EnginePositionHistory;
}

export function positionCacheKey(
  fen: string, multipv: number, variant: EngineVariant, context?: PositionCacheContext,
): string {
  // Treat positions with unknown histories as a separate namespace from PGN-backed searches.
  return `${buildPositionCacheKey(fen.trim().split(/\s+/).slice(0, 5).join(' '), multipv, variant)}::${JSON.stringify(context ?? null)}`;
}

export async function getCachedPositionEval(
  fen: string,
  minDepth: number,
  minMultiPV: number,
  engineVariant: EngineVariant = 'lite',
  context?: PositionCacheContext,
): Promise<EvalResult | null> {
  try {
    const key = positionCacheKey(fen, minMultiPV, engineVariant, context);
    const record = await db.positionCache.get(key);
    if (!record || record.depth < minDepth) return null;

    const parsed = JSON.parse(record.payloadJson) as EvalResult;
    if (parsed.depth < minDepth || parsed.lines.length < minMultiPV ||
        (context && parsed.source !== context.source)) return null;

    void db.positionCache.update(key, { lastAccessedAt: Date.now() });
    return { ...parsed, fen };
  } catch (error) {
    console.warn('Position cache could not be read.', error);
    return null;
  }
}

export async function setCachedPositionEval(
  result: EvalResult,
  multipv: number,
  engineVariant: EngineVariant = 'lite',
  context?: PositionCacheContext,
): Promise<void> {
  try {
    const norm = normalizeFen(result.fen);
    if (context && result.source !== context.source) return;
    const key = positionCacheKey(result.fen, multipv, engineVariant, context);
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
  } catch (error) {
    console.warn('Position cache could not be saved.', error);
  }
}
