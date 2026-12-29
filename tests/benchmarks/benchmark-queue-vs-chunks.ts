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
  buildWorkerChunks,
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
    async analyzePosition(fen: string, depth: number): Promise<EvalResult> {
      const sideToMove: Side = fen.split(' ')[1] === 'b' ? 'b' : 'w';
      const pvMap = new Map<number, PrincipalVariation>();

      return new Promise<EvalResult>((resolve) => {
        const fn = (line: string) => {
          if (line.startsWith('info ')) {
            const parsed = parseUciInfoLine(line, sideToMove);
            if (parsed && parsed.score && parsed.pvUci && parsed.pvUci.length > 0) {
              const pvSan = uciListToSan(fen, parsed.pvUci.slice(0, 8));
              const multipv = parsed.multipv ?? 1;
              pvMap.set(multipv, {
                multipv,
                depth: parsed.depth ?? 0,
                score: parsed.score,
                pvUci: parsed.pvUci,
                pvSan,
                nodes: parsed.nodes ?? 0,
                nps: parsed.nps ?? 0,
              });
            }
          } else if (line.startsWith('bestmove')) {
            listeners.delete(fn);
            const bestMoveUci = parseBestMoveLine(line) ?? '';
            const lines = Array.from(pvMap.values()).sort((a, b) => a.multipv - b.multipv);
            const finalUci = bestMoveUci || lines[0]?.pvUci[0] || '';
            const bestMoveSan =
              lines[0]?.pvSan[0] ?? (finalUci ? uciListToSan(fen, [finalUci])[0] ?? '' : '');
            resolve({
              fen,
              normalizedFen: fen,
              depth: lines[0]?.depth ?? depth,
              lines,
              bestMoveUci: finalUci,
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

type ModeKind = 'ref_d22' | 'forward_chunks' | 'dynamic_queue';

async function runModeOnGame(
  game: { name: string; pgn: string },
  mode: ModeKind
) {
  const parsed = parsePgnGame(game.pgn);
  const moves = parsed.moves;
  const detectedOpening = identifyOpening(moves.map((m) => m.san));
  const bookPlies = detectedOpening?.bookPlies ?? 0;
  const legalCounts = moves.map((m) => getLegalMoveCount(m.fenBefore));

  const depth = mode === 'ref_d22' ? 22 : 18;
  const multipv = mode === 'ref_d22' ? 3 : 2;
  const workerCount = mode === 'ref_d22' ? 12 : 8;
  const hashMb = 32;
  const resetPerMove = mode === 'ref_d22';

  const positions =
    mode === 'ref_d22'
      ? [{ ply: 0, fen: parsed.initialFen }, ...moves.map((m) => ({ ply: m.ply, fen: m.fenAfter }))]
      : computeRequiredEvalPlies(parsed.initialFen, moves, bookPlies, legalCounts);

  const count = Math.max(1, Math.min(workerCount, positions.length || 1));
  const engines = await Promise.all(
    Array.from({ length: count }, async () => {
      const e = createCliEngine();
      await e.init();
      await e.newGame();
      e.setOption('Hash', hashMb);
      e.setOption('MultiPV', multipv);
      return e;
    })
  );

  const evalsByPly = new Map<number, EvalResult>();
  const t0 = performance.now();

  if (mode === 'forward_chunks') {
    const chunks = buildWorkerChunks(positions, count);
    await Promise.all(
      chunks.map(async (chunk, idx) => {
        const eng = engines[idx]!;
        for (const pos of chunk) {
          evalsByPly.set(pos.ply, await eng.analyzePosition(pos.fen, depth));
        }
      })
    );
  } else {
    let nextIdx = 0;
    await Promise.all(
      engines.map(async (eng) => {
        while (nextIdx < positions.length) {
          const idx = nextIdx++;
          const pos = positions[idx]!;
          if (resetPerMove) {
            await eng.newGame();
            eng.setOption('Hash', hashMb);
            eng.setOption('MultiPV', multipv);
          }
          evalsByPly.set(pos.ply, await eng.analyzePosition(pos.fen, depth));
        }
      })
    );
  }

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

async function runSuite(mode: ModeKind) {
  let totalMs = 0;
  const allLabels: string[] = [];
  for (const game of GAMES) {
    const res = await runModeOnGame(game, mode);
    totalMs += res.ms;
    for (const p of res.plies) {
      allLabels.push(`${game.name.split(' ')[1]}#${p.ply}:${p.san}=${p.classification}`);
    }
  }
  return { totalMs: Math.round(totalMs), labels: allLabels };
}

console.error('[1/3] Running d=22 fresh-hash reference...');
const ref = await runSuite('ref_d22');
console.log(`ref_d22: ${ref.totalMs}ms across ${ref.labels.length} plies`);

for (const mode of ['forward_chunks', 'dynamic_queue'] as const) {
  const runs: Array<{ totalMs: number; labels: string[]; agree: number }> = [];
  for (let r = 1; r <= 3; r++) {
    console.error(`[${mode}] Run ${r}/3...`);
    const out = await runSuite(mode);
    let agree = 0;
    for (let i = 0; i < ref.labels.length; i++) {
      if (ref.labels[i] === out.labels[i]) agree++;
    }
    runs.push({ ...out, agree });
  }

  let consistentAll3 = 0;
  const inconsistentPlies: string[] = [];
  for (let i = 0; i < ref.labels.length; i++) {
    const a = runs[0]!.labels[i]!;
    const b = runs[1]!.labels[i]!;
    const c = runs[2]!.labels[i]!;
    if (a === b && b === c) {
      consistentAll3++;
    } else {
      inconsistentPlies.push(`${a} | ${b.split('=')[1]} | ${c.split('=')[1]}`);
    }
  }

  const totalPlies = ref.labels.length;
  console.log(`\n=== ${mode} (8w x 1t, d=18, MultiPV=2, 3 runs) ===`);
  runs.forEach((r, idx) => {
    console.log(
      `  Run ${idx + 1}: ${r.totalMs}ms | agreement vs d=22: ${r.agree}/${totalPlies} (${((r.agree / totalPlies) * 100).toFixed(1)}%)`
    );
  });
  const meanAgree = runs.reduce((s, r) => s + r.agree, 0) / 3;
  const meanMs = runs.reduce((s, r) => s + r.totalMs, 0) / 3;
  console.log(
    `  Mean: ${Math.round(meanMs)}ms | Mean agreement: ${meanAgree.toFixed(1)}/${totalPlies} (${((meanAgree / totalPlies) * 100).toFixed(1)}%)`
  );
  console.log(
    `  Run-to-run consistency (identical across all 3 runs): ${consistentAll3}/${totalPlies} (${((consistentAll3 / totalPlies) * 100).toFixed(1)}%)`
  );
  if (inconsistentPlies.length > 0) {
    console.log(`  Flipped plies (${inconsistentPlies.length}):`, inconsistentPlies);
  }
}
