import assert from 'node:assert/strict';
import { withChrome } from './chrome-session.mjs';

const [chrome, origin = 'http://127.0.0.1:5186'] = process.argv.slice(2);
if (!chrome) throw new Error('Usage: node tests/benchmarks/smoke-native-browser.mjs <chrome.exe> [vite-origin]');

const mate = '7k/5K2/6Q1/8/8/8/8/8 w - - 0 1';
const blackMate = '8/8/8/8/8/6q1/5k2/7K b - - 0 1';
const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const route = (fen) => `${origin}/analysis?fen=${encodeURIComponent(fen)}`;

await withChrome(chrome, async (page) => {
  const requests = [];
  page.on('Network.responseReceived', ({ response }) => {
    if (response.url.endsWith('/engine/stream')) requests.push(response.mimeType);
  });
  await page.call('Network.enable');
  await page.navigate(route(mate));
  const waitForEngine = (label) => page.evaluate(async (expected) => {
    const deadline = performance.now() + 15_000;
    while (performance.now() < deadline) {
      const text = document.body.innerText;
      if (text.includes(expected) && /\bbest\b/i.test(text)) return text;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(document.body.innerText);
  }, [label], 17_000);
  assert.match(await waitForEngine('Native Stockfish'), /\+M1/);
  assert(requests.includes('text/event-stream'));

  const stream = await page.evaluate(async (fen, replyFen) => {
    const { NativeStockfishAdapter } = await import('/src/features/evaluation/services/NativeStockfishAdapter.ts');
    const controller = new AbortController();
    const starts = [];
    const adapter = new NativeStockfishAdapter((event) => starts.push(event));
    let progress = 0;
    let cancelled;
    try {
      await adapter.analyzePosition(fen, { depth: 32, multipv: 2 }, () => {
        progress += 1;
        controller.abort();
      }, controller.signal);
    } catch (error) {
      cancelled = error.name;
    }
    const followup = await adapter.analyzePosition(replyFen, { depth: 6, multipv: 1 });
    adapter.dispose();
    return { cancelled, progress, starts, result: followup.lines[0].score };
  }, [start, blackMate]);
  assert.equal(stream.cancelled, 'AbortError');
  assert(stream.progress > 0);
  assert.equal(stream.starts[0].pid, stream.starts[1].pid);
  assert.deepEqual(stream.result, { type: 'mate', value: -1 });

  let intercepted = 0;
  page.on('Fetch.requestPaused', ({ requestId, request }) => {
    const method = request.method === 'POST' ? 'Fetch.failRequest' : 'Fetch.continueRequest';
    if (request.method === 'POST') intercepted += 1;
    const args = request.method === 'POST' ? { requestId, errorReason: 'ConnectionFailed' } : { requestId };
    void page.call(method, args).catch((error) => console.error(error));
  });
  await page.call('Fetch.enable', { patterns: [{ urlPattern: '*/engine/stream' }] });
  await page.navigate(route(blackMate));
  assert.match(await waitForEngine('Stockfish WASM'), /-M1/);
  assert(intercepted > 0);
  console.log('Chrome passed native page analysis, SSE progress, abort/PID reuse, Black mate, and automatic WASM fallback.');
});
