import { afterEach, describe, expect, it, vi } from 'vitest';
import { StockfishWasmAdapter } from '../services/StockfishWasmAdapter';

class FakeStockfishWorker {
  static reply = 'bestmove (none)';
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
        this.emit('info depth 0 score cp 0');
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
      FakeStockfishWorker.reply = 'bestmove h1h8';
      const result = await adapter.analyzePosition(fen, { depth: 18, multipv: 2 });
      expect(result.bestMoveUci).toBe('h1h8');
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
});
