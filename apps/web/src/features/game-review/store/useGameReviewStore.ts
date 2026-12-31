import { create } from 'zustand';
import {
  analyzePly,
  computeGameAccuracy,
  resolvePlyEvalWithOrigin,
  selectAdaptivePass2Plies,
} from '@chesslens/analysis-core';
import {
  getLegalMoveCount,
  isAutomaticTerminalDraw,
  normalizeFen,
} from '@chesslens/chess-core';
import { CACHE_VERSIONS } from '@chesslens/shared-config';
import {
  type IEngineAdapter,
  type EngineBackend,
  engineResourceCoordinator,
} from '@chesslens/engine-core';
import type { AnalyzedPly, EvalOrigin, EvalResult } from '@chesslens/shared-types';
import type { ReviewProvenance, StoredGameRecord } from '@/database/db';
import { getGameAnalysis, saveCompletedReview } from '@/database/analysisRepository';
import {
  getCachedPositionEval,
  setCachedPositionEval,
} from '@/database/positionCacheRepository';
import {
  createEngineAdapter, describeNativeReview, NativeReviewBusyError, NativeReviewReleaseError, openNativeReview,
} from '@/features/evaluation';
import { buildWorkerChunks } from '../utils/planReviewEvaluations';
import { createProvenance, gameHistory, readReviewData, reviewInputs, searchSignature } from '../utils/reviewEngine';

type ReviewEvent =
  | { type: 'pool'; provenance: ReviewProvenance; ms: number; plies: number }
  | { type: 'pass'; pass: number; positions: number }
  | { type: 'init'; slot: number; ms: number }
  | { type: 'dispatch'; slot: number; ply: number; fen: string; pass: number; depth: number; multipv: number }
  | { type: 'search'; slot: number; pid?: number; initMs?: number }
  | { type: 'position'; slot: number; ply: number; fen: string; pass: number; depth: number; multipv: number;
      origin: 'cached' | 'searched' | 'reused'; ms: number; result: EvalResult }
  | { type: 'classify'; plies: number }
  | { type: 'save'; plies: number };

interface ReviewOptions {
  workerLimit?: number;
  observe?: (event: ReviewEvent) => void;
}

type ReviewStage = 'Analyzing positions' | 'Classifying moves' | 'Releasing engines'
  | 'Saving review' | 'Finalizing';

interface GameReviewState {
  gameId: number | null;
  isAnalyzing: boolean;
  progress: number;
  stage: ReviewStage | null;
  positions: { pass: number; completed: number; total: number } | null;
  analyzedPlies: AnalyzedPly[];
  whiteAccuracy: number | null;
  blackAccuracy: number | null;
  opening: { eco: string; name: string } | null;
  error: string | null;
  provenance: ReviewProvenance | null;
  restored: boolean;
  notice: string | null;

  hydrateFromCache: (game: StoredGameRecord, options?: ReviewOptions) => Promise<void>;
  runFullAnalysis: (game: StoredGameRecord, options?: ReviewOptions) => Promise<void>;
  stopFullAnalysis: () => void;
  resetReview: () => void;
}

let reviewAbortController: AbortController | null = null;
let reviewEpoch = 0;

export function computeReviewSummaryStats(plies: AnalyzedPly[]) {
  const isEvaluated = (p: AnalyzedPly) =>
    p.classification !== 'book' && p.classification !== 'forced';

  const whiteAll = plies.filter((p) => p.side === 'w').map((p) => p.accuracy);
  const blackAll = plies.filter((p) => p.side === 'b').map((p) => p.accuracy);
  const whiteEvaluated = plies
    .filter((p) => p.side === 'w' && isEvaluated(p))
    .map((p) => p.accuracy);
  const blackEvaluated = plies
    .filter((p) => p.side === 'b' && isEvaluated(p))
    .map((p) => p.accuracy);

  const whiteAccuracy = computeGameAccuracy(
    whiteEvaluated.length > 0 ? whiteEvaluated : whiteAll
  );
  const blackAccuracy = computeGameAccuracy(
    blackEvaluated.length > 0 ? blackEvaluated : blackAll
  );
  return { whiteAccuracy, blackAccuracy };
}

export function resolveFallbackEvalAfter(params: {
  evalsByPly: Map<number, EvalResult>;
  ply: number;
  san: string;
  fenAfter: string;
  legalMoveCount: number;
  evalBefore: EvalResult;
  neutralEval: (fen: string) => EvalResult;
}): EvalResult {
  const { evalsByPly, ply, san, fenAfter, legalMoveCount, evalBefore, neutralEval } = params;
  const searched = evalsByPly.get(ply);
  if (searched) return searched;

  if (legalMoveCount === 1 && !san.endsWith('#')) {
    let isDrawAfter = false;
    try {
      isDrawAfter = isAutomaticTerminalDraw(fenAfter);
    } catch {
      isDrawAfter = false;
    }
    return isDrawAfter
      ? neutralEval(fenAfter)
      : {
          ...evalBefore,
          fen: fenAfter,
          normalizedFen: normalizeFen(fenAfter),
        };
  }
  return neutralEval(fenAfter);
}

const emptyReview = {
  progress: 0,
  stage: null,
  positions: null,
  analyzedPlies: [] as AnalyzedPly[],
  whiteAccuracy: null,
  blackAccuracy: null,
  error: null,
  provenance: null,
  restored: false,
  notice: null,
};

function openingFrom(input: ReturnType<typeof reviewInputs>) {
  const { opening } = input;
  return opening ? { eco: opening.eco, name: opening.name } : null;
}

export const useGameReviewStore = create<GameReviewState>((set, get) => ({
  ...emptyReview,
  gameId: null,
  isAnalyzing: false,
  opening: null,

  resetReview: () => {
    reviewEpoch++;
    reviewAbortController?.abort();
    reviewAbortController = null;
    set({ ...emptyReview, gameId: null, isAnalyzing: false, opening: null });
  },

  stopFullAnalysis: () => {
    reviewEpoch++;
    reviewAbortController?.abort();
    reviewAbortController = null;
    set({ isAnalyzing: false, progress: 0, stage: null, positions: null });
  },

  hydrateFromCache: async (game, options) => {
    if (!game.id || get().isAnalyzing) return;
    const epoch = ++reviewEpoch;
    try {
      const input = reviewInputs(game, options?.workerLimit);
      const cached = await readReviewData(getGameAnalysis(game.id));
      if (epoch !== reviewEpoch) return;
      const saved = cached?.provenance;
      const selectedBackend = input.settings.reviewBackend;
      let compatible = false;
      if (saved && (saved.engine.source === 'native' ? 'native' : 'wasm') === selectedBackend) {
        try {
          const selected = selectedBackend === 'native'
            ? await describeNativeReview(AbortSignal.timeout(23_000))
            : { identity: input.wasmIdentity };
          // Free memory affects new pool size. Keep the recorded allocation when
          // restoring an otherwise identical, already completed native review.
          const desired = createProvenance(game, input, selected.identity,
            selectedBackend === 'native' ? saved.workers : input.plan.workerCount,
            'hashMb' in selected ? selected : undefined);
          if (selectedBackend === 'native') desired.workers = saved.workers;
          compatible = JSON.stringify(saved) === JSON.stringify(desired);
        } catch (error) {
          console.warn('Could not verify saved review engine provenance.', error);
        }
      }
      if (epoch !== reviewEpoch) return;
      if (cached && saved && compatible) {
        set({
          ...emptyReview, gameId: game.id, opening: cached.eco && cached.openingName
            ? { eco: cached.eco, name: cached.openingName } : openingFrom(input),
          progress: 100, analyzedPlies: cached.plies, whiteAccuracy: cached.whiteAccuracy,
          blackAccuracy: cached.blackAccuracy,
          provenance: saved, restored: true,
        });
      } else {
        set({ ...emptyReview, gameId: game.id, opening: openingFrom(input),
          notice: cached ? 'A saved review uses a different engine or search configuration.' : null });
      }
    } catch (error) {
      if (epoch === reviewEpoch) {
        set({ ...emptyReview, gameId: game.id, opening: null,
          error: error instanceof Error ? error.message : 'Could not load the saved review.' });
      }
    }
  },

  runFullAnalysis: async (game, { workerLimit, observe } = {}) => {
    const epoch = ++reviewEpoch;
    reviewAbortController?.abort();
    const controller = new AbortController();
    reviewAbortController = controller;
    const current = () => epoch === reviewEpoch && !controller.signal.aborted;
    set({ ...emptyReview, gameId: game.id ?? null, isAnalyzing: true, stage: 'Analyzing positions' });
    try {
      const input = reviewInputs(game, workerLimit);
      const { settings, parsed, opening, bookPlies, legalCounts, requiredPositions,
        plan, adaptive, pass1Depth, pass1Multipv, multipv, wasmSource } = input;
      const { moves } = parsed;
      if (!moves.length) throw new Error('The PGN contains no moves to review.');
      set({ opening: openingFrom(input) });
      const history = gameHistory(input);

      const runAttempt = async (backend: EngineBackend) => {
        const attempt = new AbortController();
        const { signal } = attempt;
        const cancelAttempt = () => attempt.abort(controller.signal.reason);
        controller.signal.addEventListener('abort', cancelAttempt, { once: true });
        if (controller.signal.aborted) cancelAttempt();
        const adapters: IEngineAdapter[] = [];
        const abortAdapters = () => adapters.forEach((adapter) => adapter.dispose());
        signal.addEventListener('abort', abortAdapters, { once: true });
        const coordinatorToken = engineResourceCoordinator.acquire('review', backend === 'native'
          ? { ...plan, workerCount: input.nativeWorkers, threadsPerWorker: 1,
              totalThreads: input.nativeWorkers, hashMbPerWorker: 32,
              totalEstimatedMemoryMb: input.nativeWorkers * 384 }
          : plan, () => controller.abort());
        let pool: Awaited<ReturnType<typeof openNativeReview>> | undefined;
        try {
          const opened = performance.now();
          if (backend === 'native') {
            if (engineResourceCoordinator.hasCoachRequest()) {
              throw new NativeReviewBusyError('Wait for the current coach response.');
            }
            pool = await openNativeReview(input.nativeWorkers, signal);
          }
          signal.throwIfAborted();
          const provenance = createProvenance(game, input, pool?.identity ?? input.wasmIdentity,
            pool?.workers ?? plan.workerCount, pool);
          set({ provenance });
          observe?.({ type: 'pool', provenance, ms: performance.now() - opened, plies: moves.length });
          for (let slot = 0; slot < provenance.workers; slot++) {
            adapters.push(pool ? pool.create(slot, observe && ((start) => {
              observe({ type: 'search', slot, pid: start.pid, initMs: start.init_ms });
            })) : createEngineAdapter({
              backend: 'wasm', source: wasmSource, variant: settings.engineVariant,
            }));
          }
          const initialized = new Set<number>();
          const evalsByPly = new Map<number, EvalResult>();
          const searchOriginsByPly = new Map<number, 'searched' | 'cached'>();
          const passUsedByPly = new Map<number, 1 | 2>();

          const runChunkPass = async (
            items: Array<{ ply: number; fen: string; requiredDepth?: number; requiredMultiPV?: number }>,
            defaultDepth: number, defaultMultipv: number, pass: 1 | 2, base: number, span: number,
          ) => {
            const targetByPly = new Map(items.map((item) => [item.ply, item]));
            const chunks = buildWorkerChunks(items, adapters.length);
            set({ positions: { pass, completed: 0, total: items.length } });
            observe?.({ type: 'pass', pass, positions: items.length });
            let done = 0;
            const advance = () => {
              done++;
              if (current() && !signal.aborted) {
                set({
                  progress: base + Math.floor(done / items.length * span),
                  positions: { pass, completed: done, total: items.length },
                });
              }
            };
            await Promise.all(chunks.map(async (chunk, slot) => {
              const adapter = adapters[slot]!;
              for (const position of chunk) {
                signal.throwIfAborted();
                const started = performance.now();
                const target = targetByPly.get(position.ply);
                const depth = target?.requiredDepth ?? defaultDepth;
                const pv = target?.requiredMultiPV ?? defaultMultipv;
                const legal = getLegalMoveCount(position.fen);
                const neededLines = Math.min(pv, legal);
                const existing = evalsByPly.get(position.ply);
                if (existing && (legal === 0 || (existing.depth >= depth && existing.lines.length >= neededLines))) {
                  observe?.({ type: 'position', ...position, slot, pass, depth, multipv: pv,
                    origin: 'reused', ms: performance.now() - started, result: existing });
                  advance();
                  continue;
                }
                const context = {
                  source: provenance.engine.source, signature: searchSignature(provenance, pass, depth),
                  history: history.at(position.ply),
                };
                const cached = legal > 0 ? await readReviewData(getCachedPositionEval(
                  position.fen, depth, pv, settings.engineVariant, context,
                )) : null;
                signal.throwIfAborted();
                if (cached) {
                  evalsByPly.set(position.ply, cached);
                  searchOriginsByPly.set(position.ply, 'cached');
                } else {
                  observe?.({ type: 'dispatch', ...position, slot, pass, depth, multipv: pv });
                  if (!initialized.has(slot)) {
                    const init = performance.now();
                    await adapter.init();
                    signal.throwIfAborted();
                    await adapter.newGame?.();
                    signal.throwIfAborted();
                    initialized.add(slot);
                    observe?.({ type: 'init', slot, ms: performance.now() - init });
                  }
                  if (!pool) observe?.({ type: 'search', slot });
                  const result = await adapter.analyzePosition(position.fen, {
                    depth, multipv: pv, threads: provenance.threads, hashMb: provenance.hashMb,
                    history: context.history,
                  }, undefined, signal);
                  signal.throwIfAborted();
                  if (result.source !== provenance.engine.source || result.fen !== position.fen ||
                      (legal > 0 && (result.depth < depth || result.lines.length < neededLines))) {
                    throw new Error('Stockfish returned an incomplete or incompatible position evaluation.');
                  }
                  evalsByPly.set(position.ply, result);
                  searchOriginsByPly.set(position.ply, 'searched');
                  if (legal > 0) void setCachedPositionEval(result, pv, settings.engineVariant, context);
                }
                passUsedByPly.set(position.ply, pass);
                observe?.({ type: 'position', ...position, slot, pass, depth, multipv: pv,
                  origin: cached ? 'cached' : 'searched', ms: performance.now() - started,
                  result: evalsByPly.get(position.ply)! });
                advance();
              }
            }));
          };

          await runChunkPass(requiredPositions, pass1Depth, pass1Multipv, 1, 0, adaptive ? 40 : 99);
          signal.throwIfAborted();
          if (adaptive) {
            const adaptivePlan = selectAdaptivePass2Plies({
              initialFen: parsed.initialFen, moves, bookPlies, legalCounts, pass1Evals: evalsByPly,
              pass1Origins: searchOriginsByPly, requiredBasePositionsCount: requiredPositions.length,
              targetDepth: settings.depth, targetMultipv: multipv, drawAfterMove: history.isDrawAfter,
            });
            if (adaptivePlan.pass2Targets.length) {
              await runChunkPass(adaptivePlan.pass2Targets, settings.depth, multipv, 2, 40, 59);
            }
          }
          signal.throwIfAborted();
          set({ progress: 99, stage: 'Classifying moves', positions: null });
          observe?.({ type: 'classify', plies: moves.length });
          const plies = moves.map((move, i) => {
            const legalMoveCount = legalCounts[i]!;
            const { evalBefore, evalAfter, evalOrigin } = resolvePlyEvalWithOrigin({
              evalsByPly, searchOriginsByPly, move, legalMoveCount,
              isDrawAfter: history.isDrawAfter(move.fenAfter),
            });
            return analyzePly({
              move, evalBefore, evalAfter, isBook: move.ply <= bookPlies, legalMoveCount,
              evalOrigin: evalOrigin as EvalOrigin, analysisDepth: evalAfter.depth || evalBefore.depth || undefined,
              passUsed: passUsedByPly.get(move.ply) ?? passUsedByPly.get(move.ply - 1),
            });
          });
          return { plies, provenance, stats: computeReviewSummaryStats(plies) };
        } finally {
          if (current()) set({ stage: 'Releasing engines', positions: null });
          attempt.abort();
          controller.signal.removeEventListener('abort', cancelAttempt);
          signal.removeEventListener('abort', abortAdapters);
          try {
            await pool?.close();
          } finally {
            engineResourceCoordinator.release('review', coordinatorToken);
          }
        }
      };

      let result: Awaited<ReturnType<typeof runAttempt>>;
      try {
        result = await runAttempt(settings.reviewBackend);
      } catch (error) {
        if (!current()) return;
        if (settings.reviewBackend !== 'native' || error instanceof NativeReviewBusyError ||
            error instanceof NativeReviewReleaseError) throw error;
        console.warn('Native game review failed. Restarting on WASM.', error);
        set({ progress: 0, provenance: null, stage: 'Analyzing positions', positions: null,
          notice: 'Native review failed. Restarted the entire review with WASM.' });
        result = await runAttempt('wasm');
      }
      if (!current()) return;
      const { plies, provenance, stats } = result;
      if (game.id !== undefined) {
        set({ stage: 'Saving review' });
        observe?.({ type: 'save', plies: plies.length });
        await saveCompletedReview({
          gameId: game.id, analyzedAt: Date.now(),
          classificationVersion: CACHE_VERSIONS.ANALYSIS_CLASSIFICATION_VERSION,
          analysisMode: provenance.mode, engineVariant: settings.engineVariant,
          provenance, preset: settings.preset, depth: settings.depth,
          pass1Depth: adaptive ? pass1Depth : undefined, multipv,
          eco: opening?.eco ?? game.eco, openingName: opening?.name ?? game.openingName, plies, ...stats,
        }, game.userSide, controller.signal);
      }
      if (current()) {
        set({ stage: 'Finalizing' });
        set({ analyzedPlies: plies, provenance, progress: 100, ...stats });
      }
    } catch (error) {
      if (current()) {
        const message = error instanceof Error ? error.message : 'Full-game analysis failed.';
        set({ error: get().stage === 'Saving review'
          ? `Could not save the review and puzzles. ${message}`
          : message });
      }
    } finally {
      if (reviewAbortController === controller) {
        reviewAbortController = null;
        set({ isAnalyzing: false, stage: null, positions: null });
      }
    }
  },
}));
