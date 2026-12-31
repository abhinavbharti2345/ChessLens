import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { freemem, cpus, totalmem } from 'node:os';
import { dirname } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { createTelemetry } from '../../../tools/benchmark-monitor/adapters/telemetry.mjs';
import { withChrome } from '../chrome-session.mjs';

const [chrome, origin, output] = process.argv.slice(2);
assert(chrome && /^http:\/\/127\.0\.0\.1:\d+$/.test(origin) && output);
mkdirSync(dirname(output), { recursive: true });
const levels = [400, 800, 1400, 2400, 3200];
const pairs = [];
for (let seed = 0; seed < 4; seed++) {
  for (const player of ['w', 'b']) {
    for (const elo of levels) pairs.push({ seed, player, elo, speed: 'instant', clock: 'bullet_1_0', cap: 120 });
  }
}
for (const speed of ['human', 'fast']) {
  for (const elo of [800, 2400]) {
    for (const player of ['w', 'b']) pairs.push({ seed: 4, player, elo, speed, clock: 'bullet_2_1', cap: 12 });
  }
}
const previous = existsSync(output) ? readFileSync(output, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [];
const completed = new Set(previous.filter(r => r.moves.length > 0 && (r.capped || r.result)).map(r => r.caseId));
const log = createTelemetry({ benchmark: 'Chrome Play Bot paired games', benchmarkType: 'bot_calibration',
  phase: 'Phase 6D', total: pairs.length * 2 - completed.size, agent: 'Codex',
  runId: 'phase6d-' + Date.now() });
const free = () => Math.round(freemem() / 1048576);
let current;
const emit = (name, data) => log.emit(name, { ...current, ...data });

async function prepare() {
  const deadline = performance.now() + 15000;
  while (!document.querySelector('#bot-speed-select')) {
    if (performance.now() > deadline) throw new Error('Play Bot setup did not mount');
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  const { usePlayBotStore } = await import('/src/features/play-bot/store/usePlayBotStore.ts');
  const { useBoardStore } = await import('/src/features/chessboard/store/useBoardStore.ts');
  const { createEngineAdapter } = await import('/src/features/evaluation/services/engineAdapterFactory.ts');
  const { createSeededRng } = await import('/src/features/play-bot/rng.ts');
  const opponent = createEngineAdapter({ backend: 'wasm', variant: 'lite', source: 'wasm-st' });
  await opponent.init();
  window.match = { bot: usePlayBotStore, board: useBoardStore, opponent, createSeededRng };
  return { browser: navigator.userAgent, isolated: crossOriginIsolated };
}

async function play(pair, backend) {
  const { opponent, bot, board, createSeededRng } = window.match;
  const { player, elo, speed, seed, clock, cap } = pair;
  const rng = createSeededRng(4200 + seed);
  const events = [];
  const send = event => window.botLog(JSON.stringify(event));
  const observe = event => {
    events.push(event);
    const { result, ...info } = event;
    if (result) {
      info.nodes = result.lines.at(-1).nodes;
      info.nps = result.lines.at(-1).nps;
      info.plies = board.getState().mainlineMoves.length;
    }
    send(info);
  };
  const state = bot.getState();
  state.resetToSetup();
  state.setBackend(backend);
  await opponent.newGame();
  const start = performance.now();
  state.startMatch(player, elo, clock, { thinkingSpeed: speed, personality: 'balanced',
    seed: 4100 + seed, fixedBudget: true, observe });
  const moves = () => board.getState().mainlineMoves.map(m => m.uci);
  const waitTurn = () => new Promise((resolve, reject) => {
    if (!bot.getState().isBotThinking) return resolve();
    const off = bot.subscribe(s => {
      if (!s.isBotThinking) {
        off();
        clearTimeout(timer);
        resolve();
      }
    });
    const timer = setTimeout(() => {
      off();
      reject(new Error('Bot turn stalled'));
    }, 20000);
  });
  try {
    while (bot.getState().status === 'playing') {
      await waitTurn();
      const state = bot.getState();
      if (state.status !== 'playing' || moves().length >= cap) break;
      const position = board.getState();
      const fen = position.getCurrentFen();
      const history = { initialFen: position.initialFen, moves: moves() };
      const opening = history.moves.length < 6;
      const options = { threads: 1, hashMb: 32, depth: 5, multipv: opening ? 3 : 1, history };
      send({ type: 'opponent', fen, plies: history.moves.length, options });
      const response = await opponent.analyzePosition(fen, options);
      const uci = opening ? response.lines[Math.floor(rng() * response.lines.length)].pvUci[0] : response.bestMoveUci;
      if (!state.handlePlayerMove(uci.slice(0, 2), uci.slice(2, 4), uci[4]) && bot.getState().status !== 'finished') {
        throw new Error('Opponent returned an illegal move: ' + uci);
      }
    }
    const final = bot.getState();
    if (final.status === 'setup' || !moves().length) throw new Error('The match was interrupted before completion.');
    if (final.error || final.fallbackReason || final.activeBackend !== backend) {
      throw new Error(final.error || final.fallbackReason || 'Unexpected engine');
    }
    return { duration: performance.now() - start, moves: moves(), events, result: final.result,
      reason: final.resultReason, white: final.whiteTimeMs, black: final.blackTimeMs, capped: final.status === 'playing' };
  } finally {
    state.resetToSetup();
  }
}

function telemetry(event) {
  const { type, fen, options, start, plies } = event;
  const status = type === 'move' ? 'idle' : 'active';
  const native = current.variant.startsWith('native');
  if (type === 'search' || type === 'opponent') {
    const opponent = type === 'opponent';
    const viaApi = native && !opponent;
    const config = { engine: opponent ? 'WASM ST reference' : current.variant,
      source: viaApi ? 'native' : opponent ? 'wasm-st' : 'wasm-mt', threads: 1, workers: 1,
      depth: options.depth, multipv: options.multipv, hash_mb: 32 };
    emit('component_start', { component: viaApi ? 'fastapi' : 'stockfish', status, fen, config,
      from: 'orchestrator', to: viaApi ? 'fastapi' : 'stockfish', message: config.engine + ' · ' + type,
      metrics: { completed_plies: plies ?? options.history.moves.length } });
  } else if (type === 'native') {
    emit('component_start', { component: 'stockfish', status, from: 'fastapi', to: 'stockfish',
      pid: start.pid, config: start.config, message: 'Native UCI search acknowledged' });
  } else if (type === 'move') {
    emit('component_done', { component: 'stockfish', status, fen, uci: event.uci, to: 'validator',
      metrics: { completed_plies: plies, remaining_ms: event.remainingMs, latency_ms: event.searchMs,
        nps: event.nps, nodes: event.nodes }, message: 'Played ' + event.uci + ' · ply ' + plies });
    if (native) emit('component_done', { component: 'fastapi', status });
  } else if (type === 'fallback') log.warning(event.reason, current);
}

try {
  log.runStart({ config: { play_bot: true, levels, pairs: pairs.length, cpu: cpus()[0].model, cores: cpus().length,
    ram_mib: totalmem() / 1048576, threads: 1, workers: 1, hash_mb: 32 } });
  await withChrome(chrome, async page => {
    log.emit('component_start', { component: 'orchestrator', status: 'active', pid: page.pid });
    await page.call('Runtime.addBinding', { name: 'botLog' });
    page.on('Runtime.bindingCalled', ({ name, payload }) => {
      if (name === 'botLog') telemetry(JSON.parse(payload));
    });
    await page.navigate(origin + '/play');
    const browser = await page.evaluate(prepare, [], 30000);
    for (const [i, pair] of pairs.entries()) {
      for (const [j, backend] of (i % 2 ? ['wasm', 'native'] : ['native', 'wasm']).entries()) {
        const caseId = i * 2 + j + 1;
        if (completed.has(caseId)) continue;
        current = { caseId, caseLabel: pair.player + ' · seed ' + pair.seed, variant: backend + '-' + pair.elo,
          stage: pair.speed, repeat: pair.seed + 1 };
        const before = free();
        if (backend === 'native' && before < 2432) {
          log.warning('Waiting for native memory admission', current);
          for (let retry = 0; retry < 30 && free() < 2432; retry++) await sleep(2000);
          if (free() < 2432) throw new Error('RAM below the native reserve and one worker budget');
        }
        log.caseStart({ ...current, config: { engine: current.variant, source: backend, elo: pair.elo },
          metrics: { completed_plies: 0 } });
        const game = await page.evaluate(play, [pair, backend], 300000);
        assert(game.moves.length && (game.result || game.capped));
        const row = { caseId, pair: i + 1, ...pair, browser, backend, before, after: free(), ...game };
        appendFileSync(output, JSON.stringify(row) + '\n');
        log.caseDone({ ...current, metrics: { completed_plies: game.moves.length, latency_ms: game.duration },
          message: game.reason ?? 'Ply cap reached' });
        console.log(caseId, current.variant, pair.player, game.moves.length, game.reason ?? 'capped', Math.round(game.duration));
        await sleep(500);
      }
    }
    await page.evaluate(() => window.match.opponent.dispose());
  });
  log.runDone();
} catch (error) {
  log.runFailed({ message: error.message });
  throw error;
}
