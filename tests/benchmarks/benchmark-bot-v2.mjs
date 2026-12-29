import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import path from 'node:path';
import { Chess } from '../../apps/web/node_modules/chess.js/dist/esm/chess.js';

const ENGINE_PATH = path.resolve('apps/web/node_modules/stockfish/bin/stockfish-19-lite-single.js');

function createEngine() {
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
      send('isready');
    });

  let prevOpts = null;

  const analyze = (fen, opts) =>
    new Promise((resolve) => {
      const t0 = performance.now();
      const side = fen.split(' ')[1] === 'b' ? 'b' : 'w';
      const pvMap = new Map();

      const fn = (line) => {
        if (line.startsWith('info ') && line.includes(' score ') && line.includes(' pv ')) {
          const tokens = line.trim().split(/\s+/);
          const mpvIdx = tokens.indexOf('multipv');
          const sIdx = tokens.indexOf('score');
          const pvIdx = tokens.indexOf('pv');
          const dIdx = tokens.indexOf('depth');
          if (sIdx !== -1 && pvIdx !== -1) {
            const mpv = mpvIdx !== -1 ? Number(tokens[mpvIdx + 1]) : 1;
            const sType = tokens[sIdx + 1];
            const sVal = Number(tokens[sIdx + 2]);
            const normVal = side === 'b' ? -sVal : sVal;
            pvMap.set(mpv, {
              multipv: mpv,
              depth: dIdx !== -1 ? Number(tokens[dIdx + 1]) : 0,
              score: { type: sType, value: normVal },
              pvUci: tokens.slice(pvIdx + 1),
            });
          }
        } else if (line.startsWith('bestmove ')) {
          listeners.delete(fn);
          const bestMoveUci = line.split(/\s+/)[1] ?? '';
          const lines = Array.from(pvMap.values()).sort((a, b) => a.multipv - b.multipv);
          resolve({
            bestMoveUci,
            lines,
            searchMs: performance.now() - t0,
          });
        }
      };
      listeners.add(fn);

      if (!prevOpts || prevOpts.limitStrength !== opts.limitStrength) {
        send(`setoption name UCI_LimitStrength value ${opts.limitStrength ? 'true' : 'false'}`);
      }
      if (opts.limitStrength && opts.uciElo !== undefined && prevOpts?.uciElo !== opts.uciElo) {
        send(`setoption name UCI_Elo value ${opts.uciElo}`);
      }
      if (!prevOpts || prevOpts.skillLevel !== opts.skillLevel) {
        send(`setoption name Skill Level value ${opts.skillLevel}`);
      }
      if (!prevOpts || prevOpts.multipv !== opts.multipv) {
        send(`setoption name MultiPV value ${opts.multipv}`);
      }
      prevOpts = { ...opts };

      send(`position fen ${fen}`);
      if (opts.movetimeMs) {
        send(`go depth ${opts.depth} movetime ${Math.max(50, Math.floor(opts.movetimeMs))}`);
      } else {
        send(`go depth ${opts.depth}`);
      }
    });

  const close = () => proc.kill();

  return { init, analyze, close };
}

function getBotConfig(elo) {
  if (elo >= 3190) return { depth: 18, multipv: 3, skillLevel: 20, limitStrength: false, humanizeTopN: 1 };
  if (elo >= 1320) {
    const depth = elo < 1600 ? 10 : elo < 2100 ? 14 : 17;
    return { depth, multipv: 3, skillLevel: 20, limitStrength: true, uciElo: Math.round(elo), humanizeTopN: 1 };
  }
  if (elo >= 1000) return { depth: 6, multipv: 3, skillLevel: 6, limitStrength: false, humanizeTopN: 2 };
  if (elo >= 700) return { depth: 4, multipv: 3, skillLevel: 3, limitStrength: false, humanizeTopN: 3 };
  return { depth: 2, multipv: 3, skillLevel: 0, limitStrength: false, humanizeTopN: 3 };
}

function scoreToMoverCp(score, turn) {
  if (!score) return 0;
  const raw = score.type === 'mate' ? (score.value >= 0 ? 1 : -1) * (10000 - Math.min(99, Math.abs(score.value)) * 50) : score.value;
  return turn === 'b' ? -raw : raw;
}

function pickMove(chess, res, cfg, rng) {
  if (cfg.limitStrength || cfg.humanizeTopN <= 1) return res.bestMoveUci;
  const turn = chess.turn();
  const top = res.lines[0];
  if (!top) return res.bestMoveUci;
  const topCp = scoreToMoverCp(top.score, turn);
  if (top.score.type === 'mate' && topCp > 0) return res.bestMoveUci;
  const maxDrop = cfg.skillLevel >= 6 ? 75 : cfg.skillLevel >= 3 ? 140 : 220;
  const pool = res.lines.slice(0, cfg.humanizeTopN).filter((l, i) => i === 0 || topCp - scoreToMoverCp(l.score, turn) <= maxDrop);
  if (pool.length <= 1) return res.bestMoveUci;
  const r = rng();
  const idx = r < 0.62 ? 0 : r < 0.88 ? Math.min(1, pool.length - 1) : pool.length - 1;
  return pool[idx]?.pvUci[0] ?? res.bestMoveUci;
}

function percentile(arr, p) {
  if (arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

const TEST_FENS = [
  'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
  'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4',
  'r2q1rk1/pp2bppp/2n1pn2/2pp4/3P4/2NBPN2/PP3PPP/R1BQ1RK1 w - - 0 9',
  '4rrk1/1pp2ppp/p1np1n2/4p3/2B1P3/2NP1N1P/PPP2PP1/R2Q1RK1 b - - 0 12',
  '6k1/5ppp/4p3/8/3P4/4P3/5PPP/6K1 w - - 0 35',
];

async function runLatencyBenchmark() {
  const engine = createEngine();
  await engine.init();
  const elos = [400, 800, 1200, 1600, 2000, 2400, 2800, 3200];
  console.log('\n=== 1. Latency & Legality Benchmark (Stockfish 19 Lite WASM, movetime=1800ms cap) ===');
  console.log('Elo   | Median Search (ms) | P95 Search (ms) | Illegal Moves | Timeouts');
  for (const elo of elos) {
    const cfg = getBotConfig(elo);
    const times = [];
    let illegal = 0;
    let timeouts = 0;
    for (const fen of TEST_FENS) {
      const chess = new Chess(fen);
      const res = await engine.analyze(fen, { ...cfg, movetimeMs: 1800 });
      times.push(res.searchMs);
      if (res.searchMs > 2200) timeouts++;
      try {
        chess.move({ from: res.bestMoveUci.slice(0, 2), to: res.bestMoveUci.slice(2, 4), promotion: res.bestMoveUci[4] });
      } catch {
        illegal++;
      }
    }
    console.log(
      `${String(elo).padEnd(5)} | ${percentile(times, 50).toFixed(1).padStart(18)} | ${percentile(times, 95).toFixed(1).padStart(15)} | ${String(illegal).padStart(13)} | ${String(timeouts).padStart(8)}`
    );
  }
  engine.close();
}

async function playMatchPair(eloA, eloB) {
  const engA = createEngine();
  const engB = createEngine();
  await Promise.all([engA.init(), engB.init()]);
  const cfgA = getBotConfig(eloA);
  const cfgB = getBotConfig(eloB);
  const openings = [
    ['e4', 'e5'],
    ['d4', 'd5'],
  ];
  let scoreA = 0;
  let scoreB = 0;
  let seed = 1;
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (const opening of openings) {
    for (const aIsWhite of [true, false]) {
      const chess = new Chess();
      for (const m of opening) chess.move(m);
      let plies = 0;
      while (!chess.isGameOver() && plies < 90) {
        const isATurn = (chess.turn() === 'w') === aIsWhite;
        const eng = isATurn ? engA : engB;
        const cfg = isATurn ? cfgA : cfgB;
        const res = await eng.analyze(chess.fen(), { ...cfg, movetimeMs: 250 });
        const uci = pickMove(chess, res, cfg, rng);
        chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
        plies++;
      }
      if (chess.isCheckmate()) {
        const whiteWon = chess.turn() === 'b';
        if ((whiteWon && aIsWhite) || (!whiteWon && !aIsWhite)) scoreA += 1;
        else scoreB += 1;
      } else {
        scoreA += 0.5;
        scoreB += 0.5;
      }
    }
  }
  engA.close();
  engB.close();
  return { scoreA, scoreB };
}

async function main() {
  const cpu0 = process.cpuUsage();
  const mem0 = process.memoryUsage();
  await runLatencyBenchmark();

  console.log('\n=== 2. Paired Bot-vs-Bot Strength Verification (4 games/pair, movetime=250ms) ===');
  for (const [low, high] of [
    [400, 800],
    [800, 1200],
    [1200, 1600],
    [1600, 2400],
    [2400, 3200],
  ]) {
    const { scoreA, scoreB } = await playMatchPair(high, low);
    console.log(`Elo ${high} vs Elo ${low}: ${scoreA} - ${scoreB}`);
  }

  const cpu1 = process.cpuUsage(cpu0);
  const mem1 = process.memoryUsage();
  console.log('\n=== 3. Process Resource Usage ===');
  console.log(`Node CPU user=${(cpu1.user / 1000).toFixed(1)}ms, sys=${(cpu1.system / 1000).toFixed(1)}ms`);
  console.log(`Node RSS delta=${((mem1.rss - mem0.rss) / 1024 / 1024).toFixed(2)}MB, heapUsed=${(mem1.heapUsed / 1024 / 1024).toFixed(2)}MB`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
