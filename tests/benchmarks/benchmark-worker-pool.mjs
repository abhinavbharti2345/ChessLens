import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import os from 'node:os';
import path from 'node:path';
import { Chess } from '../../apps/web/node_modules/chess.js/dist/esm/chess.js';

const LITE_MT_PATH = path.resolve('apps/web/node_modules/stockfish/bin/stockfish-19-lite.js');

const SAMPLE_PGN = `1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 6. Be3 e5 7. Nb3 Be6 8. f3 Be7
9. Qd2 O-O 10. O-O-O Nbd7 11. g4 b5 12. g5 b4 13. Ne2 Ne8 14. f4 a5 15. f5 a4
16. Nbd4 exd4 17. Nxd4 Bxa2 18. Nc6 Qc7 19. Nxe7+ Kh8 20. g6 b3`;

function buildPositionsFromPgn(pgn, skipBookPlies = 6) {
  const chess = new Chess();
  chess.loadPgn(pgn);
  const history = chess.history({ verbose: true });
  const replay = new Chess();
  const fens = [];
  for (let i = 0; i < history.length; i++) {
    replay.move(history[i]);
    if (i >= skipBookPlies) {
      fens.push({ ply: i + 1, fen: replay.fen() });
    }
  }
  return fens;
}

function createPersistentMtWorker(threads, hashMb = 32, multipv = 2) {
  const proc = spawn('node', [LITE_MT_PATH], { stdio: ['pipe', 'pipe', 'pipe'] });
  let buffer = '';
  const listeners = new Set();

  proc.stdout.on('data', (chunk) => {
    buffer += chunk.toString();
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) for (const fn of listeners) fn(line);
  });

  const send = (cmd) => proc.stdin.write(`${cmd}\n`);

  const init = () =>
    new Promise((resolve) => {
      const fn = (line) => {
        if (line === 'readyok') {
          listeners.delete(fn);
          resolve();
        }
      };
      listeners.add(fn);
      send('uci');
      send(`setoption name Threads value ${threads}`);
      send(`setoption name Hash value ${hashMb}`);
      send(`setoption name MultiPV value ${multipv}`);
      send('ucinewgame');
      send('isready');
    });

  const analyzeDepth = (fen, depth) =>
    new Promise((resolve) => {
      let lastNps = 0;
      const fn = (line) => {
        if (line.startsWith('info ') && line.includes(' nps ')) {
          const m = line.match(/nps (\d+)/);
          if (m) lastNps = Number(m[1]);
        } else if (line.startsWith('bestmove ')) {
          listeners.delete(fn);
          resolve({ nps: lastNps });
        }
      };
      listeners.add(fn);
      send(`position fen ${fen}`);
      send(`go depth ${depth}`);
    });

  const close = () => proc.kill();

  return { init, analyzeDepth, close };
}

async function runPoolConfig({ workers, threads, positions, depth, dynamicQueue }) {
  const tStart = performance.now();
  const cpuStart = os.cpus().map((c) => ({ ...c.times }));

  const pool = Array.from({ length: workers }, () => createPersistentMtWorker(threads, 32, 2));
  const tInit0 = performance.now();
  await Promise.all(pool.map((w) => w.init()));
  const initMs = performance.now() - tInit0;

  let totalNpsSamples = 0;
  let npsSum = 0;

  if (dynamicQueue) {
    let cursor = 0;
    await Promise.all(
      pool.map(async (w) => {
        while (cursor < positions.length) {
          const idx = cursor++;
          const { nps } = await w.analyzeDepth(positions[idx].fen, depth);
          if (nps > 0) {
            npsSum += nps;
            totalNpsSamples++;
          }
        }
      })
    );
  } else {
    const chunkSize = Math.ceil(positions.length / workers);
    await Promise.all(
      pool.map(async (w, wIdx) => {
        const chunk = positions.slice(wIdx * chunkSize, (wIdx + 1) * chunkSize);
        for (const p of chunk) {
          const { nps } = await w.analyzeDepth(p.fen, depth);
          if (nps > 0) {
            npsSum += nps;
            totalNpsSamples++;
          }
        }
      })
    );
  }

  const totalMs = performance.now() - tStart;
  const cpuEnd = os.cpus().map((c) => ({ ...c.times }));

  let activeTicks = 0;
  let totalTicks = 0;
  for (let i = 0; i < cpuStart.length; i++) {
    const s = cpuStart[i];
    const e = cpuEnd[i];
    const dUser = e.user - s.user;
    const dSys = e.sys - s.sys;
    const dIdle = e.idle - s.idle;
    activeTicks += dUser + dSys;
    totalTicks += dUser + dSys + dIdle;
  }
  const sysCpuPct = totalTicks > 0 ? (activeTicks / totalTicks) * 100 : 0;

  pool.forEach((w) => w.close());
  const searchMs = totalMs - initMs;
  const avgWorkerNps = totalNpsSamples > 0 ? Math.round(npsSum / totalNpsSamples) : 0;

  return {
    workers,
    threads,
    totalThreads: workers * threads,
    dynamicQueue,
    initMs: Math.round(initMs),
    searchMs: Math.round(searchMs),
    totalMs: Math.round(totalMs),
    posPerSec: Number((positions.length / (totalMs / 1000)).toFixed(2)),
    avgWorkerNps,
    sysCpuPct: Number(sysCpuPct.toFixed(1)),
  };
}

async function main() {
  const positions = buildPositionsFromPgn(SAMPLE_PGN, 6);
  const depth = Number(process.argv[2] ?? 14);
  console.log(`Hardware: ${os.cpus()[0]?.model ?? 'CPU'}, logicalThreads=${os.cpus().length}`);
  console.log(`Benchmark: ${positions.length} positions from Sicilian Najdorf, depth=${depth}, MultiPV=2, Stockfish 19 Lite MT WASM\n`);

  const configs =
    depth >= 18
      ? [
          [4, 2, true],
          [8, 1, true],
          [12, 1, true],
          [8, 2, true],
        ]
      : [
          [2, 1, false],
          [4, 1, true],
          [4, 2, true],
          [8, 1, true],
          [12, 1, true],
          [16, 1, true],
          [4, 4, true],
          [8, 2, true],
          [8, 3, true],
          [4, 6, true],
          [8, 1, false],
        ];

  console.log('Config       | Mode    | Init(ms) | Search(ms) | Total(ms) | Pos/s | AvgNps/w  | SysCPU%');
  for (const [workers, threads, dynamicQueue] of configs) {
    const r = await runPoolConfig({ workers, threads, positions, depth, dynamicQueue });
    console.log(
      `${`${workers}w x ${threads}t (${String(r.totalThreads).padStart(2)}T)`.padEnd(12)} | ${(dynamicQueue ? 'dynamic' : 'static ').padEnd(7)} | ${String(r.initMs).padStart(8)} | ${String(r.searchMs).padStart(10)} | ${String(r.totalMs).padStart(9)} | ${String(r.posPerSec).padStart(5)} | ${String(r.avgWorkerNps).padStart(9)} | ${String(r.sysCpuPct).padStart(6)}%`
    );
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
