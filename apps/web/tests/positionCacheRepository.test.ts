import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EvalResult } from '@chesslens/shared-types';
import { db } from '../src/database/db';
import {
  buildPositionCacheKey,
  getCachedPositionEval,
} from '../src/database/positionCacheRepository';

describe('positionCacheRepository', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('separates cache keys by engineVariant and multipv', () => {
    const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -';
    const liteKey = buildPositionCacheKey(fen, 2, 'lite');
    const fullKey = buildPositionCacheKey(fen, 2, 'full');
    const mpv3Key = buildPositionCacheKey(fen, 3, 'lite');

    expect(liteKey).not.toBe(fullKey);
    expect(liteKey).not.toBe(mpv3Key);
    expect(liteKey).toContain('::lite::mpv2');
    expect(fullKey).toContain('::full::mpv2');
  });

  it('never returns a cached result with lower depth than requested', async () => {
    const fen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
    const payload: EvalResult = {
      fen,
      normalizedFen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -',
      depth: 12,
      lines: [
        {
          multipv: 1,
          depth: 12,
          score: { type: 'cp', value: 32 },
          pvUci: ['e7e5'],
          pvSan: ['e5'],
          nodes: 1000,
          nps: 50000,
        },
        {
          multipv: 2,
          depth: 12,
          score: { type: 'cp', value: 25 },
          pvUci: ['c7c5'],
          pvSan: ['c5'],
          nodes: 1000,
          nps: 50000,
        },
      ],
      bestMoveUci: 'e7e5',
      bestMoveSan: 'e5',
      timestamp: Date.now(),
      source: 'wasm-mt',
    };

    const getSpy = vi.spyOn(db.positionCache, 'get').mockResolvedValue({
      cacheKey: 'k',
      normalizedFen: payload.normalizedFen,
      depth: 12,
      lastAccessedAt: Date.now(),
      payloadJson: JSON.stringify(payload),
    });
    vi.spyOn(db.positionCache, 'update').mockResolvedValue(1);

    // Requesting depth 18 when only depth 12 is cached MUST miss (return null)
    const miss = await getCachedPositionEval(fen, 18, 2, 'lite');
    expect(miss).toBeNull();
    expect(getSpy).toHaveBeenCalledTimes(1);

    // Requesting depth 12 MUST hit
    const hit = await getCachedPositionEval(fen, 12, 2, 'lite');
    expect(hit).not.toBeNull();
    expect(hit?.depth).toBe(12);
  });
});
