import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Dexie from 'dexie';
import { Chess } from 'chess.js';
import {
  analyzePly,
  classifyMove,
  computeMoveAccuracy,
  generateDeterministicHint,
  scoreToSideWinProbability,
} from '@chesslens/analysis-core';
import {
  isAutomaticTerminalDraw,
  isClaimableDraw,
  normalizeFen,
  parsePgnGame,
} from '@chesslens/chess-core';
import {
  type EngineAnalysisOptions,
  type IEngineAdapter,
  engineResourceCoordinator,
  normalizeScoreToWhite,
} from '@chesslens/engine-core';
import { CACHE_VERSIONS } from '@chesslens/shared-config';
import type { EvalResult } from '@chesslens/shared-types';
import { db, type StoredAnalysisRecord, type StoredGameRecord } from '@/database/db';
import {
  getCachedPositionEval,
  positionCacheKey,
  setCachedPositionEval,
} from '@/database/positionCacheRepository';
import {
  StockfishWasmAdapter,
  wasmIdentity,
} from '@/features/evaluation';
import { NativeStockfishAdapter } from '@/features/evaluation/services/NativeStockfishAdapter';
import {
  gameHistory,
  createProvenance,
  reviewInputs,
} from '@/features/game-review/utils/reviewEngine';
import {
  resolveFallbackEvalAfter,
  useGameReviewStore,
} from '@/features/game-review/store/useGameReviewStore';
import * as evaluationFeature from '@/features/evaluation';
import * as analysisRepo from '@/database/analysisRepository';
import * as puzzleRepo from '@/database/puzzleRepository';
import * as positionCacheRepo from '@/database/positionCacheRepository';
import { useSettingsStore } from '@/stores/useSettingsStore';
import fixtures from '../../../tests/fixtures/unified-engine-regression-cases.json';

function makeEval(
  fen: string,
  options: EngineAnalysisOptions,
  source: EvalResult['source'],
  cp = 30
): EvalResult {
  const moves = new Chess(fen).moves({ verbose: true });
  const lines = moves.slice(0, Math.max(1, options.multipv)).map((m, idx) => ({
    multipv: idx + 1,
    depth: options.depth,
    score: { type: 'cp' as const, value: idx === 0 ? cp : cp - 40 },
    pvUci: [m.lan],
    pvSan: [m.san],
    nodes: 500,
    nps: 50_000,
  }));
  return {
    fen,
    normalizedFen: normalizeFen(fen),
    depth: options.depth,
    lines,
    bestMoveUci: lines[0]?.pvUci[0] ?? '',
    bestMoveSan: lines[0]?.pvSan[0] ?? '',
    timestamp: Date.now(),
    source,
  };
}

describe('Unified Engine Integration Verification (Phase 6C)', () => {
  beforeEach(() => {
    useGameReviewStore.getState().resetReview();
    useSettingsStore.getState().setReviewBackend('wasm');
    useSettingsStore.getState().setAnalysisMode('fixed');
    useSettingsStore.getState().setEngineVariant('lite');
    useSettingsStore.getState().setPreset('standard');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    useGameReviewStore.getState().resetReview();
  });

  it('pins distinct build and NNUE checksums for WASM Lite and WASM Full across ST/MT', () => {
    const liteSt = wasmIdentity('wasm-st', 'lite');
    const liteMt = wasmIdentity('wasm-mt', 'lite');
    const fullSt = wasmIdentity('wasm-st', 'full');
    const fullMt = wasmIdentity('wasm-mt', 'full');

    expect(liteSt.network).toContain('nn-61e7af4bb97d.nnue@sha256:');
    expect(fullSt.network).toContain('nn-1a298aa575a0.nnue@sha256:');
    expect(new Set([liteSt.build, liteMt.build, fullSt.build, fullMt.build]).size).toBe(4);
    expect(new Set([liteSt.network, liteMt.network, fullSt.network, fullMt.network]).size).toBe(4);
  });

  it('isolates position cache entries across halfmove clocks, histories, sources, depth, and MultiPV', async () => {
    const memoryCache = new Map<string, { cacheKey: string; normalizedFen: string; depth: number; lastAccessedAt: number; payloadJson: string }>();
    vi.spyOn(db.positionCache, 'put').mockImplementation((rec) => {
      memoryCache.set(rec.cacheKey, rec);
      return Dexie.Promise.resolve(rec.cacheKey);
    });
    vi.spyOn(db.positionCache, 'get').mockImplementation((key) =>
      Dexie.Promise.resolve(typeof key === 'string' ? memoryCache.get(key) : undefined)
    );
    vi.spyOn(db.positionCache, 'update').mockImplementation(() => Dexie.Promise.resolve(1));
    vi.spyOn(db.positionCache, 'count').mockImplementation(() => Dexie.Promise.resolve(memoryCache.size));

    const fen2 = fixtures.halfmoveClockCases.fenHalfmove2;
    const fen100 = fixtures.halfmoveClockCases.fenHalfmove100;
    const fen150 = fixtures.halfmoveClockCases.fenHalfmove150;

    const liteCtx = {
      source: 'wasm-st' as const,
      signature: 'lite-d12',
      history: { initialFen: fen2, moves: [] },
    };
    const fullCtx = { ...liteCtx, signature: 'full-d12' };
    const nativeCtx = { ...liteCtx, source: 'native' as const, signature: 'native-d12' };

    expect(positionCacheKey(fen2, 2, 'lite', liteCtx)).not.toBe(positionCacheKey(fen100, 2, 'lite', liteCtx));
    expect(positionCacheKey(fen100, 2, 'lite', liteCtx)).not.toBe(positionCacheKey(fen150, 2, 'lite', liteCtx));

    const storedLite = makeEval(fen2, { depth: 12, multipv: 2 }, 'wasm-st', 500);
    await setCachedPositionEval(storedLite, 2, 'lite', liteCtx);

    // Same depth/multipv/source hits
    expect(await getCachedPositionEval(fen2, 12, 2, 'lite', liteCtx)).not.toBeNull();
    // Higher depth requested -> cache miss
    expect(await getCachedPositionEval(fen2, 18, 2, 'lite', liteCtx)).toBeNull();
    // Different halfmove clock -> cache miss
    expect(await getCachedPositionEval(fen100, 12, 2, 'lite', liteCtx)).toBeNull();
    // Different engine variant/network or native source -> cache miss
    expect(await getCachedPositionEval(fen2, 12, 2, 'full', fullCtx)).toBeNull();
    expect(await getCachedPositionEval(fen2, 12, 2, 'lite', nativeCtx)).toBeNull();
    // MultiPV gate rejects mpv 3 when only 2 lines were stored
    expect(await getCachedPositionEval(fen2, 12, 3, 'lite', liteCtx)).toBeNull();
    // Different repetition history -> cache miss
    expect(
      await getCachedPositionEval(fen2, 12, 2, 'lite', {
        ...liteCtx,
        history: { initialFen: new Chess().fen(), moves: ['g1f3', 'g8f6', 'f3g1', 'f6g8'] },
      })
    ).toBeNull();
  });

  it('transmits actual UCI position history commands in StockfishWasmAdapter and NativeStockfishAdapter', async () => {
    const sentWasmCommands: string[] = [];
    const targetPgn = parsePgnGame(fixtures.threefoldRepetitionPgn);
    const history = {
      initialFen: targetPgn.initialFen,
      moves: targetPgn.moves.map((m) => m.uci),
    };
    const finalFen = targetPgn.moves.at(-1)!.fenAfter;

    class HistoryRecordingWorker {
      private listeners = new Set<(ev: MessageEvent<string>) => void>();
      addEventListener(type: string, fn: EventListenerOrEventListenerObject) {
        if (type === 'message' && typeof fn === 'function') this.listeners.add(fn as (ev: MessageEvent<string>) => void);
      }
      removeEventListener(type: string, fn: EventListenerOrEventListenerObject) {
        if (type === 'message' && typeof fn === 'function') this.listeners.delete(fn as (ev: MessageEvent<string>) => void);
      }
      postMessage(cmd: string) {
        sentWasmCommands.push(cmd);
        if (cmd === 'uci') queueMicrotask(() => this.emit('uciok'));
        else if (cmd === 'isready') queueMicrotask(() => this.emit('readyok'));
        else if (cmd.startsWith('go ')) {
          queueMicrotask(() => {
            this.emit('info depth 12 multipv 1 score cp 0 pv e2e4');
            this.emit('bestmove e2e4');
          });
        }
      }
      terminate() {}
      private emit(data: string) {
        for (const fn of this.listeners) fn({ data } as MessageEvent<string>);
      }
    }

    vi.stubGlobal('Worker', HistoryRecordingWorker);
    const wasmAdapter = new StockfishWasmAdapter('wasm-st', 'lite');
    await wasmAdapter.init();
    await wasmAdapter.analyzePosition(finalFen, { depth: 12, multipv: 1, history });
    expect(sentWasmCommands).toContain(
      `position fen ${history.initialFen} moves ${history.moves.join(' ')}`
    );
    wasmAdapter.dispose();

    const nativeBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url, init) => {
        if (init?.body) nativeBodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        const payload = JSON.stringify({
          fen: finalFen,
          depth: 12,
          lines: [{ multipv: 1, depth: 12, score: { type: 'cp', value: 0 }, pvUci: ['e2e4'], nodes: 100, nps: 1000 }],
          bestMoveUci: 'e2e4',
          source: 'native',
        });
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(`event: result\ndata: ${payload}\n\n`));
            controller.close();
          },
        });
        return new Response(stream, { status: 200 });
      })
    );

    const nativeAdapter = new NativeStockfishAdapter(undefined, { id: 'lease-1', slot: 0 });
    await nativeAdapter.init();
    await nativeAdapter.analyzePosition(finalFen, { depth: 12, multipv: 1, history });
    expect(nativeBodies[0]?.initial_fen).toBe(history.initialFen);
    expect(nativeBodies[0]?.moves).toEqual(history.moves);
  });

  it('distinguishes claimable 50-move/3-fold draws from automatic terminal draws across review and hints', () => {
    expect(isClaimableDraw(fixtures.halfmoveClockCases.fenHalfmove100)).toBe(true);
    expect(isAutomaticTerminalDraw(fixtures.halfmoveClockCases.fenHalfmove100)).toBe(false);
    expect(isClaimableDraw(fixtures.halfmoveClockCases.fenHalfmove150)).toBe(false);
    expect(isAutomaticTerminalDraw(fixtures.halfmoveClockCases.fenHalfmove150)).toBe(true);

    // Hint mode must still yield playable hints on claimable 50-move (halfmove 100) while halting on 75-move (150)
    const hint50 = generateDeterministicHint({
      fen: fixtures.halfmoveClockCases.fenHalfmove100,
      evalResult: {
        ...makeEval(fixtures.halfmoveClockCases.fenHalfmove100, { depth: 12, multipv: 1 }, 'wasm-st', 9900),
        bestMoveUci: 'a2a8',
        bestMoveSan: 'Ra8+',
        lines: [{ multipv: 1, depth: 12, score: { type: 'cp', value: 9900 }, pvUci: ['a2a8'], pvSan: ['Ra8+'], nodes: 500, nps: 50_000 }],
      },
    });
    expect(hint50.isTerminal).toBe(false);
    expect(hint50.reveal?.bestMoveSan).toBe('Ra8+');

    const hint75 = generateDeterministicHint({
      fen: fixtures.halfmoveClockCases.fenHalfmove150,
      evalResult: null,
    });
    expect(hint75.isTerminal).toBe(true);
    expect(hint75.terminalReason).toBe('draw');

    // Ongoing 3-fold repetition that continues to 1-0 is claimable (NOT automatic) at ply 8,
    // whereas fivefold repetition or a final 1/2-1/2 ply IS treated as draw-after
    const makeRecord = (pgn: string, result: StoredGameRecord['result']): StoredGameRecord => ({
      id: 1,
      source: 'pgn',
      pgn,
      initialFen: new Chess().fen(),
      whiteName: 'W',
      blackName: 'B',
      result,
      playedAt: 0,
      importedAt: 0,
      tags: [],
    });

    const continued = makeRecord(fixtures.continuedAfterThreefoldPgn, '1-0');
    const continuedHistory = gameHistory(reviewInputs(continued));
    const repPly8Fen = parsePgnGame(fixtures.continuedAfterThreefoldPgn).moves[7]!.fenAfter;
    expect(continuedHistory.isAutomaticDrawAfter(repPly8Fen)).toBe(false);
    expect(continuedHistory.isClaimableDrawAfter(repPly8Fen)).toBe(true);
    expect(continuedHistory.isDrawAfter(repPly8Fen)).toBe(false);
    expect(isClaimableDraw(repPly8Fen)).toBe(false);
    expect(continuedHistory.at(8).moves).toHaveLength(8);
    const replay = new Chess(continuedHistory.at(8).initialFen);
    for (const uci of continuedHistory.at(8).moves) {
      replay.move({ from: uci.slice(0, 2), to: uci.slice(2, 4) });
    }
    expect(replay.fen()).toBe(repPly8Fen);
    expect(replay.isThreefoldRepetition()).toBe(true);

    const fivefold = makeRecord(fixtures.fivefoldRepetitionPgn, '1/2-1/2');
    const fivefoldHistory = gameHistory(reviewInputs(fivefold));
    const fivefoldFen = parsePgnGame(fixtures.fivefoldRepetitionPgn).moves.at(-1)!.fenAfter;
    expect(fivefoldHistory.isAutomaticDrawAfter(fivefoldFen)).toBe(true);
    expect(isAutomaticTerminalDraw(fivefoldFen)).toBe(false);
    expect(fivefoldHistory.isDrawAfter(fivefoldFen)).toBe(true);

    // resolveFallbackEvalAfter preserves evalBefore on claimable 50-move, zeros on K+B vs K / 75-move
    const before: EvalResult = makeEval(fixtures.halfmoveClockCases.fenHalfmove2, { depth: 18, multipv: 1 }, 'wasm-st', -650);
    const neutral = (fen: string): EvalResult => ({
      ...before,
      fen,
      lines: [{ ...before.lines[0]!, score: { type: 'cp', value: 0 } }],
    });
    expect(
      resolveFallbackEvalAfter({
        evalsByPly: new Map(),
        ply: 99,
        san: 'Re2',
        fenAfter: fixtures.halfmoveClockCases.fenHalfmove100,
        legalMoveCount: 1,
        evalBefore: before,
        neutralEval: neutral,
      }).lines[0]?.score
    ).toEqual({ type: 'cp', value: -650 });
    expect(
      resolveFallbackEvalAfter({
        evalsByPly: new Map(),
        ply: 100,
        san: 'Kxe2',
        fenAfter: fixtures.terminalCases.insufficientKBvK,
        legalMoveCount: 1,
        evalBefore: before,
        neutralEval: neutral,
      }).lines[0]?.score
    ).toEqual({ type: 'cp', value: 0 });
  });

  it('aborts adaptive Pass 2 cleanly on cancellation and restarts native-to-WASM fallback cleanly from Pass 1', async () => {
    const blunderGame: StoredGameRecord = {
      id: 77,
      source: 'pgn',
      pgn: '1. e4 e5 2. Nf3 Nc6 3. Bc4 Nd4 4. Nxe5 Qg5 5. Nxf7 Qxg2 *',
      initialFen: new Chess().fen(),
      whiteName: 'White',
      blackName: 'Black',
      result: '*',
      playedAt: 0,
      importedAt: 0,
      tags: [],
    };
    const identity = {
      build: 'sha256:native-bin',
      label: 'Stockfish 19 Native',
      network: 'nn-1a298aa575a0.nnue@sha256:net',
      source: 'native' as const,
    };

    const parsedBlunder = parsePgnGame(blunderGame.pgn);
    const fenAfterWhiteBlunder = parsedBlunder.moves[6]!.fenAfter; // 4. Nxe5
    const fenBeforeWhiteBlunder = parsedBlunder.moves[6]!.fenBefore;

    const saveSpy = vi.spyOn(analysisRepo, 'saveGameAnalysis').mockResolvedValue();
    vi.spyOn(analysisRepo, 'getGameAnalysis').mockResolvedValue(undefined);
    vi.spyOn(puzzleRepo, 'savePuzzlesForGame').mockResolvedValue(0);
    vi.spyOn(positionCacheRepo, 'getCachedPositionEval').mockResolvedValue(null);
    vi.spyOn(positionCacheRepo, 'setCachedPositionEval').mockResolvedValue();

    // Case 1: Cancel explicitly during Pass 2 (depth 18 after Pass 1 depth 12 finishes)
    useSettingsStore.getState().setReviewBackend('native');
    useSettingsStore.getState().setAnalysisMode('adaptive');

    const closePool = vi.fn().mockResolvedValue(undefined);
    const nativeCalls: number[] = [];
    vi.spyOn(evaluationFeature, 'openNativeReview').mockResolvedValue({
      identity,
      workers: 1,
      hashMb: 32,
      threads: 1,
      close: closePool,
      create: (): IEngineAdapter => ({
        variant: 'native',
        init: async () => {},
        stop: () => {},
        dispose: () => {},
        analyzePosition: async (fen, options, _onProgress, signal) => {
          nativeCalls.push(options.depth);
          if (options.depth >= 18) {
            return new Promise((_resolve, reject) => {
              const onAbort = () => reject(new DOMException('Cancelled during Pass 2', 'AbortError'));
              if (signal?.aborted) onAbort();
              else signal?.addEventListener('abort', onAbort, { once: true });
              queueMicrotask(() => useGameReviewStore.getState().stopFullAnalysis());
            });
          }
          // Pass 1 returns +400 before 4. Nxe5 and -600 after 4. Nxe5 to trigger Pass 2 escalation
          const cp = fen === fenBeforeWhiteBlunder ? 400 : fen === fenAfterWhiteBlunder ? -600 : 25;
          return makeEval(fen, options, 'native', cp);
        },
      }),
    });

    await useGameReviewStore.getState().runFullAnalysis(blunderGame);
    expect(nativeCalls.some((d) => d === 12)).toBe(true);
    expect(nativeCalls.some((d) => d >= 18)).toBe(true);
    expect(closePool).toHaveBeenCalledTimes(1);
    expect(useGameReviewStore.getState().isAnalyzing).toBe(false);
    expect(saveSpy).not.toHaveBeenCalled();

    // Case 2: Fail native mid-Pass 2 -> restart ENTIRE review on WASM (never mix native Pass 1 + WASM Pass 2)
    vi.clearAllMocks();
    const secondSaveSpy = vi.spyOn(analysisRepo, 'saveGameAnalysis').mockResolvedValue();
    vi.spyOn(puzzleRepo, 'savePuzzlesForGame').mockResolvedValue(0);
    vi.spyOn(positionCacheRepo, 'getCachedPositionEval').mockResolvedValue(null);
    vi.spyOn(positionCacheRepo, 'setCachedPositionEval').mockResolvedValue();

    vi.spyOn(evaluationFeature, 'openNativeReview').mockResolvedValue({
      identity,
      workers: 1,
      hashMb: 32,
      threads: 1,
      close: vi.fn().mockResolvedValue(undefined),
      create: (): IEngineAdapter => ({
        variant: 'native',
        init: async () => {},
        stop: () => {},
        dispose: () => {},
        analyzePosition: async (fen, options) => {
          if (options.depth >= 18) throw new Error('native Pass 2 crashed');
          const cp = fen === fenBeforeWhiteBlunder ? 400 : fen === fenAfterWhiteBlunder ? -600 : 25;
          return makeEval(fen, options, 'native', cp);
        },
      }),
    });
    vi.spyOn(evaluationFeature, 'createEngineAdapter').mockImplementation(() => ({
      variant: 'wasm-st',
      init: async () => {},
      stop: () => {},
      dispose: () => {},
      analyzePosition: async (fen, options) => makeEval(fen, options, 'wasm-st', -20),
    }));

    await useGameReviewStore.getState().runFullAnalysis(blunderGame);
    const state = useGameReviewStore.getState();
    expect(state.notice).toContain('Restarted the entire review with WASM.');
    expect(state.provenance?.engine.source).not.toBe('native');
    const evaluatedAfterRestart = state.analyzedPlies.filter((p) => p.classification !== 'book');
    expect(evaluatedAfterRestart.length).toBeGreaterThan(0);
    expect(
      evaluatedAfterRestart.every((p) => p.evalAfter.type === 'cp' && p.evalAfter.value === -20)
    ).toBe(true);
    expect(secondSaveSpy).toHaveBeenCalledTimes(1);
  });

  it('rejects outdated review provenance and enforces shared resource preemption', async () => {
    const legacyRecord: StoredAnalysisRecord = {
      gameId: 88,
      analyzedAt: 1000,
      classificationVersion: CACHE_VERSIONS.ANALYSIS_CLASSIFICATION_VERSION,
      analysisMode: 'fixed',
      engineVariant: 'lite',
      preset: 'standard',
      depth: 18,
      multipv: 2,
      whiteAccuracy: 90,
      blackAccuracy: 90,
      whiteEPR: 1800,
      blackEPR: 1800,
      provenance: {
        engine: { source: 'wasm-st', build: 'old-build', network: 'old-net', label: 'Old' },
        requestedMode: 'fixed',
        mode: 'fixed',
        depth: 18,
        multipv: 2,
        pass1Depth: 18,
        pass1Multipv: 2,
        requestedWorkers: 1,
        workers: 1,
        threads: 1,
        hashMb: 32,
        positionAndSettings: '[]',
      },
      plies: [],
    };
    const testGame: StoredGameRecord = {
      id: 88,
      source: 'pgn',
      pgn: '1. e4 e5 *',
      initialFen: new Chess().fen(),
      whiteName: 'W',
      blackName: 'B',
      result: '*',
      playedAt: 0,
      importedAt: 0,
      tags: [],
    };
    vi.spyOn(db.analyses, 'get').mockResolvedValueOnce(legacyRecord);
    await useGameReviewStore.getState().hydrateFromCache(testGame);
    expect(useGameReviewStore.getState().restored).toBe(false);
    expect(useGameReviewStore.getState().notice).toContain('different engine or search configuration');

    const input = reviewInputs(testGame);
    const compatible = {
      ...legacyRecord,
      provenance: createProvenance(testGame, input, input.wasmIdentity, input.plan.workerCount),
    };
    vi.spyOn(db.analyses, 'get').mockResolvedValueOnce(compatible);
    await useGameReviewStore.getState().hydrateFromCache(testGame);
    const restored = useGameReviewStore.getState();
    expect(restored.restored).toBe(true);
    expect(restored.analyzedPlies).toEqual(compatible.plies);
    expect(restored.whiteAccuracy).toBe(90);
    expect(restored.blackAccuracy).toBe(90);
    expect(restored).not.toHaveProperty('whiteEPR');
    expect(restored).not.toHaveProperty('blackEPR');

    // Coordinator preempts lower-priority live search when review acquires budget
    const cancelLive = vi.fn();
    const liveToken = engineResourceCoordinator.acquire(
      'live',
      {
        mode: 'balanced',
        taskType: 'live',
        workerCount: 1,
        threadsPerWorker: 1,
        totalThreads: 1,
        hashMbPerWorker: 32,
        totalEstimatedMemoryMb: 128,
        scheduling: 'single',
      },
      cancelLive
    );
    const reviewToken = engineResourceCoordinator.acquire(
      'review',
      {
        mode: 'balanced',
        taskType: 'review',
        workerCount: 4,
        threadsPerWorker: 1,
        totalThreads: 4,
        hashMbPerWorker: 32,
        totalEstimatedMemoryMb: 512,
        scheduling: 'forward-chunks',
      },
      () => {}
    );
    expect(cancelLive).toHaveBeenCalledTimes(1);
    engineResourceCoordinator.release('live', liveToken);
    engineResourceCoordinator.release('review', reviewToken);
  });

  it('preserves White/Black evaluation perspective symmetry across engine outputs and analyzePly', () => {
    expect(normalizeScoreToWhite({ type: 'cp', value: 140 }, 'w')).toEqual({ type: 'cp', value: 140 });
    expect(normalizeScoreToWhite({ type: 'cp', value: 140 }, 'b')).toEqual({ type: 'cp', value: -140 });

    const wWinBefore = scoreToSideWinProbability({ type: 'cp', value: 150 }, 'w');
    const bWinBefore = scoreToSideWinProbability({ type: 'cp', value: -150 }, 'b');
    const wWinAfter = scoreToSideWinProbability({ type: 'cp', value: 0 }, 'w');
    const bWinAfter = scoreToSideWinProbability({ type: 'cp', value: 0 }, 'b');

    const wLoss = wWinBefore - wWinAfter;
    const bLoss = bWinBefore - bWinAfter;
    expect(wLoss).toBeCloseTo(bLoss, 6);
    expect(computeMoveAccuracy(wLoss)).toBeCloseTo(computeMoveAccuracy(bLoss), 6);

    expect(
      classifyMove({
        side: 'w',
        isBook: false,
        legalMoveCount: 25,
        isBestMove: false,
        winProbLoss: wLoss,
        centipawnLoss: 150,
        winProbBefore: wWinBefore,
        winProbAfter: wWinAfter,
      })
    ).toBe(
      classifyMove({
        side: 'b',
        isBook: false,
        legalMoveCount: 25,
        isBestMove: false,
        winProbLoss: bLoss,
        centipawnLoss: 150,
        winProbBefore: bWinBefore,
        winProbAfter: bWinAfter,
      })
    );

    const parsed = parsePgnGame(fixtures.symmetryPair.whitePgn);
    const neutral = (fen: string): EvalResult => ({
      fen,
      normalizedFen: normalizeFen(fen),
      depth: 18,
      lines: [{ multipv: 1, depth: 18, score: { type: 'cp', value: 0 }, pvUci: [], pvSan: [], nodes: 10, nps: 100 }],
      bestMoveUci: '',
      bestMoveSan: '',
      timestamp: 0,
      source: 'wasm-st',
    });
    const wPly = analyzePly({
      move: parsed.moves[0]!,
      evalBefore: neutral(parsed.moves[0]!.fenBefore),
      evalAfter: neutral(parsed.moves[0]!.fenAfter),
      isBook: false,
      legalMoveCount: 20,
    });
    const bPly = analyzePly({
      move: parsed.moves[1]!,
      evalBefore: neutral(parsed.moves[1]!.fenBefore),
      evalAfter: neutral(parsed.moves[1]!.fenAfter),
      isBook: false,
      legalMoveCount: 20,
    });
    expect(wPly.accuracy).toBe(bPly.accuracy);
  });
});
