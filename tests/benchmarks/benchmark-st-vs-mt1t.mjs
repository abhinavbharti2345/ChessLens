import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import os from 'node:os';
import path from 'node:path';
import { Chess } from '../../apps/web/node_modules/chess.js/dist/esm/chess.js';

const LITE_ST = path.resolve('apps/web/node_modules/stockfish/bin/stockfish-19-lite-single.js');
const LITE_MT = path.resolve('apps/web/node_modules/stockfish/bin/stockfish-19-lite.js');

const SAMPLE_PGN = `1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 6. Be3 e5 7. Nb3 Be6 8. f3 Be7
9. Qd2 O-O 10. O-O-O Nbd7 11. g4 b5 12. g5 b4 13. Ne2 Ne8 14. f4 a5 15. f5 a4
16. Nbd4 exd4 17. Nxd4 Bxa2 18. Nc6 Qc7 19. Nxe7+ Kh8 20. g6 b3`;

function buildPositions(pgn, skip = 6) {
  const chess = new Chess();
  chess.loadPgn(pgn);
  const history = chess.history({ verbose: true });
  const replay = new Chess();
  const res = [];
  for (let i = 0; i < history.length; i++) {
    replay.move(history[i]);
    if (i >= skip) res.push({ ply: i + 1, fen: replay.fen() });
  }
  return res;
}

function createWorker(binPath, isMtBuild) {
  const proc = spawn('node', [binPath], { stdio: ['pipe', 'pipe', 'pipe'] });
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
      if (isMtBuild) send('setoption name Threads value 1');
      send('setoption name Hash value 32');
      send('setoption name MultiPV value 2');
      send('ucinewgame');
      send('isready');
    });

  const analyze = (fen, depth) =>
    new Promise((resolve) => {
      let lastNps = 0;
      const fn = (line) => {
        if (line.startsWith('info ') && line.includes(' nps ')) {
          const m = line.match(/nps (\d+)/);
          if (m) lastNps = Number(m[1]);
        } else if (line.startsWith('bestmove ')) {
          listeners.delete(fn);
          resolve(lastNps);
        }
      };
      listeners.add(fn);
      send(`position fen ${fen}`);
      send(`go depth ${depth}`);
    });

  return { init, analyze, close: () => proc.kill() };
}

async function bench(label, binPath, isMtBuild, workers, positions, depth) {
  const cpu0 = os.cpus().map((c) => ({ ...c.times }));
  const t0 = performance.now();

  const pool = Array.from({ length: workers }, () => createWorker(binPath, isMtBuild));
  await Promise.all(pool.map((w) => w.init()));
  const initMs = performance.now() - t0;

  const chunkSize = Math.ceil(positions.length / workers);
  const chunks = Array.from({ length: workers }, (_, i) =>
    positions.slice(i * chunkSize, (i + 1) * chunkSize)
  );

  const runSearch = async () => {
    const s0 = performance.now();
    const npsList = [];
    await Promise.all(
      chunks.map(async (chunk, idx) => {
        for (const p of chunk) {
          const nps = await pool[idx].analyze(p.fen, depth);
          if (nps > 0) npsList.push(nps);
        }
      })
    );
    const ms = performance.now() - s0;
    const avgNps = npsList.length ? Math.round(npsList.reduce((a, b) => a + b, 0) / npsList.length) : 0;
    return { ms: Math.round(ms), avgNps };
  };

  // Cold pass (first pass right after init)
  const cold = await runSearch();
  // Warm pass (reusing same initialized pool / TT)
  const warm = await runSearch();

  const cpu1 = os.cpus().map((c) => ({ ...c.times }));
  let active = 0;
  let total = 0;
  for (let i = 0; i < cpu0.length; i++) {
    const dU = cpu1[i].user - cpu0[i].user;
    const dS = cpu1[i].sys - cpu0[i].sys;
    const dI = cpu1[i].idle - cpu0[i].idle;
    active += dU + dS;
    total += dU + dS + dI;
  }
  const sysCpuPct = total > 0 ? ((active / total) * 100).toFixed(1) : '0.0';

  pool.forEach((w) => w.close());

  console.log(
    `${label.padEnd(28)} | init=${String(Math.round(initMs)).padStart(5)}ms | coldSearch=${String(cold.ms).padStart(5)}ms (total=${String(Math.round(initMs + cold.ms)).padStart(5)}ms) | warmSearch=${String(warm.ms).padStart(5)}ms | avgNps=${String(cold.avgNps).padStart(8)} | sysCPU=${sysCpuPct}%`
  );
}

const positions = buildPositions(SAMPLE_PGN, 6);
console.log(`Comparing 12 ST workers vs 12 MT(Threads=1) workers (${positions.length} positions, d=18, MultiPV=2, contiguous forward chunks):\n`);
await bench('12x Lite-ST (single build)', LITE_ST, false, 12, positions, 18);
await bench('12x Lite-MT (Threads=1)', LITE_MT, true, 12, positions, 18);
