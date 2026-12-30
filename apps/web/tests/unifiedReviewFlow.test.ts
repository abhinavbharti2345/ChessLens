import { Chess } from 'chess.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EvalResult } from '@chesslens/shared-types';
import type { EngineAnalysisOptions, IEngineAdapter } from '@chesslens/engine-core';
import type { StoredAnalysisRecord, StoredGameRecord } from '@/database/db';
import { useGameReviewStore } from '@/features/game-review/store/useGameReviewStore';
import { useSettingsStore } from '@/stores/useSettingsStore';

const mocks = vi.hoisted(() => ({
  open: vi.fn(),
  describeNative: vi.fn(),
  make: vi.fn(),
  save: vi.fn(),
  restore: vi.fn(),
  cached: vi.fn(),
  cache: vi.fn(),
}));

vi.mock('@/database/analysisRepository', () => ({
  getGameAnalysis: mocks.restore, saveGameAnalysis: mocks.save,
}));
vi.mock('@/database/puzzleRepository', () => ({ savePuzzlesForGame: vi.fn() }));
vi.mock('@/database/positionCacheRepository', () => ({
  getCachedPositionEval: mocks.cached, setCachedPositionEval: mocks.cache,
}));
vi.mock('@/features/evaluation', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/features/evaluation')>();
  return {
    ...original, openNativeReview: mocks.open,
    describeNativeReview: mocks.describeNative, createEngineAdapter: mocks.make,
    detectEngineCapabilities: () => ({
      activeVariant: 'wasm-st', crossOriginIsolated: false, hardwareConcurrency: 4, deviceMemoryGB: 8,
    }),
  };
});

const game: StoredGameRecord = {
  id: 10, source: 'pgn', pgn: '1. Nc3 a6 2. Nb1 a5 3. Nc3 a4 *',
  initialFen: new Chess().fen(), whiteName: 'White', blackName: 'Black',
  playedAt: 0, importedAt: 0, result: '*', tags: [],
};
const identity = { build: 'native-build', label: 'Stockfish native', network: 'network-checksum', source: 'native' as const };
const budget = { identity, workers: 1, hashMb: 32, threads: 1 };

function evaluation(fen: string, options: EngineAnalysisOptions, source: EvalResult['source']): EvalResult {
  const sign = source === 'native' ? 600 : 20;
  const lines = new Chess(fen).moves({ verbose: true }).slice(0, options.multipv).map((move, idx) => ({
    depth: options.depth, score: { type: 'cp' as const, value: sign }, multipv: idx + 1,
    pvUci: [move.lan], pvSan: [move.san], nodes: 200, nps: 1000,
  }));
  return { fen, normalizedFen: fen, depth: options.depth, lines, timestamp: 0,
    source, bestMoveUci: lines[0]?.pvUci[0] ?? '', bestMoveSan: lines[0]?.pvSan[0] ?? '' };
}

function adapter(source: EvalResult['source'], search: IEngineAdapter['analyzePosition']): IEngineAdapter {
  return { variant: source, init: async () => {}, stop: () => {}, dispose: () => {}, analyzePosition: search };
}

describe('unified review orchestration', () => {
  beforeEach(() => {
    useGameReviewStore.getState().resetReview();
    useSettingsStore.getState().setReviewBackend('native');
    useSettingsStore.getState().setAnalysisMode('fixed');
    vi.resetAllMocks();
    mocks.make.mockImplementation(() => adapter('wasm-st', async (fen, options) => evaluation(fen, options, 'wasm-st')));
    mocks.restore.mockResolvedValue(undefined);
    mocks.cached.mockResolvedValue(null);
    mocks.cache.mockResolvedValue(undefined);
    mocks.save.mockResolvedValue(undefined);
  });

  it('limits the review budget and reports positions, including cache hits without starting workers', async () => {
    useSettingsStore.getState().setReviewBackend('wasm');
    const observe = vi.fn();
    await useGameReviewStore.getState().runFullAnalysis(game, { workerLimit: 1, observe });
    expect(useGameReviewStore.getState().provenance?.workers).toBe(1);
    const events = observe.mock.calls.map(([event]) => event);
    const positions = events.filter((event) => event.type === 'position');
    expect(positions.length).toBeGreaterThan(0);
    expect(positions.every((event) => event.origin === 'searched' && event.slot === 0)).toBe(true);
    expect(events.filter((event) => event.type === 'init')).toHaveLength(1);
    expect(events.at(-1)).toEqual({ type: 'save', plies: 6 });
    mocks.cached.mockImplementation(async (fen, depth, multipv) =>
      evaluation(fen, { depth, multipv }, 'wasm-st'));
    observe.mockClear();
    await useGameReviewStore.getState().runFullAnalysis(game, { workerLimit: 1, observe });
    expect(observe.mock.calls.some(([event]) => event.type === 'search')).toBe(false);
    expect(observe.mock.calls.some(([event]) => event.origin === 'cached')).toBe(true);
  });

  it('restarts with an independent WASM pass after a native result has arrived', async () => {
    let nativeSearches = 0;
    const close = vi.fn();
    mocks.open.mockResolvedValue({
      ...budget, close, create: () => adapter('native', async (fen, options) => {
        if (++nativeSearches > 1) throw new Error('native worker unavailable');
        return evaluation(fen, options, 'native');
      }),
    });
    await useGameReviewStore.getState().runFullAnalysis(game);
    const state = useGameReviewStore.getState();
    expect(nativeSearches).toBe(2);
    expect(close).toHaveBeenCalledOnce();
    expect(state.notice).toMatch(/entire review with WASM/);
    expect(state.analyzedPlies).toHaveLength(6);
    expect(state.analyzedPlies.flatMap((ply) => [ply.evalBefore, ply.evalAfter])
      .every((score) => score.type !== 'cp' || score.value !== 600)).toBe(true);
    expect(mocks.save).toHaveBeenCalledOnce();
    expect(mocks.save.mock.calls[0]![0].provenance.engine.source).toBe('wasm-st');
  });

  it('ignores an in-flight result after cancellation and releases its lease', async () => {
    let finish: (() => void) | undefined;
    const close = vi.fn();
    mocks.open.mockResolvedValue({
      ...budget, close, create: () => adapter('native', (fen, options) =>
        new Promise((resolve) => { finish = () => resolve(evaluation(fen, options, 'native')); })),
    });
    const running = useGameReviewStore.getState().runFullAnalysis(game);
    await vi.waitFor(() => expect(finish).toBeDefined());
    useGameReviewStore.getState().stopFullAnalysis();
    finish?.();
    await running;
    expect(close).toHaveBeenCalledOnce();
    expect(mocks.save).not.toHaveBeenCalled();
    expect(useGameReviewStore.getState().analyzedPlies).toEqual([]);
  });

  it('restores native provenance after memory availability changes and rejects other selections', async () => {
    mocks.open.mockResolvedValue({
      ...budget, close: async () => {}, create: () => adapter('native', async (fen, options) =>
        evaluation(fen, options, 'native')),
    });
    await useGameReviewStore.getState().runFullAnalysis(game);
    const saved = mocks.save.mock.calls[0]![0] as StoredAnalysisRecord;
    mocks.restore.mockResolvedValue(saved);
    mocks.describeNative.mockResolvedValue({ ...budget, workers: 4 });
    await useGameReviewStore.getState().hydrateFromCache(game);
    expect(useGameReviewStore.getState().restored).toBe(true);
    expect(useGameReviewStore.getState().provenance?.workers).toBe(1);
    useSettingsStore.getState().setAnalysisMode('adaptive');
    await useGameReviewStore.getState().hydrateFromCache(game);
    expect(useGameReviewStore.getState().restored).toBe(false);
    useSettingsStore.getState().setAnalysisMode('fixed');
    useSettingsStore.getState().setReviewBackend('wasm');
    await useGameReviewStore.getState().hydrateFromCache(game);
    expect(useGameReviewStore.getState().restored).toBe(false);
  });
});
