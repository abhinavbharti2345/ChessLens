import { create } from 'zustand';
import type { Square } from 'chess.js';
import { scoreToSideWinProbability } from '@chesslens/analysis-core';
import {
  computeEngineResourcePlan,
  engineResourceCoordinator,
  type EngineCapabilities,
} from '@chesslens/engine-core';
import type { EvalResult, PrincipalVariation, Side } from '@chesslens/shared-types';
import {
  getCachedPositionEval,
  setCachedPositionEval,
} from '@/database/positionCacheRepository';
import { useBoardStore } from '@/features/chessboard';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { detectEngineCapabilities } from '../services/hardwareDetector';
import { StockfishWasmAdapter } from '../services/StockfishWasmAdapter';

export type EngineStatus = 'idle' | 'initializing' | 'analyzing' | 'error';

interface EngineState {
  capabilities: EngineCapabilities;
  status: EngineStatus;
  activeFen: string | null;
  currentEval: EvalResult | null;
  liveLines: PrincipalVariation[];
  error: string | null;
  autoAnalyze: boolean;

  setAutoAnalyze: (enabled: boolean) => void;
  analyzeFen: (fen: string, options?: { showArrows?: boolean }) => Promise<void>;
  stopAnalysis: () => void;
}

let adapterInstance: StockfishWasmAdapter | null = null;
let currentAbortController: AbortController | null = null;

const ARROW_STYLES = [
  { color: '#4ea832', opacity: 0.9, strokeWidth: 16 },  // PV1: Best Move
  { color: '#38bdf8', opacity: 0.55, strokeWidth: 11 }, // PV2: 2nd Best
  { color: '#eab308', opacity: 0.42, strokeWidth: 10 }, // PV3: 3rd Best
] as const;

const MAX_ARROW_WIN_PROB_DROP = 10.0;

export function syncArrowsFromLines(lines: PrincipalVariation[], expectedFen: string) {
  if (useBoardStore.getState().getCurrentFen() !== expectedFen) {
    return;
  }

  const sideToMove: Side = expectedFen.split(' ')[1] === 'b' ? 'b' : 'w';
  const pv1WinProb = lines[0] ? scoreToSideWinProbability(lines[0].score, sideToMove) : null;

  const seen = new Set<string>();
  const arrows: Array<{
    from: Square;
    to: Square;
    color: string;
    opacity: number;
    strokeWidth: number;
  }> = [];

  for (let i = 0; i < Math.min(3, lines.length); i++) {
    const line = lines[i];
    if (!line) continue;
    if (i > 0 && pv1WinProb !== null) {
      const lineWinProb = scoreToSideWinProbability(line.score, sideToMove);
      if (pv1WinProb - lineWinProb > MAX_ARROW_WIN_PROB_DROP) {
        continue;
      }
    }

    const uci = line.pvUci[0];
    if (!uci || uci.length < 4) continue;
    const key = uci.slice(0, 4);
    if (seen.has(key)) continue;
    seen.add(key);

    const style = ARROW_STYLES[arrows.length] ?? ARROW_STYLES[2];
    arrows.push({
      from: uci.slice(0, 2) as Square,
      to: uci.slice(2, 4) as Square,
      color: style.color,
      opacity: style.opacity,
      strokeWidth: style.strokeWidth,
    });
  }

  // Reverse so PV1 (Best Move) renders on top of secondary arrows
  useBoardStore.getState().setArrows(arrows.reverse());
}

export const useEngineStore = create<EngineState>((set, get) => ({
  capabilities: detectEngineCapabilities(),
  status: 'idle',
  activeFen: null,
  currentEval: null,
  liveLines: [],
  error: null,
  autoAnalyze: true,

  setAutoAnalyze: (autoAnalyze) => {
    set({ autoAnalyze });
    if (!autoAnalyze) {
      get().stopAnalysis();
      useBoardStore.getState().setArrows([]);
    }
  },

  stopAnalysis: () => {
    if (currentAbortController) {
      currentAbortController.abort();
      currentAbortController = null;
    }
    adapterInstance?.stop();
    set({ status: 'idle' });
  },

  analyzeFen: async (fen: string, options?: { showArrows?: boolean }) => {
    if (!get().autoAnalyze) return;
    const showArrows = options?.showArrows ?? true;

    if (currentAbortController) {
      currentAbortController.abort();
    }
    const controller = new AbortController();
    currentAbortController = controller;

    const { depth, multipv, hashMb, engineVariant, powerMode } = useSettingsStore.getState();
    const caps = get().capabilities;
    const plan = computeEngineResourcePlan({
      mode: powerMode,
      taskType: 'live',
      hardwareConcurrency: caps.hardwareConcurrency,
      deviceMemoryGB: caps.deviceMemoryGB,
      crossOriginIsolated: caps.crossOriginIsolated,
      engineVariant,
    });
    const coordinatorToken = engineResourceCoordinator.acquire('live', plan, () => {
      controller.abort();
      adapterInstance?.stop();
    });

    set({ activeFen: fen, error: null });

    // Check IndexedDB position cache first
    const cached = await getCachedPositionEval(fen, depth, multipv, engineVariant);
    if (controller.signal.aborted || useBoardStore.getState().getCurrentFen() !== fen) return;

    if (cached) {
      set({
        status: 'idle',
        currentEval: cached,
        liveLines: cached.lines,
      });
      if (showArrows) {
        syncArrowsFromLines(cached.lines, fen);
      }
      return;
    }

    try {
      if (!adapterInstance || adapterInstance.engineVariant !== engineVariant) {
        adapterInstance?.dispose();
        set({ status: 'initializing' });
        const variant = caps.activeVariant === 'wasm-mt' ? 'wasm-mt' : 'wasm-st';
        adapterInstance = new StockfishWasmAdapter(variant, engineVariant);
        await adapterInstance.init();
      }
      if (controller.signal.aborted) return;

      set({ status: 'analyzing', liveLines: [] });

      const result = await adapterInstance.analyzePosition(
        fen,
        {
          depth,
          multipv,
          threads: plan.threadsPerWorker,
          hashMb: hashMb || plan.hashMbPerWorker,
        },
        (partial) => {
          if (controller.signal.aborted || useBoardStore.getState().getCurrentFen() !== fen) {
            return;
          }
          set({ liveLines: partial });
          if (showArrows) {
            syncArrowsFromLines(partial, fen);
          }
        },
        controller.signal
      );

      if (controller.signal.aborted || useBoardStore.getState().getCurrentFen() !== fen) return;

      set({
        status: 'idle',
        currentEval: result,
        liveLines: result.lines,
      });
      if (showArrows) {
        syncArrowsFromLines(result.lines, fen);
      }
      void setCachedPositionEval(result, multipv, engineVariant);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      set({
        status: 'error',
        error: err instanceof Error ? err.message : 'Stockfish analysis failed',
      });
    } finally {
      engineResourceCoordinator.release('live', coordinatorToken);
    }
  },
}));
