import type { AnalysisMode, EngineVariant, PerformancePreset } from '@chesslens/shared-types';

const BASE_MS_PER_PLY: Record<Exclude<PerformancePreset, 'custom'>, number> = {
  quick: 70,
  standard: 200,
  deep: 550,
  maximum: 1600,
};

export interface ReviewTimeEstimate {
  minSeconds: number;
  maxSeconds: number;
  label: string;
}

/**
 * Estimates expected full-game review duration from game length, Stockfish variant,
 * depth preset, and browser threading capability.
 */
export function estimateReviewTime(params: {
  plyCount: number;
  preset: PerformancePreset;
  engineVariant: EngineVariant;
  isMultiThreaded: boolean;
  analysisMode?: AnalysisMode;
}): ReviewTimeEstimate {
  const effectivePlies = Math.max(10, params.plyCount);
  const presetKey: Exclude<PerformancePreset, 'custom'> =
    params.preset === 'custom' ? 'standard' : params.preset;

  let msPerPly = BASE_MS_PER_PLY[presetKey];
  if (params.engineVariant === 'full') msPerPly *= 2.1;
  if (!params.isMultiThreaded) msPerPly *= 1.6;
  if (params.analysisMode === 'adaptive' && presetKey !== 'quick') {
    msPerPly *= 0.65;
  }

  const initOverheadMs = params.engineVariant === 'full' ? 3500 : 800;
  const totalSec = (effectivePlies * msPerPly + initOverheadMs) / 1000;

  const minSeconds = Math.max(3, Math.round(totalSec * 0.75));
  const maxSeconds = Math.max(minSeconds + 3, Math.round(totalSec * 1.35));

  return {
    minSeconds,
    maxSeconds,
    label: formatDurationRange(minSeconds, maxSeconds),
  };
}

function formatDurationRange(minSec: number, maxSec: number): string {
  if (maxSec < 60) {
    return `~${minSec}–${maxSec}s`;
  }
  const minM = Math.max(1, Math.round(minSec / 60));
  const maxM = Math.max(minM, Math.round(maxSec / 60));
  return minM === maxM ? `~${minM} min` : `~${minM}–${maxM} min`;
}
