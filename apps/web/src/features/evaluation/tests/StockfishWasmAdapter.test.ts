import { afterEach, describe, expect, it, vi } from 'vitest';
import { StockfishWasmAdapter } from '../services/StockfishWasmAdapter';

class FakeStockfishWorker {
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
        this.emit('bestmove (none)');
      });
    }
  }

  terminate() {}

  private emit(data: string) {
    for (const fn of this.listeners) {
      fn({ data } as MessageEvent<string>);
    }
  }
}

describe('StockfishWasmAdapter terminal positions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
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
