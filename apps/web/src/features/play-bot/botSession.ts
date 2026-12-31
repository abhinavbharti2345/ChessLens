import { computeEngineResourcePlan, engineResourceCoordinator, type EngineBackend,
  type EngineAnalysisOptions, type IEngineAdapter } from '@chesslens/engine-core';
import type { EvalResult } from '@chesslens/shared-types';
import { isLegalMove } from '@chesslens/chess-core';
import { createEngineAdapter, detectEngineCapabilities, openNativeBot, type NativeSearchStart } from '@/features/evaluation';
import { useSettingsStore } from '@/stores/useSettingsStore';

export type BotEvent =
  | { type: 'native'; start: NativeSearchStart }
  | { type: 'fallback'; reason: string }
  | { type: 'search'; fen: string; options: EngineAnalysisOptions; backend: EngineBackend }
  | { type: 'move'; fen: string; uci: string; result: EvalResult; searchMs: number; delayMs: number;
      targetMs: number; elapsedMs: number; remainingMs: number | null; beforeMs: number | null };

type Observer = (event: BotEvent) => void;

// A cancelled POST can still be cleaning up its lease when the next match starts.
let pendingNativeRelease: Promise<void> | undefined;

function queueNativeLease(operation: () => Promise<void>) {
  const result = (pendingNativeRelease ?? Promise.resolve()).then(operation);
  // The caller handles its own error. Only settlement gates the next operation.
  const settled = result.then(() => undefined, () => undefined).finally(() => {
    if (pendingNativeRelease === settled) pendingNativeRelease = undefined;
  });
  pendingNativeRelease = settled;
  return result;
}

// A fresh session owns the adapter and coordinator token for the entire match.
export function createBotSession(backend: EngineBackend, onYield: () => void, observe?: Observer, fixedBudget = false) {
  const caps = detectEngineCapabilities();
  const plan = computeEngineResourcePlan({
    mode: useSettingsStore.getState().powerMode, taskType: 'play-bot',
    hardwareConcurrency: caps.hardwareConcurrency, deviceMemoryGB: caps.deviceMemoryGB,
    crossOriginIsolated: caps.crossOriginIsolated, engineVariant: 'lite',
  });
  if (backend === 'native' || fixedBudget) {
    plan.threadsPerWorker = plan.totalThreads = 1;
    plan.hashMbPerWorker = 32;
    plan.totalEstimatedMemoryMb = backend === 'native' ? 384 : 44;
  }
  const token = engineResourceCoordinator.acquire('play-bot', plan, onYield);
  let adapter: IEngineAdapter | undefined;
  let native: Awaited<ReturnType<typeof openNativeBot>> | undefined;
  let disposed = false;
  let current = backend;

  function cancelSearch() {
    if (native) {
      const lease = native;
      void queueNativeLease(() => lease.close()).catch(error => {
        console.warn('Native bot release failed.', error);
      });
    }
    native = undefined;
    adapter?.dispose();
    adapter = undefined;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    engineResourceCoordinator.release('play-bot', token);
    cancelSearch();
  }

  async function search(fen: string, options: EngineAnalysisOptions, signal: AbortSignal) {
    signal.throwIfAborted();
    if (disposed) throw new DOMException('Bot session ended', 'AbortError');
    const budget = { ...options, threads: plan.threadsPerWorker, hashMb: plan.hashMbPerWorker };
    const run = async (worker: IEngineAdapter) => {
      signal.throwIfAborted();
      observe?.({ type: 'search', fen, options: budget, backend: current });
      const result = await worker.analyzePosition(fen, budget, undefined, signal);
      if (result.fen !== fen || !result.bestMoveUci || !result.lines.length || !isLegalMove(fen, result.bestMoveUci)) {
        throw new Error('Stockfish returned an incomplete bot position.');
      }
      return result;
    };
    if (current === 'native') {
      try {
        if (!native) {
          await queueNativeLease(async () => {
            signal.throwIfAborted();
            if (disposed) throw new DOMException('Bot session ended', 'AbortError');
            const lease = await openNativeBot(signal, start => observe?.({ type: 'native', start }));
            if (disposed || signal.aborted) {
              await lease.close();
              throw new DOMException('Bot session ended', 'AbortError');
            }
            native = lease;
          });
        }
        signal.throwIfAborted();
        if (!native || disposed) throw new DOMException('Bot session ended', 'AbortError');
        return await run(native.adapter);
      } catch (error) {
        signal.throwIfAborted();
        if (disposed) throw error;
        cancelSearch();
        current = 'wasm';
        observe?.({ type: 'fallback', reason: error instanceof Error ? error.message : String(error) });
      }
    }
    if (!adapter) {
      adapter = createEngineAdapter({ backend: 'wasm', variant: 'lite',
        source: caps.activeVariant === 'wasm-mt' ? 'wasm-mt' : 'wasm-st' });
      await adapter.init();
    }
    return run(adapter);
  }
  return { search, dispose, observe, cancelSearch };
}
