import { create } from 'zustand';
import { Chess, type Square } from 'chess.js';
import { scoreToSideWinProbability } from '@chesslens/analysis-core';
import { normalizeFen } from '@chesslens/chess-core';
import {
  computeEngineResourcePlan,
  engineResourceCoordinator,
  type EngineCapabilities,
  type EngineBackend,
  type EnginePositionHistory,
  type IEngineAdapter,
} from '@chesslens/engine-core';
import type { EvalResult, PrincipalVariation, Side } from '@chesslens/shared-types';
import {
  getCachedPositionEval,
  setCachedPositionEval,
} from '@/database/positionCacheRepository';
import { useBoardStore } from '@/features/chessboard';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { detectEngineCapabilities } from '../services/hardwareDetector';
import { createEngineAdapter, wasmIdentity } from '../services/engineAdapterFactory';
import { APP_ENV } from '@/config/env';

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
  analyzeFen: (fen: string, options?: LiveOptions) => Promise<void>;
  stopAnalysis: () => void;
}

interface LiveOptions { showArrows?: boolean; backend?: EngineBackend; history?: EnginePositionHistory }
let wasmAdapter: IEngineAdapter | null = null;
let wasmEngineKey: string | null = null;
let nativeAdapter: IEngineAdapter | null = null;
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
    nativeAdapter?.stop();
    set({ status: 'idle' });
  },

  analyzeFen: async (fen: string, options?: LiveOptions) => {
    if (!get().autoAnalyze) return;
    if (engineResourceCoordinator.getActiveTasks().some((task) => task !== 'live')) return;
    const showArrows = options?.showArrows ?? true;

    if (currentAbortController) {
      currentAbortController.abort();
    }
    const controller = new AbortController();
    currentAbortController = controller;

    // Resolve checkmate and stalemate immediately without spinning Stockfish.
    try {
      const board = new Chess(fen);
      if (board.isCheckmate() || board.isStalemate()) {
        const sideToMove: Side = fen.split(' ')[1] === 'b' ? 'b' : 'w';
        const terminalScore = board.isCheckmate()
          ? { type: 'mate' as const, value: sideToMove === 'w' ? -1 : 1, isCheckmate: true }
          : { type: 'cp' as const, value: 0 };
        const terminalLine: PrincipalVariation = {
          multipv: 1,
          depth: 0,
          score: terminalScore,
          pvUci: [],
          pvSan: [],
          nodes: 0,
          nps: 0,
        };
        const terminalEval: EvalResult = {
          fen,
          normalizedFen: normalizeFen(fen),
          depth: 0,
          lines: [terminalLine],
          bestMoveUci: '',
          bestMoveSan: '',
          timestamp: Date.now(),
          source: 'wasm-st',
        };
        set({ activeFen: fen, error: null, status: 'idle', currentEval: terminalEval, liveLines: [terminalLine] });
        if (showArrows) useBoardStore.getState().setArrows([]);
        currentAbortController = null;
        return;
      }
    } catch {
      // Fall through to standard analysis error handling for invalid FENs.
    }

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
      if (currentAbortController === controller) set({ status: 'idle', liveLines: [] });
    });

    const { signal } = controller;
    const isCurrent = () => !signal.aborted && useBoardStore.getState().getCurrentFen() === fen;
    const analysisOptions = {
      depth, multipv, threads: plan.threadsPerWorker, hashMb: hashMb || plan.hashMbPerWorker,
      history: options?.history,
    };
    const wasmSource = caps.activeVariant === 'wasm-mt' ? 'wasm-mt' : 'wasm-st';
    const engine = wasmIdentity(wasmSource, engineVariant);
    const context = {
      source: engine.source,
      signature: JSON.stringify(['live', engine.build, engine.network, analysisOptions.threads, analysisOptions.hashMb]),
      history: options?.history,
    };
    const onProgress = (partial: PrincipalVariation[]) => {
      if (!isCurrent()) return;
      set({ liveLines: partial });
      if (showArrows) syncArrowsFromLines(partial, fen);
    };
    set({ activeFen: fen, error: null, status: 'analyzing', liveLines: [] });

    try {
      let result: EvalResult | null = null;
      if (APP_ENV.enableNativeEngine && options?.backend !== 'wasm') {
        const adapter = nativeAdapter ??= createEngineAdapter({ backend: 'native' });
        try {
          result = await adapter.analyzePosition(fen, analysisOptions, onProgress, signal);
        } catch (err) {
          if (!isCurrent()) return;
          console.warn('Native Stockfish unavailable, using WASM.', err);
          adapter.dispose();
          nativeAdapter = null;
          set({ liveLines: [] });
        }
      }
      if (result === null) {
        result = await getCachedPositionEval(fen, depth, multipv, engineVariant, context) ?? null;
        if (!isCurrent()) return;
        if (result === null) {
          if (!wasmAdapter || wasmEngineKey !== engine.build) {
            wasmAdapter?.dispose();
            wasmAdapter = createEngineAdapter({ backend: 'wasm', source: wasmSource, variant: engineVariant });
            wasmEngineKey = engine.build;
          }
          const adapter = wasmAdapter;
          const discard = () => {
            if (wasmAdapter === adapter) {
              adapter.dispose();
              wasmAdapter = null;
            }
          };
          signal.addEventListener('abort', discard, { once: true });
          try {
            result = await adapter.analyzePosition(fen, analysisOptions, onProgress, signal);
          } catch (err) {
            discard();
            throw err;
          } finally {
            signal.removeEventListener('abort', discard);
          }
          if (isCurrent()) void setCachedPositionEval(result, multipv, engineVariant, context);
        }
      }
      if (!isCurrent()) return;
      set({
        status: 'idle',
        currentEval: result,
        liveLines: result.lines,
      });
      if (showArrows) {
        syncArrowsFromLines(result.lines, fen);
      }
    } catch (err) {
      if (!isCurrent()) return;
      set({
        status: 'error',
        error: err instanceof Error ? err.message : 'Stockfish analysis failed',
      });
    } finally {
      engineResourceCoordinator.release('live', coordinatorToken);
      if (currentAbortController === controller) currentAbortController = null;
    }
  },
}));
