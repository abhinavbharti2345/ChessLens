import { Chess } from 'chess.js';
import {
  getLegalMoveCount,
  identifyOpening,
  isAutomaticTerminalDraw,
  isClaimableDraw,
  normalizeFen,
  parsePgnGame,
} from '@chesslens/chess-core';
import { computeEngineResourcePlan, type EngineIdentity, type EnginePositionHistory } from '@chesslens/engine-core';
import { ADAPTIVE_ANALYSIS_DEFAULTS } from '@chesslens/shared-config';
import type { ReviewProvenance, StoredGameRecord } from '@/database/db';
import { detectEngineCapabilities, wasmIdentity } from '@/features/evaluation';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { buildWorkerChunks, computeRequiredEvalPlies } from './planReviewEvaluations';

// IndexedDB can remain blocked by another tab, including during the initial load.
export async function readReviewData<T>(request: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Timed out reading review data. Please retry.')), 30_000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export function reviewInputs(game: StoredGameRecord, workerLimit?: number) {
  if (workerLimit !== undefined && (!Number.isSafeInteger(workerLimit) || workerLimit < 1)) {
    throw new RangeError('The worker limit must be a positive integer.');
  }
  const { preset, powerMode, engineVariant, analysisMode, depth, multipv: configuredMultipv,
    reviewBackend } = useSettingsStore.getState();
  const settings = { preset, powerMode, engineVariant, analysisMode, depth, reviewBackend };
  const parsed = parsePgnGame(game.pgn);
  const { initialFen, moves } = parsed;
  const opening = identifyOpening(moves.map((move) => move.san));
  const bookPlies = opening?.bookPlies ?? 0;
  const legalCounts = moves.map((move) => getLegalMoveCount(move.fenBefore));
  const requiredPositions = computeRequiredEvalPlies(initialFen, moves, bookPlies, legalCounts);
  const caps = detectEngineCapabilities();
  const wasmSource: 'wasm-mt' | 'wasm-st' = caps.activeVariant === 'wasm-mt' ? 'wasm-mt' : 'wasm-st';
  const plan = computeEngineResourcePlan({
    mode: settings.powerMode, taskType: 'review', hardwareConcurrency: caps.hardwareConcurrency,
    deviceMemoryGB: caps.deviceMemoryGB, crossOriginIsolated: caps.crossOriginIsolated,
    engineVariant: settings.engineVariant, positionCount: requiredPositions.length,
  });
  const multipv = Math.min(configuredMultipv, 2);
  if (workerLimit && plan.workerCount > workerLimit) {
    plan.totalEstimatedMemoryMb *= workerLimit / plan.workerCount;
    plan.workerCount = workerLimit;
    plan.totalThreads = workerLimit * plan.threadsPerWorker;
  }
  const adaptive = settings.analysisMode === 'adaptive' &&
    settings.depth >= ADAPTIVE_ANALYSIS_DEFAULTS.MIN_TARGET_DEPTH_FOR_TWO_PASS;
  const pass1Depth = adaptive ? ADAPTIVE_ANALYSIS_DEFAULTS.PASS1_DEPTH : settings.depth;
  const pass1Multipv = adaptive ? ADAPTIVE_ANALYSIS_DEFAULTS.PASS1_MULTIPV : multipv;
  const nativeWorkers = Math.max(1, Math.min(requiredPositions.length, workerLimit ?? Infinity,
    settings.powerMode === 'eco' ? 2 : settings.powerMode === 'balanced' ? 4 : 8));
  return {
    settings, parsed, opening, bookPlies, legalCounts, requiredPositions, plan, wasmSource,
    nativeWorkers, multipv, adaptive, pass1Depth, pass1Multipv,
    wasmIdentity: wasmIdentity(wasmSource, settings.engineVariant),
  };
}

export type ReviewInputs = ReturnType<typeof reviewInputs>;

export function createProvenance(
  game: StoredGameRecord, input: ReviewInputs, engine: EngineIdentity, workers: number,
  nativeBudget?: { threads: number; hashMb: number },
): ReviewProvenance {
  const { settings, parsed, adaptive, pass1Depth, pass1Multipv, multipv, plan } = input;
  const native = engine.source === 'native';
  return {
    engine,
    requestedMode: settings.analysisMode,
    mode: adaptive ? 'adaptive' : 'fixed',
    depth: settings.depth,
    multipv,
    pass1Depth,
    pass1Multipv,
    requestedWorkers: native ? input.nativeWorkers : plan.workerCount,
    workers: buildWorkerChunks(input.requiredPositions, workers).length,
    threads: nativeBudget?.threads ?? plan.threadsPerWorker,
    hashMb: nativeBudget?.hashMb ?? plan.hashMbPerWorker,
    positionAndSettings: JSON.stringify([
      1, parsed.initialFen, parsed.moves.map((move) => move.uci), game.result,
      game.whiteElo, game.blackElo, settings.preset,
    ]),
  };
}

export function searchSignature(provenance: ReviewProvenance, pass: 1 | 2, depth?: number) {
  const { engine, requestedMode, mode, workers, threads, hashMb } = provenance;
  return JSON.stringify([engine.source, engine.build, engine.network, requestedMode, mode,
    workers, threads, hashMb, pass, depth]);
}

export function gameHistory(input: ReviewInputs) {
  const { initialFen, moves, result } = input.parsed;
  const board = new Chess(initialFen);
  const automaticDrawFens = new Set<string>();
  const claimableDrawFens = new Set<string>();
  const drawFens = new Set<string>();
  const repetitionCounts = new Map<string, number>();
  const initialKey = normalizeFen(board.fen());
  repetitionCounts.set(initialKey, 1);

  const history = moves.map((move) => move.uci);
  for (let i = 0; i < moves.length; i++) {
    const move = moves[i]!;
    board.move({ from: move.uci.slice(0, 2), to: move.uci.slice(2, 4), promotion: move.uci[4] });
    const key = normalizeFen(board.fen());
    const count = (repetitionCounts.get(key) ?? 0) + 1;
    repetitionCounts.set(key, count);

    if (isAutomaticTerminalDraw(board, count)) {
      automaticDrawFens.add(move.fenAfter);
      drawFens.add(move.fenAfter);
    } else if (isClaimableDraw(board, count)) {
      claimableDrawFens.add(move.fenAfter);
      // Treat a claimable draw as ending in 0.0 only when play actually ended there as 1/2-1/2.
      if (i === moves.length - 1 && result === '1/2-1/2') {
        drawFens.add(move.fenAfter);
      }
    }
  }
  return {
    isAutomaticDrawAfter: (fen: string) => automaticDrawFens.has(fen),
    isClaimableDrawAfter: (fen: string) => claimableDrawFens.has(fen),
    isDrawAfter: (fen: string) => drawFens.has(fen),
    at: (ply: number): EnginePositionHistory => ({ initialFen, moves: history.slice(0, ply) }),
  };
}
