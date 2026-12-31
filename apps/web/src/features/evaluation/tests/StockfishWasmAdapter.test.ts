import { afterEach, describe, expect, it, vi } from 'vitest';
import { StockfishWasmAdapter } from '../services/StockfishWasmAdapter';

class FakeStockfishWorker {
  static reply = 'bestmove (none)';
  static infoLines: string[] = ['info depth 0 score cp 0'];
  terminate = vi.fn();
  private listeners = new Set<(ev: MessageEvent<string>) => void>();

  addEventListener(type: string, fn: EventListenerOrEventListenerObject) {
    if (type === 'message' && typeof fn === 'function') {
      this.listeners.add(fn as (ev: MessageEvent<string>) => void);
    }
  }

  removeEventListener(type: string, fn: EventListenerOrEventListenerObject) {
    if (type === 'message' && typeof fn === 'function') {
      this.listeners.delete(fn as (ev: MessageEvent<string>) => void);
    }
  }

  postMessage(cmd: string) {
    if (cmd === 'uci') {
      queueMicrotask(() => this.emit('uciok'));
    } else if (cmd === 'isready') {
      queueMicrotask(() => this.emit('readyok'));
    } else if (cmd.startsWith('go ')) {
      queueMicrotask(() => {
        for (const info of FakeStockfishWorker.infoLines) this.emit(info);
        if (FakeStockfishWorker.reply) this.emit(FakeStockfishWorker.reply);
      });
    }
  }

  private emit(data: string) {
    for (const fn of this.listeners) {
      fn({ data } as MessageEvent<string>);
    }
  }
}

describe('StockfishWasmAdapter terminal positions', () => {
  afterEach(() => {
    FakeStockfishWorker.reply = 'bestmove (none)';
    FakeStockfishWorker.infoLines = ['info depth 0 score cp 0'];
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it.each([18, 22])('completes a Full depth-%i search on the final move of a mating game', async (depth) => {
    vi.stubGlobal('Worker', FakeStockfishWorker);
    const adapter = new StockfishWasmAdapter('wasm-mt', 'full');
    const result = await adapter.analyzePosition('6Qk/6K1/8/8/8/8/8/8 b - - 0 1', {
      depth, multipv: 2,
    });
    expect(result.lines[0]?.score).toEqual({ type: 'mate', value: 1, isCheckmate: true });
    expect(result.bestMoveUci).toBe('');
    adapter.dispose();
  });

  it('handles the alternate UCI null move with White checkmated', async () => {
    vi.stubGlobal('Worker', FakeStockfishWorker);
    FakeStockfishWorker.reply = 'bestmove 0000';
    const adapter = new StockfishWasmAdapter('wasm-st');
    const result = await adapter.analyzePosition('8/8/8/8/8/8/5kq1/7K w - - 0 1', {
      depth: 18, multipv: 2,
    });
    expect(result.lines[0]?.score).toEqual({ type: 'mate', value: -1, isCheckmate: true });
    adapter.dispose();
  });

  it.each(['bestmove (none)', 'bestmove 0000', 'bestmove', 'bestmove garbage'])(
    'rejects %s on a playable board and allows a fresh worker on retry', async (reply) => {
      vi.stubGlobal('Worker', FakeStockfishWorker);
      FakeStockfishWorker.reply = reply;
      const adapter = new StockfishWasmAdapter('wasm-mt', 'full');
      const fen = '4k3/8/8/8/8/8/8/4K2R w - - 0 1';
      await expect(adapter.analyzePosition(fen, { depth: 18, multipv: 2 })).rejects.toThrow(/no move|malformed/);
      FakeStockfishWorker.infoLines = ['info depth 18 multipv 1 score cp 450 pv h1h8'];
      FakeStockfishWorker.reply = 'bestmove h1h8';
      const result = await adapter.analyzePosition(fen, { depth: 18, multipv: 2 });
      expect(result.bestMoveUci).toBe('h1h8');
      expect(result.depth).toBe(18);
      adapter.dispose();
    }
  );

  it('rejects a silent worker with a useful timeout and releases it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.stubGlobal('Worker', FakeStockfishWorker);
    FakeStockfishWorker.reply = '';
    const adapter = new StockfishWasmAdapter('wasm-mt', 'full');
    await adapter.init();
    const result = expect(adapter.analyzePosition('4k3/8/8/8/8/8/8/4K2R w - - 0 1', {
      depth: 22, multipv: 2,
    })).rejects.toThrow(/timed out waiting for bestmove/);
    await vi.advanceTimersByTimeAsync(300_000);
    await result;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('resolves cleanly on bestmove (none) for stalemate and checkmate without hanging', async () => {
    vi.stubGlobal('Worker', FakeStockfishWorker);
    const adapter = new StockfishWasmAdapter('wasm-st', 'lite');
    await adapter.init();

    // True stalemate: Kh8 stalemated by Kg6 + Qf7
    const stalemateFen = '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1';
    const staleEval = await adapter.analyzePosition(stalemateFen, { depth: 18, multipv: 2 });
    expect(staleEval.bestMoveUci).toBe('');
    expect(staleEval.depth).toBe(0);
    expect(staleEval.lines[0]?.score).toEqual({ type: 'cp', value: 0 });

    // True checkmate: Black checkmated on h8
    const mateFen = '6Qk/6K1/8/8/8/8/8/8 b - - 0 1';
    const mateEval = await adapter.analyzePosition(mateFen, { depth: 18, multipv: 2 });
    expect(mateEval.bestMoveUci).toBe('');
    expect(mateEval.depth).toBe(0);
    expect(mateEval.lines[0]?.score).toEqual({ type: 'mate', value: 1, isCheckmate: true });

    adapter.dispose();
  });

  it('rejects bestmove (none) on claimable draws and insufficient material positions with legal moves', async () => {
    vi.stubGlobal('Worker', FakeStockfishWorker);
    const adapter = new StockfishWasmAdapter('wasm-st', 'lite');
    // 50-move rule claimable draw (halfmove clock = 100) still has legal moves
    const fiftyMoveFen = '4k3/8/8/8/8/8/8/4K2R w - - 100 60';
    await expect(adapter.analyzePosition(fiftyMoveFen, { depth: 12, multipv: 2 }))
      .rejects.toThrow(/no move for a position with legal moves/);
    // Insufficient material (K+B vs K) still has legal moves
    const insuffFen = '4k3/8/8/8/8/8/4B3/4K3 w - - 0 40';
    await expect(adapter.analyzePosition(insuffFen, { depth: 12, multipv: 2 }))
      .rejects.toThrow(/no move for a position with legal moves/);
    adapter.dispose();
  });

  it('rejects illegal bestmove, empty PV on playable move, and preserves deeper PV over shallower updates', async () => {
    vi.stubGlobal('Worker', FakeStockfishWorker);
    const adapter = new StockfishWasmAdapter('wasm-mt', 'full');
    const fen = '4k3/8/8/8/8/8/8/4K2R w - - 0 1';

    // Illegal UCI move
    FakeStockfishWorker.infoLines = ['info depth 12 multipv 1 score cp 400 pv h1h8'];
    FakeStockfishWorker.reply = 'bestmove a1a8';
    await expect(adapter.analyzePosition(fen, { depth: 12, multipv: 2 })).rejects.toThrow(/illegal bestmove/);

    // Playable bestmove with no scored PV line
    FakeStockfishWorker.infoLines = [];
    FakeStockfishWorker.reply = 'bestmove h1h8';
    await expect(adapter.analyzePosition(fen, { depth: 12, multipv: 2 })).rejects.toThrow(/no evaluation line/);

    // Shallower info line arriving after deeper line must NOT overwrite it
    FakeStockfishWorker.infoLines = [
      'info depth 14 multipv 1 score cp 500 pv h1h8',
      'info depth 8 multipv 1 score cp 100 pv h1h2',
    ];
    FakeStockfishWorker.reply = 'bestmove h1h8';
    const res = await adapter.analyzePosition(fen, { depth: 14, multipv: 2 });
    expect(res.depth).toBe(14);
    expect(res.lines[0]?.score).toEqual({ type: 'cp', value: 500 });
    expect(res.lines[0]?.pvUci).toEqual(['h1h8']);
    adapter.dispose();
  });

  it('aborts immediately when signal is aborted during initialization', async () => {
    vi.stubGlobal('Worker', FakeStockfishWorker);
    const adapter = new StockfishWasmAdapter('wasm-mt', 'full');
    const controller = new AbortController();
    controller.abort();
    await expect(
      adapter.analyzePosition('4k3/8/8/8/8/8/8/4K2R w - - 0 1', { depth: 12, multipv: 2 }, undefined, controller.signal)
    ).rejects.toThrow(/aborted/i);
    adapter.dispose();
  });
});
