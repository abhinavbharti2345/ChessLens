import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../../../apps/web/node_modules/vite/dist/node/index.js';
import { createTelemetry } from '../../../tools/benchmark-monitor/adapters/telemetry.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../..');

function argValue(flag, fallback = null) {
  const match = process.argv.find((a) => a.startsWith(`${flag}=`));
  return match ? match.slice(flag.length + 1) : fallback;
}

const inputPath = path.resolve(REPO_ROOT, argValue('--input', 'tests/benchmarks/epr/dev_games.jsonl'));
const outputPath = path.resolve(REPO_ROOT, argValue('--out', 'tests/benchmarks/epr/dev_features.json'));
const engineArg = argValue('--engine', 'native'); // native | wasm-lite | wasm-full
const nativeBinaryArg = argValue('--native-binary', null);
const depth = Number(argValue('--depth', '12'));
const multipv = Number(argValue('--multipv', '2'));
const hashMb = Number(argValue('--hash', '32'));
const threads = Number(argValue('--threads', '1'));
const analysisMode = argValue('--mode', 'fixed');
const maxGames = Number(argValue('--max-games', '0'));

if (analysisMode !== 'fixed') {
  throw new Error(`Unsupported --mode=${analysisMode}. Phase 8B.1 extractor executes fixed-depth passes only.`);
}

const DEFAULT_WASM_SCRIPTS = {
  'wasm-lite': path.join(REPO_ROOT, 'apps/web/node_modules/stockfish/bin/stockfish-19-lite-single.js'),
  'wasm-full': path.join(REPO_ROOT, 'apps/web/node_modules/stockfish/bin/stockfish-19-single.js'),
};

async function sha256File(filePath) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
}

function nonPawnMaterialCount(board) {
  const vals = { n: 3, b: 3, r: 5, q: 9 };
  let total = 0;
  for (const row of board.board()) {
    for (const sq of row) {
      if (sq && vals[sq.type]) total += vals[sq.type];
    }
  }
  return total;
}

function createUciEngine(command, args, engineLabel, sourceKind) {
  const proc = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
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
  const waitPrefix = (prefix, timeoutMs = 30_000) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        listeners.delete(onLine);
        reject(new Error(`Timed out waiting for ${prefix}`));
      }, timeoutMs);
      const onLine = (line) => {
        if (line.startsWith(prefix)) {
          clearTimeout(timer);
          listeners.delete(onLine);
          resolve(line);
        }
      };
      listeners.add(onLine);
    });

  let engineName = engineLabel;
  let evalFile = null;
  let appliedKey = null;

  return {
    sourceKind,
    async init() {
      send('uci');
      const lines = [];
      const capture = (line) => lines.push(line);
      listeners.add(capture);
      await waitPrefix('uciok');
      listeners.delete(capture);
      for (const line of lines) {
        if (line.startsWith('id name ')) engineName = line.slice(8).trim();
        if (line.startsWith('option name EvalFile ') && line.includes(' default ')) {
          evalFile = line.split(' default ')[1].trim();
        }
      }
      send(`setoption name Threads value ${threads}`);
      send(`setoption name Hash value ${hashMb}`);
      send(`setoption name MultiPV value ${multipv}`);
      send('isready');
      await waitPrefix('readyok');
      appliedKey = `${threads}:${hashMb}:${multipv}`;
      return { engineName, evalFile };
    },
    async newGame() {
      send('ucinewgame');
      send('isready');
      await waitPrefix('readyok');
    },
    async analyze({ fen, history, targetDepth, targetMultipv, parseUciInfoLine, parseBestMoveLine, normalizeFen, uciListToSan, Chess }) {
      const cfgKey = `${threads}:${hashMb}:${targetMultipv}`;
      if (appliedKey !== cfgKey) {
        send(`setoption name MultiPV value ${targetMultipv}`);
        send('isready');
        await waitPrefix('readyok');
        appliedKey = cfgKey;
      }
      const sideToMove = fen.split(' ')[1] === 'b' ? 'b' : 'w';
      const pvMap = new Map();
      let maxNodesSeen = 0;
      const onLine = (line) => {
        if (line.startsWith('info ')) {
          const parsed = parseUciInfoLine(line, sideToMove);
          if (parsed && parsed.nodes && parsed.nodes > maxNodesSeen) maxNodesSeen = parsed.nodes;
          if (parsed && parsed.score && parsed.pvUci?.length) {
            pvMap.set(parsed.multipv ?? 1, {
              multipv: parsed.multipv ?? 1,
              depth: parsed.depth ?? 0,
              score: parsed.score,
              pvUci: parsed.pvUci,
              pvSan: uciListToSan(fen, parsed.pvUci.slice(0, 8)),
              nodes: parsed.nodes ?? 0,
              nps: parsed.nps ?? 0,
            });
          }
        }
      };
      listeners.add(onLine);
      const posCmd =
        history?.initialFen && history.moves?.length
          ? `position fen ${history.initialFen} moves ${history.moves.join(' ')}`
          : `position fen ${fen}`;
      const t0 = performance.now();
      send(posCmd);
      send(`go depth ${targetDepth}`);
      const bestLine = await waitPrefix('bestmove ', 90_000);
      const latencyMs = performance.now() - t0;
      listeners.delete(onLine);

      const lines = Array.from(pvMap.values()).sort((a, b) => a.multipv - b.multipv);
      const bestMoveUci = bestLine.split(/\s+/)[1] === '0000' ? '' : parseBestMoveLine(bestLine) ?? '';
      if (!bestMoveUci && lines.length === 0) {
        const board = new Chess(fen);
        const terminalScore = board.isCheckmate()
          ? { type: 'mate', value: sideToMove === 'w' ? -1 : 1, isCheckmate: true }
          : { type: 'cp', value: 0 };
        lines.push({ multipv: 1, depth: 0, score: terminalScore, pvUci: [], pvSan: [], nodes: 0, nps: 0 });
      }
      return {
        result: {
          fen,
          normalizedFen: normalizeFen(fen),
          depth: lines[0]?.depth ?? 0,
          lines,
          bestMoveUci,
          bestMoveSan: bestMoveUci ? uciListToSan(fen, [bestMoveUci])[0] ?? bestMoveUci : '',
          timestamp: Date.now(),
          source: sourceKind,
        },
        latencyMs,
        nodes: maxNodesSeen || lines[0]?.nodes || 0,
      };
    },
    close() {
      try { send('quit'); } catch { /* ignore */ }
      proc.kill();
    },
  };
}

function stats(values) {
  if (!values.length) return { mean: 0, median: 0, p90: 0, max: 0, std: 0, iqr: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  const mean = values.reduce((a, b) => a + b, 0) / n;
  const q = (p) => sorted[Math.min(n - 1, Math.max(0, Math.floor(p * (n - 1))))];
  const variance = values.reduce((acc, v) => acc + (v - mean) ** 2, 0) / n;
  return {
    mean: Number(mean.toFixed(4)),
    median: Number(q(0.5).toFixed(4)),
    p90: Number(q(0.9).toFixed(4)),
    max: Number(sorted[n - 1].toFixed(4)),
    std: Number(Math.sqrt(variance).toFixed(4)),
    iqr: Number((q(0.75) - q(0.25)).toFixed(4)),
  };
}

function summarizeSide({
  side, plies, gameRecord, oppPlies, allMovesLegalCounts, evalsByPly, finalNonPawnMat,
  scoreToSideWinProbability, computeGameAccuracy, computeEstimatedPerformanceRating,
}) {
  const sidePlies = plies.filter((p) => p.side === side);
  const evalPlies = sidePlies.filter((p) => p.classification !== 'book' && p.classification !== 'forced');
  const effectivePlies = evalPlies.length > 0 ? evalPlies : sidePlies;
  const accList = effectivePlies.map((p) => p.accuracy);
  const gameAccuracy = computeGameAccuracy(accList);

  const wpls = evalPlies.map((p) => p.winProbLoss);
  const cpls = evalPlies.map((p) => p.centipawnLoss);
  const cappedCpls = cpls.map((v) => Math.min(500, v));
  const wplStats = stats(wpls);
  const cplStats = stats(cpls);
  const acplCapped500 = cappedCpls.length ? Number((cappedCpls.reduce((a, b) => a + b, 0) / cappedCpls.length).toFixed(2)) : 0;

  const denom = Math.max(1, evalPlies.length);
  const rate = (tier) => Number((evalPlies.filter((p) => p.classification === tier).length / denom).toFixed(4));

  const half = Math.floor(wpls.length / 2);
  const firstHalfMean = half > 0 ? wpls.slice(0, half).reduce((a, b) => a + b, 0) / half : wplStats.mean;
  const secondHalfMean = wpls.length - half > 0 ? wpls.slice(half).reduce((a, b) => a + b, 0) / (wpls.length - half) : wplStats.mean;

  let bursts = 0;
  for (let i = 1; i < wpls.length; i++) {
    if (wpls[i] > 10 && wpls[i - 1] > 10) bursts++;
  }

  const pvGapsValid = [];
  for (const p of evalPlies) {
    const eb = evalsByPly.get(p.ply - 1);
    const s1 = eb?.lines[0]?.score;
    const s2 = eb?.lines[1]?.score;
    if (s1 && s2) {
      pvGapsValid.push(Math.max(0, scoreToSideWinProbability(s1, side) - scoreToSideWinProbability(s2, side)));
    }
  }
  const legalList = evalPlies.map((p) => allMovesLegalCounts[p.ply - 1] ?? 0);
  const sharpSwings = evalPlies.filter((p) => Math.abs(p.winProbAfter - p.winProbBefore) >= 15).length;

  const gameScore =
    gameRecord.result === '1/2-1/2' ? 0.5 : gameRecord.result === '1-0' ? (side === 'w' ? 1 : 0) : side === 'b' ? 1 : 0;
  const opponentRating = side === 'w' ? gameRecord.blackElo : gameRecord.whiteElo;
  const evaluatedRating = side === 'w' ? gameRecord.whiteElo : gameRecord.blackElo;

  const oppEvalPlies = oppPlies.filter((p) => p.classification !== 'book' && p.classification !== 'forced');
  const oppAcc = computeGameAccuracy((oppEvalPlies.length ? oppEvalPlies : oppPlies).map((p) => p.accuracy));
  const oppWplMean = oppEvalPlies.length ? oppEvalPlies.reduce((a, b) => a + b.winProbLoss, 0) / oppEvalPlies.length : 0;

  // Flat allowlisted numeric feature dictionaries (strictly separated from labels/metadata!)
  const featuresNoOpponent = {
    gameAccuracy,
    evaluatedMoveCount: evalPlies.length,
    bookPlies: sidePlies.filter((p) => p.classification === 'book').length,
    forcedPlies: sidePlies.filter((p) => p.classification === 'forced').length,
    evaluatedMoveRatio: Number((evalPlies.length / Math.max(1, sidePlies.length)).toFixed(4)),
    meanWpl: wplStats.mean,
    medianWpl: wplStats.median,
    p90Wpl: wplStats.p90,
    maxWpl: wplStats.max,
    stdWpl: wplStats.std,
    wplIqr: wplStats.iqr,
    meanCpl: cplStats.mean,
    medianCpl: cplStats.median,
    p90Cpl: cplStats.p90,
    acplCapped500,
    bestRate: rate('best'),
    excellentRate: rate('excellent'),
    goodRate: rate('good'),
    inaccuracyRate: rate('inaccuracy'),
    mistakeRate: rate('mistake'),
    blunderRate: rate('blunder'),
    greatRate: rate('great'),
    brilliantRate: rate('brilliant'),
    bestMoveMatchRate: Number((evalPlies.filter((p) => p.uci === p.bestMoveUci).length / denom).toFixed(4)),
    lateGameWplDelta: Number((secondHalfMean - firstHalfMean).toFixed(4)),
    highLossBurstRate: Number((bursts / Math.max(1, wpls.length - 1)).toFixed(4)),
    meanLegalMoves: Number(stats(legalList).mean.toFixed(2)),
    meanPvGapWpl: pvGapsValid.length ? Number(stats(pvGapsValid).mean.toFixed(2)) : null,
    validPv2Rate: Number((pvGapsValid.length / denom).toFixed(4)),
    criticalPlyRate: pvGapsValid.length ? Number((pvGapsValid.filter((g) => g >= 10).length / pvGapsValid.length).toFixed(4)) : null,
    tacticalPatternRate: Number((evalPlies.filter((p) => p.tacticalPatterns.length > 0).length / denom).toFixed(4)),
    sharpSwingCount: sharpSwings,
    remainingNonPawnMaterial: finalNonPawnMat,
    gameLengthPlies: gameRecord.plyCount,
    isWhite: side === 'w' ? 1 : 0,
    isEndgameByMaterial: finalNonPawnMat <= 20 ? 1 : 0,
    gameScore,
    endedByCheckmate: plies.at(-1)?.san.endsWith('#') ? 1 : 0,
    isDraw: gameRecord.result === '1/2-1/2' ? 1 : 0,
    isShortGame: evalPlies.length < 10 ? 1 : 0,
  };

  const featuresOpponentObserved = {
    opponentGameAccuracy: oppAcc,
    opponentMeanWpl: Number(oppWplMean.toFixed(4)),
    opponentBlunderRate: Number(
      (oppEvalPlies.filter((p) => p.classification === 'blunder').length / Math.max(1, oppEvalPlies.length)).toFixed(4)
    ),
  };

  const featuresWithOpponent = {
    opponentRating: opponentRating ?? null,
  };

  return {
    gameId: gameRecord.id,
    playerId: side === 'w' ? gameRecord.whitePlayerId : gameRecord.blackPlayerId,
    split: gameRecord.split ?? 'unassigned',
    sourceRatingPool: gameRecord.sourceRatingPool,
    timeControlPool: gameRecord.timeControlPool,
    utcDate: gameRecord.utcDate ?? null,
    utcMonth: gameRecord.utcMonth ?? null,
    side,
    isRated: gameRecord.isRated,
    evaluatedRating,
    opponentRating: opponentRating ?? null,
    ratingBand: side === 'w' ? gameRecord.whiteBand : gameRecord.blackBand,
    result: gameRecord.result,
    currentProductionEpr: computeEstimatedPerformanceRating({
      opponentElo: opponentRating ?? undefined,
      result: gameRecord.result,
      side,
      gameAccuracy,
    }),
    featuresNoOpponent,
    featuresOpponentObserved,
    featuresWithOpponent,
  };
}

const rawLines = readFileSync(inputPath, 'utf8').trim().split(/\r?\n/).filter(Boolean);
let games = rawLines.map((line) => JSON.parse(line));
if (maxGames > 0) games = games.slice(0, maxGames);

const vite = await createServer({
  configFile: path.join(REPO_ROOT, 'apps/web/vite.config.ts'),
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'silent',
});

const telemetry = createTelemetry({
  benchmark: 'Phase 8B.1 EPR feature extraction',
  benchmarkType: 'epr_calibration',
  phase: 'Phase 8B.1',
  total: games.length,
  agent: process.env.CHESSLENS_BENCHMARK_AGENT || 'AGY',
});

let engine;
let peakRssBytes = process.memoryUsage().rss;
const sampleRss = () => {
  const cur = process.memoryUsage().rss;
  if (cur > peakRssBytes) peakRssBytes = cur;
};

try {
  const chessCore = await vite.ssrLoadModule(path.join(REPO_ROOT, 'packages/chess-core/src/index.ts'));
  const engineCore = await vite.ssrLoadModule(path.join(REPO_ROOT, 'packages/engine-core/src/index.ts'));
  const analysisCore = await vite.ssrLoadModule(path.join(REPO_ROOT, 'packages/analysis-core/src/index.ts'));
  const sharedConfig = await vite.ssrLoadModule(path.join(REPO_ROOT, 'packages/shared-config/src/index.ts'));
  const planReview = await vite.ssrLoadModule(
    path.join(REPO_ROOT, 'apps/web/src/features/game-review/utils/planReviewEvaluations.ts')
  );
  const { Chess } = await import('../../../apps/web/node_modules/chess.js/dist/esm/chess.js');

  const { parsePgnGame, identifyOpening, getLegalMoveCount, normalizeFen, uciListToSan, isAutomaticTerminalDraw, isClaimableDraw } = chessCore;
  const { parseUciInfoLine, parseBestMoveLine } = engineCore;
  const { analyzePly, computeGameAccuracy, computeEstimatedPerformanceRating, scoreToSideWinProbability } = analysisCore;
  const { CACHE_VERSIONS } = sharedConfig;
  const { computeRequiredEvalPlies } = planReview;

  let binaryPath;
  if (engineArg === 'native') {
    binaryPath = nativeBinaryArg;
    if (!binaryPath) throw new Error('Pass --native-binary=<path> when --engine=native');
    engine = createUciEngine(binaryPath, [], 'Stockfish 19 Native', 'native');
  } else {
    binaryPath = DEFAULT_WASM_SCRIPTS[engineArg];
    if (!binaryPath) throw new Error(`Unsupported --engine=${engineArg}`);
    engine = createUciEngine(process.execPath, [binaryPath], `Stockfish 19 ${engineArg}`, engineArg);
  }

  const engineMeta = await engine.init();
  const buildSha256 = await sha256File(binaryPath);
  const provenance = {
    engineName: engineMeta.engineName,
    engineSource: engineArg,
    buildSha256,
    networkAdvertised: engineMeta.evalFile,
    depth,
    multipv,
    threads,
    hashMb,
    analysisMode,
    classificationVersion: CACHE_VERSIONS.ANALYSIS_CLASSIFICATION_VERSION,
    positionCacheVersion: CACHE_VERSIONS.POSITION_CACHE_VERSION,
    extractedAt: new Date().toISOString(),
  };

  telemetry.runStart({ config: provenance });

  const playerRows = [];
  const timing = { searchedPositions: 0, totalSearchMs: 0, totalNodes: 0, perGameMs: [] };
  const wallStart = performance.now();

  for (const [idx, gameRecord] of games.entries()) {
    telemetry.caseStart({ caseId: idx + 1, caseLabel: gameRecord.id, variant: engineArg });
    const gStart = performance.now();
    await engine.newGame();
    // Use sanitized movetext only so no ratings/names ever enter chess-core parsing
    if (!gameRecord.sanitizedPgn) throw new Error('Expected sanitized PGN.');
    const parsed = parsePgnGame(gameRecord.sanitizedPgn);
    if (parsed.moves.length !== gameRecord.uciMoves.length ||
        parsed.moves.some((move, index) => move.uci !== gameRecord.uciMoves[index]) ||
        parsed.result !== gameRecord.result || parsed.initialFen !== gameRecord.initialFen) {
      throw new Error('Game metadata disagrees with sanitized moves.');
    }
    const opening = identifyOpening(parsed.moves.map((m) => m.san));
    const bookPlies = opening?.bookPlies ?? 0;
    const legalCounts = parsed.moves.map((m) => getLegalMoveCount(m.fenBefore));
    const required = computeRequiredEvalPlies(parsed.initialFen, parsed.moves, bookPlies, legalCounts);
    const uciHistory = parsed.moves.map((m) => m.uci);

    // Track repetition counts accurately for claimable vs automatic draws
    const repBoard = new Chess(parsed.initialFen);
    const repCounts = new Map([[normalizeFen(repBoard.fen()), 1]]);
    const drawAfterFens = new Set();
    for (let i = 0; i < parsed.moves.length; i++) {
      const m = parsed.moves[i];
      repBoard.move({ from: m.uci.slice(0, 2), to: m.uci.slice(2, 4), promotion: m.uci[4] });
      const key = normalizeFen(repBoard.fen());
      const count = (repCounts.get(key) ?? 0) + 1;
      repCounts.set(key, count);
      if (isAutomaticTerminalDraw(repBoard, count)) {
        drawAfterFens.add(m.fenAfter);
      } else if (isClaimableDraw(repBoard, count) && i === parsed.moves.length - 1 && gameRecord.result === '1/2-1/2') {
        drawAfterFens.add(m.fenAfter);
      }
    }
    const finalNonPawnMat = nonPawnMaterialCount(repBoard);

    const evalsByPly = new Map();
    for (const req of required) {
      const out = await engine.analyze({
        fen: req.fen,
        history: { initialFen: parsed.initialFen, moves: uciHistory.slice(0, req.ply) },
        targetDepth: depth,
        targetMultipv: multipv,
        parseUciInfoLine,
        parseBestMoveLine,
        normalizeFen,
        uciListToSan,
        Chess,
      });
      evalsByPly.set(req.ply, out.result);
      timing.searchedPositions++;
      timing.totalSearchMs += out.latencyMs;
      timing.totalNodes += out.nodes;
      sampleRss();
    }

    const neutral = (fen) => ({
      fen,
      normalizedFen: normalizeFen(fen),
      depth: 0,
      lines: [{ multipv: 1, depth: 0, score: { type: 'cp', value: 0 }, pvUci: [], pvSan: [], nodes: 0, nps: 0 }],
      bestMoveUci: '',
      bestMoveSan: '',
      timestamp: Date.now(),
      source: engineArg,
    });

    const analyzedPlies = parsed.moves.map((move, i) => {
      const legalMoveCount = legalCounts[i] ?? 20;
      const evalBefore = evalsByPly.get(move.ply - 1) ?? neutral(move.fenBefore);
      const searchedAfter = evalsByPly.get(move.ply);
      let evalAfter;
      if (searchedAfter) {
        evalAfter = searchedAfter;
      } else if (legalMoveCount === 1 && !move.san.endsWith('#') && !drawAfterFens.has(move.fenAfter)) {
        evalAfter = { ...evalBefore, fen: move.fenAfter, normalizedFen: normalizeFen(move.fenAfter) };
      } else {
        evalAfter = neutral(move.fenAfter);
      }
      return analyzePly({
        move,
        evalBefore,
        evalAfter,
        isBook: move.ply <= bookPlies,
        legalMoveCount,
        analysisDepth: evalAfter.depth || evalBefore.depth || undefined,
        passUsed: 1,
      });
    });

    const wRow = summarizeSide({
      side: 'w', plies: analyzedPlies, gameRecord, oppPlies: analyzedPlies.filter((p) => p.side === 'b'),
      allMovesLegalCounts: legalCounts, evalsByPly, finalNonPawnMat,
      scoreToSideWinProbability, computeGameAccuracy, computeEstimatedPerformanceRating,
    });
    const bRow = summarizeSide({
      side: 'b', plies: analyzedPlies, gameRecord, oppPlies: analyzedPlies.filter((p) => p.side === 'w'),
      allMovesLegalCounts: legalCounts, evalsByPly, finalNonPawnMat,
      scoreToSideWinProbability, computeGameAccuracy, computeEstimatedPerformanceRating,
    });
    playerRows.push(wRow, bRow);
    const gMs = performance.now() - gStart;
    timing.perGameMs.push(Number(gMs.toFixed(1)));
    telemetry.caseDone({
      caseId: idx + 1, caseLabel: gameRecord.id, variant: engineArg,
      metrics: { latency_ms: gMs, searched_positions: required.length },
    });
    if ((idx + 1) % 20 === 0 || idx === games.length - 1) {
      console.log(`[${idx + 1}/${games.length}] ${gameRecord.id}: ${required.length} pos, ${Math.round(gMs)} ms`);
    }
  }

  const totalWallMs = performance.now() - wallStart;
  mkdirSync(path.dirname(outputPath), { recursive: true });
  const payload = {
    provenance,
    summary: {
      games: games.length,
      playerGameRows: playerRows.length,
      totalWallMs: Number(totalWallMs.toFixed(1)),
      searchedPositions: timing.searchedPositions,
      meanPositionMs: Number((timing.totalSearchMs / Math.max(1, timing.searchedPositions)).toFixed(2)),
      positionsPerSecond: Number((timing.searchedPositions / Math.max(0.001, totalWallMs / 1000)).toFixed(3)),
      totalNodes: timing.totalNodes,
      nodePeakRssMiB: Number((peakRssBytes / (1024 * 1024)).toFixed(1)),
      perGameMs: timing.perGameMs,
    },
    rows: playerRows,
  };
  writeFileSync(outputPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  telemetry.runDone({ message: `Extracted ${playerRows.length} rows in ${(totalWallMs / 1000).toFixed(1)}s` });
  console.log('Done:', { ...payload.summary, perGameMs: `[${payload.summary.perGameMs.length} games]` });
} catch (err) {
  telemetry.runFailed({ message: err instanceof Error ? err.message : String(err) });
  throw err;
} finally {
  engine?.close();
  await vite.close();
}
