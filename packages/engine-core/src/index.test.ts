import { describe, expect, it } from 'vitest';
import {
  computeRecommendedCapabilities,
  formatEngineScore,
  normalizeScoreToWhite,
  parseBestMoveLine,
  parseUciInfoLine,
  scoreToEvalBarPercent,
} from './index';

describe('engine-core', () => {
  it('normalizes scores from Black perspective to White perspective', () => {
    expect(normalizeScoreToWhite({ type: 'cp', value: 120 }, 'b')).toEqual({
      type: 'cp',
      value: -120,
    });
    expect(normalizeScoreToWhite({ type: 'mate', value: 3 }, 'w')).toEqual({
      type: 'mate',
      value: 3,
    });
  });

  it('parses UCI info lines and bestmove lines', () => {
    const line = 'info depth 18 multipv 2 score cp 45 nodes 12000 nps 500000 pv e2e4 e7e5';
    const parsed = parseUciInfoLine(line, 'b');
    expect(parsed).toEqual({
      depth: 18,
      multipv: 2,
      score: { type: 'cp', value: -45 },
      nodes: 12000,
      nps: 500000,
      pvUci: ['e2e4', 'e7e5'],
    });

    expect(parseBestMoveLine('bestmove e2e4 ponder e7e5')).toBe('e2e4');
    expect(parseBestMoveLine('bestmove (none)')).toBeNull();
    expect(parseBestMoveLine('bestmove 0000')).toBeNull();
  });

  it('detects single-threaded fallback when crossOriginIsolated is false', () => {
    const st = computeRecommendedCapabilities({
      crossOriginIsolated: false,
      sharedArrayBufferAvailable: false,
      hardwareConcurrency: 8,
      deviceMemoryGB: 16,
    });
    expect(st.activeVariant).toBe('wasm-st');
    expect(st.recommendedThreads).toBe(1);

    const mt = computeRecommendedCapabilities({
      crossOriginIsolated: true,
      sharedArrayBufferAvailable: true,
      hardwareConcurrency: 8,
      deviceMemoryGB: 16,
    });
    expect(mt.activeVariant).toBe('wasm-mt');
    expect(mt.recommendedThreads).toBe(7);
  });

  it('formats engine scores and eval bar percentages', () => {
    expect(formatEngineScore({ type: 'cp', value: 150 })).toBe('+1.5');
    expect(formatEngineScore({ type: 'mate', value: -3 })).toBe('-M3');
    expect(formatEngineScore({ type: 'mate', value: 1, isCheckmate: true })).toBe('1-0');
    expect(formatEngineScore({ type: 'mate', value: -1, isCheckmate: true })).toBe('0-1');
    expect(scoreToEvalBarPercent({ type: 'cp', value: 0 })).toBeCloseTo(50, 2);
    expect(scoreToEvalBarPercent({ type: 'mate', value: 2 })).toBe(100);
    expect(scoreToEvalBarPercent({ type: 'mate', value: -2 })).toBe(0);
  });
});
