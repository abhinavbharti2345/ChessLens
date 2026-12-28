import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import path from 'node:path';
import { Chess } from '../../apps/web/node_modules/chess.js/dist/esm/chess.js';

const GAMES = [
  {
    name: 'Game 1 (Sicilian Najdorf, 40 plies)',
    bookSkip: 8,
    pgn: `1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 6. Be3 e5 7. Nb3 Be6 8. f3 Be7
9. Qd2 O-O 10. O-O-O Nbd7 11. g4 b5 12. g5 b4 13. Ne2 Ne8 14. f4 a5 15. f5 a4
16. Nbd4 exd4 17. Nxd4 Bxa2 18. Nc6 Qc7 19. Nxe7+ Kh8 20. g6 b3`,
  },
  {
    name: 'Game 2 (Queen Gambit, 36 plies)',
    bookSkip: 6,
    pgn: `1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Bg5 Be7 5. e3 O-O 6. Nf3 Nbd7 7. Rc1 c6 8. Bd3 dxc4
9. Bxc4 Nd5 10. Bxe7 Qxe7 11. O-O Nxc3 12. Rxc3 e5 13. dxe5 Nxe5 14. Nxe5 Qxe5
15. f4 Qe7 16. f5 b5 17. Bb3 Bb7 18. Qg4 Qf6`,
  },
  {
    name: 'Game 3 (Endgame / Tactical, 34 plies)',
    bookSkip: 4,
    pgn: `1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O
9. h3 Na5 10. Bc2 c5 11. d4 Qc7 12. Nbd2 cxd4 13. cxd4 Nc6 14. Nb3 a5 15. Be3 a4
16. Nbd2 Bd7 17. Rc1 Qb7`,
  },
];

const ENGINE_PATH = path.resolve('apps/web/node_modules/stockfish/bin/stockfish-19-lite-single.js');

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

  const waitForBestMove = () =>
    new Promise((resolve) => {
      let lastLine = '';
      const fn = (line) => {
        if (line.startsWith('info ') && line.includes(' multipv 1 ') && line.includes(' score ')) {
          lastLine = line;
        }
        if (line.startsWith('bestmove')) {
          listeners.delete(fn);
          const cpMatch = lastLine.match(/score cp (-?\d+)/);
          const mateMatch = lastLine.match(/score mate (-?\d+)/);
          const bm = line.split(/\s+/)[1] ?? '';
          resolve({
            bestMove: bm,
            score: cpMatch
              ? { type: 'cp', value: Number(cpMatch[1]) }
              : mateMatch
                ? { type: 'mate', value: Number(mateMatch[1]) }
                : { type: 'cp', value: 0 },
          });
        }
      };
      listeners.add(fn);
    });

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
      return waitForBestMove();
    },
    close() {
      proc.kill();
    },
  };
}

function scoreToWpl(before, after, side) {
  const toWin = (s) => {
    if (s.type === 'mate') return s.value > 0 ? 100 : 0;
    const whiteWin = 100 / (1 + Math.exp(-0.00368208 * Math.max(-1500, Math.min(1500, s.value))));
    return side === 'w' ? whiteWin : 100 - whiteWin;
  };
  return Math.max(0, toWin(before) - toWin(after));
}

function simpleClassify(isBook, isBest, wpl) {
  if (isBook) return 'book';
  if (isBest || wpl <= 0.5) return 'best';
  if (wpl <= 2.0) return 'excellent';
  if (wpl <= 5.0) return 'good';
  if (wpl <= 10.0) return 'inaccuracy';
  if (wpl <= 20.0) return 'mistake';
  return 'blunder';
}

async function benchGame(game, depth) {
  const chess = new Chess();
  chess.loadPgn(game.pgn);
  const moves = chess.history({ verbose: true });
  const fens = [new Chess().fen(), ...moves.map((m) => m.after)];

  // Old: 1 worker, MultiPV=3, reset options per move, all plies
  const oldEng = createCliEngine();
  await oldEng.init();
  const oldEvals = [];
  const tOld0 = performance.now();
  for (const fen of fens) {
    oldEng.setOption('Hash', 64);
    oldEng.setOption('MultiPV', 3);
    oldEvals.push(await oldEng.goDepth(fen, depth));
  }
  const oldMs = performance.now() - tOld0;
  oldEng.close();

  // New: 3 workers backwards, MultiPV=2, persistent options, skip intermediate book plies
  const required = fens.slice(game.bookSkip).map((fen, idx) => ({ ply: idx + game.bookSkip, fen }));
  const chunkSize = Math.ceil(required.length / 3);
  const chunks = [];
  for (let i = 0; i < required.length; i += chunkSize) {
    chunks.push(required.slice(i, i + chunkSize).reverse());
  }
  const newEngines = await Promise.all(
    chunks.map(async () => {
      const e = createCliEngine();
      await e.init();
      await e.newGame();
      e.setOption('Hash', 32);
      e.setOption('MultiPV', 2);
      return e;
    })
  );
  const newEvalMap = new Map();
  const tNew0 = performance.now();
  await Promise.all(
    chunks.map(async (chunk, idx) => {
      const eng = newEngines[idx];
      for (const pos of chunk) {
        newEvalMap.set(pos.ply, await eng.goDepth(pos.fen, depth));
      }
    })
  );
  const newMs = performance.now() - tNew0;
  newEngines.forEach((e) => e.close());

  // Compare classifications
  let same = 0;
  let total = 0;
  const diffs = [];
  for (let i = 0; i < moves.length; i++) {
    const ply = i + 1;
    const m = moves[i];
    const side = m.color;
    const uci = `${m.from}${m.to}${m.promotion ?? ''}`;
    const isBook = ply <= game.bookSkip;

    const oldCls = simpleClassify(
      isBook,
      oldEvals[i].bestMove === uci,
      scoreToWpl(oldEvals[i].score, oldEvals[i + 1].score, side)
    );
    const newBefore = newEvalMap.get(i)?.score ?? { type: 'cp', value: 0 };
    const newAfter = newEvalMap.get(i + 1)?.score ?? { type: 'cp', value: 0 };
    const newBest = newEvalMap.get(i)?.bestMove ?? '';
    const newCls = simpleClassify(isBook, newBest === uci, scoreToWpl(newBefore, newAfter, side));

    total += 1;
    if (oldCls === newCls) same += 1;
    else diffs.push({ ply, san: m.san, oldCls, newCls });
  }

  return {
    name: game.name,
    plies: moves.length,
    depth,
    oldMs: Math.round(oldMs),
    newMs: Math.round(newMs),
    speedup: Number((oldMs / newMs).toFixed(2)),
    agreement: `${same}/${total}`,
    diffs,
  };
}

const results = [];
for (const g of GAMES) {
  results.push(await benchGame(g, 18));
}
console.log(JSON.stringify(results, null, 2));
