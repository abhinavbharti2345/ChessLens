// Zero-dependency, non-blocking JSONL telemetry adapter for ChessLens JS/TS benchmarks.
import { appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { basename, dirname, join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

function gitInfo(cwd) {
  try {
    const opts = { cwd, encoding: 'utf8', timeout: 1500, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] };
    const branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], opts).trim() || null;
    const commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], opts).trim() || null;
    return { branch, commit };
  } catch {
    return { branch: null, commit: null };
  }
}

function nowIso() {
  return new Date().toISOString();
}

function parseFenMeta(fen) {
  if (!fen || typeof fen !== 'string') return null;
  const parts = fen.trim().split(/\s+/);
  const side_to_move = parts[1] === 'w' ? 'White' : parts[1] === 'b' ? 'Black' : null;
  const rawMove = parts[5] ? Number(parts[5]) : NaN;
  const move_number = Number.isFinite(rawMove) ? rawMove : null;
  return { fen: fen.trim(), side_to_move, move_number };
}

function defaultRunsDir() {
  if (process.env.CHESSLENS_TELEMETRY_DIR) {
    return resolve(process.env.CHESSLENS_TELEMETRY_DIR);
  }
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 8; i++) {
    const candidate = join(dir, 'tools', 'benchmark-monitor');
    if (existsSync(candidate)) {
      return join(candidate, 'runs');
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return resolve(dirname(fileURLToPath(import.meta.url)), '..', 'runs');
}

function compact(obj) {
  if (!obj || typeof obj !== 'object') return undefined;
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined && v !== null) out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

export class BenchmarkTelemetry {
  constructor({
    benchmark,
    benchmarkType = 'custom',
    runId = null,
    phase = null,
    total = 0,
    outputFile = null,
    enabled = true,
    agent = null,
    agentSessionId = null,
    scriptName = null,
  }) {
    this.benchmark = benchmark;
    this.benchmarkType = benchmarkType;
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
    this.runId = runId || `${benchmarkType}-${stamp}-${randomBytes(3).toString('hex')}`;
    this.phase = phase;
    const envDisabled = ['1', 'true', 'yes'].includes(String(process.env.CHESSLENS_TELEMETRY_DISABLED || '').toLowerCase());
    this.enabled = Boolean(enabled) && !envDisabled;
    const rawAgent = agent !== null && agent !== undefined ? String(agent) : String(process.env.CHESSLENS_BENCHMARK_AGENT || '');
    this.agent = rawAgent.trim() || 'Unknown';
    const rawSid = agentSessionId !== null && agentSessionId !== undefined ? String(agentSessionId) : String(process.env.CHESSLENS_AGENT_SESSION_ID || '');
    this.agentSessionId = rawSid.trim() || null;
    this.workingDir = process.cwd();
    this.scriptName = scriptName || (process.argv?.[1] ? basename(process.argv[1]) : 'node');
    this.pid = process.pid;
    this.ppid = process.ppid;
    const git = gitInfo(this.workingDir);
    this.gitBranch = git.branch;
    this.gitCommit = git.commit;
    this.startedAt = nowIso();
    this._seq = 0;
    this._warned = false;
    this._closed = false;
    this._startedMs = Date.now();
    this._stage = null;
    this._total = Number(total) || 0;
    this._completed = 0;
    this._passed = 0;
    this._failed = 0;
    this._skipped = 0;

    if (outputFile) {
      this.path = resolve(outputFile);
    } else if (process.env.CHESSLENS_TELEMETRY_FILE) {
      this.path = resolve(process.env.CHESSLENS_TELEMETRY_FILE);
    } else {
      this.path = join(defaultRunsDir(), `${this.runId}.jsonl`);
    }

    const onExit = () => {
      if (!this._closed) {
        this.runCancelled({ message: 'Process exited before run_done' });
      }
    };
    process.once('beforeExit', onExit);
  }

  _counts() {
    const pending = this._total ? Math.max(0, this._total - this._completed) : 0;
    return {
      total: this._total,
      completed: this._completed,
      passed: this._passed,
      failed: this._failed,
      skipped: this._skipped,
      pending,
    };
  }

  emit(event, opts = {}) {
    if (!this.enabled) return;
    try {
      this._seq += 1;
      if (opts.stage !== undefined) this._stage = opts.stage;
      const payload = {
        v: 2,
        event_id: `${this.runId}-${String(this._seq).padStart(6, '0')}`,
        run_id: this.runId,
        benchmark: this.benchmark,
        benchmark_type: this.benchmarkType,
        ts: nowIso(),
        event,
        severity: opts.severity || 'info',
        counts: this._counts(),
      };
      if (this.phase) payload.phase = this.phase;
      if (this._stage) payload.stage = this._stage;
      if (opts.variant) {
        payload.variant = opts.variant;
        payload.model = opts.variant;
      }
      if (opts.caseId !== undefined && opts.caseId !== null) payload.case_id = opts.caseId;
      if (opts.caseLabel) payload.case_label = opts.caseLabel;
      if (opts.repeat !== undefined && opts.repeat !== null) payload.repeat = opts.repeat;
      if (opts.totalRepeats !== undefined && opts.totalRepeats !== null) payload.total_repeats = opts.totalRepeats;

      const pos = parseFenMeta(opts.fen);
      if (pos || opts.moveNumber !== undefined || opts.sideToMove || opts.san || opts.uci) {
        const position = { ...(pos || {}) };
        if (opts.moveNumber !== undefined && opts.moveNumber !== null) position.move_number = opts.moveNumber;
        if (opts.sideToMove) position.side_to_move = opts.sideToMove;
        if (opts.san) position.san = opts.san;
        if (opts.uci) position.uci = opts.uci;
        payload.position = position;
      }

      const cfg = compact(opts.config);
      if (cfg) payload.config = cfg;
      const met = compact(opts.metrics);
      if (met) payload.metrics = met;
      if (opts.component) payload.component = opts.component;
      if (opts.status) payload.status = opts.status;
      if (opts.from) payload.from = opts.from;
      if (opts.to) payload.to = opts.to;
      if (opts.outcome) payload.outcome = opts.outcome;
      if (opts.message) payload.message = opts.message;
      if (opts.error) payload.error = opts.error;
      if (opts.pid !== undefined && opts.pid !== null) payload.pid = opts.pid;
      if (opts.ppid !== undefined && opts.ppid !== null) payload.ppid = opts.ppid;
      if (opts.attribution) payload.attribution = opts.attribution;

      mkdirSync(dirname(this.path), { recursive: true });
      appendFileSync(this.path, JSON.stringify(payload) + '\n', 'utf8');
    } catch (err) {
      if (!this._warned) {
        this._warned = true;
        console.error(`[benchmark-telemetry] disabled after write error: ${err?.message || err}`);
      }
    }
  }

  attribution() {
    return {
      agent: this.agent,
      agent_session_id: this.agentSessionId,
      run_id: this.runId,
      git_branch: this.gitBranch,
      git_commit: this.gitCommit,
      working_dir: this.workingDir,
      started_at: this.startedAt,
      script_name: this.scriptName,
      pid: this.pid,
      ppid: this.ppid,
    };
  }

  runStart({ total, config, message = 'Benchmark started' } = {}) {
    if (total !== undefined && total !== null) this._total = Number(total) || 0;
    this._closed = false;
    this.startedAt = nowIso();
    this.emit('run_start', {
      config,
      message,
      component: 'orchestrator',
      status: 'active',
      pid: this.pid,
      ppid: this.ppid,
      attribution: this.attribution(),
    });
  }

  stageStart(stage, { message, config } = {}) {
    this.emit('stage_start', { stage, config, message: message || `Stage started: ${stage}` });
  }

  stageDone(stage, { message, metrics } = {}) {
    this.emit('stage_done', { stage, metrics, message: message || `Stage completed: ${stage}` });
  }

  caseStart(opts = {}) {
    this.emit('case_start', { ...opts, message: opts.message || `Running case ${opts.caseId}` });
  }

  caseDone({ outcome = 'passed', ...opts } = {}) {
    this._completed += 1;
    if (outcome === 'passed') this._passed += 1;
    else if (outcome === 'failed') this._failed += 1;
    else if (outcome === 'skipped') this._skipped += 1;
    this.emit('case_done', {
      ...opts,
      outcome,
      severity: outcome === 'failed' ? 'error' : 'info',
      message: opts.message || `Case ${opts.caseId} ${outcome}`,
    });
  }

  caseSkipped(opts = {}) {
    this.caseDone({ ...opts, outcome: 'skipped', message: opts.message || `Case ${opts.caseId} skipped` });
  }

  componentStart(component, { from, variant, message } = {}) {
    this.emit('component_start', { component, status: 'active', from, to: from ? component : undefined, variant, message });
  }

  componentDone(component, { to, variant, metrics, message } = {}) {
    this.emit('component_done', { component, status: 'idle', from: to ? component : undefined, to, variant, metrics, message });
  }

  warning(message, opts = {}) {
    this.emit('warning', { ...opts, severity: 'warning', message });
  }

  error(message, { code, ...opts } = {}) {
    this.emit('error', { ...opts, severity: 'error', message, error: { code: code ?? null, message } });
  }

  runDone({ metrics, message = 'Benchmark completed' } = {}) {
    this._closed = true;
    const elapsed_ms = Date.now() - this._startedMs;
    this.emit('run_done', { metrics: { elapsed_ms, ...(metrics || {}) }, message, component: 'orchestrator', status: 'idle' });
  }

  runCancelled({ message = 'Benchmark cancelled' } = {}) {
    if (this._closed) return;
    this._closed = true;
    const elapsed_ms = Date.now() - this._startedMs;
    this.emit('run_cancelled', { severity: 'warning', metrics: { elapsed_ms }, message, component: 'orchestrator', status: 'idle' });
  }

  runFailed({ message = 'Benchmark failed' } = {}) {
    if (this._closed) return;
    this._closed = true;
    const elapsed_ms = Date.now() - this._startedMs;
    this.emit('run_failed', { severity: 'error', metrics: { elapsed_ms }, message, component: 'orchestrator', status: 'failed' });
  }
}

export function createTelemetry(options) {
  return new BenchmarkTelemetry(options);
}
