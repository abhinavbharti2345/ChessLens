import { Worker } from 'node:worker_threads';
import { performance } from 'node:perf_hooks';
import path from 'node:path';
import { Chess } from '../../apps/web/node_modules/chess.js/dist/esm/chess.js';

// 20-move sample PGN (40 plies) from a real tactical game
const SAMPLE_PGN = `
1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 6. Be3 e5 7. Nb3 Be6 8. f3 Be7
9. Qd2 O-O 10. O-O-O Nbd7 11. g4 b5 12. g5 b4 13. Ne2 Ne8 14. f4 a5 15. f5 a4
16. Nbd4 exd4 17. Nxd4 Bxa2 18. Nc6 Qc7 19. Nxe7+ Kh8 20. g6 b3
`;

const chess = new Chess();
chess.loadPgn(SAMPLE_PGN);
const history = chess.history({ verbose: true });
const fens = [new Chess().fen(), ...history.map((m) => m.after)];

const ENGINE_PATH = path.resolve('apps/web/node_modules/stockfish/bin/stockfish-19-lite-single.js');

// Node worker wrapper for emscripten stockfish-19-lite-single.js
const WORKER_BOOTSTRAP = `
const { parentPort, workerData } = require('node:worker_threads');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

// Run inside a lightweight worker using child_process.spawn('node', [enginePath]) via UCI stdio
`;

import { spawn } from 'node:child_process';

function createCliEngine() {
  const proc = spawn('node', [ENGINE_PATH], { stdio: ['pipe', 'pipe', 'pipe'] });
  let buffer = '';
  const listeners = new Set();

  proc.stdout.on('data', (chunk) => {
    buffer += chunk.toString();
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      for (const fn of listeners) fn(line);
    }
  });

  const send = (cmd) => proc.stdin.write(`${cmd}\n`);

  const waitFor = (prefix) =>
    new Promise((resolve) => {
      const fn = (line) => {
        if (line.startsWith(prefix)) {
          listeners.delete(fn);
          resolve(line);
        }
      };
      listeners.add(fn);
    });

  return {
    async init() {
      send('uci');
      await waitFor('uciok');
      send('isready');
      await waitFor('readyok');
    },
    async newGame() {
      send('ucinewgame');
      send('isready');
      await waitFor('readyok');
    },
    setOption(name, val) {
      send(`setoption name ${name} value ${val}`);
    },
    async goDepth(fen, depth) {
      send(`position fen ${fen}`);
      send(`go depth ${depth}`);
      await waitFor('bestmove');
    },
    close() {
      proc.kill();
    },
  };
}

async function runOld(depth) {
  const eng = createCliEngine();
  await eng.init();
  const t0 = performance.now();
  for (const fen of fens) {
    eng.setOption('Hash', 64);
    eng.setOption('MultiPV', 3);
    await eng.goDepth(fen, depth);
  }
  const elapsed = performance.now() - t0;
  eng.close();
  return elapsed;
}

async function runNew(depth, poolSize = 3, bookSkip = 8) {
  const required = fens.slice(bookSkip).map((fen, idx) => ({ ply: idx + bookSkip, fen }));
  const chunkSize = Math.ceil(required.length / poolSize);
  const chunks = [];
  for (let i = 0; i < required.length; i += chunkSize) {
    chunks.push(required.slice(i, i + chunkSize).reverse());
  }

  const engines = await Promise.all(
    chunks.map(async () => {
      const e = createCliEngine();
      await e.init();
      await e.newGame();
      e.setOption('Hash', 32);
      e.setOption('MultiPV', 2);
      return e;
    })
  );

  const t0 = performance.now();
  await Promise.all(
    chunks.map(async (chunk, idx) => {
      const eng = engines[idx];
      for (const pos of chunk) {
        await eng.goDepth(pos.fen, depth);
      }
    })
  );
  const elapsed = performance.now() - t0;
  engines.forEach((e) => e.close());
  return elapsed;
}

const depth = 12;
const oldMs = await runOld(depth);
const newMs = await runNew(depth, 3, 8);
console.log(
  JSON.stringify(
    {
      plies: fens.length - 1,
      depth,
      oldMs: Math.round(oldMs),
      newMs: Math.round(newMs),
      speedup: Number((oldMs / newMs).toFixed(2)),
    },
    null,
    2
  )
);
