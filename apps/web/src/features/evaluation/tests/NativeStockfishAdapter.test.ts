import { afterEach, describe, expect, it, vi } from 'vitest';
import { NativeStockfishAdapter } from '../services/NativeStockfishAdapter';

function sseResponse(payload: string) {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(payload));
        controller.close();
      },
    }),
    { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
  );
}

describe('NativeStockfishAdapter response validation', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('flushes a final SSE result frame even without trailing blank lines', async () => {
    const fen = '4k3/8/8/8/8/8/8/4K2R w - - 0 1';
    const frame = `event: result\ndata: ${JSON.stringify({
      fen,
      depth: 12,
      bestMoveUci: 'h1h8',
      lines: [{ multipv: 1, depth: 12, score: { type: 'cp', value: 500 }, pvUci: ['h1h8'], nodes: 100, nps: 1000 }],
    })}`;
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sseResponse(frame)));
    const adapter = new NativeStockfishAdapter(undefined, { id: 'lease-1', slot: 0 });
    const res = await adapter.analyzePosition(fen, { depth: 12, multipv: 2 });
    expect(res.bestMoveUci).toBe('h1h8');
    expect(res.depth).toBe(12);
    expect(res.lines[0]?.score).toEqual({ type: 'cp', value: 500 });
  });

  it('rejects malformed JSON payloads and illegal/empty bestmoves on playable positions', async () => {
    const fen = '4k3/8/8/8/8/8/8/4K2R w - - 0 1';
    const adapter = new NativeStockfishAdapter(undefined, { id: 'lease-1', slot: 0 });

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sseResponse('event: result\ndata: {bad json\n\n')));
    await expect(adapter.analyzePosition(fen, { depth: 12, multipv: 2 })).rejects.toThrow(/malformed/i);

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sseResponse(`event: result\ndata: ${JSON.stringify({
      fen, depth: 0, bestMoveUci: '(none)', lines: [],
    })}\n\n`)));
    await expect(adapter.analyzePosition(fen, { depth: 12, multipv: 2 })).rejects.toThrow(/no move for a position with legal moves/);

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sseResponse(`event: result\ndata: ${JSON.stringify({
      fen, depth: 12, bestMoveUci: 'a1a8',
      lines: [{ multipv: 1, depth: 12, score: { type: 'cp', value: 500 }, pvUci: ['a1a8'], nodes: 100, nps: 1000 }],
    })}\n\n`)));
    await expect(adapter.analyzePosition(fen, { depth: 12, multipv: 2 })).rejects.toThrow(/illegal bestmove/);

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sseResponse(`event: result\ndata: ${JSON.stringify({
      fen, depth: 12, bestMoveUci: 'h1h8', lines: [],
    })}\n\n`)));
    await expect(adapter.analyzePosition(fen, { depth: 12, multipv: 2 })).rejects.toThrow(/no evaluation line/);
  });

  it('resolves exact terminal scores for checkmate and stalemate in review mode', async () => {
    const adapter = new NativeStockfishAdapter(undefined, { id: 'lease-1', slot: 0 });
    const mateFen = '6Qk/6K1/8/8/8/8/8/8 b - - 0 1';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sseResponse(`event: result\ndata: ${JSON.stringify({
      fen: mateFen, depth: 0, bestMoveUci: '', lines: [],
    })}\n\n`)));
    const mateRes = await adapter.analyzePosition(mateFen, { depth: 18, multipv: 2 });
    expect(mateRes.lines[0]?.score).toEqual({ type: 'mate', value: 1, isCheckmate: true });

    const staleFen = '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sseResponse(`event: result\ndata: ${JSON.stringify({
      fen: staleFen, depth: 0, bestMoveUci: '0000', lines: [],
    })}\n\n`)));
    const staleRes = await adapter.analyzePosition(staleFen, { depth: 18, multipv: 2 });
    expect(staleRes.lines[0]?.score).toEqual({ type: 'cp', value: 0 });
  });
});
