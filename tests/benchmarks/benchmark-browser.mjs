/**
 * Runnable Browser WASM Benchmark Snippet (Phase 2).
 *
 * Usage:
 * 1. Build & start preview server with COOP/COEP headers:
 *      pnpm build:web && pnpm --filter @chesslens/web preview --port 4173 --strictPort
 * 2. Open http://localhost:4173 in Chrome/Edge and paste `BROWSER_BENCHMARK_SNIPPET` into DevTools Console,
 *    OR run this script with `node tests/benchmarks/benchmark-browser.mjs` to print the DevTools snippet & check COOP/COEP headers.
 */

export const BROWSER_BENCHMARK_SNIPPET = `
(async () => {
  const report = {
    crossOriginIsolated: window.crossOriginIsolated,
    sharedArrayBuffer: typeof SharedArrayBuffer !== 'undefined',
    hardwareConcurrency: navigator.hardwareConcurrency,
    memoryBeforeMb: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(2) : null,
    engines: [],
  };

  const workers = [
    { url: '/engines/stockfish-19-lite-single.js', threads: 1, label: 'Lite ST' },
    { url: '/engines/stockfish-19-lite.js', threads: 4, label: 'Lite MT (4T)' },
    { url: '/engines/stockfish-19-single.js', threads: 1, label: 'Full ST' },
    { url: '/engines/stockfish-19.js', threads: 4, label: 'Full MT (4T)' },
  ];

  const fen = 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4';

  for (const spec of workers) {
    const tInit0 = performance.now();
    const w = new Worker(spec.url);
    let threadsLine = '';
    const waitReady = () => new Promise((res) => {
      const h = (e) => {
        const line = String(e.data);
        if (line.includes('option name Threads')) threadsLine = line;
        if (line === 'readyok') { w.removeEventListener('message', h); res(); }
      };
      w.addEventListener('message', h);
    });
    w.postMessage('uci');
    w.postMessage('isready');
    await waitReady();
    const initMs = +(performance.now() - tInit0).toFixed(1);

    if (spec.threads > 1) w.postMessage('setoption name Threads value ' + spec.threads);
    w.postMessage('setoption name MultiPV value 3');
    w.postMessage('isready');
    await waitReady();

    const tSearch0 = performance.now();
    let nps = 0, nodes = 0, bestmove = '';
    await new Promise((res) => {
      const h = (e) => {
        const line = String(e.data);
        if (line.startsWith('info ') && line.includes(' nps ')) {
          const mNps = line.match(/nps (\\d+)/);
          const mNodes = line.match(/nodes (\\d+)/);
          if (mNps) nps = +mNps[1];
          if (mNodes) nodes = +mNodes[1];
        } else if (line.startsWith('bestmove ')) {
          bestmove = line.split(/\\s+/)[1];
          w.removeEventListener('message', h);
          res();
        }
      };
      w.addEventListener('message', h);
      w.postMessage('position fen ' + fen);
      w.postMessage('go depth 12');
    });
    const searchMs = +(performance.now() - tSearch0).toFixed(1);
    w.terminate();
    report.engines.push({ ...spec, threadsLine, initMs, searchMs, nps, nodes, bestmove });
  }

  report.memoryAfterMb = performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(2) : null;
  console.table(report.engines);
  console.log('Environment:', report);
})();
`;

if (process.argv[1]?.endsWith('benchmark-browser.mjs')) {
  console.log('=== ChessLens Browser WASM Benchmark Snippet ===\n');
  console.log(BROWSER_BENCHMARK_SNIPPET);
}
