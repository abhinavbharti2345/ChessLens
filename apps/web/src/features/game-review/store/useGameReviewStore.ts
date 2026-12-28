import { create } from 'zustand';
import {
  analyzePly,
  computeEstimatedPerformanceRating,
  computeGameAccuracy,
} from '@chesslens/analysis-core';
import {
  getLegalMoveCount,
  identifyOpening,
  parsePgnGame,
} from '@chesslens/chess-core';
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

function computeSummaryStats(plies: AnalyzedPly[], game: StoredGameRecord) {
  const whiteAccs = plies.filter((p) => p.side === 'w').map((p) => p.accuracy);
  const blackAccs = plies.filter((p) => p.side === 'b').map((p) => p.accuracy);
  const whiteAccuracy = computeGameAccuracy(whiteAccs);
  const blackAccuracy = computeGameAccuracy(blackAccs);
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

    const { preset, depth, multipv, threads, hashMb, engineVariant } = useSettingsStore.getState();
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

    const variant = caps.activeVariant === 'wasm-mt' ? 'wasm-mt' : 'wasm-st';
    const adapter = new StockfishWasmAdapter(variant, engineVariant);

    const evalPosition = async (fen: string): Promise<EvalResult> => {
      const cached = await getCachedPositionEval(fen, depth, multipv);
      if (cached) return cached;
      const res = await adapter.analyzePosition(
        fen,
        {
          depth,
          multipv,
          threads: variant === 'wasm-mt' ? Math.max(threads, caps.recommendedThreads) : 1,
          hashMb: hashMb || caps.recommendedHashMB,
        },
        undefined,
        controller.signal
      );
      void setCachedPositionEval(res, multipv);
      return res;
    };

    try {
      await adapter.init();
      const plies: AnalyzedPly[] = [];
      let prevEval = await evalPosition(parsed.initialFen);

      for (let i = 0; i < moves.length; i++) {
        if (controller.signal.aborted) break;
        const move = moves[i]!;
        const currEval = await evalPosition(move.fenAfter);
        if (controller.signal.aborted) break;

        const legalCount = getLegalMoveCount(move.fenBefore);
        const isBook = move.ply <= bookPlies;

        const analyzed = analyzePly({
          move,
          evalBefore: prevEval,
          evalAfter: currEval,
          isBook,
          legalMoveCount: legalCount,
        });

        plies.push(analyzed);
        prevEval = currEval;

        const stats = computeSummaryStats(plies, game);
        set({
          analyzedPlies: [...plies],
          progress: Math.round(((i + 1) / moves.length) * 100),
          ...stats,
        });
      }

      if (!controller.signal.aborted && game.id !== undefined) {
        const finalStats = computeSummaryStats(plies, game);
        await saveGameAnalysis({
          gameId: game.id,
          analyzedAt: Date.now(),
          preset,
          depth,
          multipv,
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
      adapter.dispose();
      set({ isAnalyzing: false });
    }
  },
}));
