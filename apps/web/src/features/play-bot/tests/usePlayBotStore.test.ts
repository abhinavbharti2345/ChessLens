import { afterEach, describe, expect, it, vi } from 'vitest';
import { STANDARD_START_FEN } from '@chesslens/chess-core';
import { useBoardStore } from '@/features/chessboard';
import { StockfishWasmAdapter } from '@/features/evaluation';
import { formatClockMs } from '../constants';
import { usePlayBotStore } from '../store/usePlayBotStore';

vi.mock('@/database/gameRepository', () => ({
  saveGame: vi.fn().mockResolvedValue(1),
}));

describe('usePlayBotStore board sync', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    usePlayBotStore.getState().resetToSetup();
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
