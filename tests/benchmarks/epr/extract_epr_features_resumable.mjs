/**
 * Phase 8B.2 resumable, RAM-guarded, multi-worker EPR feature extractor.
 *
 * - Strictly enforces shipped 2048 MiB OS free-RAM reserve (384 MiB headroom per worker).
 * - Persistent position cache + resumable per-game JSONL output (safe to pause/resume).
 * - Can seed exact-provenance games directly from Phase 8B.1 `dev_features.json`.
 * - Up to 4 persistent Native Stockfish workers (1 thread, 32 MiB hash each).
 * - Emits AGY-attributed v2 telemetry including measured child Stockfish RSS & free RAM.
 */
import { execSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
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

const inputPath = path.resolve(REPO_ROOT, argValue('--input', 'tests/benchmarks/epr/expanded_games.jsonl'));
const outJsonPath = path.resolve(REPO_ROOT, argValue('--out', 'tests/benchmarks/epr/expanded_features.json'));
const outJsonlPath = path.resolve(REPO_ROOT, argValue('--out-jsonl', 'tests/benchmarks/epr/expanded_games_features.jsonl'));
const cachePath = path.resolve(REPO_ROOT, argValue('--position-cache', 'tests/benchmarks/epr/position_cache_d12_mpv2.jsonl'));
const seedJsonArg = argValue('--seed-from-json', null);
const engineArg = argValue('--engine', 'native');
const nativeBinaryArg = argValue('--native-binary', null);
const depth = Number(argValue('--depth', '12'));
const multipv = Number(argValue('--multipv', '2'));
const hashMb = Number(argValue('--hash', '32'));
const threads = Number(argValue('--threads', '1'));
const analysisMode = argValue('--mode', 'fixed');
const requestedWorkers = Number(argValue('--max-workers', '4'));
const ramReserveMiB = Number(argValue('--ram-reserve-mib', '2048'));
const workerMiB = Number(argValue('--worker-mib', '384'));
const maxNewGames = Number(argValue('--max-new-games', '0'));

if (analysisMode !== 'fixed') {
  throw new Error(`Unsupported --mode=${analysisMode}. Fixed-depth extraction only.`);
}
if (!Number.isInteger(requestedWorkers) || requestedWorkers < 1 || requestedWorkers > 4) {
  throw new Error(`--max-workers must be 1..4 (got ${requestedWorkers})`);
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

function sha256Text(s) {
  return createHash('sha256').update(s).digest('hex');
}

function freeRamMiB() {
  return Math.round(os.freemem() / (1024 * 1024));
}

function sampleProcessTreeRssMiB(childPids) {
  const nodeRssMiB = process.memoryUsage().rss / (1024 * 1024);
  let childRssMiB = 0;
  if (process.platform === 'win32' && childPids.length > 0) {
    try {
      const pidList = childPids.join(',');
      const cmd = `powershell -NoProfile -Command "(Get-Process -Id ${pidList} -ErrorAction SilentlyContinue | Measure-Object -Property WorkingSet64 -Sum).Sum"`;
      const raw = execSync(cmd, { timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
      if (raw) childRssMiB = Number(raw) / (1024 * 1024);
    } catch {
      childRssMiB = 0;
    }
  }
  return {
    nodeRssMiB: Number(nodeRssMiB.toFixed(1)),
    childRssMiB: Number(childRssMiB.toFixed(1)),
    combinedRssMiB: Number((nodeRssMiB + childRssMiB).toFixed(1)),
  };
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

function stats(values) {
  if (!values.length) return { mean: 0, median: 0, p90: 0, max: 0, std: 0, iqr: 0 };
  const s = [...values].sort((a, b) => a - b);
  const n = s.length;
  const mean = s.reduce((a, b) => a + b, 0) / n;
  const q = (p) => s[Math.min(n - 1, Math.max(0, Math.floor(p * (n - 1))))];
  const variance = s.reduce((a, b) => a + (b - mean) ** 2, 0) / n;
  return {
    mean: Number(mean.toFixed(4)),
    median: Number(q(0.5).toFixed(4)),
    p90: Number(q(0.9).toFixed(4)),
    max: Number(s[n - 1].toFixed(4)),
    std: Number(Math.sqrt(variance).toFixed(4)),
    iqr: Number((q(0.75) - q(0.25)).toFixed(4)),
  };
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
  const waitPrefix = (prefix, timeoutMs = 60_000) =>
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

  return {
    pid: proc.pid,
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
      return { engineName, evalFile };
    },
    async newGame() {
      send('ucinewgame');
      send('isready');
      await waitPrefix('readyok');
    },
    async analyze({ fen, history, targetDepth, targetMultipv, parseUciInfoLine, parseBestMoveLine, normalizeFen, uciListToSan, Chess }) {
      const sideToMove = fen.split(' ')[1] === 'b' ? 'b' : 'w';
      const t0 = performance.now();
      const linesByPv = new Map();
      let maxNodes = 0;
      const onLine = (line) => {
        if (!line.startsWith('info ')) return;
        const parsed = parseUciInfoLine(line, sideToMove);
        if (!parsed || (parsed.depth ?? 0) > targetDepth) return;
        if (typeof parsed.nodes === 'number' && parsed.nodes > maxNodes) maxNodes = parsed.nodes;
        const mpv = parsed.multipv ?? 1;
        if (mpv <= targetMultipv && parsed.score && parsed.pvUci?.length) {
          const prev = linesByPv.get(mpv);
          if (!prev || (parsed.depth ?? 0) >= prev.depth) {
            linesByPv.set(mpv, {
              multipv: mpv,
              depth: parsed.depth ?? 0,
              score: parsed.score,
              pvUci: parsed.pvUci,
              nodes: parsed.nodes ?? 0,
              nps: parsed.nps ?? 0,
            });
          }
        }
      };
      listeners.add(onLine);
      try {
        if (history && history.moves && history.moves.length > 0) {
          send(`position fen ${history.initialFen} moves ${history.moves.join(' ')}`);
        } else {
          send(`position fen ${fen}`);
        }
        send(`go depth ${targetDepth}`);
        const bestLine = await waitPrefix('bestmove ', 90_000);
        const bestMoveUci = bestLine.split(/\s+/)[1] === '0000' ? '' : (parseBestMoveLine(bestLine) ?? '');
        const lines = [...linesByPv.values()]
          .sort((a, b) => a.multipv - b.multipv)
          .map((ln) => ({
            ...ln,
            pvSan: uciListToSan(fen, ln.pvUci.slice(0, 8)),
          }));
        const bestMoveSan = bestMoveUci ? (uciListToSan(fen, [bestMoveUci])[0] ?? bestMoveUci) : '';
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
            depth: lines[0]?.depth ?? targetDepth,
            lines,
            bestMoveUci,
            bestMoveSan,
            timestamp: Date.now(),
            source: sourceKind,
          },
          latencyMs: performance.now() - t0,
          nodes: maxNodes || lines[0]?.nodes || 0,
        };
      } finally {
        listeners.delete(onLine);
      }
    },
    close() {
      try {
        send('quit');
      } catch {
        // ignore
      }
      try {
        proc.kill();
      } catch {
        // ignore
      }
    },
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

  return {
    gameId: gameRecord.id,
    playerId: side === 'w' ? gameRecord.whitePlayerId : gameRecord.blackPlayerId,
    split: gameRecord.split ?? 'unassigned',
    origin: gameRecord.origin ?? 'unknown',
    apiSource: gameRecord.apiSource ?? gameRecord.eventType ?? 'unknown',
    sourceRatingPool: gameRecord.sourceRatingPool,
    timeControlPool: gameRecord.timeControlPool,
    utcDate: gameRecord.utcDate ?? null,
    utcMonth: gameRecord.utcMonth ?? null,
    utcHour: gameRecord.utcHour ?? null,
    dayOfWeek: gameRecord.dayOfWeek ?? null,
    provisionalKnown: Boolean(gameRecord.provisionalKnown),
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
    featuresNoOpponent: {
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
    },
    featuresOpponentObserved: {
      opponentGameAccuracy: oppAcc,
      opponentMeanWpl: Number(oppWplMean.toFixed(4)),
      opponentBlunderRate: Number(
        (oppEvalPlies.filter((p) => p.classification === 'blunder').length / Math.max(1, oppEvalPlies.length)).toFixed(4)
      ),
    },
    featuresWithOpponent: {
      opponentRating: opponentRating ?? null,
    },
  };
}

function sameProvenance(a, b) {
  return (
    a && b &&
    a.engineSource === b.engineSource &&
    a.buildSha256 === b.buildSha256 &&
    a.networkAdvertised === b.networkAdvertised &&
    a.depth === b.depth &&
    a.multipv === b.multipv &&
    a.threads === b.threads &&
    a.hashMb === b.hashMb &&
    a.analysisMode === b.analysisMode &&
    a.classificationVersion === b.classificationVersion &&
    a.positionCacheVersion === b.positionCacheVersion
  );
}

const rawLines = readFileSync(inputPath, 'utf8').trim().split(/\r?\n/).filter(Boolean);
const games = rawLines.map((line) => JSON.parse(line));

const vite = await createServer({
  configFile: path.join(REPO_ROOT, 'apps/web/vite.config.ts'),
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'silent',
});

const telemetry = createTelemetry({
  benchmark: 'Phase 8B.2 resumable EPR feature extraction',
  benchmarkType: 'epr_calibration',
  phase: 'Phase 8B.2',
  total: games.length,
  agent: process.env.CHESSLENS_BENCHMARK_AGENT || 'AGY',
});

const workers = [];
let peakCombinedRssMiB = 0;
let peakNodeRssMiB = 0;
let peakChildRssMiB = 0;
let minFreeRamMiB = freeRamMiB();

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
  } else {
    binaryPath = DEFAULT_WASM_SCRIPTS[engineArg];
    if (!binaryPath) throw new Error(`Unsupported --engine=${engineArg}`);
  }
  const buildSha256 = await sha256File(binaryPath);

  // Determine exact provenance using a quick single-worker init probe AFTER checking RAM reserve!
  const initialFree = freeRamMiB();
  const safeWorkers = Math.max(0, Math.min(requestedWorkers, Math.floor((initialFree - ramReserveMiB) / workerMiB)));
  if (safeWorkers < 1) {
    throw new Error(
      `RAM_RESERVE_BLOCKED: free=${initialFree} MiB < reserve(${ramReserveMiB}) + 1 worker(${workerMiB}) = ${ramReserveMiB + workerMiB} MiB`
    );
  }

  // Spawn worker 0 to read exact engine metadata & provenance
  const spawnOne = () =>
    engineArg === 'native'
      ? createUciEngine(binaryPath, [], 'Stockfish 19 Native', 'native')
      : createUciEngine(process.execPath, [binaryPath], `Stockfish 19 ${engineArg}`, engineArg);

  const w0 = spawnOne();
  workers.push(w0);
  const engineMeta = await w0.init();

  // Fail-fast orientation & bestmove sanity check on starting position (White to move, must be > 0 cp!)
  const startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const probe = await w0.analyze({
    fen: startFen,
    history: null,
    targetDepth: 8,
    targetMultipv: 2,
    parseUciInfoLine,
    parseBestMoveLine,
    normalizeFen,
    uciListToSan,
    Chess,
  });
  const s1 = probe.result.lines[0]?.score;
  if (!probe.result.bestMoveUci || !s1 || s1.type !== 'cp' || s1.value <= 0) {
    throw new Error(`UCI_SANITY_CHECK_FAILED: bestMove='${probe.result.bestMoveUci}', score=${JSON.stringify(s1)}`);
  }
  console.log(`[Sanity OK] Start position best=${probe.result.bestMoveUci}, score=${s1.value} cp (White perspective)`);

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
  const provenanceKey = sha256Text(JSON.stringify({
    e: provenance.engineSource,
    b: provenance.buildSha256,
    n: provenance.networkAdvertised,
    d: provenance.depth,
    m: provenance.multipv,
    t: provenance.threads,
    h: provenance.hashMb,
    mode: provenance.analysisMode,
    cv: provenance.classificationVersion,
    pv: provenance.positionCacheVersion,
  }));

  // Load resumable completed games JSONL (only entries matching provenanceKey)
  mkdirSync(path.dirname(outJsonlPath), { recursive: true });
  mkdirSync(path.dirname(cachePath), { recursive: true });
  const completedByGame = new Map();
  if (existsSync(outJsonlPath)) {
    for (const ln of readFileSync(outJsonlPath, 'utf8').split(/\r?\n/)) {
      if (!ln.trim()) continue;
      const obj = JSON.parse(ln);
      if (obj.provenanceKey === provenanceKey && Array.isArray(obj.rows) && obj.rows.length === 2) {
        completedByGame.set(obj.gameId, obj);
      }
    }
  }

  // Optionally seed exact-provenance games from Phase 8B.1 dev_features.json
  let seededCount = 0;
  if (seedJsonArg) {
    const seedPath = path.resolve(REPO_ROOT, seedJsonArg);
    if (existsSync(seedPath)) {
      const seedPayload = JSON.parse(readFileSync(seedPath, 'utf8'));
      if (sameProvenance(seedPayload.provenance, provenance)) {
        const grouped = new Map();
        for (const r of seedPayload.rows || []) {
          if (!grouped.has(r.gameId)) grouped.set(r.gameId, []);
          grouped.get(r.gameId).push(r);
        }
        const inputIds = new Set(games.map((g) => g.id));
        const inputById = new Map(games.map((g) => [g.id, g]));
        for (const [gid, rs] of grouped.entries()) {
          if (!inputIds.has(gid) || completedByGame.has(gid) || rs.length !== 2) continue;
          const rec = inputById.get(gid);
          const enriched = rs.map((r) => ({
            ...r,
            split: rec.split ?? r.split,
            origin: rec.origin ?? 'phase8b1_reused',
            apiSource: rec.apiSource ?? rec.eventType ?? 'unknown',
            utcHour: rec.utcHour ?? null,
            dayOfWeek: rec.dayOfWeek ?? null,
            provisionalKnown: Boolean(rec.provisionalKnown),
          }));
          const entry = { gameId: gid, provenanceKey, reusedFromSeed: true, rows: enriched, searchedPositions: 0, wallMs: 0, nodes: 0 };
          completedByGame.set(gid, entry);
          appendFileSync(outJsonlPath, `${JSON.stringify(entry)}\n`, 'utf8');
          seededCount++;
        }
      } else {
        console.log('[Seed] Skipped seed file because provenance did not match identically.');
      }
    }
  }

  // Load persistent position cache (only entries matching provenanceKey)
  const posCache = new Map();
  if (existsSync(cachePath)) {
    for (const ln of readFileSync(cachePath, 'utf8').split(/\r?\n/)) {
      if (!ln.trim()) continue;
      try {
        const obj = JSON.parse(ln);
        if (obj.k && obj.r) posCache.set(obj.k, obj.r);
      } catch {
        // ignore trailing partial write on crash recovery
      }
    }
  }

  const todoAll = games.filter((g) => !completedByGame.has(g.id));
  const todo = maxNewGames > 0 ? todoAll.slice(0, maxNewGames) : todoAll;

  // Spawn additional workers only while RAM stays safely above reserve + worker headroom
  const targetWorkers = Math.min(safeWorkers, Math.max(1, todo.length));
  while (workers.length < targetWorkers) {
    const curFree = freeRamMiB();
    if (curFree - workerMiB < ramReserveMiB) break;
    const wn = spawnOne();
    await wn.init();
    workers.push(wn);
  }

  telemetry.runStart({
    config: {
      ...provenance,
      workersSpawned: workers.length,
      initialFreeRamMiB: initialFree,
      ramReserveMiB,
      totalGames: games.length,
      resumedGames: completedByGame.size,
      seededFrom8b1: seededCount,
      todoGames: todo.length,
      positionCacheEntriesLoaded: posCache.size,
    },
  });
  console.log(
    `[Start] total=${games.length} resumed=${completedByGame.size} (seeded=${seededCount}) todo=${todo.length} ` +
    `workers=${workers.length} freeRAM=${initialFree}MiB cache=${posCache.size}`
  );

  let nextIdx = 0;
  let doneNew = 0;
  let cacheHits = 0;
  let searchedPositions = 0;
  let totalSearchMs = 0;
  let totalNodes = 0;
  const wallStart = performance.now();

  const updateRss = () => {
    const curFree = freeRamMiB();
    if (curFree < minFreeRamMiB) minFreeRamMiB = curFree;
    const r = sampleProcessTreeRssMiB(workers.map((w) => w.pid));
    if (r.nodeRssMiB > peakNodeRssMiB) peakNodeRssMiB = r.nodeRssMiB;
    if (r.childRssMiB > peakChildRssMiB) peakChildRssMiB = r.childRssMiB;
    if (r.combinedRssMiB > peakCombinedRssMiB) peakCombinedRssMiB = r.combinedRssMiB;
    return { curFree, ...r };
  };
  updateRss();

  async function processGame(worker, gameRecord, globalIdx) {
    const gStart = performance.now();
    await worker.newGame();
    const parsed = parsePgnGame(gameRecord.sanitizedPgn);
    if (!parsed.moves.length) throw new Error(`Empty sanitized PGN for ${gameRecord.id}`);
    if (parsed.moves.length !== gameRecord.uciMoves.length) {
      throw new Error(`Ply count mismatch for ${gameRecord.id}: ${parsed.moves.length} vs ${gameRecord.uciMoves.length}`);
    }
    const opening = identifyOpening(parsed.moves.map((m) => m.san));
    const bookPlies = opening?.bookPlies ?? 0;
    const legalCounts = parsed.moves.map((m) => getLegalMoveCount(m.fenBefore));
    const required = computeRequiredEvalPlies(parsed.initialFen, parsed.moves, bookPlies, legalCounts);
    const uciHistory = parsed.moves.map((m) => m.uci);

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
    let gameSearched = 0;
    let gameHits = 0;
    let gameNodes = 0;
    let gameSearchMs = 0;
    const newCacheLines = [];

    for (const req of required) {
      const prefix = uciHistory.slice(0, req.ply);
      const cacheKey = sha256Text(`${provenanceKey}|${parsed.initialFen}|${prefix.join(' ')}`);
      const cached = posCache.get(cacheKey);
      if (cached) {
        evalsByPly.set(req.ply, cached);
        gameHits++;
      } else {
        const out = await worker.analyze({
          fen: req.fen,
          history: { initialFen: parsed.initialFen, moves: prefix },
          targetDepth: depth,
          targetMultipv: multipv,
          parseUciInfoLine,
          parseBestMoveLine,
          normalizeFen,
          uciListToSan,
          Chess,
        });
        posCache.set(cacheKey, out.result);
        newCacheLines.push(JSON.stringify({ k: cacheKey, r: out.result }));
        evalsByPly.set(req.ply, out.result);
        gameSearched++;
        gameNodes += out.nodes;
        gameSearchMs += out.latencyMs;
      }
    }

    if (newCacheLines.length > 0) {
      appendFileSync(cachePath, `${newCacheLines.join('\n')}\n`, 'utf8');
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
    const gMs = performance.now() - gStart;
    const entry = {
      gameId: gameRecord.id,
      provenanceKey,
      reusedFromSeed: false,
      rows: [wRow, bRow],
      searchedPositions: gameSearched,
      cacheHits: gameHits,
      nodes: gameNodes,
      wallMs: Number(gMs.toFixed(1)),
    };
    completedByGame.set(gameRecord.id, entry);
    appendFileSync(outJsonlPath, `${JSON.stringify(entry)}\n`, 'utf8');

    doneNew++;
    cacheHits += gameHits;
    searchedPositions += gameSearched;
    totalSearchMs += gameSearchMs;
    totalNodes += gameNodes;

    if (doneNew % 25 === 0 || doneNew === todo.length) {
      const rss = updateRss();
      const elapsedS = (performance.now() - wallStart) / 1000;
      const pps = searchedPositions / Math.max(0.001, elapsedS);
      telemetry.caseDone({
        caseId: globalIdx + 1,
        caseLabel: gameRecord.id,
        variant: engineArg,
        metrics: {
          latency_ms: gMs,
          searched_positions: gameSearched,
          cache_hits: gameHits,
          free_ram_mib: rss.curFree,
          combined_rss_mib: rss.combinedRssMiB,
        },
      });
      console.log(
        `[${completedByGame.size}/${games.length}] +${doneNew}/${todo.length} | ${pps.toFixed(2)} pos/s | ` +
        `freeRAM=${rss.curFree}MiB | rss=${rss.combinedRssMiB}MiB (node=${rss.nodeRssMiB}, sf=${rss.childRssMiB})`
      );
    }
  }

  await Promise.all(
    workers.map(async (worker) => {
      while (true) {
        const i = nextIdx++;
        if (i >= todo.length) break;
        const g = todo[i];
        await processGame(worker, g, i);
      }
    }),
  );

  const totalWallMs = performance.now() - wallStart;
  const finalRss = updateRss();
  // Assemble final JSON in exact manifest order
  const rowsOut = [];
  const perGameMs = [];
  for (const g of games) {
    const entry = completedByGame.get(g.id);
    if (!entry) continue;
    rowsOut.push(...entry.rows);
    if (!entry.reusedFromSeed) perGameMs.push(entry.wallMs);
  }
  const summary = {
    gamesRequested: games.length,
    gamesCompleted: completedByGame.size,
    gamesSeededFrom8b1: seededCount,
    gamesNewlyAnalyzed: doneNew,
    playerGameRows: rowsOut.length,
    workersUsed: workers.length,
    ramReserveMiB,
    initialFreeRamMiB: initialFree,
    minFreeRamMiB,
    peakNodeRssMiB,
    peakChildRssMiB,
    peakCombinedRssMiB,
    finalCombinedRssMiB: finalRss.combinedRssMiB,
    newWallMs: Number(totalWallMs.toFixed(1)),
    searchedPositions,
    cacheHits,
    meanPositionMs: Number((totalSearchMs / Math.max(1, searchedPositions)).toFixed(2)),
    positionsPerSecond: Number((searchedPositions / Math.max(0.001, totalWallMs / 1000)).toFixed(3)),
    totalNodes,
    perGameMsCount: perGameMs.length,
  };
  mkdirSync(path.dirname(outJsonPath), { recursive: true });
  writeFileSync(outJsonPath, `${JSON.stringify({ provenance, summary, rows: rowsOut }, null, 2)}\n`, 'utf8');
  telemetry.runDone({ message: `Completed ${completedByGame.size}/${games.length} games (+${doneNew} new, ${seededCount} seeded)` });
  console.log('Done:', summary);
} catch (err) {
  telemetry.runFailed({ message: err instanceof Error ? err.message : String(err) });
  throw err;
} finally {
  for (const w of workers) w.close();
  await vite.close();
}
