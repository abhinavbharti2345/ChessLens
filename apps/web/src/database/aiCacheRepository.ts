import { AI_DEFAULTS, CACHE_LIMITS } from '@chesslens/shared-config';
import type { SkillLevel } from '@chesslens/shared-types';
import { db, type AiCacheRecord } from '@/database/db';

export function buildAiCacheKey(
  gameId: number,
  ply: number,
  skillLevel: SkillLevel
): string {
  return `${gameId}::${ply}::${skillLevel}::v${AI_DEFAULTS.PROMPT_VERSION}`;
}

export async function getCachedAiExplanation(
  gameId: number,
  ply: number,
  skillLevel: SkillLevel
): Promise<AiCacheRecord | undefined> {
  try {
    return await db.aiCache.get(buildAiCacheKey(gameId, ply, skillLevel));
  } catch {
    return undefined;
  }
}

export async function setCachedAiExplanation(params: {
  gameId: number;
  ply: number;
  skillLevel: SkillLevel;
  responseText: string;
  isFallback: boolean;
}): Promise<void> {
  try {
    const cacheKey = buildAiCacheKey(params.gameId, params.ply, params.skillLevel);
    await db.aiCache.put({
      cacheKey,
      gameId: params.gameId,
      ply: params.ply,
      skillLevel: params.skillLevel,
      createdAt: Date.now(),
      responseText: params.responseText,
      isFallback: params.isFallback,
    });

    const total = await db.aiCache.count();
    if (total > CACHE_LIMITS.MAX_AI_CACHE_ENTRIES) {
      const overflow = total - CACHE_LIMITS.MAX_AI_CACHE_ENTRIES;
      const oldest = await db.aiCache.orderBy('createdAt').limit(overflow).primaryKeys();
      await db.aiCache.bulkDelete(oldest);
    }
  } catch {
    // Non-fatal cache write failure
  }
}
