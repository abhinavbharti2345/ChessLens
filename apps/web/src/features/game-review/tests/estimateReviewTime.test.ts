import { describe, expect, it } from 'vitest';
import { estimateReviewTime } from '../utils/estimateReviewTime';

describe('estimateReviewTime', () => {
  it('scales estimate higher for full Stockfish and deeper presets', () => {
    const quickLite = estimateReviewTime({
      plyCount: 60,
      preset: 'quick',
      engineVariant: 'lite',
      isMultiThreaded: true,
    });
    const deepFull = estimateReviewTime({
      plyCount: 60,
      preset: 'deep',
      engineVariant: 'full',
      isMultiThreaded: false,
    });

    expect(deepFull.minSeconds).toBeGreaterThan(quickLite.maxSeconds);
    expect(quickLite.label).toContain('s');
    expect(deepFull.label).toContain('min');
  });
});
