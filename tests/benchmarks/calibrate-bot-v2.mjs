import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';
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
          resolve({ bestMoveUci, lines });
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

  const newGame = () =>
    new Promise((resolve) => {
      const fn = (line) => {
        if (line === 'readyok') {
          listeners.delete(fn);
          resolve();
        }
      };
      listeners.add(fn);
      send('ucinewgame');
      send('isready');
    });

  const close = () => proc.kill();

  return { init, newGame, analyze, close };
}

function getBotConfig(elo, overrideMultiPv) {
  if (elo >= 3190) {
    return { depth: 18, multipv: overrideMultiPv ?? 3, skillLevel: 20, limitStrength: false, humanizeTopN: 1 };
  }
  if (elo >= 1320) {
    const depth = elo < 1600 ? 10 : elo < 2100 ? 14 : 17;
    return {
      depth,
      multipv: overrideMultiPv ?? 3,
      skillLevel: 20,
      limitStrength: true,
      uciElo: Math.round(elo),
      humanizeTopN: 1,
    };
  }
  if (elo >= 1000) {
    return { depth: 1, multipv: 5, skillLevel: 0, limitStrength: false, humanizeTopN: 5, maxDropCp: 220, weights: [0.3, 0.25, 0.2, 0.15, 0.1] };
  }
  if (elo >= 700) {
    return { depth: 1, multipv: 6, skillLevel: 0, limitStrength: false, humanizeTopN: 6, maxDropCp: 320, weights: [0.22, 0.2, 0.18, 0.16, 0.14, 0.1] };
  }
  return { depth: 1, multipv: 10, skillLevel: 0, limitStrength: false, humanizeTopN: 10, maxDropCp: 650, weights: [0.11, 0.11, 0.11, 0.1, 0.1, 0.1, 0.1, 0.09, 0.09, 0.09] };
}

function scoreToMoverCp(score, turn) {
  if (!score) return 0;
  const raw =
    score.type === 'mate'
      ? (score.value >= 0 ? 1 : -1) * (10000 - Math.min(99, Math.abs(score.value)) * 50)
      : score.value;
  return turn === 'b' ? -raw : raw;
}

function pickMove(chess, res, cfg, rng) {
  if (cfg.limitStrength || cfg.humanizeTopN <= 1) return res.bestMoveUci;
  const turn = chess.turn();
  const top = res.lines[0];
  if (!top) return res.bestMoveUci;
  const topCp = scoreToMoverCp(top.score, turn);
  if (top.score.type === 'mate' && topCp > 0) return res.bestMoveUci;
  const maxDrop = cfg.maxDropCp ?? 220;
  const pool = res.lines
    .slice(0, cfg.humanizeTopN)
    .filter((l, i) => i === 0 || (!(l.score.type === 'mate' && scoreToMoverCp(l.score, turn) < 0) && topCp - scoreToMoverCp(l.score, turn) <= maxDrop));
  if (pool.length <= 1) return res.bestMoveUci;
  const weights = cfg.weights ?? [0.62, 0.26, 0.12];
  const total = pool.reduce((s, _, i) => s + (weights[i] ?? 0.05), 0);
  let r = rng() * total;
  for (let i = 0; i < pool.length; i++) {
    r -= weights[i] ?? 0.05;
    if (r <= 0) return pool[i]?.pvUci[0] ?? res.bestMoveUci;
  }
  return pool[0]?.pvUci[0] ?? res.bestMoveUci;
}

function statsFromGames(results) {
  const n = results.length;
  const score = results.reduce((s, r) => s + r, 0);
  const p = score / n;
  // Standard error of game score mean (with 0.5 draws)
  const variance = results.reduce((s, r) => s + (r - p) ** 2, 0) / Math.max(1, n - 1);
  const se = Math.sqrt(variance / n);
  const ci95 = 1.96 * se;
  const pClamped = Math.max(0.01, Math.min(0.99, p));
  const eloDiff = -400 * Math.log10(1 / pClamped - 1);
  return { n, score, oppScore: n - score, winRate: p, ci95, eloDiff };
}

async function runSingleGame(engA, engB, cfgA, cfgB, opening, aIsWhite, movetimeMs, seed) {
  await Promise.all([engA.newGame(), engB.newGame()]);
  const chess = new Chess();
  for (const m of opening) chess.move(m);
  const rng = createSeededRng(seed);
  let plies = 0;
  let illegalMoves = 0;

  while (!chess.isGameOver() && plies < 120) {
    const isATurn = (chess.turn() === 'w') === aIsWhite;
    const eng = isATurn ? engA : engB;
    const cfg = isATurn ? cfgA : cfgB;
    const res = await eng.analyze(chess.fen(), { ...cfg, movetimeMs });
    const uci = pickMove(chess, res, cfg, rng);
    try {
      chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    } catch {
      illegalMoves++;
      break;
    }
    plies++;
  }

  let aResult = 0.5;
  if (chess.isCheckmate()) {
    const whiteWon = chess.turn() === 'b';
    aResult = (whiteWon && aIsWhite) || (!whiteWon && !aIsWhite) ? 1 : 0;
  } else if (!chess.isGameOver()) {
    // Adjudicate unfinished long games by final static/material balance? Leave 0.5 draw or check material diff
    // Using exact chess termination or 0.5 draw at ply 120 keeps adjudication unbiased
    aResult = 0.5;
  }
  return { aResult, illegalMoves };
}

async function runMatchupParallel({ eloA, eloB, totalGames, movetimeMs, overrideMultiPvA, concurrency = 6, baseSeed = 1000 }) {
  const jobs = [];
  for (let i = 0; i < totalGames; i++) {
    const opening = VARIED_OPENINGS[Math.floor(i / 2) % VARIED_OPENINGS.length];
    const aIsWhite = i % 2 === 0;
    jobs.push({ opening, aIsWhite, seed: baseSeed + i });
  }

  const cfgA = getBotConfig(eloA, overrideMultiPvA);
  const cfgB = getBotConfig(eloB);
  const results = [];
  let illegalTotal = 0;

  let cursor = 0;
  const workers = Array.from({ length: concurrency }, async () => {
    const engA = createEngine();
    const engB = createEngine();
    await Promise.all([engA.init(), engB.init()]);
    while (cursor < jobs.length) {
      const idx = cursor++;
      const job = jobs[idx];
      const { aResult, illegalMoves } = await runSingleGame(
        engA,
        engB,
        cfgA,
        cfgB,
        job.opening,
        job.aIsWhite,
        movetimeMs,
        job.seed
      );
      results[idx] = aResult;
      illegalTotal += illegalMoves;
    }
    engA.close();
    engB.close();
  });

  await Promise.all(workers);
  return { ...statsFromGames(results), illegalTotal };
}

async function main() {
  const mode = process.argv[2] ?? 'diagnose';
  const t0 = performance.now();

  if (mode === 'diagnose') {
    console.log('=== Phase 1A: Diagnosing 1600 vs 1200 (MultiPV=1 vs MultiPV=3, movetime 250ms & 500ms, 40 games each) ===');
    for (const mpv of [3, 1]) {
      for (const mt of [250, 500]) {
        const s = await runMatchupParallel({
          eloA: 1600,
          eloB: 1200,
          totalGames: 40,
          movetimeMs: mt,
          overrideMultiPvA: mpv,
          concurrency: 6,
          baseSeed: 5000 + mpv * 100 + mt,
        });
        console.log(
          `1600(MultiPV=${mpv}) vs 1200 @ ${mt}ms: ${s.score}-${s.oppScore} (win=${(s.winRate * 100).toFixed(1)}% +/- ${(s.ci95 * 100).toFixed(1)}%, relElo=${s.eloDiff >= 0 ? '+' : ''}${s.eloDiff.toFixed(0)}, illegal=${s.illegalTotal})`
        );
      }
    }
  } else if (mode === '2800_2400') {
    const s = await runMatchupParallel({
      eloA: 2800,
      eloB: 2400,
      totalGames: 40,
      movetimeMs: 250,
      concurrency: 8,
      baseSeed: 28240,
    });
    console.log(
      `2800 vs 2400 (40g @ 250ms): ${s.score}-${s.oppScore} (win=${(s.winRate * 100).toFixed(1)}% +/- ${(s.ci95 * 100).toFixed(1)}%, relElo=${s.eloDiff >= 0 ? '+' : ''}${s.eloDiff.toFixed(0)}, illegal=${s.illegalTotal})`
    );
  } else if (mode === 'ladder') {
    const pairs = [
      [800, 400, 40, 200],
      [1200, 800, 40, 200],
      [1320, 1319, 40, 200],
      [1600, 1200, 100, 250],
      [1600, 1200, 40, 500],
      [2000, 1600, 40, 250],
      [2400, 2000, 40, 250],
      [3200, 2800, 40, 250],
    ];
    console.log('=== Phase 1B: Paired Strength Ladder (Actual V2 Config) ===');
    for (const [high, low, games, mt] of pairs) {
      const s = await runMatchupParallel({
        eloA: high,
        eloB: low,
        totalGames: games,
        movetimeMs: mt,
        concurrency: 8,
        baseSeed: 10000 + high + low + mt,
      });
      console.log(
        `${high} vs ${low} (${games}g @ ${mt}ms): ${s.score}-${s.oppScore} (win=${(s.winRate * 100).toFixed(1)}% +/- ${(s.ci95 * 100).toFixed(1)}%, relElo=${s.eloDiff >= 0 ? '+' : ''}${s.eloDiff.toFixed(0)}, illegal=${s.illegalTotal})`
      );
    }
  }
  console.log(`Elapsed: ${((performance.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
