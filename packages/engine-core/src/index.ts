import type { EngineScore, EvalResult, PrincipalVariation, Side } from '@chesslens/shared-types';

export {
  ENGINE_POWER_MODES,
  EngineResourceCoordinator,
  computeEngineResourcePlan,
  engineResourceCoordinator,
  type EnginePowerMode,
  type EnginePowerModeInfo,
  type EngineResourcePlan,
  type EngineTaskType,
  type ResourcePlanInput,
} from './resourceManager';

export interface EngineAnalysisOptions {
  depth: number;
  multipv: number;
  history?: EnginePositionHistory;
  movetimeMs?: number;
  threads?: number;
  hashMb?: number;
  skillLevel?: number;
  limitStrength?: boolean;
  uciElo?: number;
}

export interface EnginePositionHistory {
  initialFen: string;
  moves: readonly string[];
}

export type EngineBackend = 'wasm' | 'native';

export interface EngineIdentity {
  source: EvalResult['source'];
  build: string;
  network: string;
  label: string;
}

export function summarizeSearchStability(history: readonly { bestMove: string; cpEquiv: number }[]) {
  const recent = history.slice(-4);
  let bestMoveChanges = 0;
  let maxScoreDriftCp = 0;
  for (let i = 1; i < recent.length; i++) {
    if (recent[i]!.bestMove !== recent[i - 1]!.bestMove) bestMoveChanges++;
    maxScoreDriftCp = Math.max(maxScoreDriftCp, Math.abs(recent[i]!.cpEquiv - recent[i - 1]!.cpEquiv));
  }
  return { bestMoveChanges, maxScoreDriftCp,
    unstable: maxScoreDriftCp >= 65 || (bestMoveChanges >= 2 && maxScoreDriftCp >= 35) };
}

export interface EngineCapabilities {
  crossOriginIsolated: boolean;
  sharedArrayBufferAvailable: boolean;
  hardwareConcurrency: number;
  deviceMemoryGB: number | null;
  recommendedThreads: number;
  recommendedHashMB: number;
  activeVariant: 'wasm-mt' | 'wasm-st' | 'native';
}

export interface IEngineAdapter {
  readonly variant: 'wasm-mt' | 'wasm-st' | 'native';
  init(): Promise<void>;
  newGame?(): Promise<void>;
  analyzePosition(
    fen: string,
    options: EngineAnalysisOptions,
    onProgress?: (partial: PrincipalVariation[]) => void,
    signal?: AbortSignal
  ): Promise<EvalResult>;
  stop(): void;
  dispose(): void;
}

export function computeRecommendedCapabilities(env: {
  crossOriginIsolated: boolean;
  sharedArrayBufferAvailable: boolean;
  hardwareConcurrency: number;
  deviceMemoryGB: number | null;
}): EngineCapabilities {
  const canMultiThread = env.crossOriginIsolated && env.sharedArrayBufferAvailable;
  const cores = Math.max(1, env.hardwareConcurrency || 1);
  const recommendedThreads = canMultiThread ? Math.max(1, Math.min(cores - 1, 8)) : 1;

  let recommendedHashMB = canMultiThread ? 128 : 64;
  if (env.deviceMemoryGB !== null && env.deviceMemoryGB > 0) {
    const memCap = Math.max(32, Math.floor(env.deviceMemoryGB * 1024 * 0.05));
    recommendedHashMB = Math.min(canMultiThread ? 256 : 64, memCap);
  }

  return {
    crossOriginIsolated: env.crossOriginIsolated,
    sharedArrayBufferAvailable: env.sharedArrayBufferAvailable,
    hardwareConcurrency: cores,
    deviceMemoryGB: env.deviceMemoryGB,
    recommendedThreads,
    recommendedHashMB,
    activeVariant: canMultiThread ? 'wasm-mt' : 'wasm-st',
  };
}

export function buildSetOptionCommand(name: string, value: string | number): string {
  return `setoption name ${name} value ${value}`;
}

export function buildPositionFenCommand(fen: string, history?: EnginePositionHistory): string {
  const initial = history?.initialFen ?? fen;
  const moves = history?.moves ?? [];
  if (/[\r\n]/.test(initial) || moves.some((move) => !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(move))) {
    throw new Error('Invalid UCI position history');
  }
  return `position fen ${initial}${moves.length ? ` moves ${moves.join(' ')}` : ''}`;
}

export function buildGoDepthCommand(depth: number): string {
  return `go depth ${Math.max(1, Math.min(32, Math.floor(depth)))}`;
}

export function buildGoCommand(options: Pick<EngineAnalysisOptions, 'depth' | 'movetimeMs'>): string {
  const depthPart = `depth ${Math.max(1, Math.min(32, Math.floor(options.depth)))}`;
  if (options.movetimeMs !== undefined && Number.isFinite(options.movetimeMs) && options.movetimeMs > 0) {
    const movetime = Math.max(50, Math.floor(options.movetimeMs));
    return `go ${depthPart} movetime ${movetime}`;
  }
  return `go ${depthPart}`;
}

export function parseBestMoveLine(line: string): string | null {
  if (!line.startsWith('bestmove ')) return null;
  const parts = line.trim().split(/\s+/);
  const move = parts[1];
  return move && move !== '(none)' && move !== '0000' ? move : null;
}

/**
 * Normalizes a UCI score from side-to-move's perspective to White's perspective.
 */
export function normalizeScoreToWhite(score: EngineScore, sideToMove: Side): EngineScore {
  if (sideToMove === 'w') return score;
  return {
    type: score.type,
    value: -score.value,
  };
}

/**
 * Parses a single UCI `info` line into partial PrincipalVariation fields.
 * Returns null if the line does not contain a score and pv.
 */
export function parseUciInfoLine(
  line: string,
  sideToMove: Side
): Partial<PrincipalVariation> | null {
  if (!line.startsWith('info ')) return null;
  const tokens = line.trim().split(/\s+/);

  const depthIdx = tokens.indexOf('depth');
  const multipvIdx = tokens.indexOf('multipv');
  const scoreIdx = tokens.indexOf('score');
  const pvIdx = tokens.indexOf('pv');
  const nodesIdx = tokens.indexOf('nodes');
  const npsIdx = tokens.indexOf('nps');

  if (scoreIdx === -1 || pvIdx === -1) return null;

  const scoreType = tokens[scoreIdx + 1];
  const scoreVal = Number(tokens[scoreIdx + 2]);
  if ((scoreType !== 'cp' && scoreType !== 'mate') || Number.isNaN(scoreVal)) {
    return null;
  }

  const rawScore: EngineScore = { type: scoreType, value: scoreVal };
  const normalizedScore = normalizeScoreToWhite(rawScore, sideToMove);

  return {
    depth: depthIdx !== -1 ? Number(tokens[depthIdx + 1]) : 0,
    multipv: multipvIdx !== -1 ? Number(tokens[multipvIdx + 1]) : 1,
    score: normalizedScore,
    nodes: nodesIdx !== -1 ? Number(tokens[nodesIdx + 1]) : 0,
    nps: npsIdx !== -1 ? Number(tokens[npsIdx + 1]) : 0,
    pvUci: tokens.slice(pvIdx + 1),
  };
}

export function formatEngineScore(score: EngineScore): string {
  if (score.type === 'mate') {
    if (score.isCheckmate) {
      return score.value > 0 ? '1-0' : '0-1';
    }
    const prefix = score.value > 0 ? '+' : '-';
    return `${prefix}M${Math.abs(score.value)}`;
  }
  const pawns = score.value / 100;
  const sign = pawns > 0 ? '+' : '';
  return `${sign}${pawns.toFixed(1)}`;
}

/**
 * Maps a White-normalized EngineScore to White's visual percentage [4..96] on the Eval Bar.
 */
export function scoreToEvalBarPercent(score: EngineScore): number {
  if (score.type === 'mate') {
    return score.value > 0 ? 100 : 0;
  }
  const cp = Math.max(-1200, Math.min(1200, score.value));
  const win = 50 + 50 * (2 / (1 + Math.exp(-0.004 * cp)) - 1);
  return Math.max(4, Math.min(96, win));
}
