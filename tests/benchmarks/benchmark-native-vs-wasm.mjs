import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { cpus, freemem, totalmem } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { createTelemetry } from '../../tools/benchmark-monitor/adapters/telemetry.mjs';
import { withChrome } from './chrome-session.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const { values } = parseArgs({ options: {
  chrome: { type: 'string' }, origin: { type: 'string', default: 'http://127.0.0.1:5186' },
  pgn: { type: 'string' }, output: { type: 'string' }, 'native-binary': { type: 'string' },
  smoke: { type: 'boolean' }, execute: { type: 'boolean' },
  depth: { type: 'string', default: '18' }, multipv: { type: 'string', default: '3' },
  hash: { type: 'string', default: '32' }, repeats: { type: 'string', default: '3' },
} });
if (!values.chrome || Number(Boolean(values.smoke)) + Number(Boolean(values.execute)) !== 1 ||
    (values.execute && (!values.pgn || !values['native-binary']))) {
  throw new Error('Supply --chrome and either --smoke or --execute --pgn <one-game.pgn> --native-binary <exe>.');
}
const origin = new URL(values.origin);
if (!['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname)) {
  throw new Error('Use a localhost Vite origin for the benchmark.');
}
function integer(name, min, max) {
  const value = Number(values[name]);
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`Invalid --${name}`);
  return value;
}
const options = {
  depth: values.smoke ? 4 : integer('depth', 1, 32),
  multipv: integer('multipv', 1, 5),
  hashMb: integer('hash', 16, 512),
  threads: 1,
};
const repeats = values.smoke ? 1 : integer('repeats', 1, 20);
const variants = ['native', 'lite', 'full'];
const pgn = values.smoke ? '1. e4 e5 *' : await readFile(values.pgn, 'utf8');
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const artifactHashes = {};
for (const name of ['stockfish-19-lite-single.js', 'stockfish-19-lite-single.wasm',
  'stockfish-19-single.js', 'stockfish-19-single.wasm']) {
  artifactHashes[name] = sha256(await readFile(resolve(root, 'apps/web/public/engines', name)));
}
if (values['native-binary']) artifactHashes.native = sha256(await readFile(values['native-binary']));
const telemetry = createTelemetry({
  benchmark: values.smoke ? 'Native vs WASM Smoke' : 'Native vs WASM Browser Comparison',
  benchmarkType: 'native_vs_wasm', phase: 'Phase 6',
  agent: process.env.CHESSLENS_BENCHMARK_AGENT || 'Codex',
});
const output = values.output || resolve(root, 'test-results', `${telemetry.runId}.json`);
const data = { attribution: telemetry.attribution(), options, repeats, pgnSha256: sha256(pgn), artifactHashes,
  initialization: [], series: [], rows: [], classification: [] };
const save = async () => {
  await mkdir(dirname(resolve(output)), { recursive: true });
  await writeFile(output, JSON.stringify(data, null, 2) + '\n');
};
const urlForPackage = (name) => `/@fs${pathToFileURL(resolve(root, 'packages', name, 'src/index.ts')).pathname}`;
function cpuTimes() {
  return cpus().reduce((sum, { times }) => ({
    idle: sum.idle + times.idle,
    total: sum.total + Object.values(times).reduce((a, b) => a + b, 0),
  }), { idle: 0, total: 0 });
}

try {
  await withChrome(values.chrome, async (page) => {
    await page.navigate(new URL('/index.html', origin).href);
    await page.call('Runtime.addBinding', { name: 'emitStockfishBenchmarkEvent' });
    page.on('Runtime.bindingCalled', ({ name, payload }) => {
      if (name === 'emitStockfishBenchmarkEvent') {
        const { event, ...details } = JSON.parse(payload);
        telemetry.emit(event, details);
      }
    });
    const positions = await page.evaluate(async (game, chessUrl, analysisUrl) => {
      const chess = await import(chessUrl);
      const analysis = await import(analysisUrl);
      const { moves, initialFen } = chess.parsePgnMoves(game);
      if (!moves.length) throw new Error('PGN must contain at least one move.');
      globalThis.stockfishBenchmark = { chess, analysis, moves, engines: {}, starts: {} };
      // No engine search is needed once the game has no legal moves.
      return [initialFen, ...moves.map((move) => move.fenAfter)]
        .filter((fen) => chess.getLegalMoveCount(fen) > 0);
    }, [pgn, urlForPackage('chess-core'), urlForPackage('analysis-core')]);
    telemetry.runStart({ total: variants.length * repeats * positions.length,
      config: { depth: options.depth, multipv: options.multipv, threads: options.threads,
        hash_mb: options.hashMb, workers: 1, fixture_sha256: data.pgnSha256 } });
    data.attribution = telemetry.attribution();
    telemetry.componentDone('contexts', { message: `Loaded ${positions.length} replay positions` });
    telemetry.emit('component_start', { component: 'orchestrator', status: 'active', pid: page.pid,
      message: `Launched dedicated Chrome process (PID ${page.pid})` });

    for (let repeat = 0; repeat < repeats; repeat++) {
      const order = variants.map((_, idx) => variants[(idx + repeat) % variants.length]);
      for (const variant of order) {
        const stage = `${variant} replay ${repeat + 1}`;
        telemetry.stageStart(stage);
        if (repeat === 0) {
          const startup = await page.evaluate(async (name) => {
            const state = globalThis.stockfishBenchmark;
            const t0 = performance.now();
            let status;
            if (name === 'native') {
              const { NativeStockfishAdapter } = await import('/src/features/evaluation/services/NativeStockfishAdapter.ts');
              const adapter = new NativeStockfishAdapter((start) => {
                state.starts[name] = start;
                emitStockfishBenchmarkEvent(JSON.stringify({
                  event: 'component_start', component: 'fastapi', status: 'active',
                  from: 'orchestrator', to: 'fastapi', variant: name,
                  message: 'Browser received the native SSE search acknowledgement',
                }));
                emitStockfishBenchmarkEvent(JSON.stringify({
                  event: 'component_start', component: 'stockfish', status: 'active',
                  from: 'fastapi', to: 'stockfish', variant: name, pid: start.pid, config: start.config,
                  message: `Native UCI search started (PID ${start.pid})`,
                }));
              });
              state.engines[name] = adapter;
              status = await adapter.probe();
            } else {
              const { StockfishWasmAdapter } = await import('/src/features/evaluation/services/StockfishWasmAdapter.ts');
              const adapter = new StockfishWasmAdapter('wasm-st', name);
              state.engines[name] = adapter;
              await adapter.init();
            }
            return { variant: name, startup_ms: performance.now() - t0, status };
          }, [variant], 36_000);
          data.initialization.push(startup);
        }

        const results = [];
        let elapsed = 0;
        for (const [idx, fen] of positions.entries()) {
          const meta = { caseId: idx + 1, fen, variant, repeat: repeat + 1, totalRepeats: repeats };
          telemetry.caseStart(meta);
          const cpuBefore = cpuTimes();
          const ramBefore = totalmem() - freemem();
          try {
            const row = await page.evaluate(async (name, position, config) => {
              const state = globalThis.stockfishBenchmark;
              const t0 = performance.now();
              let firstPvMs;
              const evaluation = await state.engines[name].analyzePosition(position, config, () => {
                if (firstPvMs !== undefined) return;
                firstPvMs = performance.now() - t0;
                if (name !== 'native') emitStockfishBenchmarkEvent(JSON.stringify({
                  event: 'component_start', component: 'stockfish', status: 'active',
                  from: 'orchestrator', to: 'stockfish', variant: name,
                  message: 'Browser WASM worker emitted a principal variation',
                }));
              }, AbortSignal.timeout(300_000));
              if (name === 'native') {
                const effective = state.starts[name]?.config;
                if (!effective || effective.threads !== config.threads ||
                    effective.hash_mb !== config.hashMb || effective.multipv !== config.multipv) {
                  throw new Error('Native search did not apply the paired resource settings.');
                }
              }
              return { evaluation, latency_ms: performance.now() - t0, first_pv_ms: firstPvMs,
                native_pid: state.starts[name]?.pid };
            }, [variant, fen, options], 310_000);
            elapsed += row.latency_ms;
            results.push(row.evaluation);
            const cpuAfter = cpuTimes();
            const totalTicks = cpuAfter.total - cpuBefore.total;
            const hostCpuPct = totalTicks > 0
              ? 100 * (1 - (cpuAfter.idle - cpuBefore.idle) / totalTicks) : null;
            data.rows.push({ ...meta, ...row, first_search: repeat === 0 && idx === 0,
              host_cpu_pct: hostCpuPct, host_ram_used_before_bytes: ramBefore,
              host_ram_used_after_bytes: totalmem() - freemem() });
            const top = row.evaluation.lines[0];
            const metrics = { latency_ms: row.latency_ms, first_pv_ms: row.first_pv_ms,
              depth: top?.depth, nodes: top?.nodes, nps: top?.nps };
            telemetry.componentDone('stockfish', { variant, metrics,
              message: 'Engine returned its evaluation' });
            telemetry.caseDone({ ...meta, metrics, pid: row.native_pid });
          } catch (error) {
            telemetry.error(error.message, { component: 'stockfish', status: 'failed', variant });
            telemetry.caseDone({ ...meta, outcome: 'failed', message: error.message });
            throw error;
          } finally {
            if (variant === 'native') telemetry.componentDone('fastapi', { variant, message: 'Browser SSE request ended' });
          }
        }
        telemetry.componentStart('validator', { from: 'orchestrator', variant, message: 'Classifying replayed moves' });
        const classification = await page.evaluate((evals) => {
          const { chess, analysis, moves } = globalThis.stockfishBenchmark;
          return moves.map((move, idx) => {
            const before = evals[idx];
            const after = evals[idx + 1];
            if (!before?.lines.length || (!after?.lines.length && !move.san.endsWith('#'))) return null;
            // analyzePly derives the delivered mate score from the move's SAN.
            return analysis.analyzePly({ move, evalBefore: before, evalAfter: after ?? { lines: [] },
              isBook: false, legalMoveCount: chess.getLegalMoveCount(move.fenBefore) }).classification;
          });
        }, [results]);
        telemetry.componentDone('validator', { variant, message: 'Classifications recorded' });
        data.series.push({ variant, repeat: repeat + 1, searches: results.length, search_ms: elapsed,
          positions_per_second: results.length * 1000 / elapsed, classification });
        telemetry.stageDone(stage, { metrics: { elapsed_ms: elapsed } });
      }
    }
    for (let repeat = 1; repeat <= repeats; repeat++) {
      const native = data.series.find((series) => series.variant === 'native' && series.repeat === repeat);
      for (const variant of ['lite', 'full']) {
        const comparator = data.series.find((series) => series.variant === variant && series.repeat === repeat);
        const paired = native.classification.map((label, i) => [label, comparator.classification[i]])
          .filter(([a, b]) => a !== null && b !== null);
        data.classification.push({ repeat, variant, comparable: paired.length,
          agreement: paired.filter(([a, b]) => a === b).length });
      }
    }
    await save();
    telemetry.componentDone('results', { message: 'Paired results JSON written' });
  });
  telemetry.runDone();
  console.log(output);
} catch (error) {
  data.error = error.message;
  telemetry.runFailed({ message: `Benchmark stopped: ${error.message}` });
  await save();
  throw error;
}
