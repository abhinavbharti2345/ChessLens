import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { performance } from 'node:perf_hooks';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../../apps/web/node_modules/vite/dist/node/index.js';
import { createTelemetry } from '../../tools/benchmark-monitor/adapters/telemetry.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');

const PHASE5A_CORPUS_PATH = path.join(REPO_ROOT, 'tests/fixtures/accuracy-audit-corpus.json');
const INDEP_CORPUS_PATH = path.join(REPO_ROOT, 'tests/fixtures/adaptive-validation-games.json');
const DEFAULT_OUT = path.join(REPO_ROOT, 'tests/benchmarks/adaptive_benchmark_results.json');

const argSubset = process.argv.find((a) => a.startsWith('--subset='))?.split('=')[1] ?? 'all';
const skipRef = process.argv.includes('--no-ref');
const argOut = process.argv.find((a) => a.startsWith('--out='))?.split('=')[1] ?? null;
const OUTPUT_PATH = argOut ? path.resolve(REPO_ROOT, argOut) : DEFAULT_OUT;

const ENGINE_SCRIPTS = {
  lite: path.join(REPO_ROOT, 'apps/web/node_modules/stockfish/bin/stockfish-19-lite-single.js'),
  full: path.join(REPO_ROOT, 'apps/web/node_modules/stockfish/bin/stockfish-19-single.js'),
};

const vite = await createServer({
  configFile: path.join(REPO_ROOT, 'apps/web/vite.config.ts'),
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'silent',
});

const chessCore = await vite.ssrLoadModule(path.join(REPO_ROOT, 'packages/chess-core/src/index.ts'));
const engineCore = await vite.ssrLoadModule(path.join(REPO_ROOT, 'packages/engine-core/src/index.ts'));
const analysisCore = await vite.ssrLoadModule(
  path.join(REPO_ROOT, 'packages/analysis-core/src/index.ts')
);
const sharedConfig = await vite.ssrLoadModule(
  path.join(REPO_ROOT, 'packages/shared-config/src/index.ts')
);
const planReview = await vite.ssrLoadModule(
  path.join(REPO_ROOT, 'apps/web/src/features/game-review/utils/planReviewEvaluations.ts')
);

const { Chess } = await import('../../apps/web/node_modules/chess.js/dist/esm/chess.js');
const { parsePgnGame, identifyOpening, getLegalMoveCount, normalizeFen, uciListToSan } =
  chessCore;
const { parseUciInfoLine, parseBestMoveLine } = engineCore;
const {
  analyzePly,
  computeGameAccuracy,
  computeEstimatedPerformanceRating,
  resolvePlyEvalWithOrigin,
  selectAdaptivePass2Plies,
} = analysisCore;
const { ADAPTIVE_ANALYSIS_DEFAULTS } = sharedConfig;
const { computeRequiredEvalPlies, buildWorkerChunks } = planReview;

function snapshotCpu() {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const c of cpus) {
    idle += c.times.idle;
    total += c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq;
  }
  return { idle, total };
}

function cpuPercentBetween(a, b) {
  const totalDiff = b.total - a.total;
  const idleDiff = b.idle - a.idle;
  if (totalDiff <= 0) return 0;
  return Number((((totalDiff - idleDiff) / totalDiff) * 100).toFixed(1));
}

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
    pid: proc.pid,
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
      const pv1History = [];
      const t0 = performance.now();

      return new Promise((resolve) => {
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
              if (mpv === 1 && (parsed.depth ?? 0) >= 6 && parsed.pvUci[0]) {
                const cpEquiv =
                  parsed.score.type === 'cp'
                    ? Math.max(-1500, Math.min(1500, parsed.score.value))
                    : parsed.score.value > 0
                      ? 1500
                      : -1500;
                pv1History.push({
                  depth: parsed.depth ?? 0,
                  bestMove: parsed.pvUci[0],
                  cpEquiv,
                });
              }
            }
            return;
          }

          if (line.startsWith('bestmove ')) {
            listeners.delete(fn);
            const rawBest = parseBestMoveLine(line);
            const lines = Array.from(pvMap.values()).sort((a, b) => a.multipv - b.multipv);
            const bestMoveUci = rawBest ?? '';
            const bestMoveSan = bestMoveUci
              ? (lines[0]?.pvSan[0] ?? uciListToSan(fen, [bestMoveUci])[0] ?? bestMoveUci)
              : '';

            const recent = pv1History.slice(-4);
            let bestMoveChanges = 0;
            let maxScoreDriftCp = 0;
            for (let i = 1; i < recent.length; i++) {
              if (recent[i].bestMove !== recent[i - 1].bestMove) bestMoveChanges += 1;
              maxScoreDriftCp = Math.max(
                maxScoreDriftCp,
                Math.abs(recent[i].cpEquiv - recent[i - 1].cpEquiv)
              );
            }

            let finalLines = lines;
            if (!rawBest && finalLines.length === 0) {
              let termScore = { type: 'cp', value: 0 };
              try {
                const ch = new Chess(fen);
                if (ch.isCheckmate()) {
                  termScore = {
                    type: 'mate',
                    value: sideToMove === 'w' ? -1 : 1,
                    isCheckmate: true,
                  };
                }
              } catch {
                // Keep neutral draw
              }
              finalLines = [
                {
                  multipv: 1,
                  depth: 0,
                  score: termScore,
                  pvUci: [],
                  pvSan: [],
                  nodes: 0,
                  nps: 0,
                },
              ];
            }

            resolve({
              evalResult: {
                fen,
                normalizedFen: normalizeFen(fen),
                depth: rawBest ? (lines[0]?.depth ?? depth) : 0,
                lines: finalLines,
                bestMoveUci,
                bestMoveSan,
                timestamp: Date.now(),
                source: 'wasm-st',
                stability: {
                  bestMoveChanges,
                  maxScoreDriftCp,
                  unstable:
                    maxScoreDriftCp >= 65 || (bestMoveChanges >= 2 && maxScoreDriftCp >= 35),
                },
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
    },
    close() {
      try {
        proc.kill();
      } catch {
        // Ignore cleanup
      }
    },
  };
}

const phase5aCorpus = JSON.parse(readFileSync(PHASE5A_CORPUS_PATH, 'utf8')).map((g) => ({
  ...g,
  corpusGroup: 'phase5a',
}));
const indepCorpus = JSON.parse(readFileSync(INDEP_CORPUS_PATH, 'utf8')).map((g) => ({
  ...g,
  corpusGroup: 'independent',
}));

const rawCorpus =
  argSubset === 'indep'
    ? indepCorpus
    : argSubset === 'phase5a'
      ? phase5aCorpus
      : [...phase5aCorpus, ...indepCorpus];

const parsedCorpus = rawCorpus.map((entry) => {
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
    id: 'fixed_lite_d18',
    label: 'Fixed Depth Standard (SF19 Lite d=18, 8w)',
    mode: 'fixed',
    variant: 'lite',
    depth: 18,
    multipv: 2,
    hashMb: 32,
    workers: 8,
    resetHashBefore: false,
    evaluateAllPlies: false,
  },
  {
    id: 'adaptive_lite_d18_run1',
    label: 'Adaptive Two-Pass Standard (Pass1 d=12 -> Pass2 d=18, 8w, Run 1)',
    mode: 'adaptive',
    variant: 'lite',
    pass1Depth: ADAPTIVE_ANALYSIS_DEFAULTS.PASS1_DEPTH,
    depth: 18,
    multipv: 2,
    hashMb: 32,
    workers: 8,
    resetHashBefore: false,
    evaluateAllPlies: false,
  },
  {
    id: 'adaptive_lite_d18_run2',
    label: 'Adaptive Two-Pass Standard (Pass1 d=12 -> Pass2 d=18, 8w, Run 2)',
    mode: 'adaptive',
    variant: 'lite',
    pass1Depth: ADAPTIVE_ANALYSIS_DEFAULTS.PASS1_DEPTH,
    depth: 18,
    multipv: 2,
    hashMb: 32,
    workers: 8,
    resetHashBefore: false,
    evaluateAllPlies: false,
  },
  ...(!skipRef
    ? [
        {
          id: 'ref_full_d20',
          label: 'High-Budget Reference (SF19 Full d=20, Fresh Hash, All Plies)',
          mode: 'fixed',
          variant: 'full',
          depth: 20,
          multipv: 2,
          hashMb: 64,
          workers: 8,
          resetHashBefore: true,
          evaluateAllPlies: true,
        },
      ]
    : []),
];

const totalPliesCount = parsedCorpus.reduce((a, g) => a + g.parsed.moves.length, 0);

const telemetry = createTelemetry({
  benchmark: 'Phase 5B Adaptive Two-Pass Validation',
  benchmarkType: 'stockfish',
  phase: 'Phase 5B',
  agent: 'AGY',
  total: STAGES.length * parsedCorpus.length,
});

telemetry.runStart({
  config: {
    subset: argSubset,
    games: parsedCorpus.length,
    totalPlies: totalPliesCount,
    stages: STAGES.map((s) => s.id),
  },
  message: 'Starting Phase 5B Adaptive Two-Pass benchmark',
});

let caseSeq = 0;
const stageResults = {};

async function runStage(stage) {
  telemetry.stageStart(stage.id, {
    config: {
      mode: stage.mode,
      variant: stage.variant,
      pass1Depth: stage.pass1Depth ?? stage.depth,
      depth: stage.depth,
      workers: stage.workers,
    },
    message: stage.label,
  });

  const cpuStart = snapshotCpu();
  const tStage0 = performance.now();
  const gameOutputs = [];
  let totalSearchCount = 0;
  let totalBaselineReqCount = 0;
  let totalPass2Count = 0;
  let totalNodes = 0;

  for (const game of parsedCorpus) {
    caseSeq += 1;
    const myCaseId = caseSeq;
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
    totalBaselineReqCount += requiredPositions.length;

    const firstEvalPos = requiredPositions[0]?.fen ?? game.parsed.initialFen;
    telemetry.caseStart({
      caseId: myCaseId,
      caseLabel: game.id,
      variant: `${stage.mode}-${stage.variant} d=${stage.depth}`,
      fen: firstEvalPos,
      config: { depth: stage.depth, mode: stage.mode, plies: moves.length },
    });

    const tGame0 = performance.now();
    const engines = await Promise.all(
      Array.from({ length: Math.min(stage.workers, Math.max(1, requiredPositions.length)) }, async () => {
        const e = createStockfishCli(ENGINE_SCRIPTS[stage.variant]);
        await e.init();
        await e.newGame();
        return e;
      })
    );

    const evalsByPly = new Map();
    const searchOriginsByPly = new Map();
    const passUsedByPly = new Map();
    let gameNodes = 0;
    let gameSearchCalls = 0;

    const runPool = async (items, defaultDepth, defaultMultiPV, passNum) => {
      const chunks = buildWorkerChunks(
        items.map((it) => ({ ply: it.ply, fen: it.fen })),
        engines.length
      );
      const itemMap = new Map(items.map((it) => [it.ply, it]));
      await Promise.all(
        chunks.map(async (chunk, idx) => {
          const eng = engines[idx];
          for (const pos of chunk) {
            const meta = itemMap.get(pos.ply);
            const res = await eng.analyzePosition(pos.fen, {
              depth: meta?.requiredDepth ?? defaultDepth,
              multipv: meta?.requiredMultiPV ?? defaultMultiPV,
              hashMb: stage.hashMb,
              resetHashBefore: stage.resetHashBefore,
            });
            evalsByPly.set(pos.ply, res.evalResult);
            searchOriginsByPly.set(pos.ply, 'searched');
            passUsedByPly.set(pos.ply, passNum);
            gameNodes += res.metrics.nodes;
            gameSearchCalls += 1;
          }
        })
      );
    };

    const isDrawAfter = (fen) => {
      try {
        const c = new Chess(fen);
        return c.isStalemate() || c.isDraw();
      } catch {
        return false;
      }
    };

    const pass1Depth = stage.mode === 'adaptive' ? stage.pass1Depth : stage.depth;
    await runPool(requiredPositions, pass1Depth, stage.multipv, 1);

    let adaptiveSummary = null;
    if (stage.mode === 'adaptive') {
      const plan = selectAdaptivePass2Plies({
        initialFen: game.parsed.initialFen,
        moves,
        bookPlies: game.bookPlies,
        legalCounts: game.legalCounts,
        pass1Evals: evalsByPly,
        pass1Origins: searchOriginsByPly,
        requiredBasePositionsCount: requiredPositions.length,
        targetDepth: stage.depth,
        targetMultipv: stage.multipv,
        drawAfterMove: isDrawAfter,
      });
      adaptiveSummary = plan.summary;
      totalPass2Count += plan.pass2Targets.length;
      if (plan.pass2Targets.length > 0) {
        await runPool(plan.pass2Targets, stage.depth, stage.multipv, 2);
      }
    }

    engines.forEach((e) => e.close());
    const gameElapsedMs = Math.round(performance.now() - tGame0);
    totalSearchCount += gameSearchCalls;
    totalNodes += gameNodes;

    const plies = [];
    for (let i = 0; i < moves.length; i++) {
      const move = moves[i];
      const legalCount = game.legalCounts[i];
      const isBook = move.ply <= game.bookPlies;
      const { evalBefore, evalAfter, evalOrigin } = resolvePlyEvalWithOrigin({
        evalsByPly,
        searchOriginsByPly,
        move,
        legalMoveCount: legalCount,
        isDrawAfter: isDrawAfter(move.fenAfter),
      });

      plies.push(
        analyzePly({
          move,
          evalBefore,
          evalAfter,
          isBook,
          legalMoveCount: legalCount,
          evalOrigin,
          analysisDepth: evalAfter.depth || evalBefore.depth || undefined,
          passUsed: passUsedByPly.get(move.ply) ?? passUsedByPly.get(move.ply - 1),
        })
      );
    }

    const isEval = (p) => p.classification !== 'book' && p.classification !== 'forced';
    const wEval = plies.filter((p) => p.side === 'w' && isEval(p)).map((p) => p.accuracy);
    const bEval = plies.filter((p) => p.side === 'b' && isEval(p)).map((p) => p.accuracy);
    const wAll = plies.filter((p) => p.side === 'w').map((p) => p.accuracy);
    const bAll = plies.filter((p) => p.side === 'b').map((p) => p.accuracy);

    const whiteAcc = computeGameAccuracy(wEval.length > 0 ? wEval : wAll);
    const blackAcc = computeGameAccuracy(bEval.length > 0 ? bEval : bAll);
    const whiteEPR = computeEstimatedPerformanceRating({
      opponentElo: game.parsed.blackElo,
      result: game.parsed.result,
      side: 'w',
      gameAccuracy: whiteAcc,
    });
    const blackEPR = computeEstimatedPerformanceRating({
      opponentElo: game.parsed.whiteElo,
      result: game.parsed.result,
      side: 'b',
      gameAccuracy: blackAcc,
    });

    telemetry.caseDone({
      caseId: myCaseId,
      caseLabel: game.id,
      variant: `${stage.mode}-${stage.variant} d=${stage.depth}`,
      fen: moves[moves.length - 1]?.fenAfter ?? game.parsed.initialFen,
      san: moves[moves.length - 1]?.san,
      outcome: 'passed',
      metrics: { latency_ms: gameElapsedMs, nodes: gameNodes },
    });

    gameOutputs.push({
      id: game.id,
      corpusGroup: game.corpusGroup,
      plyCount: moves.length,
      requiredBasePositions: requiredPositions.length,
      searchCalls: gameSearchCalls,
      pass2Positions: adaptiveSummary?.pass2PositionCount ?? 0,
      escalatedMoves: adaptiveSummary?.escalatedMoveCount ?? 0,
      elapsedMs: gameElapsedMs,
      nodes: gameNodes,
      whiteAcc,
      blackAcc,
      whiteEPR,
      blackEPR,
      plies,
    });
  }

  const stageElapsedMs = Math.round(performance.now() - tStage0);
  const cpuPct = cpuPercentBetween(cpuStart, snapshotCpu());
  const rssMb = Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1));

  stageResults[stage.id] = {
    stage,
    elapsedMs: stageElapsedMs,
    cpuUtilPct: cpuPct,
    coordinatorRssMb: rssMb,
    totalNodes,
    totalBaselineReqCount,
    totalSearchCount,
    totalPass2Count,
    games: gameOutputs,
  };

  telemetry.stageDone(stage.id, {
    metrics: {
      elapsed_ms: stageElapsedMs,
      cpu_pct: cpuPct,
      search_calls: totalSearchCount,
      pass2_calls: totalPass2Count,
    },
    message: `${stage.id} finished in ${(stageElapsedMs / 1000).toFixed(1)}s`,
  });
}

function compareStages(baseGames, targetGames, subsetFilter = null) {
  let totalPlies = 0;
  let exactMatch = 0;
  let accDiffSum = 0;
  let accCount = 0;
  let baseBlunders = 0;
  let targetFoundBlunders = 0;
  let missedMates = 0;
  let bgMatch = { brilliantBase: 0, brilliantMatch: 0, greatBase: 0, greatMatch: 0 };
  const diffs = [];

  for (let gi = 0; gi < baseGames.length; gi++) {
    const bg = baseGames[gi];
    const tg = targetGames[gi];
    if (subsetFilter && bg.corpusGroup !== subsetFilter) continue;

    accDiffSum += Math.abs(bg.whiteAcc - tg.whiteAcc) + Math.abs(bg.blackAcc - tg.blackAcc);
    accCount += 2;

    for (let pi = 0; pi < bg.plies.length; pi++) {
      const bp = bg.plies[pi];
      const tp = tg.plies[pi];
      totalPlies += 1;
      if (bp.classification === tp.classification) exactMatch += 1;
      else if (diffs.length < 50) {
        diffs.push({
          gameId: bg.id,
          ply: bp.ply,
          san: bp.san,
          base: bp.classification,
          target: tp.classification,
          baseWpl: Number(bp.winProbLoss.toFixed(2)),
          targetWpl: Number(tp.winProbLoss.toFixed(2)),
        });
      }

      if (bp.classification === 'blunder') {
        baseBlunders += 1;
        if (tp.classification === 'blunder') targetFoundBlunders += 1;
      }
      if (bp.evalBefore.type === 'mate' && bp.classification === 'blunder' && tp.classification !== 'blunder') {
        missedMates += 1;
      }
      if (bp.classification === 'brilliant') {
        bgMatch.brilliantBase += 1;
        if (tp.classification === 'brilliant') bgMatch.brilliantMatch += 1;
      }
      if (bp.classification === 'great') {
        bgMatch.greatBase += 1;
        if (tp.classification === 'great') bgMatch.greatMatch += 1;
      }
    }
  }

  return {
    totalPlies,
    exactMatch,
    agreementPct: Number(((exactMatch / Math.max(1, totalPlies)) * 100).toFixed(2)),
    meanAbsAccuracyDiff: Number((accDiffSum / Math.max(1, accCount)).toFixed(2)),
    blunderRecall: `${targetFoundBlunders}/${baseBlunders}`,
    missedMateErrors: missedMates,
    brilliantAgreement: `${bgMatch.brilliantMatch}/${bgMatch.brilliantBase}`,
    greatAgreement: `${bgMatch.greatMatch}/${bgMatch.greatBase}`,
    sampleDiffs: diffs,
  };
}

try {
  for (const st of STAGES) {
    await runStage(st);
  }

  const fixed = stageResults.fixed_lite_d18;
  const adap1 = stageResults.adaptive_lite_d18_run1;
  const adap2 = stageResults.adaptive_lite_d18_run2;
  const ref = stageResults.ref_full_d20;

  const speedupPct = Number((((fixed.elapsedMs - adap1.elapsedMs) / fixed.elapsedMs) * 100).toFixed(2));
  const pass2PctOfBase = Number(((adap1.totalPass2Count / adap1.totalBaselineReqCount) * 100).toFixed(2));
  const nodeReductionPct = Number((((fixed.totalNodes - adap1.totalNodes) / fixed.totalNodes) * 100).toFixed(2));

  const report = {
    generatedAt: new Date().toISOString(),
    subset: argSubset,
    games: parsedCorpus.length,
    totalPlies: totalPliesCount,
    timings: Object.fromEntries(
      Object.entries(stageResults).map(([k, v]) => [
        k,
        {
          elapsedMs: v.elapsedMs,
          cpuUtilPct: v.cpuUtilPct,
          coordinatorRssMb: v.coordinatorRssMb,
          totalNodes: v.totalNodes,
          totalBaselineReqCount: v.totalBaselineReqCount,
          totalSearchCount: v.totalSearchCount,
          totalPass2Count: v.totalPass2Count,
        },
      ])
    ),
    adaptiveEfficiency: {
      speedupPctVsFixed: speedupPct,
      speedupRatioVsFixed: Number((fixed.elapsedMs / adap1.elapsedMs).toFixed(2)),
      pass2EscalationRatePct: pass2PctOfBase,
      nodeReductionPctVsFixed: nodeReductionPct,
    },
    comparisons: {
      adaptiveRun1VsFixed: compareStages(fixed.games, adap1.games),
      adaptiveRun1VsFixed_phase5aOnly: argSubset === 'all' ? compareStages(fixed.games, adap1.games, 'phase5a') : null,
      adaptiveRun1VsFixed_indepOnly: argSubset === 'all' ? compareStages(fixed.games, adap1.games, 'independent') : null,
      adaptiveRunToRun: compareStages(adap1.games, adap2.games),
      ...(ref
        ? {
            fixedVsRefFullD20: compareStages(ref.games, fixed.games),
            adaptiveRun1VsRefFullD20: compareStages(ref.games, adap1.games),
          }
        : {}),
    },
    perGameComparison: adap1.games.map((ag, idx) => {
      const fg = fixed.games[idx];
      return {
        id: ag.id,
        corpusGroup: ag.corpusGroup,
        plies: ag.plyCount,
        fixedMs: fg.elapsedMs,
        adaptiveMs: ag.elapsedMs,
        speedupPct: Number((((fg.elapsedMs - ag.elapsedMs) / fg.elapsedMs) * 100).toFixed(1)),
        pass2Positions: ag.pass2Positions,
        basePositions: ag.requiredBasePositions,
        fixedAcc: [fg.whiteAcc, fg.blackAcc],
        adaptiveAcc: [ag.whiteAcc, ag.blackAcc],
      };
    }),
  };

  mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  writeFileSync(OUTPUT_PATH, JSON.stringify({ ...report, stages: stageResults }, null, 2), 'utf8');

  telemetry.runDone({
    message: `Phase 5B benchmark complete (${speedupPct}% speedup vs Fixed)`,
    metrics: {
      speedup_pct: speedupPct,
      pass2_escalation_pct: pass2PctOfBase,
      agree_vs_fixed: report.comparisons.adaptiveRun1VsFixed.agreementPct,
      agree_vs_ref: report.comparisons.adaptiveRun1VsRefFullD20?.agreementPct ?? null,
    },
  });

  console.log(JSON.stringify(report, null, 2));
} catch (err) {
  telemetry.error(err?.message || String(err));
  telemetry.runCancelled({ message: err?.message || 'Benchmark failed' });
  throw err;
} finally {
  await vite.close();
}
