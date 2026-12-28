import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import path from 'node:path';
import { analyzePly } from '../../packages/analysis-core/src/index';
import {
  getLegalMoveCount,
  identifyOpening,
  parsePgnGame,
  uciListToSan,
} from '../../packages/chess-core/src/index';
import { parseBestMoveLine, parseUciInfoLine } from '../../packages/engine-core/src/index';
import type { EvalResult, PrincipalVariation, Side } from '../../packages/shared-types/src/index';
import {
  buildBackwardsChunks,
  computeRequiredEvalPlies,
} from '../../apps/web/src/features/game-review/utils/planReviewEvaluations';

const GAMES = [
  {
    name: 'Game 1 (Sicilian Najdorf, 40 plies)',
    pgn: `1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 6. Be3 e5 7. Nb3 Be6 8. f3 Be7
9. Qd2 O-O 10. O-O-O Nbd7 11. g4 b5 12. g5 b4 13. Ne2 Ne8 14. f4 a5 15. f5 a4
16. Nbd4 exd4 17. Nxd4 Bxa2 18. Nc6 Qc7 19. Nxe7+ Kh8 20. g6 b3`,
  },
  {
    name: 'Game 2 (Queen Gambit, 36 plies)',
    pgn: `1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Bg5 Be7 5. e3 O-O 6. Nf3 Nbd7 7. Rc1 c6 8. Bd3 dxc4
9. Bxc4 Nd5 10. Bxe7 Qxe7 11. O-O Nxc3 12. Rxc3 e5 13. dxe5 Nxe5 14. Nxe5 Qxe5
15. f4 Qe7 16. f5 b5 17. Bb3 Bb7 18. Qg4 Qf6`,
  },
  {
    name: 'Game 3 (Ruy Lopez, 34 plies)',
    pgn: `1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O
9. h3 Na5 10. Bc2 c5 11. d4 Qc7 12. Nbd2 cxd4 13. cxd4 Nc6 14. Nb3 a5 15. Be3 a4
16. Nbd2 Bd7 17. Rc1 Qb7`,
  },
];

const ENGINE_PATH = path.resolve('apps/web/node_modules/stockfish/bin/stockfish-19-lite-single.js');

function createCliEngine() {
  const proc = spawn('node', [ENGINE_PATH], { stdio: ['pipe', 'pipe', 'pipe'] });
  let buffer = '';
  const listeners = new Set<(line: string) => void>();

  proc.stdout.on('data', (chunk: Buffer) => {
    buffer += chunk.toString();
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      for (const fn of listeners) fn(line);
    }
  });

  const send = (cmd: string) => proc.stdin.write(`${cmd}\n`);

  const waitFor = (prefix: string) =>
    new Promise<string>((resolve) => {
      const fn = (line: string) => {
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
    setOption(name: string, val: string | number) {
      send(`setoption name ${name} value ${val}`);
    },
    async analyzePosition(fen: string, depth: number, multipv: number): Promise<EvalResult> {
      const sideToMove: Side = fen.split(' ')[1] === 'b' ? 'b' : 'w';
      const pvMap = new Map<number, PrincipalVariation>();

      return new Promise<EvalResult>((resolve) => {
        const fn = (line: string) => {
          if (line.startsWith('info ')) {
            const parsed = parseUciInfoLine(line, sideToMove);
            if (parsed) {
              const pvSan = uciListToSan(fen, parsed.pvUci);
              pvMap.set(parsed.multipv, {
                multipv: parsed.multipv,
                depth: parsed.depth,
                score: parsed.score,
                pvUci: parsed.pvUci,
                pvSan,
                nodes: parsed.nodes,
                nps: parsed.nps,
              });
            }
          } else if (line.startsWith('bestmove')) {
            listeners.delete(fn);
            const bm = parseBestMoveLine(line);
            const lines = Array.from(pvMap.values()).sort((a, b) => a.multipv - b.multipv);
            const bestMoveUci = bm?.bestMoveUci ?? lines[0]?.pvUci[0] ?? '';
            const bestMoveSan =
              lines[0]?.pvSan[0] ?? (bestMoveUci ? uciListToSan(fen, [bestMoveUci])[0] ?? '' : '');
            resolve({
              fen,
              normalizedFen: fen,
              depth: lines[0]?.depth ?? depth,
              lines,
              bestMoveUci,
              bestMoveSan,
              timestamp: Date.now(),
              source: 'wasm-st',
            });
          }
        };
        listeners.add(fn);
        send(`position fen ${fen}`);
        send(`go depth ${depth}`);
      });
    },
    close() {
      proc.kill();
    },
  };
}

function neutralEval(fen: string): EvalResult {
  return {
    fen,
    normalizedFen: fen,
    depth: 0,
    lines: [
      {
        multipv: 1,
        depth: 0,
        score: { type: 'cp', value: 0 },
        pvUci: [],
        pvSan: [],
        nodes: 0,
        nps: 0,
      },
    ],
    bestMoveUci: '',
    bestMoveSan: '',
    timestamp: Date.now(),
    source: 'wasm-st',
  };
}

interface ModeConfig {
  id: string;
  depth: number;
  multipv: number;
  workers: number;
  resetPerMove: boolean;
  backwards: boolean;
  skipBookForced: boolean;
}

async function runModeOnGame(
  game: { name: string; pgn: string },
  cfg: ModeConfig
) {
  const parsed = parsePgnGame(game.pgn);
  const moves = parsed.moves;
  const detectedOpening = identifyOpening(moves.map((m) => m.san));
  const bookPlies = detectedOpening?.bookPlies ?? 0;
  const legalCounts = moves.map((m) => getLegalMoveCount(m.fenBefore));

  const positions = cfg.skipBookForced
    ? computeRequiredEvalPlies(parsed.initialFen, moves, bookPlies, legalCounts)
    : [
        { ply: 0, fen: parsed.initialFen },
        ...moves.map((m) => ({ ply: m.ply, fen: m.fenAfter })),
      ];

  const count = Math.max(1, Math.min(cfg.workers, positions.length || 1));
  const chunkSize = Math.ceil(positions.length / count);
  const chunks = [];
  for (let i = 0; i < positions.length; i += chunkSize) {
    const slice = positions.slice(i, i + chunkSize);
    chunks.push(cfg.backwards ? slice.reverse() : slice);
  }

  const engines = await Promise.all(
    chunks.map(async () => {
      const e = createCliEngine();
      await e.init();
      await e.newGame();
      e.setOption('Hash', cfg.workers > 1 ? 32 : 64);
      e.setOption('MultiPV', cfg.multipv);
      return e;
    })
  );

  const evalsByPly = new Map<number, EvalResult>();
  const t0 = performance.now();
  await Promise.all(
    chunks.map(async (chunk, idx) => {
      const eng = engines[idx]!;
      for (const pos of chunk) {
        if (cfg.resetPerMove) {
          await eng.newGame();
          eng.setOption('Hash', cfg.workers > 1 ? 32 : 64);
          eng.setOption('MultiPV', cfg.multipv);
        }
        evalsByPly.set(pos.ply, await eng.analyzePosition(pos.fen, cfg.depth, cfg.multipv));
      }
    })
  );
  const ms = performance.now() - t0;
  engines.forEach((e) => e.close());

  const plies = moves.map((move, i) => {
    const isBook = move.ply <= bookPlies;
    const evalBefore = evalsByPly.get(move.ply - 1) ?? neutralEval(move.fenBefore);
    const evalAfter = evalsByPly.get(move.ply) ?? neutralEval(move.fenAfter);
    return analyzePly({
      move,
      evalBefore,
      evalAfter,
      isBook,
      legalMoveCount: legalCounts[i]!,
    });
  });

  return { ms, plies };
}

const MODES: ModeConfig[] = [
  { id: 'ref_d22', depth: 22, multipv: 3, workers: 6, resetPerMove: true, backwards: false, skipBookForced: false },
  { id: 'old_d18', depth: 18, multipv: 3, workers: 1, resetPerMove: true, backwards: false, skipBookForced: false },
  { id: 'ab_mpv2', depth: 18, multipv: 2, workers: 1, resetPerMove: true, backwards: false, skipBookForced: false },
  { id: 'ab_hash', depth: 18, multipv: 3, workers: 1, resetPerMove: false, backwards: false, skipBookForced: false },
  { id: 'ab_back', depth: 18, multipv: 3, workers: 1, resetPerMove: false, backwards: true, skipBookForced: false },
  { id: 'new_back', depth: 18, multipv: 2, workers: 3, resetPerMove: false, backwards: true, skipBookForced: true },
  { id: 'new_fwd', depth: 18, multipv: 2, workers: 3, resetPerMove: false, backwards: false, skipBookForced: true },
];

const summary: Record<string, { totalMs: number; agree: number; total: number; notable: Array<Record<string, unknown>> }> = {};
for (const m of MODES) summary[m.id] = { totalMs: 0, agree: 0, total: 0, notable: [] };

for (const game of GAMES) {
  console.error(`[bench] running ref_d22 on ${game.name}...`);
  const ref = await runModeOnGame(game, MODES[0]!);
  summary.ref_d22!.totalMs += ref.ms;
  summary.ref_d22!.agree += ref.plies.length;
  summary.ref_d22!.total += ref.plies.length;

  for (const mode of MODES.slice(1)) {
    console.error(`[bench] running ${mode.id} on ${game.name}...`);
    const res = await runModeOnGame(game, mode);
    const bucket = summary[mode.id]!;
    bucket.totalMs += res.ms;
    for (let i = 0; i < ref.plies.length; i++) {
      const r = ref.plies[i]!;
      const c = res.plies[i]!;
      bucket.total += 1;
      if (r.classification === c.classification) {
        bucket.agree += 1;
      } else if (
        ['great', 'brilliant', 'blunder'].includes(r.classification) ||
        ['great', 'brilliant', 'blunder'].includes(c.classification)
      ) {
        bucket.notable.push({
          game: game.name.split(' ')[1],
          ply: r.ply,
          san: r.san,
          ref: r.classification,
          got: c.classification,
        });
      }
    }
  }
}

console.log(
  JSON.stringify(
    Object.entries(summary).map(([id, s]) => ({
      id,
      totalMs: Math.round(s.totalMs),
      agreementVsRef: `${s.agree}/${s.total} (${((s.agree / s.total) * 100).toFixed(1)}%)`,
      notableDiffs: s.notable,
    })),
    null,
    2
  )
);
