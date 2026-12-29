const $ = (id) => document.getElementById(id);
const history = [];
const events = [];
let previousCountKey = null;
let paused = false;
let boardFlipped = false;
let lastFen = null;
let lastSnapshot = null;
let selectedRun = '';
let stream = null;
let graphCamera = { scale: 1, x: 0, y: 0 };
let graphDimensions = { width: 1000, height: 620 };
let graphDragging = null;
const seenProtocolEvents = new Set();
const seenFailureRuns = new Set();

const PIECE_MAP = {
  K: ['♔', 'w'], Q: ['♕', 'w'], R: ['♖', 'w'], B: ['♗', 'w'], N: ['♘', 'w'], P: ['♙', 'w'],
  k: ['♚', 'b'], q: ['♛', 'b'], r: ['♜', 'b'], b: ['♝', 'b'], n: ['♞', 'b'], p: ['♟', 'b'],
};

const nodeInfo = {
  orchestrator: ['Benchmark orchestrator', 'Drives benchmark stages, repeats, and case scheduling.'],
  contexts: ['Saved Stockfish contexts', 'Reads frozen FEN/PGN contexts or holdout positions.'],
  stockfish: ['CPU / Stockfish', 'Executes Stockfish WASM or native engine searches.'],
  fastapi: ['FastAPI', 'Optional backend API path when benchmarking server routes.'],
  ollama: ['Ollama', 'Local LLM runtime serving Qwen / model inference.'],
  gpu: ['GPU / active AI model', 'NVML device telemetry and active GPU inference.'],
  validator: ['Response validator', 'Automated checker and format validation.'],
  quality: ['Quality scorer', 'Automated or blind quality evaluation.'],
  results: ['Results storage', 'Persisted JSON / JSONL benchmark artifacts.'],
};

function stamp(iso) { const d = iso ? new Date(iso) : new Date(); return d.toLocaleTimeString([], { hour12: false }); }
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function fmt(v, suffix = '', digits = 1) { return v == null || v === '' || !Number.isFinite(Number(v)) ? 'N/A' : `${Number(v).toFixed(digits)}${suffix}`; }
function fmtDuration(sec) {
  if (sec == null || sec === '' || !Number.isFinite(Number(sec))) return 'N/A';
  const s = Math.max(0, Math.round(Number(sec)));
  const m = Math.floor(s / 60), rem = s % 60;
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m ${rem}s`;
}

function pushEvent(message, severity = 'info', model = '', stage = 'monitor', details = '') {
  events.unshift({ at: stamp(), message, severity, model, stage, details });
  if (events.length > 300) events.length = 300;
  renderEvents();
}

function updateFilterOptions(selectEl, values, placeholder) {
  const cur = selectEl.value;
  const unique = [...new Set(values.filter(Boolean))];
  selectEl.innerHTML = `<option value="">${esc(placeholder)}</option>` + unique.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join('');
  if (unique.includes(cur)) selectEl.value = cur;
}

function renderEvents() {
  const q = $('search').value.toLowerCase(), fm = $('filter-model').value, fs = $('filter-stage').value, fv = $('filter-severity').value;
  const rows = events.filter((e) => (!q || `${e.message} ${e.details}`.toLowerCase().includes(q)) && (!fm || e.model === fm) && (!fs || e.stage === fs) && (!fv || e.severity === fv));
  $('timeline').innerHTML = rows.length
    ? rows.map((e) => `<div class="event ${esc(e.severity)}"><time>${esc(e.at)}</time><span class="severity">${esc(e.severity)}</span><span class="event-model">${esc(e.model || e.stage)}</span><span class="event-message">${esc(e.message)}</span>${e.details ? `<small>${esc(e.details)}</small>` : ''}</div>`).join('')
    : '<div class="blank">No observed events match these filters.</div>';
  if ($('autoscroll').checked && !paused) $('timeline').scrollTop = 0;
}

function setMeter(id, value) { $(id).style.width = `${Math.max(0, Math.min(100, Number(value) || 0))}%`; }
function setNode(key, state, status, metrics = '') {
  const el = document.querySelector(`[data-node="${key}"]`);
  if (!el) return;
  el.classList.remove('active', 'processing', 'waiting', 'failed');
  if (state && state !== 'idle') el.classList.add(state);
  el.dataset.status = status;
  el.dataset.metrics = metrics;
}

function expandFenBoard(fen) {
  const placement = (fen || '8/8/8/8/8/8/8/8').split(' ')[0];
  const grid = Array.from({ length: 8 }, () => Array(8).fill(''));
  const ranks = placement.split('/');
  for (let r = 0; r < Math.min(8, ranks.length); r++) {
    let f = 0;
    for (const ch of ranks[r]) {
      if (ch >= '1' && ch <= '8') f += Number(ch);
      else if (f < 8) grid[r][f++] = ch;
    }
  }
  return grid;
}

function renderBoard(pos) {
  const fen = pos?.fen || null;
  lastFen = fen;
  const board = $('chessboard');
  if (!fen) {
    board.classList.add('unavailable');
    $('flip-board').disabled = true;
    $('copy-fen').disabled = true;
    board.setAttribute('aria-label', 'Chess position unavailable: no FEN reported');
    board.innerHTML = '<div class="board-unavailable"><b>Position unavailable</b><span>No FEN was reported for this run or stage.</span></div>';
    $('pos-side').textContent = 'Side: N/A';
    $('pos-move').textContent = 'Move: N/A';
    $('pos-played').textContent = 'Played: N/A';
    $('pos-fen').textContent = 'No position FEN reported';
    return;
  }
  board.classList.remove('unavailable');
  $('flip-board').disabled = false;
  $('copy-fen').disabled = false;
  board.setAttribute('aria-label', 'Current benchmarked chess position');
  const grid = expandFenBoard(fen);
  const lastMove = pos?.last_move_uci || pos?.lastMoveUci || pos?.uci || '';
  const from = /^[a-h][1-8][a-h][1-8]/.test(lastMove) ? lastMove.slice(0, 2) : '';
  const to = from ? lastMove.slice(2, 4) : '';
  const files = boardFlipped ? ['h', 'g', 'f', 'e', 'd', 'c', 'b', 'a'] : ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
  const ranks = boardFlipped ? [1, 2, 3, 4, 5, 6, 7, 8] : [8, 7, 6, 5, 4, 3, 2, 1];
  let html = '';
  for (let vr = 0; vr < 8; vr++) {
    for (let vf = 0; vf < 8; vf++) {
      const rIdx = boardFlipped ? 7 - vr : vr;
      const fIdx = boardFlipped ? 7 - vf : vf;
      const isLight = (rIdx + fIdx) % 2 === 0;
      const ch = grid[rIdx][fIdx];
      const pc = PIECE_MAP[ch];
      const coordRank = vf === 0 ? `<span class="coord coord-r">${ranks[vr]}</span>` : '';
      const coordFile = vr === 7 ? `<span class="coord coord-f">${files[vf]}</span>` : '';
      const square = `${files[vf]}${ranks[vr]}`;
      html += `<div class="sq ${isLight ? 'light' : 'dark'} ${square === from || square === to ? 'last-move' : ''}">${coordRank}${pc ? `<span class="pc-${pc[1]}">${pc[0]}</span>` : ''}${coordFile}</div>`;
    }
  }
  board.innerHTML = html;
  $('pos-side').textContent = `Side: ${pos?.side_to_move || '—'}`;
  $('pos-move').textContent = `Move: ${pos?.move_number ?? '—'}`;
  $('pos-played').textContent = `Played: ${pos?.san || pos?.uci || '—'}`;
  $('pos-fen').textContent = fen || 'No position reported for this run/stage';
}

function renderVariants(d) {
  const u = d.unified_run;
  const grid = $('variant-grid');
  if (u && !/coach|paired_model_evaluation/.test(String(u.benchmark_type || '').toLowerCase())) { grid.innerHTML = ''; return; }
  if (u && Object.keys(u.per_variant || {}).length) {
    const entries = Object.entries(u.per_variant);
    const estPer = u.counts.total && entries.length ? Math.round(u.counts.total / entries.length) : null;
    grid.innerHTML = entries.map(([name, v]) => {
      const denom = estPer && estPer >= v.completed ? estPer : v.completed || 1;
      const pct = Math.min(100, Math.round((v.completed * 100) / denom));
      const outcomeTag = v.failed == null ? 'Outcome N/A' : (v.failed ? `${v.failed} fail` : 'No flags reported');
      return `<article class="panel model-card">
        <div class="panel-head"><h2>${esc(name)}</h2><span class="tag">${outcomeTag}</span></div>
        <div class="mini-progress"><div><span>${v.completed}${estPer ? ` / ~${estPer}` : ''}</span><span>${pct}%</span></div><div class="track thin"><div style="width:${pct}%"></div></div></div>
        <div class="model-stats">
          <div><small>Avg latency</small><b>${fmt(v.avg_latency_ms, ' ms')}</b></div>
          <div><small>Avg TTFT</small><b>${fmt(v.avg_ttft_ms, ' ms')}</b></div>
          <div><small>Avg NPS</small><b>${v.avg_nps != null ? Math.round(v.avg_nps).toLocaleString() : 'Unavailable'}</b></div>
          <div><small>Avg tok/s</small><b>${fmt(v.avg_tps, ' tok/s')}</b></div>
        </div>
      </article>`;
    }).join('');
    return;
  }
  if (u) { grid.innerHTML = ''; return; }
  const perModel = d.benchmark?.per_model || {};
  const entries = Object.entries(perModel);
  if (!entries.length) {
    grid.innerHTML = '';
    return;
  }
  grid.innerHTML = entries.map(([name, m]) => {
    const s = d.summary?.[name];
    const pct = m.total ? Math.round((m.completed * 100) / m.total) : 0;
    return `<article class="panel model-card">
      <div class="panel-head"><h2>${esc(name)}</h2><span class="tag">SAVED JSON</span></div>
      <div class="mini-progress"><div><span>${m.completed} / ${m.total} saved</span><span>${pct}%</span></div><div class="track thin"><div style="width:${pct}%"></div></div></div>
      <div class="model-stats">
        <div><small>Warm avg latency</small><b>${fmt(s?.avg_total_s, ' s')}</b></div>
        <div><small>Warm avg TTFT</small><b>${fmt(s?.avg_ttft_s, ' s')}</b></div>
        <div><small>Warm max latency</small><b>${fmt(s?.max_total_s, ' s')}</b></div>
        <div><small>Saved checker fails</small><b>${m.failed}</b></div>
      </div>
    </article>`;
  }).join('');
}

function renderResults(d) {
  const u = d.unified_run;
  if (u && !/coach|paired_model_evaluation/.test(String(u.benchmark_type || '').toLowerCase())) {
    $('result-tag').textContent = 'Not applicable to this benchmark';
    $('result-rows').innerHTML = '<tr><td colspan="3" class="muted">This benchmark type does not emit coach-model result rows.</td></tr>';
    return;
  }
  if (u && !(u.recent_results || []).length) {
    $('result-tag').textContent = 'No completed cases reported';
    $('result-rows').innerHTML = '<tr><td colspan="3" class="muted">Waiting for result events from this run.</td></tr>';
    return;
  }
  if (u && (u.recent_results || []).length) {
    const rows = [...u.recent_results].reverse();
    $('result-tag').textContent = `${rows.length} recent cases`;
    $('result-rows').innerHTML = rows.map((r) => {
      const m = r.metrics || {};
      const parts = [];
      if (m.latency_ms != null) parts.push(`${Number(m.latency_ms).toFixed(1)} ms`);
      if (m.ttft_ms != null) parts.push(`TTFT ${Number(m.ttft_ms).toFixed(0)} ms`);
      if (m.nps != null) parts.push(`${Math.round(m.nps).toLocaleString()} nps`);
      if (m.tps != null) parts.push(`${Number(m.tps).toFixed(1)} tok/s`);
      return `<tr>
        <td><div>${esc(r.case_label || `Case ${r.case_id}`)}${r.repeat != null ? ` · rep ${r.repeat}` : ''}</div><div class="result-meta">${esc(r.variant || r.stage)}</div></td>
        <td><span class="${r.outcome === 'failed' ? 'error' : 'good'}">${esc(r.outcome)}</span></td>
        <td><div class="result-main">${esc(parts.join(' · ') || '—')}</div>${r.position?.san ? `<div class="result-meta">${esc(r.position.san)}</div>` : ''}</td>
      </tr>`;
    }).join('');
    return;
  }
  const cases = new Map();
  for (const n of ['qwen3:8b', 'qwen3.5:9b']) {
    for (const r of (d.summary?.[n]?.recent || [])) {
      const k = `${r.case_id} · rep ${r.repeat ?? '—'}`;
      const o = cases.get(k) || {};
      o[n] = r;
      cases.set(k, o);
    }
  }
  $('result-tag').textContent = cases.size ? `${cases.size} recent saved runs` : 'No saved data';
  if (!cases.size) {
    $('result-rows').innerHTML = '<tr><td colspan="3" class="muted">Waiting for benchmark results</td></tr>';
    return;
  }
  $('result-rows').innerHTML = [...cases.entries()].reverse().map(([k, v]) => {
    const first = v['qwen3:8b'] || v['qwen3.5:9b'];
    const anyErr = ['qwen3:8b', 'qwen3.5:9b'].some((n) => v[n]?.errors?.length || v[n]?.markdown_issues?.length);
    const metrics = ['qwen3:8b', 'qwen3.5:9b'].map((n) => v[n] ? `${n}: ${fmt(v[n].total_s, 's')}` : null).filter(Boolean).join(' · ');
    return `<tr><td>${esc(k)}</td><td><span class="${anyErr ? 'error' : 'good'}">${anyErr ? 'flagged' : 'clean'}</span></td><td>${esc(metrics || (first ? '—' : ''))}</td></tr>`;
  }).join('');
}

function agentClass(agent) {
  const a = String(agent || 'Unknown').toLowerCase();
  if (a.includes('agy')) return 'agy';
  if (a.includes('codex')) return 'codex';
  if (a.includes('gemini')) return 'gemini';
  if (a.includes('claude')) return 'claude';
  return a === 'unknown' ? 'unknown' : '';
}

function renderSessions(d) {
  const sessions = [...(d.sessions || [])].sort((a, b) => Number(b.status === 'running') - Number(a.status === 'running') || new Date(b.started_at || 0) - new Date(a.started_at || 0));
  const activeId = d.unified_run?.run_id || (selectedRun === 'legacy-coach-benchmark' ? 'legacy-coach-benchmark' : '');
  const sel = $('run-select');
  const active = sessions.filter((s) => s.status === 'running');
  const autoLabel = active.length ? `Auto · ${active.length} active run${active.length === 1 ? '' : 's'}` : 'Auto · latest historical session';
  const opts = [`<option value="">${esc(autoLabel)}</option>`]
    .concat(sessions.map((s) => `<option value="${esc(s.run_id)}">${s.status === 'running' ? '● ACTIVE · ' : ''}${esc(s.benchmark)} · ${esc(s.attribution?.agent || 'Unknown')} (${esc(s.status)})</option>`));
  sel.innerHTML = opts.join('');
  sel.value = selectedRun;

  const agentFilterEl = $('filter-session-agent');
  const agents = [...new Set(sessions.map((s) => s.attribution?.agent || 'Unknown'))];
  const curAgent = agentFilterEl.value;
  agentFilterEl.innerHTML = '<option value="">All agents</option>' + agents.map((a) => `<option value="${esc(a)}">${esc(a)}</option>`).join('');
  if (agents.includes(curAgent)) agentFilterEl.value = curAgent;

  const filtered = curAgent ? sessions.filter((s) => (s.attribution?.agent || 'Unknown') === curAgent) : sessions;
  $('sessions-tag').textContent = `${filtered.length} session${filtered.length === 1 ? '' : 's'}`;

  if (!filtered.length) {
    $('session-rows').innerHTML = '<tr><td colspan="5" class="muted">No matching sessions</td></tr>';
    return;
  }
  $('session-rows').innerHTML = filtered.map((s) => {
    const agent = s.attribution?.agent || 'Unknown';
    const perf = [
      s.avg_latency_ms != null ? `${s.avg_latency_ms} ms` : null,
      s.avg_nps != null ? `${Math.round(s.avg_nps).toLocaleString()} nps` : null,
      s.avg_tps != null ? `${s.avg_tps} tok/s` : null,
    ].filter(Boolean).join(' · ') || '—';
    return `<tr class="session-row ${s.run_id === activeId ? 'selected' : ''}" data-run-id="${esc(s.run_id)}">
      <td><div><b>${esc(s.benchmark)}</b></div><div class="result-meta">${esc(s.benchmark_type)} · ${esc(s.run_id)}</div></td>
      <td><span class="agent-badge ${agentClass(agent)}">${esc(agent)}</span></td>
      <td><span class="${['cancelled', 'failed', 'interrupted'].includes(s.status) ? 'error' : (s.status === 'running' ? 'active-label' : 'good')}">${esc(s.status)}</span></td>
      <td>${s.completed} / ${s.total}<div class="result-meta">${s.passed} pass · ${s.failed} fail</div></td>
      <td>${esc(perf)}</td>
    </tr>`;
  }).join('');
  document.querySelectorAll('.session-row').forEach((row) => {
    row.addEventListener('click', () => switchRun(row.dataset.runId || ''));
  });
}

function renderArchitecture(d) {
  const u = d.unified_run, type = String(u?.benchmark_type || d.benchmark?.type || 'coach').toLowerCase(), evs = d.structured_events || [];
  const stockfish = /stockfish|engine/.test(type), bot = /bot|calibrat/.test(type), coach = !stockfish && !bot;
  const config = u?.config || {}, processRows = (d.processes || []).flatMap((p) => [p, ...(p.children || [])]);
  const hasFastAPI = Boolean(config.uses_fastapi || config.uses_api || config.route === 'fastapi' || evs.some((e) => e.component === 'fastapi' || e.from === 'fastapi' || e.to === 'fastapi') || processRows.some((p) => /uvicorn|fastapi/.test(`${p.name} ${p.command}`.toLowerCase())));
  const hasDirect = coach && (!hasFastAPI || config.direct_ollama || config.direct_route || (Array.isArray(config.routes) && config.routes.includes('direct')));
  const graph = { nodes: [], edges: [] };
  const addNode = (id, label, layer, cluster, kind = 'component') => graph.nodes.push({ id, label, layer, cluster, kind });
  const addEdge = (from, to, kind = 'dependency', label = '') => graph.edges.push({ from, to, kind, label });
  if (stockfish) {
    addNode('orchestrator','Benchmark runner',0,'CONTROL'); addNode('dataset','Position dataset',1,'INPUT');
    addNode('stockfish','Stockfish engine',2,'ENGINE'); addNode('evaluation','Evaluation',3,'ANALYSIS'); addNode('results','Results',4,'OUTPUT');
    addNode('cpu','CPU',5,'RESOURCES','resource');
    addEdge('orchestrator','dataset'); addEdge('dataset','stockfish'); addEdge('stockfish','evaluation'); addEdge('evaluation','results'); addEdge('stockfish','cpu','resource','search workers');
  } else if (bot) {
    addNode('orchestrator','Benchmark runner',0,'CONTROL'); addNode('bot-a','Bot A',1,'PLAYERS'); addNode('bot-b','Bot B',1,'PLAYERS');
    addNode('simulation','Game simulation',2,'SIMULATION'); addNode('aggregation','Result aggregation',3,'OUTPUT');
    addNode('cpu','CPU',4,'RESOURCES','resource');
    addEdge('orchestrator','bot-a'); addEdge('orchestrator','bot-b'); addEdge('bot-a','simulation'); addEdge('bot-b','simulation'); addEdge('simulation','aggregation'); addEdge('simulation','cpu','resource','simulation process');
  } else if (coach) {
    addNode('orchestrator','Benchmark runner',0,'CONTROL'); addNode('contexts','Saved Stockfish context',1,'INPUT');
    if (hasDirect) addNode('direct-route','Direct Ollama route',2,'ROUTES','route');
    if (hasFastAPI) addNode('fastapi','FastAPI proxy',2,'ROUTES','route');
    addNode('ollama','Ollama runtime',3,'INFERENCE'); addNode('validator','Response validator',4,'VALIDATION');
    addNode('quality','Quality scorer',5,'QUALITY'); addNode('results','Results storage',6,'OUTPUT');
    addEdge('orchestrator','contexts'); if (hasDirect) addEdge('contexts','direct-route'); if (hasFastAPI) addEdge('contexts','fastapi');
    if (hasDirect) addEdge('direct-route','ollama'); if (hasFastAPI) addEdge('fastapi','ollama');
    addEdge('ollama','validator'); addEdge('validator','quality'); addEdge('quality','results');
  } else {
    addNode('orchestrator','Benchmark runner',0,'CONTROL');
    const components = [...new Set(evs.map((e) => e.component).filter((id) => id && id !== 'orchestrator'))];
    components.forEach((id, i) => addNode(id, id.replaceAll('_',' '), i + 1, 'OBSERVED COMPONENTS'));
    for (const e of evs) if (e.from && e.to && components.includes(e.from) && components.includes(e.to)) addEdge(e.from,e.to,'dependency','observed link');
  }

  const states = Object.fromEntries(graph.nodes.map((n) => [n.id, { state:'idle', message:'No current activity observed', metrics:null }]));
  const terminal = Boolean(u && u.status !== 'running');
  if (u?.status === 'running') states.orchestrator = { state:'active', message:'Benchmark run active', metrics:{ agent:u.attribution?.agent || 'Unknown', run_id:u.run_id } };
  for (const e of evs) if (states[e.component] && ['idle','active','processing','waiting','failed'].includes(e.status)) states[e.component] = { state:e.status, message:e.message || `${e.event} observed`, metrics:e.metrics || null };
  const activeInference = evs.some((e) => e.event === 'inference_start' && !evs.some((done) => done.event === 'inference_complete' && done.case_id === e.case_id && done.repeat === e.repeat && new Date(done.ts) >= new Date(e.ts)));
  if (coach && u?.status === 'running' && activeInference) states.ollama = { state:'processing', message:'Inference start event observed', metrics:{ active_model:u.active_case?.variant || u.live_metrics?.active_model || u.live_metrics?.model || null, ...u.live_metrics } };
  const engineProcess = processRows.find((p) => /stockfish/.test(`${p.name} ${p.command}`.toLowerCase()));
  const ollamaProcess = processRows.find((p) => /ollama/.test(`${p.name} ${p.command}`.toLowerCase()));
  const gpuPids = new Set((d.gpu?.processes || []).map((p) => p.pid));
  if (stockfish && engineProcess) states.stockfish = { state:u?.status === 'running' ? 'processing' : 'idle', message:'Stockfish process telemetry observed', metrics:{ pid:engineProcess.pid, cpu_pct:engineProcess.cpu_pct } };
  const resources = [];
  if ((stockfish && engineProcess) || (bot && processRows.some((p) => /benchmark|bot|python/.test(`${p.name} ${p.command}`.toLowerCase())))) resources.push({ id:'cpu', source:stockfish ? 'stockfish' : 'simulation', message:'CPU process observed', metrics:stockfish ? { cpu_pct:engineProcess.cpu_pct } : null });
  if (coach && ollamaProcess) resources.push({ id:'cpu', source:'ollama', message:'Ollama CPU process observed', metrics:{ pid:ollamaProcess.pid, cpu_pct:ollamaProcess.cpu_pct } });
  if (coach && ollamaProcess && gpuPids.has(ollamaProcess.pid) && Number(d.gpu?.gpu_pct) > 0) resources.push({ id:'gpu', source:'ollama', message:'Ollama process listed by GPU telemetry', metrics:{ gpu_pct:d.gpu.gpu_pct, vram_used_mb:d.gpu.vram_used_mb } });
  for (const r of resources) {
    if (!states[r.id]) addNode(r.id, r.id.toUpperCase(), 99,'RESOURCES','resource');
    if (!states[r.id]) states[r.id] = { state:u?.status === 'running' ? 'processing' : 'idle', message:r.message, metrics:r.metrics };
    if (!graph.edges.some((e) => e.kind === 'resource' && e.from === r.source && e.to === r.id)) addEdge(r.source,r.id,'resource',r.message);
  }
  for (const n of graph.nodes) if (!states[n.id]) states[n.id] = { state:'idle', message:'No current resource telemetry', metrics:null };
  if (terminal) for (const n of graph.nodes) states[n.id] = { state:'idle', message:`Run ${u.status}; execution activity stopped`, metrics:null };
  if (u?.status === 'failed') states.orchestrator = { state:'failed', message:'Benchmark run failed', metrics:null };
  for (const e of evs) {
    const age = Date.now() - new Date(e.ts || 0).getTime();
    if (!terminal && u?.status === 'running' && age >= 0 && age < 1500 && states[e.from] && states[e.to]) {
      states[e.from] = { state:'processing', message:`Transfer ${e.from} → ${e.to}`, metrics:e.metrics || null };
      states[e.to] = { state:'processing', message:`Transfer ${e.from} → ${e.to}`, metrics:e.metrics || null };
    }
  }

  const compact = window.innerWidth < 1000, nodesByLayer = new Map();
  for (const n of graph.nodes.filter((node) => node.kind !== 'resource')) nodesByLayer.set(n.layer, [...(nodesByLayer.get(n.layer) || []), n]);
  const layers = [...nodesByLayer.keys()].sort((a,b) => a-b), layerNames = new Map();
  for (const n of graph.nodes) if (n.kind !== 'resource') layerNames.set(n.layer, n.cluster);
  const nodeW = compact ? 152 : 150, nodeH = 72, coords = new Map();
  let width, height;
  if (compact) {
    width = 430; height = Math.max(520, 90 + layers.length * 118 + (resources.length ? 150 : 30));
    for (const layer of layers) {
      const items = nodesByLayer.get(layer), y = 62 + layer * 118;
      const xs = items.length === 1 ? [width/2-nodeW/2] : items.map((_,i) => i === 0 ? 18 : width-nodeW-18);
      items.forEach((n,i) => coords.set(n.id,{x:xs[i],y,w:nodeW,h:nodeH}));
    }
    resources.forEach((r,i) => { const n=graph.nodes.find((x)=>x.id===r.id); if(n && !coords.has(n.id)) coords.set(n.id,{x:45+i*190,y:height-110,w:nodeW,h:nodeH}); });
  } else {
    const maxRows = Math.max(1,...[...nodesByLayer.values()].map((items)=>items.length));
    width = Math.max(980, 100 + (Math.max(...layers,0)+1)*174); height = Math.max(520, 100 + maxRows*108 + (resources.length ? 150 : 25));
    for (const layer of layers) {
      const items = nodesByLayer.get(layer), x=48+layer*174, startY=88+(maxRows-items.length)*54;
      items.forEach((n,i)=>coords.set(n.id,{x,y:startY+i*108,w:nodeW,h:nodeH}));
    }
    resources.forEach((r,i)=>{const n=graph.nodes.find((x)=>x.id===r.id);if(n&&!coords.has(n.id))coords.set(n.id,{x:width/2-nodeW/2+(i-(resources.length-1)/2)*190,y:height-102,w:nodeW,h:nodeH});});
  }
  const svg=$('architecture'); svg.setAttribute('viewBox',`0 0 ${width} ${height}`); svg.style.height=compact?'auto':''; graphDimensions={width,height};
  const positions = graph.nodes.map((n)=>[n,coords.get(n.id)]).filter(([,p])=>p);
  const edges = [...graph.edges];
  const known = new Set(graph.nodes.map((n)=>n.id));
  for (const e of evs) if (e.from && e.to && known.has(e.from) && known.has(e.to)) edges.push({from:e.from,to:e.to,kind:'transfer',label:e.event,eventId:e.event_id,ts:e.ts});
  const edgeCounts = new Map();
  const edgeMarkup = edges.map((e,i)=>{
    const a=coords.get(e.from),b=coords.get(e.to); if(!a||!b)return '';
    const sameResource=e.kind==='resource'; let path;
    if (compact) {
      if (sameResource || b.y>a.y) { const sx=a.x+a.w/2,sy=a.y+a.h,tx=b.x+b.w/2,ty=b.y; const bend=(sx+tx)/2; path=`M${sx} ${sy} C${bend} ${sy+30} ${bend} ${ty-30} ${tx} ${ty}`; }
      else { const sx=a.x+a.w,sy=a.y+a.h/2,tx=b.x,ty=b.y+b.h/2; path=`M${sx} ${sy} C${sx+35} ${sy} ${tx-35} ${ty} ${tx} ${ty}`; }
    } else if (sameResource) { const sx=a.x+a.w/2,sy=a.y+a.h,tx=b.x+b.w/2,ty=b.y; path=`M${sx} ${sy} C${sx} ${sy+38} ${tx} ${ty-38} ${tx} ${ty}`; }
    else { const sx=a.x+a.w,sy=a.y+a.h/2,tx=b.x,ty=b.y+b.h/2,dx=Math.max(28,(tx-sx)/2); path=`M${sx} ${sy} C${sx+dx} ${sy} ${tx-dx} ${ty} ${tx} ${ty}`; }
    const id=`graph-edge-${i}`, age=Date.now()-new Date(e.ts||0).getTime(), live=e.kind==='transfer'&&!terminal&&u?.status==='running'&&age>=0&&age<1500;
    return `<path id="${id}" class="graph-edge ${e.kind}${live?' event-live':''}" d="${path}" marker-end="url(#arrow-${e.kind})" aria-label="${esc(e.from)} to ${esc(e.to)}: ${esc(e.kind)}"/>`;
  }).join('');
  const labels=layers.map((layer)=>{
    const items=nodesByLayer.get(layer),p=coords.get(items[0].id);if(!p)return '';
    const x=compact?width/2:p.x+nodeW/2,y=compact?p.y-23:28;
    return `<text class="cluster-label" x="${x}" y="${y}" text-anchor="middle">${esc(layerNames.get(layer)||'COMPONENTS')}</text>`;
  }).join('');
  const nodeMarkup=positions.map(([n,p])=>{const s=states[n.id];return `<g class="graph-node ${s.state} ${n.kind}" data-node="${esc(n.id)}" tabindex="0" role="button" aria-label="${esc(n.label)}: ${esc(s.message)}"><rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" rx="12"/><text class="node-title" x="${p.x+p.w/2}" y="${p.y+29}" text-anchor="middle">${esc(n.label)}</text><text class="node-state" x="${p.x+p.w/2}" y="${p.y+51}" text-anchor="middle">${esc(s.state)}</text></g>`;}).join('');
  svg.innerHTML=`<defs><marker id="arrow-dependency" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0 0L8 4L0 8z" fill="#627487"/></marker><marker id="arrow-resource" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0 0L8 4L0 8z" fill="#a78bfa"/></marker><marker id="arrow-transfer" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0 0L8 4L0 8z" fill="#5ce0a0"/></marker></defs><g id="graph-camera" transform="translate(${graphCamera.x} ${graphCamera.y}) scale(${graphCamera.scale})"><g class="graph-edges">${edgeMarkup}</g>${labels}${nodeMarkup}</g>`;
  const showNode=(id)=>{
    const n=graph.nodes.find((x)=>x.id===id),s=states[id];if(!n||!s)return;
    const inEdges=graph.edges.filter((e)=>e.to===id).map((e)=>`${e.from} (${e.kind})`),outEdges=graph.edges.filter((e)=>e.from===id).map((e)=>`${e.to} (${e.kind})`);
    const related=processRows.filter((p)=>n.id==='ollama'?/ollama/.test(`${p.name} ${p.command}`.toLowerCase()):n.id==='stockfish'?/stockfish/.test(`${p.name} ${p.command}`.toLowerCase()):n.id==='cpu'?Number(p.cpu_pct)>0:n.id==='gpu'?gpuPids.has(p.pid):false).map((p)=>`${p.name} PID ${p.pid} · CPU ${fmt(p.cpu_pct,'%')} · RAM ${fmt(p.rss_mb,' MB')} · VRAM ${fmt(p.gpu_vram_mb,' MB')}`);
    const recent=evs.filter((e)=>e.component===id||e.from===id||e.to===id).slice(-5).map((e)=>`${stamp(e.ts)} · ${e.event}${e.model?` · ${e.model}`:''}`).join('\n');
    $('node-detail').innerHTML=`<div class="detail-heading"><b>${esc(n.label)}</b><span class="status-pill ${s.state}">${esc(s.state)}</span></div><div class="detail-grid"><div><small>Cluster</small><span>${esc(n.cluster)}</span></div><div><small>State evidence</small><span>${esc(s.message)}</span></div><div><small>Incoming dependencies</small><span>${esc(inEdges.join(', ')||'None reported')}</span></div><div><small>Outgoing dependencies</small><span>${esc(outEdges.join(', ')||'None reported')}</span></div><div><small>Metrics</small><code>${esc(s.metrics?JSON.stringify(s.metrics):'N/A')}</code></div><div><small>Related processes</small><span>${esc(related.join('\n')||'None observed')}</span></div></div><div class="detail-events"><small>Recent related events</small><pre>${esc(recent||'No related events observed')}</pre></div>`;
  };
  svg.onclick=(event)=>{const node=event.target.closest?.('.graph-node');if(node)showNode(node.dataset.node);};
  svg.onkeydown=(event)=>{if((event.key==='Enter'||event.key===' ')&&event.target.closest?.('.graph-node')){event.preventDefault();showNode(event.target.closest('.graph-node').dataset.node);}};
  svg.onpointerdown=(event)=>{if(event.target.closest?.('.graph-node'))return;graphDragging={x:event.clientX,y:event.clientY};svg.setPointerCapture(event.pointerId);};
  svg.onpointermove=(event)=>{if(!graphDragging)return;const box=svg.getBoundingClientRect();graphCamera.x+=(event.clientX-graphDragging.x)*width/box.width;graphCamera.y+=(event.clientY-graphDragging.y)*height/box.height;graphDragging={x:event.clientX,y:event.clientY};applyGraphCamera();};
  svg.onpointerup=(event)=>{graphDragging=null;if(svg.hasPointerCapture(event.pointerId))svg.releasePointerCapture(event.pointerId);};
}

function applyGraphCamera(){const g=$('graph-camera');if(g)g.setAttribute('transform',`translate(${graphCamera.x} ${graphCamera.y}) scale(${graphCamera.scale})`);}
function zoomGraph(factor){const next=Math.max(.65,Math.min(2.3,graphCamera.scale*factor));const ratio=next/graphCamera.scale;graphCamera.x=graphDimensions.width/2-(graphDimensions.width/2-graphCamera.x)*ratio;graphCamera.y=graphDimensions.height/2-(graphDimensions.height/2-graphCamera.y)*ratio;graphCamera.scale=next;applyGraphCamera();}

function applyProtocolEvents(d) {
  const terminal = d.unified_run && d.unified_run.status !== 'running';
  for (const e of (d.structured_events || [])) {
    if (seenProtocolEvents.has(e.event_id)) continue;
    seenProtocolEvents.add(e.event_id);
    if (terminal) continue;
    pushEvent(e.message || `${e.event}`, e.severity || 'info', e.variant || e.model || '', e.stage || 'monitor', e.case_id !== undefined ? `case ${e.case_id}${e.repeat !== undefined ? ` · rep ${e.repeat}` : ''}` : '');
  }
  if (seenProtocolEvents.size > 1200) seenProtocolEvents.clear();
}

function render(d) {
  lastSnapshot = d;
  const u = d.unified_run;
  const b = u ? {
    stage: u.stage,
    completed: u.counts.completed,
    total: u.counts.total,
    pending: u.counts.pending,
    passed: u.counts.passed,
    failed: u.counts.failed,
    skipped: u.counts.skipped,
    progress_pct: u.counts.progress_pct,
  } : d.benchmark;

  $('clock').textContent = `UPDATED ${stamp(d.time)}`;
  $('connection').className = 'pill live';
  $('connection').innerHTML = '<i></i> LIVE · LOCAL';
  const status = u?.status || 'idle';
  $('run-status').textContent = status === 'idle' ? 'Idle · monitor connected' : status;
  $('run-status').className = `status-pill ${status}`;
  $('eyebrow').textContent = u ? `${(u.benchmark_type || 'BENCHMARK').toUpperCase()}${u.phase ? ` · ${u.phase.toUpperCase()}` : ''}` : 'PHASE 4 · COACH MODEL EVALUATION';
  $('bench-title').textContent = u ? u.benchmark : 'AI Coach Model Benchmark (Legacy)';
  const attr = u?.attribution || { agent: 'Unknown', script_name: 'benchmark-coach-models.py', started_at: d.started_at };
  const agentName = attr.agent || 'Unknown';
  const startedEl = $('started-by');
  startedEl.textContent = `Started by: ${agentName}`;
  startedEl.className = `agent-badge ${agentClass(agentName)}`;

  const metaBits = [
    attr.git_branch ? `Branch: <code>${esc(attr.git_branch)}</code>` : null,
    attr.git_commit ? `Commit: <code>${esc(attr.git_commit)}</code>` : null,
    attr.working_dir ? `Worktree: <code>${esc(attr.working_dir)}</code>` : null,
    attr.script_name ? `Script: <code>${esc(attr.script_name)}</code>` : null,
    attr.ppid != null ? `PPID: <code>${esc(attr.ppid)}</code>` : null,
    attr.agent_session_id ? `Session: <code>${esc(attr.agent_session_id)}</code>` : null,
  ].filter(Boolean);
  $('run-attribution').innerHTML = metaBits.join(' ');

  const activeRuns = d.active_runs || [];
  $('concurrent-badges').innerHTML = activeRuns.length > 1
    ? activeRuns.map((ar) => `<span class="agent-badge ${agentClass(ar.attribution?.agent)}">${esc(ar.attribution?.agent || 'Unknown')} · ${esc(ar.benchmark)} (${ar.completed}/${ar.total})</span>`).join('')
    : '';

  $('run-note').textContent = u
    ? `Run ${u.run_id} · ${u.attribution?.agent || 'Unknown'} · ${u.status} · reading ${u.source}`
    : (d.read_error ? `Read-only monitor connected · ${d.read_error}` : 'Read-only monitor connected · reading saved coach_benchmark_results.json.');

  $('stage').textContent = b.stage;
  if (u?.active_case) {
    $('live-model').textContent = `${u.active_case.variant || u.benchmark_type} · case ${u.active_case.case_id}${u.active_case.repeat != null ? ` · rep ${u.active_case.repeat}` : ''}`;
  } else {
    $('live-model').textContent = u ? `Status: ${u.status}` : (d.benchmark.current_model ? `Next pending: ${d.benchmark.current_model}` : 'Exact current model unavailable');
  }
  $('elapsed').textContent = u
    ? `Elapsed ${fmtDuration(u.elapsed_s)} · ETA ${['cancelled','failed','interrupted'].includes(u.status) ? 'N/A' : fmtDuration(u.eta_s)}`
    : 'Elapsed N/A · ETA N/A';

  $('progress-count').textContent = `${b.completed} / ${b.total}`;
  $('progress-pct').textContent = `${b.progress_pct}%`;
  $('progress-bar').style.width = `${b.progress_pct}%`;
  for (const [id, val] of [['done', b.completed], ['pending', b.pending], ['passed', b.passed], ['failed', b.failed], ['skipped', b.skipped ?? 'Unavailable']]) $(id).textContent = val;
  $('eta').textContent = u && !['cancelled','failed','interrupted'].includes(u.status) ? fmtDuration(u.eta_s) : 'N/A';
  $('progress-note').textContent = u ? `Structured JSONL telemetry (${u.source}).` : d.benchmark.note;

  // Position & active config
  $('position-kind').textContent = u?.status === 'running' && u?.active_case ? 'CURRENT POSITION' : (u?.position ? 'LAST OBSERVED POSITION' : 'POSITION UNAVAILABLE');
  renderBoard(u?.position || null);
  const cfg = u?.config || {};
  const lm = u?.live_metrics || {};
  const activeModel = u?.active_case?.variant || lm.active_model || lm.model || cfg.model || cfg.engine || cfg.variant;
  $('cfg-variant').textContent = activeModel || 'N/A';
  const runType = String(u?.benchmark_type || '').toLowerCase();
  const stockfishRun = /stockfish|engine/.test(runType);
  const isBot = /bot|calibrat/.test(runType);
  $('cfg-variant-label').textContent = stockfishRun ? 'Active engine' : 'Active model';
  $('cfg-depth-card').style.display = isBot ? 'none' : '';
  $('cfg-workers-card').style.display = stockfishRun ? '' : 'none';
  $('cfg-perf-card').style.display = isBot ? 'none' : '';
  $('cfg-tokens-card').style.display = stockfishRun || isBot ? 'none' : '';
  $('cfg-depth-label').textContent = stockfishRun ? 'Depth / MultiPV' : 'Context / output tokens';
  $('cfg-workers-label').textContent = stockfishRun ? 'Workers / threads' : 'Prompt tokens / output tokens';
  $('cfg-depth').textContent = stockfishRun ? `${cfg.depth ?? lm.depth ?? 'N/A'} / ${cfg.multipv ?? lm.multipv ?? 'N/A'}` : `${cfg.num_ctx ?? cfg.context_size ?? 'N/A'} / ${lm.output_tokens ?? lm.eval_count ?? 'N/A'}`;
  $('cfg-workers').textContent = stockfishRun ? `${cfg.workers ?? lm.workers ?? 'N/A'} / ${cfg.threads ?? lm.threads ?? 'N/A'}` : `${lm.prompt_tokens ?? lm.prompt_eval_count ?? 'N/A'} / ${lm.output_tokens ?? lm.eval_count ?? 'N/A'}`;
  $('cfg-perf-label').textContent = stockfishRun ? 'Latency / NPS / nodes' : 'Latency / tokens per second';
  const perfBits = stockfishRun
    ? [lm.latency_ms != null ? `${Number(lm.latency_ms).toFixed(1)} ms` : null, lm.nps != null ? `${Math.round(lm.nps).toLocaleString()} nps` : null, lm.nodes != null ? `${Number(lm.nodes).toLocaleString()} nodes` : null]
    : [lm.latency_ms != null ? `${Number(lm.latency_ms).toFixed(1)} ms` : null, lm.tps != null ? `${Number(lm.tps).toFixed(1)} tok/s` : null];
  $('cfg-perf').textContent = perfBits.filter(Boolean).join(' · ') || 'N/A';
  $('cfg-tokens').textContent = stockfishRun ? 'N/A' : `${lm.ttft_ms != null ? `${Number(lm.ttft_ms).toFixed(1)} ms` : 'N/A'} / ${lm.output_tokens ?? lm.eval_count ?? 'N/A'}`;

  // Hardware & stage-synchronized utilization
  const s = d.system, g = d.gpu;
  $('telemetry-state').textContent = s.available ? 'Live sample' : 'Unavailable';
  $('cpu-val').textContent = s.available ? fmt(s.cpu_pct, '%') : 'Unavailable';
  setMeter('cpu-meter', s.cpu_pct);
  $('cpu-sub').textContent = s.available ? `${s.per_core.length} logical cores · ${fmt(s.cpu_clock_mhz, ' MHz')}` : s.reason;
  $('ram-val').textContent = s.ram ? fmt(s.ram.pct, '%') : 'Unavailable';
  $('ram-sub').textContent = s.ram ? `${fmt(s.ram.used_mb, ' MB')} / ${fmt(s.ram.total_mb, ' MB')}` : s.reason;
  setMeter('ram-meter', s.ram?.pct);
  $('gpu-val').textContent = g.available === false ? 'Unavailable' : fmt(g.gpu_pct, '%');
  $('gpu-sub').textContent = g.available === false ? g.reason : `${g.name || 'GPU'} · ${fmt(g.temperature_c, '°C')}`;
  setMeter('gpu-meter', g.gpu_pct);
  $('vram-val').textContent = g.vram_total_mb ? fmt(g.memory_pct, '%') : 'Unavailable';
  $('vram-sub').textContent = g.vram_total_mb ? `${fmt(g.vram_used_mb, ' MB')} / ${fmt(g.vram_total_mb, ' MB')}` : (g.reason || 'NVML unavailable');
  setMeter('vram-meter', g.memory_pct);
  $('hardware-extra').textContent = `CPU temperatures: ${s.temperatures?.length ? s.temperatures.map((t) => `${t.label} ${fmt(t.current_c, '°C')}`).join(' · ') : 'unavailable'} · GPU clock ${fmt(g.clock_mhz, ' MHz')} · power ${fmt(g.power_w, ' W')}`;
  const coreValues = s.available ? (s.per_core || []) : [];
  $('cores').style.setProperty('--core-columns', String(Math.min(8, Math.max(1, coreValues.length))));
  $('cores').innerHTML = coreValues.length
    ? coreValues.map((value, i) => {
      const available = value != null && Number.isFinite(Number(value));
      const pct = available ? Math.max(0, Math.min(100, Number(value))) : null;
      const hue = pct == null ? 215 : 125 - pct * 1.15;
      return `<div class="core ${available ? '' : 'core-missing'}" title="Logical processor ${i + 1}: ${available ? `${pct.toFixed(1)}%` : 'unavailable'}"><b>CPU ${i + 1}</b><span>${available ? `${pct.toFixed(1)}%` : 'N/A'}</span><i style="--core-fill:${pct ?? 0}%;--core-hue:${hue}"></i></div>`;
    }).join('')
    : '<div class="core-empty">Per-core utilization unavailable</div>';

  history.push({ cpu: s.cpu_pct, gpu: g.gpu_pct, ram: s.ram?.pct });
  if (history.length > 90) history.shift();
  drawHistory();

  $('stage-hw-rows').innerHTML = (d.stage_hardware || []).length
    ? d.stage_hardware.map((sh) => `<tr><td>${esc(sh.stage)}</td><td>${sh.samples}</td><td>${fmt(sh.cpu_avg_pct, '%')} / ${fmt(sh.cpu_peak_pct, '%')}</td><td>${fmt(sh.gpu_avg_pct, '%')} / ${fmt(sh.gpu_peak_pct, '%')}</td><td>${fmt(sh.ram_pct, '%')}</td></tr>`).join('')
    : '<tr><td colspan="5" class="muted">Sampling stages…</td></tr>';

  const pt = d.process_totals || {};
  $('proc-count-tag').textContent = `${pt.count ?? d.processes.length} process${(pt.count ?? d.processes.length) === 1 ? '' : 'es'}`;
  $('cl-cpu').textContent = pt.count ? fmt(pt.exclusive_cpu_pct, '%') : '0.0%';
  $('cl-ram').textContent = pt.count ? fmt(pt.exclusive_rss_mb, ' MB') : '0.0 MB';
  $('cl-vram').textContent = pt.exclusive_gpu_vram_mb ? fmt(pt.exclusive_gpu_vram_mb, ' MB') : '0.0 MB';
  $('cl-ollama').textContent = pt.shared_ollama_rss_mb || pt.shared_ollama_gpu_vram_mb
    ? `${fmt(pt.shared_ollama_rss_mb, ' MB')} RAM · ${fmt(pt.shared_ollama_gpu_vram_mb, ' MB')} VRAM`
    : 'Inactive';

  if (d.processes.length) {
    const groups = new Map();
    for (const p of d.processes) {
      const gname = p.group || 'Benchmark Runner';
      if (!groups.has(gname)) groups.set(gname, []);
      groups.get(gname).push(p);
    }
    $('process-list').innerHTML = [...groups.entries()].map(([gname, items]) => {
      const rows = items.map((p) => {
        const kids = p.children || [];
        const kidHtml = kids.length ? `<details class="proc-children"><summary>${kids.length} child process${kids.length === 1 ? '' : 'es'}</summary><div class="proc-child-list">${kids.map((c) => `<div class="proc-child"><b>${esc(c.name)}</b><span>PID ${c.pid}</span><span>${esc(c.status)}</span><span>CPU ${fmt(c.cpu_pct, '%')}</span><span>RAM ${fmt(c.rss_mb, ' MB')}</span>${c.gpu_vram_mb != null ? `<span>VRAM ${fmt(c.gpu_vram_mb, ' MB')}</span>` : ''}</div>`).join('')}</div></details>` : '';
        return `<div class="proc">
          <div class="proc-title"><b>${esc(p.name)}</b><span class="badge-status">${esc(p.status || 'active')}</span>${p.shared ? `<span class="badge-shared" title="${esc(p.shared_note || 'Shared runtime')}">Shared</span>` : ''}</div>
          <small>PID ${p.pid} · CPU ${fmt(p.cpu_pct, '%')} · RAM ${fmt(p.rss_mb, ' MB')} · GPU VRAM ${p.gpu_vram_mb != null ? fmt(p.gpu_vram_mb, ' MB') : '—'}</small>
          ${p.command ? `<code>${esc(p.command)}</code>` : ''}
          ${kidHtml}
        </div>`;
      }).join('');
      return `<div class="proc-group-head">${esc(gname)} (${items.length})</div>${rows}`;
    }).join('');
  } else {
    $('process-list').innerHTML = '<span class="muted">No ChessLens-related process observed, or psutil is unavailable.</span>';
  }

  const stat = (k) => { const v = history.map((x) => x[k]).filter(Number.isFinite); return v.length ? `${Math.max(...v).toFixed(1)}% / ${(v.reduce((a, b) => a + b, 0) / v.length).toFixed(1)}%` : 'Unavailable'; };
  $('cpu-peak').textContent = stat('cpu');
  $('gpu-peak').textContent = stat('gpu');
  $('ram-peak').textContent = stat('ram');
  const gpuVals = history.map((x) => x.gpu).filter(Number.isFinite);
  $('history-peak').textContent = `GPU peak ${gpuVals.length ? `${Math.max(...gpuVals).toFixed(1)}%` : '—'} · avg ${gpuVals.length ? `${(gpuVals.reduce((a, b) => a + b, 0) / gpuVals.length).toFixed(1)}%` : '—'}`;

  renderVariants(d);
  renderResults(d);
  renderSessions(d);
  renderArchitecture(d);
  applyProtocolEvents(d);

  const countKey = `${u?.run_id || 'legacy'}:${b.completed}`;
  if (previousCountKey !== countKey && !u) {
    pushEvent(`Legacy JSON snapshot: ${b.completed}/${b.total} saved runs.`, 'info', '', 'monitor');
  }
  previousCountKey = countKey;

  updateFilterOptions($('filter-model'), events.map((e) => e.model), 'All variants');
  updateFilterOptions($('filter-stage'), events.map((e) => e.stage), 'All stages');
}

function drawHistory() {
  for (const [k, id] of [['cpu', 'cpu-path'], ['gpu', 'gpu-path']]) {
    const vals = history.map((x) => x[k]);
    const pts = vals.map((v, i) => `${(i * 600) / Math.max(vals.length - 1, 1)},${96 - Math.max(0, Math.min(100, v || 0)) * 0.9}`);
    $(id).setAttribute('d', pts.length ? `M${pts.join(' L')}` : '');
  }
}

function connectStream() {
  if (stream) stream.close();
  const q = selectedRun ? `?run=${encodeURIComponent(selectedRun)}` : '';
  stream = new EventSource(`/api/events${q}`);
  stream.onmessage = (e) => {
    try { render(JSON.parse(e.data)); }
    catch (err) { pushEvent(`Could not parse monitor snapshot: ${err}`, 'error'); }
  };
  stream.onerror = () => {
    $('connection').className = 'pill waiting';
    $('connection').innerHTML = '<i></i> RECONNECTING';
  };
}

function switchRun(runId) {
  selectedRun = runId;
  seenProtocolEvents.clear();
  events.length = 0;
  history.length = 0;
  lastFen = null;
  renderBoard(null);
  $('node-detail').innerHTML = '<b>Component details</b><span>Select a node to see state, metrics, recent events and related processes.</span>';
  renderEvents();
  connectStream();
}

$('run-select').addEventListener('change', (e) => switchRun(e.target.value));
$('stop-monitor').addEventListener('click', async () => {
  const btn = $('stop-monitor');
  btn.disabled = true;
  btn.textContent = 'Stopping…';
  try {
    await fetch('/api/stop', { method: 'POST' });
    if (stream) stream.close();
    $('connection').className = 'pill waiting';
    $('connection').innerHTML = '<i></i> STOPPED';
    $('run-note').textContent = 'Monitor server stopped. Close this tab or run ChessLens-Benchmark-Monitor.exe to restart.';
    btn.textContent = 'Stopped';
    pushEvent('Monitor server stopped by user.', 'warning', '', 'monitor');
  } catch (err) {
    btn.disabled = false;
    btn.textContent = 'Stop Monitor';
    pushEvent(`Failed to stop monitor: ${err}`, 'error', '', 'monitor');
  }
});
$('filter-session-agent').addEventListener('change', () => { if (lastSnapshot) renderSessions(lastSnapshot); });
$('export-run').addEventListener('click', async () => {
  try {
    const q = selectedRun ? `?run=${encodeURIComponent(selectedRun)}` : '';
    const res = await fetch(`/api/export${q}`);
    const data = await res.json();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${data.run_id || 'benchmark-export'}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  } catch (err) {
    pushEvent(`Export failed: ${err}`, 'error');
  }
});
$('flip-board').addEventListener('click', () => { boardFlipped = !boardFlipped; renderBoard(lastFen ? { fen: lastFen } : null); });
$('copy-fen').addEventListener('click', async () => {
  if (!lastFen || !navigator.clipboard) return;
  try { await navigator.clipboard.writeText(lastFen); $('copy-fen').textContent = 'Copied'; setTimeout(() => { $('copy-fen').textContent = 'Copy FEN'; }, 1000); } catch {}
});
$('architecture').addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.closest?.('.node')) { e.preventDefault(); e.target.closest('.node').dispatchEvent(new MouseEvent('click', { bubbles: true })); }
});
for (const id of ['search', 'filter-model', 'filter-stage', 'filter-severity']) $(id).addEventListener('input', renderEvents);
$('timeline').addEventListener('scroll', () => { if ($('timeline').scrollTop > 8) paused = true; });
$('autoscroll').addEventListener('change', () => { paused = !$('autoscroll').checked; });
$('clear-log').addEventListener('click', () => { events.length = 0; renderEvents(); });
let graphResizeTimer = null;
window.addEventListener('resize', () => {
  if (graphResizeTimer) clearTimeout(graphResizeTimer);
  graphResizeTimer = setTimeout(() => { if (lastSnapshot) renderArchitecture(lastSnapshot); }, 120);
});

renderBoard(null);
pushEvent('Monitor frontend initialized. Waiting for local read-only snapshot.', 'info', '', 'monitor');
connectStream();
