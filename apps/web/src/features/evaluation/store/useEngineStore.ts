import { create } from 'zustand';
import type { Square } from 'chess.js';
import type { EngineCapabilities } from '@chesslens/engine-core';
import type { EvalResult, PrincipalVariation } from '@chesslens/shared-types';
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

function syncArrowsFromLines(lines: PrincipalVariation[]) {
  const seen = new Set<string>();
  const arrows: Array<{
    from: Square;
    to: Square;
    color: string;
    opacity: number;
    strokeWidth: number;
  }> = [];

  for (let i = 0; i < Math.min(3, lines.length); i++) {
    const uci = lines[i]?.pvUci[0];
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

    const { depth, multipv, threads, hashMb, engineVariant } = useSettingsStore.getState();
    const caps = get().capabilities;
    const effectiveThreads =
      caps.activeVariant === 'wasm-mt' ? Math.max(threads, caps.recommendedThreads) : 1;

    set({ activeFen: fen, error: null });

    // Check IndexedDB position cache first
    const cached = await getCachedPositionEval(fen, depth, multipv, engineVariant);
    if (controller.signal.aborted) return;

    if (cached) {
      set({
        status: 'idle',
        currentEval: cached,
        liveLines: cached.lines,
      });
      if (showArrows) {
        syncArrowsFromLines(cached.lines);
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
          threads: effectiveThreads,
          hashMb: hashMb || caps.recommendedHashMB,
        },
        (partial) => {
          if (controller.signal.aborted) return;
          set({ liveLines: partial });
          if (showArrows) {
            syncArrowsFromLines(partial);
          }
        },
        controller.signal
      );

      if (controller.signal.aborted) return;

      set({
        status: 'idle',
        currentEval: result,
        liveLines: result.lines,
      });
      if (showArrows) {
        syncArrowsFromLines(result.lines);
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
    }
  },
}));
