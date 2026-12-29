import { create } from 'zustand';
import { Chess } from 'chess.js';
import {
  analyzePly,
  computeEstimatedPerformanceRating,
  computeGameAccuracy,
  resolvePlyEvalWithOrigin,
  selectAdaptivePass2Plies,
} from '@chesslens/analysis-core';
import {
  getLegalMoveCount,
  identifyOpening,
  normalizeFen,
  parsePgnGame,
} from '@chesslens/chess-core';
import { ADAPTIVE_ANALYSIS_DEFAULTS, CACHE_VERSIONS } from '@chesslens/shared-config';
import {
  computeEngineResourcePlan,
  engineResourceCoordinator,
} from '@chesslens/engine-core';
import type { AnalyzedPly, EvalOrigin, EvalResult } from '@chesslens/shared-types';
import type { StoredGameRecord } from '@/database/db';
import { getGameAnalysis, saveGameAnalysis } from '@/database/analysisRepository';
import { savePuzzlesForGame } from '@/database/puzzleRepository';
import {
  getCachedPositionEval,
  setCachedPositionEval,
} from '@/database/positionCacheRepository';
import { StockfishWasmAdapter, detectEngineCapabilities } from '@/features/evaluation';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { buildWorkerChunks, computeRequiredEvalPlies } from '../utils/planReviewEvaluations';

interface GameReviewState {
  gameId: number | null;
  isAnalyzing: boolean;
  progress: number;
  analyzedPlies: AnalyzedPly[];
  whiteAccuracy: number | null;
  blackAccuracy: number | null;
  whiteEPR: number | null;
  blackEPR: number | null;
  opening: { eco: string; name: string } | null;
  error: string | null;

  hydrateFromCache: (game: StoredGameRecord) => Promise<void>;
  runFullAnalysis: (game: StoredGameRecord) => Promise<void>;
  stopFullAnalysis: () => void;
  resetReview: () => void;
}

let reviewAbortController: AbortController | null = null;
let activeAdapters: StockfishWasmAdapter[] = [];

function disposeActiveAdapters() {
  for (const adapter of activeAdapters) {
    adapter.dispose();
  }
  activeAdapters = [];
}

export function computeReviewSummaryStats(plies: AnalyzedPly[], game: StoredGameRecord) {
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
  const whiteEPR = computeEstimatedPerformanceRating({
    opponentElo: game.blackElo,
    result: game.result,
    side: 'w',
    gameAccuracy: whiteAccuracy,
  });
  const blackEPR = computeEstimatedPerformanceRating({
    opponentElo: game.whiteElo,
    result: game.result,
    side: 'b',
    gameAccuracy: blackAccuracy,
  });
  return { whiteAccuracy, blackAccuracy, whiteEPR, blackEPR };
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
      const afterChess = new Chess(fenAfter);
      isDrawAfter = afterChess.isStalemate() || afterChess.isDraw();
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

export const useGameReviewStore = create<GameReviewState>((set) => ({
  gameId: null,
  isAnalyzing: false,
  progress: 0,
  analyzedPlies: [],
  whiteAccuracy: null,
  blackAccuracy: null,
  whiteEPR: null,
  blackEPR: null,
  opening: null,
  error: null,

  resetReview: () => {
    reviewAbortController?.abort();
    reviewAbortController = null;
    disposeActiveAdapters();
    set({
      gameId: null,
      isAnalyzing: false,
      progress: 0,
      analyzedPlies: [],
      whiteAccuracy: null,
      blackAccuracy: null,
      whiteEPR: null,
      blackEPR: null,
      opening: null,
      error: null,
    });
  },

  stopFullAnalysis: () => {
    reviewAbortController?.abort();
    reviewAbortController = null;
    disposeActiveAdapters();
    set({ isAnalyzing: false });
  },

  hydrateFromCache: async (game) => {
    if (!game.id) return;
    const parsed = parsePgnGame(game.pgn);
    const detectedOpening = identifyOpening(parsed.moves.map((m) => m.san));
    const cached = await getGameAnalysis(game.id);

    if (cached) {
      set({
        gameId: game.id,
        isAnalyzing: false,
        progress: 100,
        analyzedPlies: cached.plies,
        whiteAccuracy: cached.whiteAccuracy,
        blackAccuracy: cached.blackAccuracy,
        whiteEPR: cached.whiteEPR,
        blackEPR: cached.blackEPR,
        opening:
          cached.eco && cached.openingName
            ? { eco: cached.eco, name: cached.openingName }
            : detectedOpening
              ? { eco: detectedOpening.eco, name: detectedOpening.name }
              : null,
        error: null,
      });
    } else {
      set({
        gameId: game.id,
        isAnalyzing: false,
        progress: 0,
        analyzedPlies: [],
        whiteAccuracy: null,
        blackAccuracy: null,
        whiteEPR: null,
        blackEPR: null,
        opening: detectedOpening ? { eco: detectedOpening.eco, name: detectedOpening.name } : null,
        error: null,
      });
    }
  },

  runFullAnalysis: async (game) => {
    reviewAbortController?.abort();
    const controller = new AbortController();
    reviewAbortController = controller;

    const { preset, powerMode, depth, multipv, engineVariant, analysisMode } =
      useSettingsStore.getState();
    const reviewMultipv = Math.min(multipv, 2);
    const useAdaptiveTwoPass =
      analysisMode === 'adaptive' && depth >= ADAPTIVE_ANALYSIS_DEFAULTS.MIN_TARGET_DEPTH_FOR_TWO_PASS;
    const pass1Depth = useAdaptiveTwoPass
      ? ADAPTIVE_ANALYSIS_DEFAULTS.PASS1_DEPTH
      : depth;
    const pass1Multipv = useAdaptiveTwoPass
      ? ADAPTIVE_ANALYSIS_DEFAULTS.PASS1_MULTIPV
      : reviewMultipv;

    const caps = detectEngineCapabilities();
    const parsed = parsePgnGame(game.pgn);
    const moves = parsed.moves;
    if (moves.length === 0) return;

    const detectedOpening = identifyOpening(moves.map((m) => m.san));
    const bookPlies = detectedOpening?.bookPlies ?? 0;

    set({
      gameId: game.id ?? null,
      isAnalyzing: true,
      progress: 0,
      analyzedPlies: [],
      error: null,
      opening: detectedOpening
        ? { eco: detectedOpening.eco, name: detectedOpening.name }
        : null,
    });

    const legalCounts = moves.map((m) => getLegalMoveCount(m.fenBefore));
    const requiredPositions = computeRequiredEvalPlies(
      parsed.initialFen,
      moves,
      bookPlies,
      legalCounts
    );

    const variant = caps.activeVariant === 'wasm-mt' ? 'wasm-mt' : 'wasm-st';
    const plan = computeEngineResourcePlan({
      mode: powerMode,
      taskType: 'review',
      hardwareConcurrency: caps.hardwareConcurrency,
      deviceMemoryGB: caps.deviceMemoryGB,
      crossOriginIsolated: caps.crossOriginIsolated,
      engineVariant,
      positionCount: requiredPositions.length,
    });
    const coordinatorToken = engineResourceCoordinator.acquire('review', plan, () => {
      controller.abort();
      disposeActiveAdapters();
    });

    const evalsByPly = new Map<number, EvalResult>();
    const searchOriginsByPly = new Map<number, 'searched' | 'cached'>();
    const passUsedByPly = new Map<number, 1 | 2>();

    const pass1Chunks = buildWorkerChunks(requiredPositions, plan.workerCount);
    const adapters = Array.from(
      { length: Math.max(1, pass1Chunks.length) },
      () => new StockfishWasmAdapter(variant, engineVariant)
    );
    const initializedAdapters = new Set<number>();
    disposeActiveAdapters();
    activeAdapters = adapters;

    const runChunkPass = async (
      items: Array<{ ply: number; fen: string; requiredDepth?: number; requiredMultiPV?: number }>,
      defaultDepth: number,
      defaultMultipv: number,
      passNum: 1 | 2,
      progressBase: number,
      progressSpan: number
    ) => {
      const targetByPly = new Map(items.map((it) => [it.ply, it]));
      const chunks = buildWorkerChunks(
        items.map(({ ply, fen }) => ({ ply, fen })),
        adapters.length
      );
      let done = 0;
      await Promise.all(
        chunks.map(async (chunk, workerIdx) => {
          const adapter = adapters[workerIdx]!;
          if (!initializedAdapters.has(workerIdx)) {
            await adapter.init();
            await adapter.newGame();
            initializedAdapters.add(workerIdx);
          }

          for (const pos of chunk) {
            if (controller.signal.aborted) break;
            const meta = targetByPly.get(pos.ply);
            const reqDepth = meta?.requiredDepth ?? defaultDepth;
            const reqMultiPV = meta?.requiredMultiPV ?? defaultMultipv;
            const existing = evalsByPly.get(pos.ply);
            if (existing && existing.depth >= reqDepth && existing.lines.length >= reqMultiPV) {
              done += 1;
              continue;
            }

            const cached = await getCachedPositionEval(
              pos.fen,
              reqDepth,
              reqMultiPV,
              engineVariant
            );
            if (cached) {
              evalsByPly.set(pos.ply, cached);
              searchOriginsByPly.set(pos.ply, 'cached');
              passUsedByPly.set(pos.ply, passNum);
            } else {
              const res = await adapter.analyzePosition(
                pos.fen,
                {
                  depth: reqDepth,
                  multipv: reqMultiPV,
                  threads: plan.threadsPerWorker,
                  hashMb: plan.hashMbPerWorker,
                },
                undefined,
                controller.signal
              );
              evalsByPly.set(pos.ply, res);
              searchOriginsByPly.set(pos.ply, 'searched');
              passUsedByPly.set(pos.ply, passNum);
              void setCachedPositionEval(res, reqMultiPV, engineVariant);
            }
            done += 1;
            const pct = progressBase + Math.round((done / Math.max(1, items.length)) * progressSpan);
            set({ progress: Math.min(99, pct) });
          }
        })
      );
    };

    try {
      await runChunkPass(
        requiredPositions,
        pass1Depth,
        pass1Multipv,
        1,
        0,
        useAdaptiveTwoPass ? 40 : 99
      );

      if (controller.signal.aborted) return;

      const isDrawPosition = (fenAfter: string) => {
        try {
          const c = new Chess(fenAfter);
          return c.isStalemate() || c.isDraw();
        } catch {
          return false;
        }
      };

      if (useAdaptiveTwoPass) {
        const adaptivePlan = selectAdaptivePass2Plies({
          initialFen: parsed.initialFen,
          moves,
          bookPlies,
          legalCounts,
          pass1Evals: evalsByPly,
          pass1Origins: searchOriginsByPly,
          requiredBasePositionsCount: requiredPositions.length,
          targetDepth: depth,
          targetMultipv: reviewMultipv,
          drawAfterMove: isDrawPosition,
        });

        if (adaptivePlan.pass2Targets.length > 0 && !controller.signal.aborted) {
          await runChunkPass(
            adaptivePlan.pass2Targets,
            depth,
            reviewMultipv,
            2,
            40,
            59
          );
        }
      }

      if (controller.signal.aborted) return;

      const plies: AnalyzedPly[] = [];
      for (let i = 0; i < moves.length; i++) {
        const move = moves[i]!;
        const legalCount = legalCounts[i]!;
        const isBook = move.ply <= bookPlies;
        const { evalBefore, evalAfter, evalOrigin } = resolvePlyEvalWithOrigin({
          evalsByPly,
          searchOriginsByPly,
          move,
          legalMoveCount: legalCount,
          isDrawAfter: isDrawPosition(move.fenAfter),
        });

        const plyPass: 1 | 2 | undefined =
          passUsedByPly.get(move.ply) ?? passUsedByPly.get(move.ply - 1);

        plies.push(
          analyzePly({
            move,
            evalBefore,
            evalAfter,
            isBook,
            legalMoveCount: legalCount,
            evalOrigin: evalOrigin as EvalOrigin,
            analysisDepth: evalAfter.depth || evalBefore.depth || undefined,
            passUsed: plyPass,
          })
        );
      }

      const finalStats = computeReviewSummaryStats(plies, game);
      set({
        analyzedPlies: plies,
        progress: 100,
        ...finalStats,
      });

      if (game.id !== undefined) {
        await saveGameAnalysis({
          gameId: game.id,
          analyzedAt: Date.now(),
          classificationVersion: CACHE_VERSIONS.ANALYSIS_CLASSIFICATION_VERSION,
          analysisMode: useAdaptiveTwoPass ? 'adaptive' : 'fixed',
          engineVariant,
          preset,
          depth,
          pass1Depth: useAdaptiveTwoPass ? pass1Depth : undefined,
          multipv: reviewMultipv,
          eco: detectedOpening?.eco ?? game.eco,
          openingName: detectedOpening?.name ?? game.openingName,
          plies,
          ...finalStats,
        });
        await savePuzzlesForGame(game.id, plies, game.userSide);
      }
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        set({
          error: err instanceof Error ? err.message : 'Full-game analysis failed.',
        });
      }
    } finally {
      engineResourceCoordinator.release('review', coordinatorToken);
      for (const adapter of adapters) {
        adapter.dispose();
      }
      if (reviewAbortController === controller) {
        activeAdapters = [];
        reviewAbortController = null;
        set({ isAnalyzing: false });
      }
    }
  },
}));
