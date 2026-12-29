import { create } from 'zustand';
import { Chess } from 'chess.js';
import {
  analyzePly,
  computeEstimatedPerformanceRating,
  computeGameAccuracy,
} from '@chesslens/analysis-core';
import {
  getLegalMoveCount,
  identifyOpening,
  normalizeFen,
  parsePgnGame,
} from '@chesslens/chess-core';
import {
  computeEngineResourcePlan,
  engineResourceCoordinator,
} from '@chesslens/engine-core';
import type { AnalyzedPly, EvalResult } from '@chesslens/shared-types';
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

    const { preset, powerMode, depth, multipv, engineVariant } = useSettingsStore.getState();
    const reviewMultipv = Math.min(multipv, 2);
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
    const chunks = buildWorkerChunks(requiredPositions, plan.workerCount);
    const adapters = Array.from(
      { length: chunks.length },
      () => new StockfishWasmAdapter(variant, engineVariant)
    );
    disposeActiveAdapters();
    activeAdapters = adapters;
    let completed = 0;

    try {
      await Promise.all(
        chunks.map(async (chunk, workerIdx) => {
          const adapter = adapters[workerIdx]!;
          await adapter.init();
          await adapter.newGame();

          for (const pos of chunk) {
            if (controller.signal.aborted) break;
            const cached = await getCachedPositionEval(
              pos.fen,
              depth,
              reviewMultipv,
              engineVariant
            );
            if (cached) {
              evalsByPly.set(pos.ply, cached);
            } else {
              const res = await adapter.analyzePosition(
                pos.fen,
                {
                  depth,
                  multipv: reviewMultipv,
                  threads: plan.threadsPerWorker,
                  hashMb: plan.hashMbPerWorker,
                },
                undefined,
                controller.signal
              );
              evalsByPly.set(pos.ply, res);
              void setCachedPositionEval(res, reviewMultipv, engineVariant);
            }
            completed += 1;
            set({
              progress: Math.min(99, Math.round((completed / requiredPositions.length) * 100)),
            });
          }
        })
      );

      if (controller.signal.aborted) return;

      const neutralEval = (fen: string): EvalResult => ({
        fen,
        normalizedFen: fen,
        depth: 0,
        lines: [
          {
            multipv: 1,
            depth: 0,
            score: { type: 'cp', value: 0 },
            pvUci: [],
            pvSan: [],
            nodes: 0,
            nps: 0,
          },
        ],
        bestMoveUci: '',
        bestMoveSan: '',
        timestamp: Date.now(),
        source: variant,
      });

      const plies: AnalyzedPly[] = [];
      for (let i = 0; i < moves.length; i++) {
        const move = moves[i]!;
        const legalCount = legalCounts[i]!;
        const isBook = move.ply <= bookPlies;
        const evalBefore = evalsByPly.get(move.ply - 1) ?? neutralEval(move.fenBefore);
        const evalAfter = resolveFallbackEvalAfter({
          evalsByPly,
          ply: move.ply,
          san: move.san,
          fenAfter: move.fenAfter,
          legalMoveCount: legalCount,
          evalBefore,
          neutralEval,
        });

        plies.push(
          analyzePly({
            move,
            evalBefore,
            evalAfter,
            isBook,
            legalMoveCount: legalCount,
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
          preset,
          depth,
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
