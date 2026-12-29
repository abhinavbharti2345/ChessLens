import { spawn } from 'node:child_process';
import path from 'node:path';
import { Chess } from '../../apps/web/node_modules/chess.js/dist/esm/chess.js';

const ENGINE_PATH = path.resolve('apps/web/node_modules/stockfish/bin/stockfish-19-lite-single.js');

const VARIED_OPENINGS = [
  ['e4', 'e5', 'Nf3', 'Nc6'],
  ['e4', 'c5', 'Nf3', 'd6'],
  ['e4', 'e6', 'd4', 'd5'],
  ['e4', 'c6', 'd4', 'd5'],
  ['d4', 'd5', 'c4', 'e6'],
  ['d4', 'Nf6', 'c4', 'g6'],
  ['c4', 'e5', 'Nc3', 'Nf6'],
  ['Nf3', 'd5', 'g3', 'Nf6'],
  ['e4', 'e5', 'Bc4', 'Nf6'],
  ['d4', 'd5', 'c4', 'c6'],
  ['e4', 'd6', 'd4', 'Nf6'],
  ['e4', 'g6', 'd4', 'Bg7'],
  ['d4', 'f5', 'g3', 'Nf6'],
  ['b3', 'e5', 'Bb2', 'Nc6'],
  ['e4', 'e5', 'Nc3', 'Nf6'],
  ['d4', 'Nf6', 'c4', 'e6'],
  ['e4', 'c5', 'Nc3', 'Nc6'],
  ['d4', 'd5', 'Bf4', 'Nf6'],
  ['c4', 'c5', 'Nc3', 'Nc6'],
  ['e4', 'Nf6', 'e5', 'Nd5'],
];

function createSeededRng(seed) {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createEngine() {
  const proc = spawn('node', [ENGINE_PATH], { stdio: ['pipe', 'pipe', 'pipe'] });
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
      const fn = (l) => {
        if (l === 'readyok') {
          listeners.delete(fn);
          resolve();
        }
      };
      listeners.add(fn);
      send('uci');
      send('isready');
    });
  const newGame = () =>
    new Promise((resolve) => {
      const fn = (l) => {
        if (l === 'readyok') {
          listeners.delete(fn);
          resolve();
        }
      };
      listeners.add(fn);
      send('ucinewgame');
      send('isready');
    });
  let prev = null;
  const analyze = (fen, opts) =>
    new Promise((resolve) => {
      const side = fen.split(' ')[1] === 'b' ? 'b' : 'w';
      const pvMap = new Map();
      const fn = (line) => {
        if (line.startsWith('info ') && line.includes(' score ') && line.includes(' pv ')) {
          const tokens = line.trim().split(/\s+/);
          const mpvIdx = tokens.indexOf('multipv');
          const sIdx = tokens.indexOf('score');
          const pvIdx = tokens.indexOf('pv');
          if (sIdx !== -1 && pvIdx !== -1) {
            const mpv = mpvIdx !== -1 ? Number(tokens[mpvIdx + 1]) : 1;
            const sType = tokens[sIdx + 1];
            const sVal = Number(tokens[sIdx + 2]);
            pvMap.set(mpv, {
              multipv: mpv,
              score: { type: sType, value: side === 'b' ? -sVal : sVal },
              pvUci: tokens.slice(pvIdx + 1),
            });
          }
        } else if (line.startsWith('bestmove ')) {
          listeners.delete(fn);
          resolve({
            bestMoveUci: line.split(/\s+/)[1] ?? '',
            lines: Array.from(pvMap.values()).sort((a, b) => a.multipv - b.multipv),
          });
        }
      };
      listeners.add(fn);
      if (!prev || prev.limitStrength !== opts.limitStrength) {
        send(`setoption name UCI_LimitStrength value ${opts.limitStrength ? 'true' : 'false'}`);
      }
      if (opts.limitStrength && opts.uciElo !== undefined && prev?.uciElo !== opts.uciElo) {
        send(`setoption name UCI_Elo value ${opts.uciElo}`);
      }
      if (!prev || prev.skillLevel !== opts.skillLevel) {
        send(`setoption name Skill Level value ${opts.skillLevel}`);
      }
      if (!prev || prev.multipv !== opts.multipv) {
        send(`setoption name MultiPV value ${opts.multipv}`);
      }
      prev = { ...opts };
      send(`position fen ${fen}`);
      send(opts.movetimeMs ? `go depth ${opts.depth} movetime ${opts.movetimeMs}` : `go depth ${opts.depth}`);
    });
  return { init, newGame, analyze, close: () => proc.kill() };
}

function scoreToMoverCp(score, turn) {
  if (!score) return 0;
  const raw = score.type === 'mate' ? (score.value >= 0 ? 1 : -1) * (10000 - Math.min(99, Math.abs(score.value)) * 50) : score.value;
  return turn === 'b' ? -raw : raw;
}

function pickSubMove(chess, res, cfg, rng) {
  if (cfg.limitStrength) return res.bestMoveUci;
  const turn = chess.turn();
  const top = res.lines[0];
  if (!top) return res.bestMoveUci;
  const topCp = scoreToMoverCp(top.score, turn);
  if (top.score.type === 'mate' && topCp > 0) return res.bestMoveUci;
  const pool = res.lines.slice(0, cfg.multipv).filter((l, i) => i === 0 || (!(l.score.type === 'mate' && scoreToMoverCp(l.score, turn) < 0) && topCp - scoreToMoverCp(l.score, turn) <= cfg.maxDropCp));
  if (pool.length <= 1) return res.bestMoveUci;
  const w = cfg.weights;
  const total = pool.reduce((s, _, i) => s + (w[i] ?? 0.05), 0);
  let r = rng() * total;
  for (let i = 0; i < pool.length; i++) {
    r -= w[i] ?? 0.05;
    if (r <= 0) return pool[i].pvUci[0] ?? res.bestMoveUci;
  }
  return pool[0].pvUci[0] ?? res.bestMoveUci;
}

async function runPair(label, cfgA, cfgB, games = 40) {
  const jobs = Array.from({ length: games }, (_, i) => ({
    opening: VARIED_OPENINGS[Math.floor(i / 2) % VARIED_OPENINGS.length],
    aIsWhite: i % 2 === 0,
    seed: 2000 + i,
  }));
  let cursor = 0;
  const results = [];
  const workers = Array.from({ length: 8 }, async () => {
    const a = createEngine();
    const b = createEngine();
    await Promise.all([a.init(), b.init()]);
    while (cursor < jobs.length) {
      const idx = cursor++;
      const job = jobs[idx];
      await Promise.all([a.newGame(), b.newGame()]);
      const chess = new Chess();
      for (const m of job.opening) chess.move(m);
      const rng = createSeededRng(job.seed);
      let plies = 0;
      while (!chess.isGameOver() && plies < 100) {
        const isATurn = (chess.turn() === 'w') === job.aIsWhite;
        const cfg = isATurn ? cfgA : cfgB;
        const res = await (isATurn ? a : b).analyze(chess.fen(), cfg);
        const uci = pickSubMove(chess, res, cfg, rng);
        chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
        plies++;
      }
      if (chess.isCheckmate()) {
        const wWon = chess.turn() === 'b';
        results[idx] = (wWon && job.aIsWhite) || (!wWon && !job.aIsWhite) ? 1 : 0;
      } else results[idx] = 0.5;
    }
    a.close();
    b.close();
  });
  await Promise.all(workers);
  const s = results.reduce((x, y) => x + y, 0);
  const p = s / games;
  const se = Math.sqrt(results.reduce((x, y) => x + (y - p) ** 2, 0) / Math.max(1, games - 1) / games);
  console.log(`${label}: ${s}-${games - s} (${(p * 100).toFixed(1)}% +/- ${(1.96 * se * 100).toFixed(1)}%)`);
}

async function main() {
  const sf1320 = { depth: 8, multipv: 1, skillLevel: 20, limitStrength: true, uciElo: 1320, movetimeMs: 120 };
  const sf1600 = { depth: 10, multipv: 1, skillLevel: 20, limitStrength: true, uciElo: 1600, movetimeMs: 150 };
  const c1100 = { depth: 1, multipv: 4, skillLevel: 1, limitStrength: false, maxDropCp: 180, weights: [0.36, 0.28, 0.22, 0.14], movetimeMs: 120 };
  const c800 = { depth: 1, multipv: 6, skillLevel: 0, limitStrength: false, maxDropCp: 320, weights: [0.22, 0.20, 0.18, 0.16, 0.14, 0.10], movetimeMs: 120 };
  const c400 = { depth: 1, multipv: 10, skillLevel: 0, limitStrength: false, maxDropCp: 650, weights: [0.11, 0.11, 0.11, 0.10, 0.10, 0.10, 0.10, 0.09, 0.09, 0.09], movetimeMs: 120 };

  await runPair('1600 vs 1320 (native)', sf1600, sf1320, 40);
  await runPair('1320 vs 1100-cand', sf1320, c1100, 60);
  await runPair('1100-cand vs 800-cand', c1100, c800, 60);
  await runPair('800-cand vs 400-cand', c800, c400, 60);
}

main().catch((e) => { console.error(e); process.exit(1); });
