import { afterEach, describe, expect, it, vi } from 'vitest';
import { STANDARD_START_FEN } from '@chesslens/chess-core';
import { computeEngineResourcePlan, engineResourceCoordinator } from '@chesslens/engine-core';
import type { EvalResult } from '@chesslens/shared-types';
import { saveGame } from '@/database/gameRepository';
import * as evaluation from '@/features/evaluation';
import { useBoardStore } from '@/features/chessboard';
import { StockfishWasmAdapter } from '@/features/evaluation';
import { formatClockMs } from '../constants';
import { usePlayBotStore } from '../store/usePlayBotStore';

vi.mock('@/database/gameRepository', () => ({
  saveGame: vi.fn().mockResolvedValue(1),
}));

describe('usePlayBotStore board sync', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    usePlayBotStore.getState().resetToSetup();
    usePlayBotStore.getState().setBackend('wasm');
  });

  function mockBot(uci = 'e2e4') {
    vi.spyOn(StockfishWasmAdapter.prototype, 'init').mockResolvedValue(undefined);
    return vi.spyOn(StockfishWasmAdapter.prototype, 'analyzePosition').mockImplementation(async fen => ({
      fen, normalizedFen: fen, source: 'wasm-st', depth: 1, bestMoveUci: uci, bestMoveSan: '', timestamp: 0,
      lines: [{ multipv: 1, depth: 1, nodes: 1, nps: 1, score: { type: 'cp', value: 0 }, pvUci: [uci], pvSan: [] }],
    }));
  }

  it('charges the search and the residual delay exactly once, including intervening UI ticks', async () => {
    vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] });
    const reply = mockBot();
    const fast = reply.getMockImplementation()!;
    reply.mockImplementation(async (...args) => {
      await new Promise(resolve => setTimeout(resolve, 120));
      return fast(...args);
    });
    const observe = vi.fn();
    const state = usePlayBotStore.getState();
    state.startMatch('b', 1400, 'blitz_3_2', { seed: 7, observe });
    await vi.advanceTimersByTimeAsync(70);
    state.tickClock();
    await vi.advanceTimersByTimeAsync(3000);
    const move = observe.mock.calls.find(([event]) => event.type === 'move')![0];
    expect(move.searchMs).toBe(120);
    expect(move.delayMs).toBeGreaterThan(0);
    expect(move.elapsedMs).toBe(move.targetMs);
    expect(usePlayBotStore.getState().whiteTimeMs).toBe(182000 - move.elapsedMs);
    expect(usePlayBotStore.getState().activeClockSide).toBe('b');
    expect(useBoardStore.getState().mainlineMoves).toHaveLength(1);
  });

  it('rejects a late engine result even when the UI never ticks', async () => {
    vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] });
    const reply = mockBot();
    const fast = reply.getMockImplementation()!;
    reply.mockImplementation(async (...args) => {
      await new Promise(resolve => setTimeout(resolve, 60001));
      return fast(...args);
    });
    usePlayBotStore.getState().startMatch('b', 1400, 'bullet_1_0', { thinkingSpeed: 'instant' });
    await vi.advanceTimersByTimeAsync(60001);
    expect(usePlayBotStore.getState()).toMatchObject({ status: 'finished', whiteTimeMs: 0, result: '0-1' });
    expect(useBoardStore.getState().mainlineMoves).toHaveLength(0);
    expect(engineResourceCoordinator.getActiveTasks()).not.toContain('play-bot');
  });

  it('discards a stale result after restart and ignores a late save after rematch', async () => {
    let resolve!: (value: EvalResult) => void;
    const reply = mockBot();
    const fast = reply.getMockImplementation()!;
    reply.mockImplementationOnce(() => new Promise(r => { resolve = r; }));
    const state = usePlayBotStore.getState();
    state.startMatch('b', 1400, 'untimed', { thinkingSpeed: 'instant' });
    await vi.waitFor(() => expect(reply).toHaveBeenCalledOnce());
    state.startMatch('w', 1400);
    resolve(await fast(...reply.mock.calls[0]!));
    await Promise.resolve();
    expect(useBoardStore.getState().mainlineMoves).toHaveLength(0);
    let saved!: (id: number) => void;
    vi.mocked(saveGame).mockImplementationOnce(() => new Promise(r => { saved = r; }));
    state.resign();
    state.startMatch('w', 1400);
    saved(100);
    await Promise.resolve();
    expect(usePlayBotStore.getState().savedGameId).toBeNull();
  });

  it('falls back once, preserves the full move history and releases the match on review preemption', async () => {
    const native = vi.spyOn(evaluation, 'openNativeBot').mockRejectedValue(new Error('worker unavailable'));
    const reply = mockBot('e7e5');
    const state = usePlayBotStore.getState();
    state.setBackend('native');
    state.startMatch('w', 800, 'blitz_3_2', { thinkingSpeed: 'instant' });
    expect(state.handlePlayerMove('e2', 'e4')).toBe(true);
    await vi.waitFor(() => expect(useBoardStore.getState().mainlineMoves).toHaveLength(2));
    expect(usePlayBotStore.getState().activeBackend).toBe('wasm');
    expect(reply.mock.calls[0]![1]).toMatchObject({
      threads: 1, hashMb: 32, multipv: 6, skillLevel: 0, history: { initialFen: STANDARD_START_FEN, moves: ['e2e4'] },
    });
    const second = mockBot('b8c6');
    state.handlePlayerMove('g1', 'f3');
    await vi.waitFor(() => expect(useBoardStore.getState().mainlineMoves).toHaveLength(4));
    expect(native).toHaveBeenCalledOnce();
    expect(second.mock.calls.at(-1)![1].history?.moves).toEqual(['e2e4', 'e7e5', 'g1f3']);
    const token = engineResourceCoordinator.acquire('review', computeEngineResourcePlan({
      mode: 'balanced', taskType: 'review', hardwareConcurrency: 4, deviceMemoryGB: 8,
      crossOriginIsolated: true, engineVariant: 'lite',
    }));
    try {
      expect(usePlayBotStore.getState().status).toBe('setup');
      expect(engineResourceCoordinator.getActiveTasks()).toEqual(['review']);
    } finally {
      engineResourceCoordinator.release('review', token);
    }
  });

  it('finishes on mate without making another engine request', async () => {
    const reply = mockBot('e7e5');
    const state = usePlayBotStore.getState();
    state.startMatch('w', 1400, 'untimed', { thinkingSpeed: 'instant' });
    for (const [from, to, uci] of [['e2', 'e4', 'e7e5'], ['d1', 'h5', 'b8c6'], ['f1', 'c4', 'g8f6']] as const) {
      const respond = reply.getMockImplementation()!;
      reply.mockImplementationOnce(async (...args) => {
        const result = await respond(...args);
        return { ...result, bestMoveUci: uci, lines: [{ ...result.lines[0]!, pvUci: [uci] }] };
      });
      expect(state.handlePlayerMove(from, to)).toBe(true);
      await vi.waitFor(() => expect(usePlayBotStore.getState().isBotThinking).toBe(false));
    }
    expect(state.handlePlayerMove('h5', 'f7')).toBe(true);
    expect(usePlayBotStore.getState()).toMatchObject({ status: 'finished', result: '1-0', resultReason: 'Checkmate' });
    expect(reply).toHaveBeenCalledTimes(3);
    expect(engineResourceCoordinator.getActiveTasks()).not.toContain('play-bot');
  });

  it('advances board currentPly and updates FEN when bot plays as White', async () => {
    vi.spyOn(StockfishWasmAdapter.prototype, 'init').mockResolvedValue(undefined);
    vi.spyOn(StockfishWasmAdapter.prototype, 'analyzePosition').mockResolvedValue({
      fen: STANDARD_START_FEN,
      normalizedFen: STANDARD_START_FEN,
      depth: 8,
      bestMoveUci: 'e2e3',
      bestMoveSan: 'e3',
      timestamp: 0,
      source: 'wasm-st',
      lines: [
        {
          multipv: 1,
          depth: 8,
          nodes: 100,
          nps: 1000,
          score: { type: 'cp', value: 10 },
          pvUci: ['e2e3'],
          pvSan: ['e3'],
        },
      ],
    });

    usePlayBotStore.getState().startMatch('b', 800);

    // Wait for async triggerBotMove
    await vi.waitFor(
      () => {
        expect(usePlayBotStore.getState().isBotThinking).toBe(false);
        expect(useBoardStore.getState().mainlineMoves).toHaveLength(1);
      },
      { timeout: 2500 }
    );

    const board = useBoardStore.getState();
    expect(board.currentPly).toBe(1);
    expect(board.getCurrentFen()).not.toBe(STANDARD_START_FEN);
    expect(board.getLastMoveSquares()).toEqual({ from: 'e2', to: 'e3' });
  });

  it('tracks timed clocks, increment, and timeout loss', () => {
    expect(formatClockMs(180_000)).toBe('3:00');
    expect(formatClockMs(19_400)).toBe('0:19.4');

    usePlayBotStore.getState().startMatch('w', 800, 'blitz_3_2');
    expect(usePlayBotStore.getState().whiteTimeMs).toBe(180_000);
    expect(usePlayBotStore.getState().blackTimeMs).toBe(180_000);
    expect(usePlayBotStore.getState().activeClockSide).toBe('w');

    // Tick 5 seconds off White's clock
    usePlayBotStore.getState().tickClock(5_000);
    expect(usePlayBotStore.getState().whiteTimeMs).toBe(175_000);

    // Tick remaining time -> White flags
    usePlayBotStore.getState().tickClock(180_000);
    expect(usePlayBotStore.getState().status).toBe('finished');
    expect(usePlayBotStore.getState().result).toBe('0-1');
    expect(usePlayBotStore.getState().resultReason).toBe('White ran out of time');
    expect(usePlayBotStore.getState().whiteTimeMs).toBe(0);
  });

  it('cancels pending bot search and artificial delay on quit, resign, and takeback', async () => {
    vi.spyOn(StockfishWasmAdapter.prototype, 'init').mockResolvedValue(undefined);
    const analyzeSpy = vi
      .spyOn(StockfishWasmAdapter.prototype, 'analyzePosition')
      .mockResolvedValue({
        fen: STANDARD_START_FEN,
        normalizedFen: STANDARD_START_FEN,
        depth: 10,
        bestMoveUci: 'e2e4',
        bestMoveSan: 'e4',
        timestamp: 0,
        source: 'wasm-st',
        lines: [
          {
            multipv: 1,
            depth: 10,
            nodes: 100,
            nps: 1000,
            score: { type: 'cp', value: 25 },
            pvUci: ['e2e4'],
            pvSan: ['e4'],
          },
        ],
      });

    // Quit while bot is thinking/delaying
    usePlayBotStore
      .getState()
      .startMatch('b', 2000, 'rapid_10_0', { thinkingSpeed: 'human', seed: 7 });
    await Promise.resolve();
    usePlayBotStore.getState().resetToSetup();
    expect(usePlayBotStore.getState().status).toBe('setup');
    expect(usePlayBotStore.getState().isBotThinking).toBe(false);
    expect(useBoardStore.getState().mainlineMoves).toHaveLength(0);

    // Resign while bot is thinking
    usePlayBotStore
      .getState()
      .startMatch('b', 1800, 'blitz_3_2', { thinkingSpeed: 'human', seed: 7 });
    await Promise.resolve();
    usePlayBotStore.getState().resign();
    expect(usePlayBotStore.getState().status).toBe('finished');
    expect(usePlayBotStore.getState().isBotThinking).toBe(false);

    // Takeback while bot is thinking after player's move
    usePlayBotStore
      .getState()
      .startMatch('w', 1800, 'rapid_10_0', { thinkingSpeed: 'human', seed: 7 });
    expect(usePlayBotStore.getState().handlePlayerMove('e2', 'e4')).toBe(true);
    await Promise.resolve();
    expect(analyzeSpy).toHaveBeenCalled();
    usePlayBotStore.getState().takeback();
    expect(usePlayBotStore.getState().isBotThinking).toBe(false);
    expect(useBoardStore.getState().mainlineMoves).toHaveLength(0);
  });
});
