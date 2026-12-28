import { describe, expect, it } from 'vitest';
import { buildPositionCacheKey } from '../src/database/positionCacheRepository';

describe('positionCacheRepository', () => {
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
});
