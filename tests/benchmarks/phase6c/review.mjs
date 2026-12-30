import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { freemem, totalmem, cpus } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { createTelemetry } from '../../../tools/benchmark-monitor/adapters/telemetry.mjs';
import { withChrome } from '../chrome-session.mjs';

const [chrome, origin, category, output, limitArg = '2'] = process.argv.slice(2);
assert(chrome && /^http:\/\/127\.0\.0\.1:\d+$/.test(origin) && output && !existsSync(output));
assert(['controlled', 'balanced', 'performance'].includes(category));
const controlled = category === 'controlled';
const workerLimit = controlled ? Number(limitArg) : undefined;
const read = file => readFileSync(new URL(file, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const games = [
  ...JSON.parse(read('../../fixtures/accuracy-audit-corpus.json')),
  ...JSON.parse(read('../../fixtures/adaptive-validation-games.json')),
  { id: 'lasker-capablanca-1914', pgn: read('../phase6b/fixtures/lasker-capablanca-1914.pgn') },
  { id: 'fischer-spassky-1972', pgn: read('fischer-spassky-1972.pgn') },
];
const configs = [['native', 'fixed'], ['wasm', 'adaptive'], ['wasm', 'fixed'], ['native', 'adaptive']];
const jobs = games.flatMap((game, i) => configs.map((_, j) => ({
  game, config: configs[(i + j) % configs.length],
})));
const stages = ['cold', 'warm', 'positions', 'restore'];
const telemetry = createTelemetry({
  benchmark: 'Chrome Game Review ' + category, benchmarkType: 'native_vs_wasm',
  phase: 'Phase 6C', total: jobs.length * stages.length, agent: 'Codex',
});
const free = () => Math.floor(freemem() / 1048576);
const reserve = 1024;
const sha = text => createHash('sha256').update(text).digest('hex');
const write = row => appendFileSync(output, JSON.stringify(row) + '\n');

// Runs in a new Chrome profile. No production preferences or databases are shared.
async function setup(game, backend, mode, variant, powerMode) {
  const { db } = await import('/src/database/db.ts');
  const { useSettingsStore } = await import('/src/stores/useSettingsStore.ts');
  const { useGameReviewStore } = await import('/src/features/game-review/store/useGameReviewStore.ts');
  const { reviewInputs } = await import('/src/features/game-review/utils/reviewEngine.ts');
  const settings = useSettingsStore.getState();
  settings.setPreset('standard');
  settings.setReviewBackend(backend);
  settings.setAnalysisMode(mode);
  settings.setEngineVariant(variant);
  settings.setPowerMode(powerMode);
  const tag = name => game.pgn.match(new RegExp('\\[' + name + ' "([^"]+)"\\]'))?.[1];
  const record = {
    pgn: game.pgn, source: 'pgn', initialFen: '', result: tag('Result') ?? '*',
    whiteName: tag('White') ?? 'White', blackName: tag('Black') ?? 'Black', whiteElo: Number(tag('WhiteElo')) || undefined,
    blackElo: Number(tag('BlackElo')) || undefined, playedAt: 0, importedAt: 0, tags: [],
  };
  record.id = await db.games.add(record);
  window.session = { db, review: useGameReviewStore, record };
  const input = reviewInputs(record);
  return {
    plies: input.parsed.moves.length, base: input.requiredPositions.length,
    workers: backend === 'native' ? input.nativeWorkers : input.plan.workerCount,
    source: input.wasmSource, browser: navigator.userAgent, cores: navigator.hardwareConcurrency,
    deviceMemory: navigator.deviceMemory, isolated: crossOriginIsolated,
  };
}

async function review(stage, workerLimit) {
  const { db, review, record } = window.session;
  const state = review.getState();
  state.resetReview();
  if (stage !== 'restore') await db.analyses.clear();
  if (stage === 'cold' || stage === 'warm') await db.positionCache.clear();
  const events = [];
  const observe = event => {
    events.push(event);
    const { result, ...live } = event;
    if (result) {
      live.nodes = result.lines.at(-1)?.nodes;
      live.nps = result.lines.at(-1)?.nps;
    }
    window.phase6cEvent(JSON.stringify(live));
  };
  const start = performance.now();
  if (stage === 'restore') await state.hydrateFromCache(record, { workerLimit });
  else await state.runFullAnalysis(record, { workerLimit, observe });
  const duration = performance.now() - start;
  const { error, notice, restored, analyzedPlies, provenance, whiteAccuracy, blackAccuracy } = review.getState();
  if (error || !provenance || restored !== (stage === 'restore')) throw new Error(error ?? notice ?? 'Incomplete review');
  const saved = await db.analyses.get(record.id);
  if (saved?.plies.length !== analyzedPlies.length || saved?.provenance.engine.build !== provenance.engine.build) {
    throw new Error('Review and IndexedDB differ');
  }
  return { duration, restored, provenance, whiteAccuracy, blackAccuracy, events, plies: analyzedPlies };
}

function liveObserver(job) {
  const active = new Map();
  const dispatch = new Map();
  const completed = new Set();
  let config, pass, plies = 0;
  const emit = (event, fields) => telemetry.emit(event, { ...job, ...fields });
  const metrics = () => ({ active_workers: active.size, completed_plies: plies, pass });
  return event => {
    const { type, slot, pid } = event;
    if (type === 'pool') {
      const p = event.provenance;
      config = { engine: p.engine.label, source: p.engine.source, review_mode: p.mode, workers: p.workers,
        hash_mb: p.hashMb, threads: p.threads, depth: p.depth, multipv: p.multipv, plies: event.plies };
      emit('component_start', { config, component: 'contexts', status: 'active', from: 'orchestrator',
        to: 'contexts', message: 'PGN parsed and review plan created' });
      if (p.engine.source === 'native') emit('component_start', { component: 'fastapi', status: 'active',
        from: 'orchestrator', to: 'fastapi', message: 'Native review lease admitted' });
    } else if (type === 'pass') {
      pass = event.pass;
      emit('progress', { metrics: metrics(), message: 'Pass ' + pass + ' · ' + event.positions + ' positions' });
    } else if (type === 'dispatch') {
      dispatch.set(slot, event);
      emit('progress', { fen: event.fen, config: { depth: event.depth, multipv: event.multipv },
        metrics: metrics(), message: 'Preparing ply ' + event.ply + ' on slot ' + slot });
    } else if (type === 'search') {
      const position = dispatch.get(slot);
      active.set(slot, pid);
      emit('component_start', { component: 'stockfish', status: 'active', pid, fen: position.fen,
        from: pid ? 'fastapi' : 'orchestrator', to: 'stockfish', metrics: metrics(),
        message: config.engine + ' · slot ' + slot + ' · ply ' + position.ply });
      emit('component_start', { component: 'cpu', status: 'processing', from: 'stockfish', to: 'cpu',
        message: active.size + ' searches in flight' });
    } else if (type === 'position') {
      if (event.ply > 0) completed.add(event.ply);
      plies = completed.size;
      const searched = event.origin === 'searched';
      if (searched) active.delete(slot);
      const info = { ...metrics(), latency_ms: event.ms, nodes: searched ? event.nodes : null, nps: searched ? event.nps : null };
      emit(searched ? 'component_done' : 'progress', { fen: event.fen, metrics: info,
        component: searched ? 'stockfish' : 'contexts', status: searched && !active.size ? 'idle' : 'active',
        message: event.origin + ' · ply ' + event.ply + ' · pass ' + pass });
      if (searched && !active.size) emit('component_done', { component: 'cpu', status: 'idle' });
    } else if (type === 'classify') {
      emit('component_start', { component: 'validator', status: 'processing', message: 'Classifying moves' });
    } else if (type === 'save') {
      plies = event.plies;
      emit('component_done', { component: 'validator', status: 'idle', to: 'results', metrics: metrics(),
        message: 'Classified ' + plies + ' plies · saving to IndexedDB' });
    }
  };
}

async function runJob({ game, config: [backend, mode] }, index) {
  const variant = controlled || backend === 'native' ? 'full' : 'lite';
  const power = category === 'performance' ? 'performance' : 'balanced';
  const label = backend + '-' + mode;
  const job = { variant: label, caseLabel: game.id };
  const id = index * stages.length;
  const before = free();
  await withChrome(chrome, async page => {
    telemetry.emit('component_start', { ...job, component: 'orchestrator', pid: page.pid, status: 'active',
      message: 'Chrome profile opened' });
    await page.call('Runtime.addBinding', { name: 'phase6cEvent' });
    await page.navigate(origin);
    const input = await page.evaluate(setup, [game, backend, mode, variant, power], 40000);
    const available = free();
    const cost = backend === 'native' ? 384 : variant === 'full' ? 384 : 96;
    const planned = Math.min(input.workers, workerLimit ?? Infinity);
    const capacity = Math.max(0, Math.floor((available - reserve) / cost));
    const budget = controlled || category === 'performance' ? planned : Math.min(planned, capacity);
    const meta = { game: game.id, sha256: sha(game.pgn), category, backend, mode, variant, power, input,
      before, available, capacity, budget, pid: page.pid };
    if (budget < 1 || capacity < budget || (category === 'performance' && input.workers < (backend === 'native' ? 8 : 10))) {
      write({ ...meta, skipped: 'RAM or position count below requested profile' });
      for (const [i, stage] of stages.entries()) telemetry.caseSkipped({ ...job, caseId: id + i + 1, stage,
        message: 'Profile gated · ' + available + ' MiB available · ' + planned + ' requested' });
      console.log('Gated', label, game.id, available, 'MiB');
      return;
    }
    let last;
    for (const [i, stage] of stages.entries()) {
      const info = { ...job, caseId: id + i + 1, stage, repeat: i + 1, totalRepeats: stages.length };
      telemetry.caseStart({ ...info, config: { review_mode: mode, engine: label, source: backend, plies: input.plies,
        workers: budget, threads: 1, depth: 18, multipv: 2 }, metrics: { active_workers: 0, completed_plies: 0, pass: 0 } });
      const observe = liveObserver(info);
      const off = page.on('Runtime.bindingCalled', message => {
        if (message.name === 'phase6cEvent') observe(JSON.parse(message.payload));
      });
      const startFree = free();
      const row = await page.evaluate(review, [stage, budget], 900000);
      off();
      const p = row.provenance;
      assert.equal(p.mode, mode);
      assert.equal(p.engine.source, backend === 'native' ? 'native' : input.source);
      assert.equal(row.plies.length, input.plies);
      assert.deepEqual([p.depth, p.multipv, p.threads, p.hashMb], [18, 2, 1, 32]);
      if (controlled) assert.equal(p.workers, planned);
      assert.equal(p.requestedWorkers, budget);
      if (stage === 'restore') assert.deepEqual(row.plies, last.plies);
      if (stage === 'cold' || stage === 'warm') assert(!row.events.some(e => e.origin === 'cached'));
      const searches = row.events.filter(e => e.origin === 'searched');
      const hits = row.events.filter(e => e.origin === 'cached').length;
      const nodes = searches.reduce((n, e) => n + e.result.lines.at(-1).nodes, 0);
      write({ ...meta, ...row, stage, caseId: info.caseId, startFree, endFree: free() });
      last = row;
      for (const component of backend === 'native' ? ['fastapi', 'stockfish', 'contexts', 'cpu'] : ['stockfish', 'contexts', 'cpu']) {
        telemetry.emit('component_done', { ...info, component, status: 'idle' });
      }
      telemetry.emit('component_done', { ...info, component: 'results', status: 'idle',
        message: stage === 'restore' ? 'Restored saved review' : 'Verified saved review' });
      telemetry.caseDone({ ...info, metrics: { latency_ms: row.duration, nodes, hits, searches: searches.length,
        completed_plies: input.plies, active_workers: 0 }, message: game.id + ' · ' + stage + ' · ' + row.duration.toFixed(1) + ' ms' });
      console.log(info.caseId, label, game.id, stage, p.workers, searches.length, hits, Math.round(row.duration));
    }
  });
}

try {
  telemetry.runStart({ config: { category, workerLimit, reserve, cores: cpus().length, cpu: cpus()[0].model,
    total_mib: totalmem() / 1048576, games: games.length } });
  for (const [index, job] of jobs.entries()) {
    await runJob(job, index);
    await sleep(500);
  }
  telemetry.runDone();
} catch (error) {
  telemetry.runFailed({ message: error.message });
  throw error;
}
