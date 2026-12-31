const $ = (id) => document.getElementById(id);
const history = [];
const events = [];
let previousCountKey = null;
let paused = false;
let boardFlipped = false;
let lastFen = null;
let lastSnapshot = null;
let selectedRun = '';
let selectedNode = null;
let stream = null;
const seenProtocolEvents = new Set();

const PIECE_MAP = {
  K: ['♔', 'w'], Q: ['♕', 'w'], R: ['♖', 'w'], B: ['♗', 'w'], N: ['♘', 'w'], P: ['♙', 'w'],
  k: ['♚', 'b'], q: ['♛', 'b'], r: ['♜', 'b'], b: ['♝', 'b'], n: ['♞', 'b'], p: ['♟', 'b'],
};

// --- Interactive Network Graph Definition (960x445 left-to-right flow + top/bottom compute) ---
const GRAPH_CLUSTERS = [
  { id: 'c-orch', label: 'ORCHESTRATION & DATA', x: 16, y: 100, w: 204, h: 318 },
  { id: 'c-cpu', label: 'CPU COMPUTE', x: 288, y: 6, w: 224, h: 86 },
  { id: 'c-svc', label: 'ENGINES & AI RUNTIME', x: 288, y: 116, w: 224, h: 206 },
  { id: 'c-gpu', label: 'GPU COMPUTE', x: 288, y: 342, w: 224, h: 88 },
  { id: 'c-eval', label: 'VALIDATION & SCORING', x: 560, y: 116, w: 194, h: 206 },
  { id: 'c-store', label: 'STORAGE', x: 782, y: 158, w: 164, h: 120 },
];

const GRAPH_NODES = {
  contexts: { x: 34, y: 126, w: 168, h: 62, title: 'Saved Contexts', sub: 'FENs, PGNs & holdout', cluster: 'Data' },
  orchestrator: { x: 34, y: 224, w: 168, h: 62, title: 'Benchmark Runner', sub: 'Stage & case scheduler', cluster: 'Orchestration' },
  fastapi: { x: 34, y: 326, w: 168, h: 62, title: 'FastAPI Proxy', sub: 'Optional /api/v1/coach', cluster: 'Services', optional: true },
  cpu: { x: 308, y: 24, w: 184, h: 62, title: 'Host CPU', sub: 'Logical threads & RAM', cluster: 'Compute' },
  stockfish: { x: 308, y: 138, w: 184, h: 62, title: 'Stockfish Engine', sub: 'WASM / Native workers', cluster: 'Services' },
  ollama: { x: 308, y: 242, w: 184, h: 62, title: 'Ollama Runtime', sub: 'Local Qwen model host', cluster: 'Services' },
  gpu: { x: 308, y: 360, w: 184, h: 62, title: 'NVIDIA GPU', sub: 'VRAM & active layers', cluster: 'Compute' },
  validator: { x: 575, y: 138, w: 164, h: 62, title: 'Response Validator', sub: 'Legality & square check', cluster: 'Validation' },
  quality: { x: 575, y: 242, w: 164, h: 62, title: 'Quality Scorer', sub: 'Automated / blind', cluster: 'Validation' },
  results: { x: 794, y: 186, w: 140, h: 66, title: 'Results Storage', sub: 'JSON & JSONL logs', cluster: 'Storage' },
};

const GRAPH_EDGES = [
  { id: 'e-orch-ctx', from: 'orchestrator', to: 'contexts', label: 'load', sideFrom: 't', sideTo: 'b' },
  { id: 'e-ctx-sf', from: 'contexts', to: 'stockfish', label: 'FENs', sideFrom: 'r', sideTo: 'l' },
  { id: 'e-orch-sf', from: 'orchestrator', to: 'stockfish', label: 'schedule', sideFrom: 'r', sideTo: 'l', p1yOff: -10, p2yOff: 14 },
  { id: 'e-orch-ollama', from: 'orchestrator', to: 'ollama', label: 'direct chat', sideFrom: 'r', sideTo: 'l', p1yOff: 8, p2yOff: -8 },
  { id: 'e-orch-api', from: 'orchestrator', to: 'fastapi', label: 'optional', sideFrom: 'b', sideTo: 't', optional: true },
  { id: 'e-api-sf', from: 'fastapi', to: 'stockfish', label: 'UCI', sideFrom: 'r', sideTo: 'b', optional: true },
  { id: 'e-api-ollama', from: 'fastapi', to: 'ollama', label: 'SSE proxy', sideFrom: 'r', sideTo: 'l', optional: true, p2yOff: 14 },
  { id: 'e-sf-cpu', from: 'stockfish', to: 'cpu', label: 'threads / PVs', sideFrom: 't', sideTo: 'b', bidir: true },
  { id: 'e-ollama-gpu', from: 'ollama', to: 'gpu', label: 'VRAM / tokens', sideFrom: 'b', sideTo: 't', bidir: true },
  { id: 'e-ollama-cpu', from: 'ollama', to: 'cpu', label: 'CPU split', sideFrom: 'r', sideTo: 'r', bidir: true, optional: true, loopOffset: 38 },
  { id: 'e-sf-val', from: 'stockfish', to: 'validator', label: 'ground truth', sideFrom: 'r', sideTo: 'l', p2yOff: -10 },
  { id: 'e-ollama-val', from: 'ollama', to: 'validator', label: 'AI output', sideFrom: 'r', sideTo: 'l', p1yOff: -12, p2yOff: 12 },
  { id: 'e-val-qual', from: 'validator', to: 'quality', label: 'flags', sideFrom: 'b', sideTo: 't' },
  { id: 'e-val-res', from: 'validator', to: 'results', label: 'outcomes', sideFrom: 'r', sideTo: 'l', p2yOff: -12 },
  { id: 'e-qual-res', from: 'quality', to: 'results', label: 'scores', sideFrom: 'r', sideTo: 'l', p2yOff: 12 },
];

const PROTOCOL_EDGE_MAP = {
  'orchestrator>contexts': 'e-orch-ctx',
  'contexts>stockfish': 'e-ctx-sf',
  'orchestrator>stockfish': 'e-orch-sf',
  'orchestrator>fastapi': 'e-orch-api',
  'fastapi>stockfish': 'e-api-sf',
  'orchestrator>ollama': 'e-orch-ollama',
  'fastapi>ollama': 'e-api-ollama',
  'stockfish>cpu': 'e-sf-cpu',
  'cpu>stockfish': 'e-sf-cpu',
  'ollama>gpu': 'e-ollama-gpu',
  'gpu>ollama': 'e-ollama-gpu',
  'ollama>cpu': 'e-ollama-cpu',
  'stockfish>validator': 'e-sf-val',
  'ollama>validator': 'e-ollama-val',
  'gpu>validator': 'e-ollama-val',
  'validator>quality': 'e-val-qual',
  'validator>results': 'e-val-res',
  'quality>results': 'e-qual-res',
};

const nodeRuntime = {};
Object.keys(GRAPH_NODES).forEach((k) => {
  nodeRuntime[k] = { state: 'idle', status: 'Idle / unobserved', badge: 'idle', metrics: '' };
});

const graphTransform = { x: 0, y: 0, scale: 1 };
let isPanning = false;
let panStart = { x: 0, y: 0, tx: 0, ty: 0 };

function anchorPoint(node, side, off = 0) {
  if (side === 't') return { x: node.x + node.w / 2 + off, y: node.y };
  if (side === 'b') return { x: node.x + node.w / 2 + off, y: node.y + node.h };
  if (side === 'l') return { x: node.x, y: node.y + node.h / 2 + off };
  return { x: node.x + node.w, y: node.y + node.h / 2 + off };
}

function buildEdgeGeometry(e) {
  const n1 = GRAPH_NODES[e.from];
  const n2 = GRAPH_NODES[e.to];
  const p1 = anchorPoint(n1, e.sideFrom, e.p1yOff || 0);
  const p2 = anchorPoint(n2, e.sideTo, e.p2yOff || 0);

  if (e.loopOffset && e.sideFrom === 'r' && e.sideTo === 'r') {
    const cx = Math.max(p1.x, p2.x) + e.loopOffset;
    const d = `M ${p1.x} ${p1.y} C ${cx} ${p1.y}, ${cx} ${p2.y}, ${p2.x} ${p2.y}`;
    return { d, lx: cx - 10, ly: (p1.y + p2.y) / 2 + 28 };
  }

  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const curve = e.curve || 0;
  let c1x, c1y, c2x, c2y;
  if (e.sideFrom === 'r' && e.sideTo === 'l') {
    const span = Math.max(32, Math.abs(dx) * 0.45);
    c1x = p1.x + span;
    c1y = p1.y + curve;
    c2x = p2.x - span;
    c2y = p2.y + curve;
  } else if ((e.sideFrom === 'b' && e.sideTo === 't') || (e.sideFrom === 't' && e.sideTo === 'b')) {
    const dir = e.sideFrom === 'b' ? 1 : -1;
    const span = Math.max(18, Math.abs(dy) * 0.45);
    c1x = p1.x + curve;
    c1y = p1.y + dir * span;
    c2x = p2.x + curve;
    c2y = p2.y - dir * span;
  } else {
    c1x = p1.x + dx * 0.5;
    c1y = p1.y + curve;
    c2x = p2.x - dx * 0.5;
    c2y = p2.y + curve;
  }
  const d = `M ${p1.x} ${p1.y} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${p2.x} ${p2.y}`;
  const lx = 0.125 * p1.x + 0.375 * c1x + 0.375 * c2x + 0.125 * p2.x;
  const ly = 0.125 * p1.y + 0.375 * c1y + 0.375 * c2y + 0.125 * p2.y;
  return { d, lx, ly };
}

function initArchitectureGraph() {
  const clustersEl = $('arch-clusters');
  const edgesEl = $('arch-edges');
  const labelsEl = $('arch-edge-labels');
  const nodesEl = $('arch-nodes');

  clustersEl.innerHTML = GRAPH_CLUSTERS.map((c) => `
    <g>
      <rect class="cluster-box" x="${c.x}" y="${c.y}" width="${c.w}" height="${c.h}" rx="10" ry="10" fill="rgba(24,24,27,0.55)" stroke="#2e2e34"></rect>
      <text class="cluster-label" x="${c.x + 12}" y="${c.y + 16}" fill="#8b8b95">${esc(c.label)}</text>
    </g>
  `).join('');

  const edgeSvg = [];
  const labelSvg = [];
  for (const e of GRAPH_EDGES) {
    const geom = buildEdgeGeometry(e);
    const markerEnd = 'url(#arr)';
    const markerStart = e.bidir ? 'url(#arr-start)' : '';
    edgeSvg.push(
      `<path id="${e.id}" class="edge-path${e.optional ? ' optional' : ''}" data-from="${e.from}" data-to="${e.to}" d="${geom.d}" fill="none" stroke="${e.optional ? '#3f3f46' : '#52525b'}" marker-end="${markerEnd}"${markerStart ? ` marker-start="${markerStart}"` : ''}></path>`
    );
    if (e.label) {
      const lw = Math.max(36, e.label.length * 5.6 + 10);
      labelSvg.push(
        `<g class="edge-label" data-edge="${e.id}"><rect class="edge-label-bg" x="${geom.lx - lw / 2}" y="${geom.ly - 7.5}" width="${lw}" height="15" rx="4" ry="4" fill="#111113" stroke="#2e2e34"></rect><text class="edge-label-text" x="${geom.lx}" y="${geom.ly}" fill="#b4b4bd">${esc(e.label)}</text></g>`
      );
    }
  }
  edgesEl.innerHTML = edgeSvg.join('');
  labelsEl.innerHTML = labelSvg.join('');

  nodesEl.innerHTML = Object.entries(GRAPH_NODES).map(([key, n]) => `
    <g class="g-node idle" data-node="${key}" tabindex="0" role="button" aria-label="${esc(n.title)}">
      <rect class="node-card" x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="8" ry="8" fill="#18181b" stroke="#3f3f46"></rect>
      <rect class="node-accent" x="${n.x}" y="${n.y + 10}" width="3.5" height="${n.h - 20}" rx="2" fill="#52525b"></rect>
      <text class="node-title" x="${n.x + 14}" y="${n.y + 23}" fill="#f4f4f5">${esc(n.title)}</text>
      <text class="node-sub" x="${n.x + 14}" y="${n.y + 39}" fill="#a1a1aa">${esc(n.sub)}</text>
      <text class="node-badge" id="nb-${key}" x="${n.x + 14}" y="${n.y + 53}" fill="#8b8b95">idle</text>
    </g>
  `).join('');

  document.querySelectorAll('.g-node').forEach((el) => {
    const pick = () => selectArchitectureNode(el.dataset.node);
    el.addEventListener('click', (ev) => {
      ev.stopPropagation();
      pick();
    });
    el.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        pick();
      }
    });
  });

  const shell = $('diagram-shell');
  shell.addEventListener('mousedown', (ev) => {
    if (ev.target.closest('.g-node')) return;
    isPanning = true;
    shell.classList.add('dragging');
    panStart = { x: ev.clientX, y: ev.clientY, tx: graphTransform.x, ty: graphTransform.y };
  });
  window.addEventListener('mousemove', (ev) => {
    if (!isPanning) return;
    const svgRect = $('architecture').getBoundingClientRect();
    const scaleFactor = 960 / Math.max(1, svgRect.width);
    graphTransform.x = panStart.tx + (ev.clientX - panStart.x) * scaleFactor;
    graphTransform.y = panStart.ty + (ev.clientY - panStart.y) * scaleFactor;
    applyGraphTransform();
  });
  window.addEventListener('mouseup', () => {
    if (!isPanning) return;
    isPanning = false;
    shell.classList.remove('dragging');
  });
  shell.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    const factor = ev.deltaY < 0 ? 1.12 : 0.89;
    zoomGraph(factor);
  }, { passive: false });

  $('graph-zoom-in').addEventListener('click', () => zoomGraph(1.18));
  $('graph-zoom-out').addEventListener('click', () => zoomGraph(0.84));
  $('graph-fit').addEventListener('click', () => fitGraphToView());
  $('graph-reset').addEventListener('click', () => {
    selectedNode = null;
    updateEdgeHighlights();
    fitGraphToView();
    if (lastSnapshot) renderInspector(lastSnapshot);
  });

  fitGraphToView();
}

function applyGraphTransform() {
  const vp = $('arch-viewport');
  if (vp) vp.setAttribute('transform', `translate(${graphTransform.x.toFixed(1)}, ${graphTransform.y.toFixed(1)}) scale(${graphTransform.scale.toFixed(3)})`);
}

function zoomGraph(factor) {
  const next = Math.max(0.6, Math.min(2.2, graphTransform.scale * factor));
  const cx = 480;
  const cy = 222;
  const ratio = next / graphTransform.scale;
  graphTransform.x = cx - (cx - graphTransform.x) * ratio;
  graphTransform.y = cy - (cy - graphTransform.y) * ratio;
  graphTransform.scale = next;
  applyGraphTransform();
}

function fitGraphToView() {
  graphTransform.x = 0;
  graphTransform.y = 0;
  graphTransform.scale = 1;
  applyGraphTransform();
}

function updateEdgeHighlights() {
  document.querySelectorAll('.g-node').forEach((el) => {
    el.classList.toggle('selected', el.dataset.node === selectedNode);
  });
  document.querySelectorAll('.edge-path').forEach((edge) => {
    const connected = selectedNode && (edge.dataset.from === selectedNode || edge.dataset.to === selectedNode);
    edge.classList.toggle('selected-edge', Boolean(connected));
    if (connected) {
      edge.setAttribute('marker-end', 'url(#arr-sel)');
      if (edge.hasAttribute('marker-start')) edge.setAttribute('marker-start', 'url(#arr-sel-start)');
    } else if (!edge.classList.contains('event-live')) {
      edge.setAttribute('marker-end', 'url(#arr)');
      if (edge.hasAttribute('marker-start')) edge.setAttribute('marker-start', 'url(#arr-start)');
    }
  });
}

function selectArchitectureNode(key) {
  if (!GRAPH_NODES[key]) return;
  selectedNode = key;
  updateEdgeHighlights();
  if (lastSnapshot) renderInspector(lastSnapshot);
}

// --- Formatting & Helpers ---
function stamp(iso) { const d = iso ? new Date(iso) : new Date(); return d.toLocaleTimeString([], { hour12: false }); }
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function fmt(v, suffix = '', digits = 1) { return Number.isFinite(Number(v)) ? `${Number(v).toFixed(digits)}${suffix}` : 'Unavailable'; }
function fmtDuration(sec) {
  if (!Number.isFinite(Number(sec))) return 'Unavailable';
  const s = Math.max(0, Math.round(Number(sec)));
  const m = Math.floor(s / 60), rem = s % 60;
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m ${rem}s`;
}

function pushEvent(message, severity = 'info', model = '', stage = 'monitor', details = '', component = '') {
  events.unshift({ at: stamp(), message, severity, model, stage, details, component });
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
function setNode(key, state, status, badgeText = '', metrics = '') {
  const el = document.querySelector(`[data-node="${key}"]`);
  if (!el) return;
  el.classList.remove('idle', 'active', 'processing', 'waiting', 'completed', 'failed');
  el.classList.add(state || 'idle');
  nodeRuntime[key] = {
    state: state || 'idle',
    status: status || 'Idle / unobserved',
    badge: badgeText || state || 'idle',
    metrics: metrics || '',
  };
  const bEl = $(`nb-${key}`);
  if (bEl) bEl.textContent = nodeRuntime[key].badge.slice(0, 26);
}

function renderInspector(d) {
  const key = selectedNode;
  if (!key || !GRAPH_NODES[key]) {
    $('inspector-title').textContent = 'Select a graph node';
    $('inspector-state').textContent = 'Idle';
    $('node-detail').innerHTML = `
      <b>Architecture component inspector</b>
      <span>Click any node in the interactive graph to inspect live status, linked ChessLens processes, metrics, and recent events.</span>
    `;
    return;
  }
  const meta = GRAPH_NODES[key];
  const rt = nodeRuntime[key] || { state: 'idle', status: 'Idle / unobserved', metrics: '' };
  $('inspector-title').textContent = meta.title;
  $('inspector-state').textContent = rt.state.toUpperCase();

  const matchNeedles = {
    orchestrator: ['benchmark-', 'prepare-holdout'],
    stockfish: ['stockfish'],
    fastapi: ['uvicorn', 'fastapi'],
    ollama: ['ollama'],
    cpu: ['stockfish', 'benchmark-'],
    gpu: ['ollama'],
  }[key] || [];
  const relatedProcs = (d.processes || []).filter((p) =>
    matchNeedles.some((nd) => `${p.name} ${p.command} ${p.group || ''}`.toLowerCase().includes(nd))
  );
  const procSummary = relatedProcs.length
    ? relatedProcs.map((p) => `${p.name} (PID ${p.pid}, ${fmt(p.cpu_pct, '%')} CPU)`).slice(0, 3).join('; ')
    : 'None directly observed';

  const relatedEvents = events.filter((e) => e.component === key).slice(0, 4);

  $('node-detail').innerHTML = `
    <div><b>${esc(meta.title)}</b> · <span>${esc(rt.status)}</span></div>
    <div class="inspector-kv">
      <div><small>Cluster</small><code>${esc(meta.cluster)}</code></div>
      <div><small>State</small><code>${esc(rt.state)}</code></div>
      <div><small>Linked Processes</small><code>${esc(procSummary)}</code></div>
      <div><small>Observed Metrics</small><code>${esc(rt.metrics || rt.badge || '—')}</code></div>
    </div>
    ${relatedEvents.length ? `<div class="inspector-events"><small class="subhead">RECENT COMPONENT EVENTS</small>${relatedEvents.map((ev) => `<div class="inspector-ev">${esc(ev.at)} · ${esc(ev.message)}</div>`).join('')}</div>` : ''}
  `;
}

// --- Chessboard ---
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
  const grid = expandFenBoard(fen);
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
      html += `<div class="sq ${isLight ? 'light' : 'dark'}">${coordRank}${pc ? `<span class="pc-${pc[1]}">${pc[0]}</span>` : ''}${coordFile}</div>`;
    }
  }
  $('chessboard').innerHTML = html;
  $('pos-side').textContent = `Side: ${pos?.side_to_move || '—'}`;
  $('pos-move').textContent = `Move: ${pos?.move_number ?? '—'}`;
  $('pos-played').textContent = `Played: ${pos?.san || pos?.uci || '—'}`;
  $('pos-fen').textContent = fen || 'No position reported for this run/stage';
}

// --- Variants / Results / Sessions ---
function renderVariants(d) {
  const u = d.unified_run;
  const grid = $('variant-grid');
  if (u && Object.keys(u.per_variant || {}).length) {
    const entries = Object.entries(u.per_variant);
    const estPer = u.counts.total && entries.length ? Math.round(u.counts.total / entries.length) : null;
    grid.innerHTML = entries.map(([name, v]) => {
      const denom = estPer && estPer >= v.completed ? estPer : v.completed || 1;
      const pct = Math.min(100, Math.round((v.completed * 100) / denom));
      return `<article class="panel model-card">
        <div class="panel-head"><h2>${esc(name)}</h2><span class="tag">${v.failed ? `${v.failed} fail` : 'clean'}</span></div>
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
  const sessions = d.sessions || [];
  const activeId = d.unified_run?.run_id || (selectedRun === 'legacy-coach-benchmark' ? 'legacy-coach-benchmark' : (!d.unified_run ? 'legacy-coach-benchmark' : ''));
  const sel = $('run-select');
  const opts = ['<option value="">Auto (latest run)</option>']
    .concat(sessions.map((s) => `<option value="${esc(s.run_id)}">${esc(s.benchmark)} · ${esc(s.attribution?.agent || 'Unknown')} (${esc(s.status)})</option>`));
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
      <td><span class="${s.status === 'cancelled' || s.failed ? 'error' : 'good'}">${esc(s.status)}</span></td>
      <td>${s.completed} / ${s.total}<div class="result-meta">${s.passed} pass · ${s.failed} fail</div></td>
      <td>${esc(perf)}</td>
    </tr>`;
  }).join('');
  document.querySelectorAll('.session-row').forEach((row) => {
    row.addEventListener('click', () => switchRun(row.dataset.runId || ''));
  });
}

// --- Dynamic Topology & Node State Mapping ---
function renderNodes(d) {
  const procHas = (needle) => d.processes.filter((p) => `${p.name} ${p.command}`.toLowerCase().includes(needle));
  const orch = procHas('benchmark-').concat(procHas('prepare-holdout'));
  const sf = procHas('stockfish');
  const api = procHas('uvicorn');
  const u = d.unified_run;
  const btype = (u?.benchmark_type || 'coach').toLowerCase();
  if (btype === 'native_vs_wasm' || btype === 'bot_calibration' && u.config?.play_bot) {
    renderNativeComparison(u, d.structured_events ?? []);
    return;
  }
  const isEngineOnly = ['engine', 'bot', 'calibration', 'review'].includes(btype);
  $('arch-topology-tag').textContent = `Topology: ${u?.benchmark_type || 'coach / legacy'}`;

  const runDone = u?.status === 'completed' || (!u && d.benchmark?.stage === 'complete');
  const runFailed = u?.status === 'failed';
  const orchState = runFailed ? 'failed' : runDone ? 'completed' : (orch.length || u?.status === 'running' ? 'active' : 'idle');

  setNode('orchestrator', orchState, orch.length ? `${orch.length} runner proc(s)` : (u ? `Run ${u.status}` : 'Idle / unobserved'), u?.status || (orch.length ? 'running' : 'idle'));
  setNode('contexts', u?.position ? 'active' : (runDone ? 'completed' : 'idle'), u?.position ? `Active FEN (ply/move ${u.position.move_number ?? '—'})` : 'Waiting for context', u?.position ? 'FEN loaded' : 'standby');
  setNode('stockfish', sf.length ? 'active' : (isEngineOnly && u?.status === 'running' ? 'processing' : 'idle'), sf.length ? `${sf.length} Stockfish proc(s)` : 'No Stockfish process observed', sf.length ? `${sf.length} proc` : 'idle');
  setNode('fastapi', api.length ? 'active' : 'idle', api.length ? `FastAPI PID ${api[0].pid}` : 'Optional API bypassed / idle', api.length ? 'listening' : 'optional');

  const ollamaRaw = d.ollama?.raw || '';
  const loadedModels = ['qwen3:8b', 'qwen3.5:9b'].filter((n) => ollamaRaw.includes(n));
  const cpuGpuSplit = /CPU\/GPU/i.test(ollamaRaw);
  setNode('ollama', loadedModels.length ? 'active' : 'idle', loadedModels.length ? `Loaded: ${loadedModels.join(', ')}` : (d.ollama?.error || 'No target model in ollama ps'), loadedModels[0] || (isEngineOnly ? 'unused' : 'standby'), ollamaRaw);

  const s = d.system || {};
  const g = d.gpu || {};
  setNode('cpu', s.available ? (s.cpu_pct > 15 ? 'active' : 'idle') : 'idle', s.available ? `${fmt(s.cpu_pct, '%')} across ${s.per_core?.length || '?'} threads` : 'Unavailable', s.available ? `${fmt(s.cpu_pct, '%')} · ${s.per_core?.length || '?'}t` : 'n/a');
  setNode('gpu', g.available ? (g.gpu_pct > 5 || loadedModels.length ? 'active' : 'idle') : 'idle', g.available ? `${fmt(g.gpu_pct, '%')} · ${fmt(g.vram_used_mb, ' MB')} VRAM` : (g.reason || 'Unavailable'), g.available ? `${fmt(g.gpu_pct, '%')} · ${fmt(g.temperature_c, '°C')}` : 'n/a');

  const failedCnt = u ? u.counts.failed : (d.benchmark?.failed || 0);
  setNode('validator', runDone ? (failedCnt ? 'waiting' : 'completed') : 'idle', failedCnt ? `${failedCnt} flagged run(s)` : 'Awaiting / clean', failedCnt ? `${failedCnt} fail` : 'ready');
  setNode('quality', runDone ? 'completed' : 'idle', 'Automated / blind scoring', runDone ? 'scored' : 'standby');
  setNode('results', d.read_error && !u ? 'waiting' : (runDone ? 'completed' : 'idle'), u ? `Source: ${u.source}` : (d.read_error || 'Results JSON ready'), u ? `${u.counts.completed} saved` : `${d.benchmark?.completed || 0} saved`);

  // Topology dimming (engine-only runs dim LLM-only nodes; CPU/GPU split lights up e-ollama-cpu)
  const llmNodes = new Set(['fastapi', 'ollama', 'gpu']);
  document.querySelectorAll('.g-node').forEach((el) => {
    const k = el.dataset.node;
    const dim = isEngineOnly && llmNodes.has(k) && nodeRuntime[k].state === 'idle';
    el.classList.toggle('dimmed', dim);
  });
  document.querySelectorAll('.edge-path').forEach((edge) => {
    const f = edge.dataset.from;
    const t = edge.dataset.to;
    let dim = isEngineOnly && (llmNodes.has(f) || llmNodes.has(t));
    if (edge.id === 'e-api-sf') dim = true;
    if (edge.id === 'e-ollama-cpu' && !cpuGpuSplit) dim = true;
    edge.classList.toggle('dimmed', Boolean(dim));
  });
}

function renderNativeComparison(run, protocolEvents) {
  const components = new Set(['orchestrator', 'contexts', 'fastapi', 'stockfish', 'cpu', 'validator', 'results']);
  if (run.config?.source?.startsWith('wasm-')) components.delete('fastapi');
  const running = run.status === 'running';
  $('arch-topology-tag').textContent = run.config?.play_bot ? 'Play Bot · Stockfish and reference opponent' : 'Topology: Native Stockfish and WASM';
  const latest = new Map(protocolEvents.filter((event) => event.component && event.status)
    .map((event) => [event.component, event]));
  for (const component of Object.keys(GRAPH_NODES)) {
    const event = latest.get(component);
    const state = running && event && components.has(component) ? event.status : event?.status === 'failed' ? 'failed' : 'idle';
    setNode(component, state, components.has(component) ? event?.message || 'Awaiting telemetry' : 'Unused', state);
  }
  document.querySelectorAll('.g-node').forEach((node) => {
    node.classList.toggle('dimmed', !components.has(node.dataset.node));
  });
  document.querySelectorAll('.edge-path').forEach((edge) => {
    edge.classList.toggle('dimmed', !components.has(edge.dataset.from) || !components.has(edge.dataset.to));
  });
}

function applyProtocolEvents(d) {
  for (const e of (d.structured_events || [])) {
    if (seenProtocolEvents.has(e.event_id)) continue;
    seenProtocolEvents.add(e.event_id);
    if ((d.unified_run?.benchmark_type === 'native_vs_wasm' || d.unified_run?.config?.play_bot) &&
        d.unified_run.status !== 'running') continue;
    if (GRAPH_NODES[e.component] && ['idle', 'active', 'processing', 'waiting', 'completed', 'failed'].includes(e.status)) {
      setNode(e.component, e.status, e.message || `${e.event} observed`, e.status, e.metrics ? JSON.stringify(e.metrics) : '');
    }
    const edgeId = PROTOCOL_EDGE_MAP[`${e.from}>${e.to}`];
    if (edgeId && e.from && e.to) {
      const el = $(edgeId);
      if (el) {
        el.classList.add('event-live');
        el.setAttribute('marker-end', 'url(#arr-live)');
        if (el.hasAttribute('marker-start')) el.setAttribute('marker-start', 'url(#arr-live-start)');
        setTimeout(() => {
          el.classList.remove('event-live');
          updateEdgeHighlights();
        }, 1100);
      }
    }
    pushEvent(
      e.message || `${e.event}`,
      e.severity || 'info',
      e.variant || e.model || '',
      e.stage || 'monitor',
      e.case_id !== undefined ? `case ${e.case_id}${e.repeat !== undefined ? ` · rep ${e.repeat}` : ''}` : '',
      e.component || ''
    );
  }
  if (seenProtocolEvents.size > 1200) seenProtocolEvents.clear();
}

function coreHeatTier(pct) {
  const v = Math.max(0, Math.min(100, Number(pct) || 0));
  if (v >= 75) return 'heat-3';
  if (v >= 50) return 'heat-2';
  if (v >= 30) return 'heat-1';
  return 'heat-0';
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
    ? `Run ${u.run_id} (${u.status}) · reading ${u.source}`
    : (d.read_error ? `Read-only monitor connected · ${d.read_error}` : 'Read-only monitor connected · reading saved coach_benchmark_results.json.');

  $('stage').textContent = b.stage;
  if (u?.active_case) {
    $('live-model').textContent = `${u.active_case.variant || u.benchmark_type} · case ${u.active_case.case_id}${u.active_case.repeat != null ? ` · rep ${u.active_case.repeat}` : ''}`;
  } else {
    $('live-model').textContent = u ? `Status: ${u.status}` : (d.benchmark.current_model ? `Next pending: ${d.benchmark.current_model}` : 'Exact current model unavailable');
  }
  $('elapsed').textContent = u
    ? `Elapsed ${fmtDuration(u.elapsed_s)} · ETA ${fmtDuration(u.eta_s)}`
    : (d.started_at ? `Elapsed ${Math.max(0, Math.floor((Date.now() - new Date(d.started_at).getTime()) / 60000))}m · ETA unavailable` : 'Elapsed unavailable');

  $('progress-count').textContent = `${b.completed} / ${b.total}`;
  $('progress-pct').textContent = `${b.progress_pct}%`;
  $('progress-bar').style.width = `${b.progress_pct}%`;
  for (const [id, val] of [['done', b.completed], ['pending', b.pending], ['passed', b.passed], ['failed', b.failed], ['skipped', b.skipped ?? 'Unavailable']]) $(id).textContent = val;
  $('eta').textContent = u ? fmtDuration(u.eta_s) : 'Unavailable';
  $('progress-note').textContent = u ? `Structured JSONL telemetry (${u.source}).` : d.benchmark.note;

  // Position & active config
  renderBoard(u?.position || null);
  const cfg = u?.config || {};
  const lm = u?.live_metrics || {};
  $('cfg-variant').textContent = u?.active_case?.variant || cfg.variant || cfg.model || cfg.engine || '—';
  $('cfg-depth').textContent = `${cfg.depth ?? '—'} / ${cfg.multipv ?? '—'}`;
  $('cfg-workers').textContent = `${cfg.workers ?? '—'} / ${cfg.threads ?? '—'}`;
  if (cfg.review_mode) {
    $('cfg-variant').textContent = `${cfg.engine} · ${cfg.review_mode}`;
    $('cfg-workers').textContent = `${lm.active_workers ?? '—'} active / ${cfg.workers ?? '—'} · ${cfg.threads}t`;
  }
  const perfBits = [
    cfg.play_bot && lm.completed_plies != null ? `${lm.completed_plies} plies` : null,
    cfg.play_bot && lm.remaining_ms != null ? `${(lm.remaining_ms / 1000).toFixed(1)}s left` : null,
    cfg.review_mode && lm.pass ? `Pass ${lm.pass}` : null,
    cfg.review_mode && lm.completed_plies != null ? `${lm.completed_plies}/${cfg.plies} plies` : null,
    lm.latency_ms != null ? `${Number(lm.latency_ms).toFixed(1)} ms` : null,
    lm.nps != null ? `${Math.round(lm.nps).toLocaleString()} nps` : null,
    lm.tps != null ? `${Number(lm.tps).toFixed(1)} tok/s` : null,
  ].filter(Boolean);
  $('cfg-perf').textContent = perfBits.join(' · ') || '—';

  // Hardware & Project share
  const s = d.system, g = d.gpu, pt = d.process_totals || {};
  $('telemetry-state').textContent = s.available ? 'Live sample' : 'Unavailable';
  $('cpu-val').textContent = s.available ? fmt(s.cpu_pct, '%') : 'Unavailable';
  setMeter('cpu-meter', s.cpu_pct);
  $('cpu-sub').textContent = s.available ? `${s.per_core.length} cores · ${fmt(s.cpu_clock_mhz, ' MHz')}` : s.reason;
  $('cpu-cl-share').textContent = `CL: ${pt.count ? fmt(pt.exclusive_cpu_pct, '%') : '0.0%'}`;

  $('gpu-val').textContent = g.available === false ? 'Unavailable' : fmt(g.gpu_pct, '%');
  setMeter('gpu-meter', g.gpu_pct);
  $('gpu-sub').textContent = g.available === false ? g.reason : `${fmt(g.temperature_c, '°C')} · ${fmt(g.power_w, ' W')}`;
  $('gpu-extra-mini').textContent = g.available === false ? '—' : `${fmt(g.clock_mhz, ' MHz')}`;

  $('ram-val').textContent = s.ram ? fmt(s.ram.pct, '%') : 'Unavailable';
  $('ram-sub').textContent = s.ram ? `${fmt(s.ram.used_mb, ' MB', 0)} / ${fmt(s.ram.total_mb, ' MB', 0)}` : s.reason;
  setMeter('ram-meter', s.ram?.pct);
  $('ram-cl-share').textContent = `CL: ${pt.count ? fmt(pt.exclusive_rss_mb, ' MB', 0) : '0 MB'}`;

  $('vram-val').textContent = g.vram_total_mb ? fmt(g.memory_pct, '%') : 'Unavailable';
  $('vram-sub').textContent = g.vram_total_mb ? `${fmt(g.vram_used_mb, ' MB', 0)} / ${fmt(g.vram_total_mb, ' MB', 0)}` : (g.reason || 'NVML unavailable');
  setMeter('vram-meter', g.memory_pct);
  $('vram-cl-share').textContent = `CL: ${pt.exclusive_gpu_vram_mb ? fmt(pt.exclusive_gpu_vram_mb, ' MB', 0) : '0 MB'}`;

  $('gpu-dev-name').textContent = g.name || 'Unavailable';
  $('gpu-clock').textContent = fmt(g.clock_mhz, ' MHz', 0);
  $('gpu-power').textContent = fmt(g.power_w, ' W');
  $('gpu-temp').textContent = fmt(g.temperature_c, '°C');
  $('hardware-extra').textContent = `CPU sensors: ${s.temperatures?.length ? s.temperatures.map((t) => `${t.label} ${fmt(t.current_c, '°C')}`).join(' · ') : 'unavailable'}`;

  // Balanced 8x4 CPU Thread Heatmap Grid
  const coresList = s.per_core || [];
  const coresEl = $('cores');
  if (coresList.length && coresList.length < 8) {
    coresEl.style.gridTemplateColumns = `repeat(${coresList.length}, minmax(0, 1fr))`;
  } else {
    coresEl.style.gridTemplateColumns = '';
  }
  coresEl.innerHTML = coresList.map((x, i) => {
    const pct = Math.max(0, Math.min(100, Number(x) || 0));
    const tier = coreHeatTier(pct);
    return `<div class="core ${tier}" title="Thread ${i + 1}: ${pct.toFixed(1)}%"><i class="core-fill" style="height:${pct}%"></i><span class="core-id">${i + 1}</span><span class="core-pct">${Math.round(pct)}%</span></div>`;
  }).join('') || '<span class="muted">Unavailable</span>';

  history.push({ cpu: s.cpu_pct, gpu: g.gpu_pct, ram: s.ram?.pct });
  if (history.length > 90) history.shift();
  drawHistory();

  $('stage-hw-rows').innerHTML = (d.stage_hardware || []).length
    ? d.stage_hardware.map((sh) => `<tr><td>${esc(sh.stage)}</td><td>${sh.samples}</td><td>${fmt(sh.cpu_avg_pct, '%')} / ${fmt(sh.cpu_peak_pct, '%')}</td><td>${fmt(sh.gpu_avg_pct, '%')} / ${fmt(sh.gpu_peak_pct, '%')}</td><td>${fmt(sh.ram_pct, '%')}</td></tr>`).join('')
    : '<tr><td colspan="5" class="muted">Sampling stages…</td></tr>';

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
  renderNodes(d);
  renderResults(d);
  renderSessions(d);
  applyProtocolEvents(d);
  renderInspector(d);

  const countKey = `${u?.run_id || 'legacy'}:${b.completed}`;
  if (previousCountKey !== countKey && !u) {
    pushEvent(`Legacy JSON snapshot: ${b.completed}/${b.total} saved runs.`, 'info', '', 'monitor');
  }
  previousCountKey = countKey;

  updateFilterOptions($('filter-model'), events.map((e) => e.model), 'All variants');
  updateFilterOptions($('filter-stage'), events.map((e) => e.stage), 'All stages');
}

function drawHistory() {
  for (const [k, id] of [['cpu', 'cpu-path'], ['gpu', 'gpu-path'], ['ram', 'ram-path']]) {
    const vals = history.map((x) => x[k]);
    const pts = vals.map((v, i) => `${(i * 600) / Math.max(vals.length - 1, 1)},${104 - Math.max(0, Math.min(100, v || 0)) * 0.9}`);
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
for (const id of ['search', 'filter-model', 'filter-stage', 'filter-severity']) $(id).addEventListener('input', renderEvents);
$('timeline').addEventListener('scroll', () => { if ($('timeline').scrollTop > 8) paused = true; });
$('autoscroll').addEventListener('change', () => { paused = !$('autoscroll').checked; });
$('clear-log').addEventListener('click', () => { events.length = 0; renderEvents(); });

initArchitectureGraph();
renderBoard(null);
pushEvent('Monitor frontend initialized. Waiting for local read-only snapshot.', 'info', '', 'monitor');
connectStream();
