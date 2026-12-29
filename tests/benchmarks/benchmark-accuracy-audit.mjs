import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../../apps/web/node_modules/vite/dist/node/index.js';
import { Chess } from '../../apps/web/node_modules/chess.js/dist/esm/chess.js';
import { createTelemetry } from '../../tools/benchmark-monitor/adapters/telemetry.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');

const argvStage = process.argv.find((a) => a.startsWith('--stage='))?.split('=')[1] ?? null;
const argvOut = process.argv.find((a) => a.startsWith('--out='))?.split('=')[1] ?? null;
const CORPUS_PATH = path.join(REPO_ROOT, 'tests/fixtures/accuracy-audit-corpus.json');
const OUTPUT_PATH = argvOut
  ? path.resolve(REPO_ROOT, argvOut)
  : path.join(REPO_ROOT, 'tests/benchmarks/accuracy_audit_results.json');

const ENGINE_SCRIPTS = {
  lite: path.join(REPO_ROOT, 'apps/web/node_modules/stockfish/bin/stockfish-19-lite-single.js'),
  full: path.join(REPO_ROOT, 'apps/web/node_modules/stockfish/bin/stockfish-19-single.js'),
};

// Load production ChessLens modules via Vite SSR so the benchmark runs the real pipeline
const vite = await createServer({
  configFile: path.join(REPO_ROOT, 'apps/web/vite.config.ts'),
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'silent',
});

const chessCore = await vite.ssrLoadModule(
  path.join(REPO_ROOT, 'packages/chess-core/src/index.ts')
);
const engineCore = await vite.ssrLoadModule(
  path.join(REPO_ROOT, 'packages/engine-core/src/index.ts')
);
const analysisCore = await vite.ssrLoadModule(
  path.join(REPO_ROOT, 'packages/analysis-core/src/index.ts')
);
const planReview = await vite.ssrLoadModule(
  path.join(REPO_ROOT, 'apps/web/src/features/game-review/utils/planReviewEvaluations.ts')
);

const { parsePgnGame, identifyOpening, getLegalMoveCount, normalizeFen, uciListToSan } =
  chessCore;
const { parseUciInfoLine, parseBestMoveLine } = engineCore;
const { analyzePly, computeGameAccuracy, computeEstimatedPerformanceRating } = analysisCore;
const { computeRequiredEvalPlies, buildWorkerChunks } = planReview;

function createStockfishCli(scriptPath) {
  const proc = spawn('node', [scriptPath], { stdio: ['pipe', 'pipe', 'pipe'] });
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

  const waitForPrefix = (prefix) =>
    new Promise((resolve) => {
      const fn = (line) => {
        if (line.startsWith(prefix)) {
          listeners.delete(fn);
          resolve(line);
        }
      };
      listeners.add(fn);
    });

  let applied = null;

  return {
    async init() {
      send('uci');
      await waitForPrefix('uciok');
      send('isready');
      await waitForPrefix('readyok');
    },
    async newGame() {
      send('ucinewgame');
      send('isready');
      await waitForPrefix('readyok');
    },
    async analyzePosition(fen, { depth, multipv, hashMb, resetHashBefore = false }) {
      if (resetHashBefore) {
        send('ucinewgame');
        send('isready');
        await waitForPrefix('readyok');
      }

      if (!applied || applied.hashMb !== hashMb) {
        send(`setoption name Hash value ${hashMb}`);
      }
      if (!applied || applied.multipv !== multipv) {
        send(`setoption name MultiPV value ${multipv}`);
      }
      applied = { hashMb, multipv };

      const sideToMove = fen.split(' ')[1] === 'b' ? 'b' : 'w';
      const pvMap = new Map();
      const t0 = performance.now();

      const result = await new Promise((resolve) => {
        const fn = (line) => {
          if (line.startsWith('info ')) {
            const parsed = parseUciInfoLine(line, sideToMove);
            if (parsed && parsed.score && parsed.pvUci && parsed.pvUci.length > 0) {
              const mpv = parsed.multipv ?? 1;
              pvMap.set(mpv, {
                multipv: mpv,
                depth: parsed.depth ?? 0,
                score: parsed.score,
                pvUci: parsed.pvUci,
                pvSan: uciListToSan(fen, parsed.pvUci.slice(0, 8)),
                nodes: parsed.nodes ?? 0,
                nps: parsed.nps ?? 0,
              });
            }
            return;
          }

          if (line.startsWith('bestmove ')) {
            listeners.delete(fn);
            const rawBest = parseBestMoveLine(line);
            const lines = Array.from(pvMap.values()).sort((a, b) => a.multipv - b.multipv);
            const bestMoveUci = rawBest ?? '';
            const bestMoveSan =
              bestMoveUci
                ? (lines[0]?.pvSan[0] ?? uciListToSan(fen, [bestMoveUci])[0] ?? bestMoveUci)
                : '';

            resolve({
              rawBestmoveWasNone: rawBest === null,
              evalResult: {
                fen,
                normalizedFen: normalizeFen(fen),
                depth: lines[0]?.depth ?? (rawBest === null ? 0 : depth),
                lines,
                bestMoveUci,
                bestMoveSan,
                timestamp: Date.now(),
                source: 'wasm-st',
              },
              metrics: {
                latency_ms: Number((performance.now() - t0).toFixed(2)),
                nps: lines[0]?.nps ?? 0,
                nodes: lines[0]?.nodes ?? 0,
              },
            });
          }
        };
        listeners.add(fn);
        send(`position fen ${fen}`);
        send(`go depth ${depth}`);
      });

      return result;
    },
    close() {
      try {
        proc.kill();
      } catch {
        // Ignore cleanup failures
      }
    },
  };
}

function buildNeutralEval(fen) {
  return {
    fen,
    normalizedFen: normalizeFen(fen),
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

const corpus = JSON.parse(readFileSync(CORPUS_PATH, 'utf8'));
const parsedCorpus = corpus.map((entry) => {
  const parsed = parsePgnGame(entry.pgn);
  const opening = identifyOpening(parsed.moves.map((m) => m.san));
  const bookPlies = opening?.bookPlies ?? 0;
  const legalCounts = parsed.moves.map((m) => getLegalMoveCount(m.fenBefore));
  return {
    ...entry,
    parsed,
    opening,
    bookPlies,
    legalCounts,
  };
});

const STAGES = [
  {
    id: 'ref_full_d20',
    label: 'Stockfish 19 Full d=20 (Fresh Hash, All Plies)',
    variant: 'full',
    depth: 20,
    multipv: 2,
    hashMb: 64,
    workers: 8,
    resetHashBefore: true,
    evaluateAllPlies: true,
  },
  {
    id: 'std_lite_d18_run1',
    label: 'Stockfish 19 Lite d=18 (Production Chunks, Run 1)',
    variant: 'lite',
    depth: 18,
    multipv: 2,
    hashMb: 32,
    workers: 8,
    resetHashBefore: false,
    evaluateAllPlies: false,
  },
  {
    id: 'std_lite_d18_run2',
    label: 'Stockfish 19 Lite d=18 (Production Chunks, Run 2)',
    variant: 'lite',
    depth: 18,
    multipv: 2,
    hashMb: 32,
    workers: 8,
    resetHashBefore: false,
    evaluateAllPlies: false,
  },
  {
    id: 'quick_lite_d12',
    label: 'Stockfish 19 Lite d=12 (Quick Preset)',
    variant: 'lite',
    depth: 12,
    multipv: 2,
    hashMb: 32,
    workers: 8,
    resetHashBefore: false,
    evaluateAllPlies: false,
  },
  {
    id: 'std_full_d18',
    label: 'Stockfish 19 Full d=18 (Full NNUE Chunks)',
    variant: 'full',
    depth: 18,
    multipv: 2,
    hashMb: 64,
    workers: 8,
    resetHashBefore: false,
    evaluateAllPlies: false,
  },
];

const ACTIVE_STAGES = argvStage ? STAGES.filter((s) => s.id === argvStage) : STAGES;
if (ACTIVE_STAGES.length === 0) {
  throw new Error(`Unknown --stage=${argvStage}`);
}

// Count total engine calls for accurate progress bar
const totalPositions = ACTIVE_STAGES.reduce((acc, st) => {
  return (
    acc +
    parsedCorpus.reduce((gAcc, g) => {
      if (st.evaluateAllPlies) return gAcc + g.parsed.moves.length + 1;
      return (
        gAcc +
        computeRequiredEvalPlies(g.parsed.initialFen, g.parsed.moves, g.bookPlies, g.legalCounts)
          .length
      );
    }, 0)
  );
}, 0);

const telemetry = createTelemetry({
  benchmark: 'Phase 5A Analysis Accuracy & EPR Audit',
  benchmarkType: 'stockfish',
  phase: 'Phase 5A',
  agent: 'AGY',
  total: totalPositions,
});

telemetry.runStart({
  config: {
    games: parsedCorpus.length,
    totalPliesPerStage: parsedCorpus.reduce((a, g) => a + g.parsed.moves.length, 0),
    stages: ACTIVE_STAGES.map((s) => s.id),
  },
  message: 'Starting Phase 5A PGN regression corpus audit',
});

let caseSeq = 0;
const stageResults = {};

async function runStage(stage) {
  telemetry.stageStart(stage.id, {
    config: {
      variant: stage.variant,
      depth: stage.depth,
      multipv: stage.multipv,
      workers: stage.workers,
      hashMb: stage.hashMb,
      freshHashPerPosition: stage.resetHashBefore,
    },
    message: stage.label,
  });

  const tStage0 = performance.now();
  const gameOutputs = [];
  let terminalNoneCount = 0;

  for (const game of parsedCorpus) {
    const moves = game.parsed.moves;
    const allPositions = [
      { ply: 0, fen: game.parsed.initialFen },
      ...moves.map((m) => ({ ply: m.ply, fen: m.fenAfter })),
    ];
    const requiredPositions = stage.evaluateAllPlies
      ? allPositions
      : computeRequiredEvalPlies(
          game.parsed.initialFen,
          moves,
          game.bookPlies,
          game.legalCounts
        );

    const chunks = buildWorkerChunks(requiredPositions, stage.workers);
    const engines = await Promise.all(
      chunks.map(async () => {
        const eng = createStockfishCli(ENGINE_SCRIPTS[stage.variant]);
        await eng.init();
        await eng.newGame();
        return eng;
      })
    );

    const evalsByPly = new Map();
    const evalWasSearched = new Set();
    let gameNodes = 0;
    let gameLatencySum = 0;

    await Promise.all(
      chunks.map(async (chunk, wIdx) => {
        const eng = engines[wIdx];
        for (const pos of chunk) {
          caseSeq += 1;
          const myCaseId = caseSeq;
          const relatedMove = pos.ply > 0 ? moves[pos.ply - 1] : null;
          telemetry.caseStart({
            caseId: myCaseId,
            caseLabel: `${game.id}#ply${pos.ply}`,
            variant: `SF19-${stage.variant} d=${stage.depth}`,
            fen: pos.fen,
            san: relatedMove?.san,
            uci: relatedMove?.uci,
            moveNumber: relatedMove?.moveNumber ?? 1,
            config: { depth: stage.depth, multipv: stage.multipv, worker: wIdx + 1 },
          });
          const res = await eng.analyzePosition(pos.fen, stage);
          evalsByPly.set(pos.ply, res.evalResult);
          evalWasSearched.add(pos.ply);
          if (res.rawBestmoveWasNone) terminalNoneCount += 1;
          gameNodes += res.metrics.nodes;
          gameLatencySum += res.metrics.latency_ms;

          telemetry.caseDone({
            caseId: myCaseId,
            caseLabel: `${game.id}#ply${pos.ply}`,
            variant: `SF19-${stage.variant} d=${stage.depth}`,
            fen: pos.fen,
            san: relatedMove?.san,
            outcome: 'passed',
            metrics: res.metrics,
          });
        }
      })
    );

    engines.forEach((e) => e.close());

    const plies = [];
    for (let i = 0; i < moves.length; i++) {
      const move = moves[i];
      const legalCount = game.legalCounts[i];
      const isBook = move.ply <= game.bookPlies;
      const evalBefore = evalsByPly.get(move.ply - 1) ?? buildNeutralEval(move.fenBefore);
      const evalAfter = evalsByPly.get(move.ply) ?? buildNeutralEval(move.fenAfter);

      const analyzed = analyzePly({
        move,
        evalBefore,
        evalAfter,
        isBook,
        legalMoveCount: legalCount,
      });

      plies.push({
        ...analyzed,
        hadSearchedBefore: evalWasSearched.has(move.ply - 1),
        hadSearchedAfter: evalWasSearched.has(move.ply),
        legalMoveCount: legalCount,
      });
    }

    const whiteAll = plies.filter((p) => p.side === 'w').map((p) => p.accuracy);
    const blackAll = plies.filter((p) => p.side === 'b').map((p) => p.accuracy);
    const whiteNonTrivial = plies
      .filter((p) => p.side === 'w' && p.classification !== 'book' && p.classification !== 'forced')
      .map((p) => p.accuracy);
    const blackNonTrivial = plies
      .filter((p) => p.side === 'b' && p.classification !== 'book' && p.classification !== 'forced')
      .map((p) => p.accuracy);

    const whiteAccAll = computeGameAccuracy(whiteAll);
    const blackAccAll = computeGameAccuracy(blackAll);
    const whiteAccNonTrivial =
      whiteNonTrivial.length > 0 ? computeGameAccuracy(whiteNonTrivial) : whiteAccAll;
    const blackAccNonTrivial =
      blackNonTrivial.length > 0 ? computeGameAccuracy(blackNonTrivial) : blackAccAll;

    const whiteEPR = computeEstimatedPerformanceRating({
      opponentElo: game.parsed.blackElo,
      result: game.parsed.result,
      side: 'w',
      gameAccuracy: whiteAccAll,
    });
    const blackEPR = computeEstimatedPerformanceRating({
      opponentElo: game.parsed.whiteElo,
      result: game.parsed.result,
      side: 'b',
      gameAccuracy: blackAccAll,
    });

    const tierCounts = { w: {}, b: {} };
    for (const p of plies) {
      tierCounts[p.side][p.classification] = (tierCounts[p.side][p.classification] ?? 0) + 1;
    }

    gameOutputs.push({
      id: game.id,
      title: game.title,
      category: game.category,
      whiteElo: game.parsed.whiteElo ?? null,
      blackElo: game.parsed.blackElo ?? null,
      result: game.parsed.result,
      plyCount: moves.length,
      searchedPositions: requiredPositions.length,
      bookPlies: game.bookPlies,
      whiteAccAll,
      blackAccAll,
      whiteAccNonTrivial,
      blackAccNonTrivial,
      whiteEPR,
      blackEPR,
      tierCounts,
      plies,
      gameNodes,
      gameLatencyMs: Math.round(gameLatencySum),
    });
  }

  const stageElapsedMs = Math.round(performance.now() - tStage0);
  stageResults[stage.id] = {
    stage,
    elapsedMs: stageElapsedMs,
    terminalNoneCount,
    games: gameOutputs,
  };

  telemetry.stageDone(stage.id, {
    metrics: { elapsed_ms: stageElapsedMs, terminal_none_count: terminalNoneCount },
    message: `${stage.id} finished in ${(stageElapsedMs / 1000).toFixed(1)}s`,
  });
}

try {
  for (const stage of ACTIVE_STAGES) {
    await runStage(stage);
  }

  // Compute comparison metrics vs ref_full_d20 when ref_full_d20 was executed
  const comparisons = {};
  if (stageResults.ref_full_d20) {
    const refGames = stageResults.ref_full_d20.games;
    for (const stage of ACTIVE_STAGES) {
      const curGames = stageResults[stage.id].games;
      let totalPlies = 0;
      let exactMatch = 0;
      let accAbsDiffSum = 0;
      let accPairs = 0;
      const confusion = {};
      const diffs = [];

      for (let gi = 0; gi < refGames.length; gi++) {
        const rg = refGames[gi];
        const cg = curGames[gi];

        accAbsDiffSum +=
          Math.abs(rg.whiteAccAll - cg.whiteAccAll) +
          Math.abs(rg.blackAccAll - cg.blackAccAll);
        accPairs += 2;

        for (let pi = 0; pi < rg.plies.length; pi++) {
          const rp = rg.plies[pi];
          const cp = cg.plies[pi];
          totalPlies += 1;
          if (rp.classification === cp.classification) {
            exactMatch += 1;
          } else if (diffs.length < 60) {
            diffs.push({
              gameId: rg.id,
              ply: rp.ply,
              san: rp.san,
              refCls: rp.classification,
              curCls: cp.classification,
              refWpl: Number(rp.winProbLoss.toFixed(2)),
              curWpl: Number(cp.winProbLoss.toFixed(2)),
            });
          }
          confusion[rp.classification] = confusion[rp.classification] ?? {};
          confusion[rp.classification][cp.classification] =
            (confusion[rp.classification][cp.classification] ?? 0) + 1;
        }
      }

      comparisons[stage.id] = {
        agreementPct: Number(((exactMatch / totalPlies) * 100).toFixed(2)),
        exactMatch,
        totalPlies,
        meanAbsAccuracyDiff: Number((accAbsDiffSum / accPairs).toFixed(2)),
        confusion,
        sampleDiffs: diffs,
      };
    }
  }

  // Run-to-run consistency between std_lite_d18_run1 and std_lite_d18_run2
  let r2rSummary = null;
  if (stageResults.std_lite_d18_run1 && stageResults.std_lite_d18_run2) {
    const r1 = stageResults.std_lite_d18_run1.games;
    const r2 = stageResults.std_lite_d18_run2.games;
    let r2rSame = 0;
    let r2rTotal = 0;
    const r2rDiffs = [];
    for (let gi = 0; gi < r1.length; gi++) {
      for (let pi = 0; pi < r1[gi].plies.length; pi++) {
        r2rTotal += 1;
        const p1 = r1[gi].plies[pi];
        const p2 = r2[gi].plies[pi];
        if (p1.classification === p2.classification) {
          r2rSame += 1;
        } else {
          r2rDiffs.push({
            gameId: r1[gi].id,
            ply: p1.ply,
            san: p1.san,
            run1: p1.classification,
            run2: p2.classification,
          });
        }
      }
    }
    r2rSummary = {
      exactMatch: r2rSame,
      totalPlies: r2rTotal,
      agreementPct: Number(((r2rSame / r2rTotal) * 100).toFixed(2)),
      diffs: r2rDiffs,
    };
  }

  const summary = {
    generatedAt: new Date().toISOString(),
    corpusGames: parsedCorpus.length,
    totalPlies: parsedCorpus.reduce((a, g) => a + g.parsed.moves.length, 0),
    comparisonsVsRefFullD20: comparisons,
    runToRunConsistencyStdLiteD18: r2rSummary,
    perGameSummaryByStage: Object.fromEntries(
      Object.entries(stageResults).map(([sid, sdata]) => [
        sid,
        {
          elapsedMs: sdata.elapsedMs,
          terminalNoneCount: sdata.terminalNoneCount,
          games: sdata.games.map(({ plies: _plies, ...rest }) => ({
            ...rest,
            neutralFallbackBeforeCount: _plies.filter(
              (p) => !p.hadSearchedBefore && p.classification !== 'book'
            ).length,
            neutralFallbackAfterCount: _plies.filter(
              (p) => !p.hadSearchedAfter && p.classification !== 'book'
            ).length,
          })),
        },
      ])
    ),
    stages: stageResults,
  };

  mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  writeFileSync(OUTPUT_PATH, JSON.stringify(summary, null, 2), 'utf8');

  telemetry.runDone({
    message: 'Phase 5A corpus benchmark complete',
    metrics: {
      total_plies: summary.totalPlies,
      std_lite_agreement_pct: comparisons.std_lite_d18_run1?.agreementPct ?? null,
      run_to_run_pct: r2rSummary?.agreementPct ?? null,
    },
  });

  console.log(
    JSON.stringify(
      {
        comparisonsVsRefFullD20: Object.fromEntries(
          Object.entries(comparisons).map(([k, v]) => [
            k,
            {
              agreementPct: v.agreementPct,
              exactMatch: v.exactMatch,
              totalPlies: v.totalPlies,
              meanAbsAccuracyDiff: v.meanAbsAccuracyDiff,
              confusion: v.confusion,
            },
          ])
        ),
        runToRunConsistencyStdLiteD18: r2rSummary,
        perGameSummaryByStage: summary.perGameSummaryByStage,
      },
      null,
      2
    )
  );
} catch (err) {
  telemetry.error(err?.message || String(err));
  telemetry.runCancelled({ message: err?.message || 'Failed' });
  throw err;
} finally {
  await vite.close();
}
