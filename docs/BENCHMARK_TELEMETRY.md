---
type: specification
project: ChessLens
domain: Benchmarking & Telemetry
status: active
updated: 2026-12-29
---

# ChessLens Unified Live Benchmark Telemetry

ChessLens uses a shared, append-only JSON Lines (`v: 2`) telemetry protocol so all Python and JavaScript/TypeScript benchmarks automatically report live progress, chess positions, engine/model configurations, and hardware-synchronized metrics to the standalone Benchmark Control Center (`tools/benchmark-monitor`).

## 1. Design Principles

- **Optional & Non-Blocking:** Telemetry writes are wrapped in fail-safe handlers. A missing directory, disk error, or stopped monitor must never interrupt or slow down a benchmark.
- **Zero External Dependencies:** Both the Python (`tools/benchmark-monitor/adapters/telemetry.py`) and JS/TS (`tools/benchmark-monitor/adapters/telemetry.mjs`) adapters use only standard library modules.
- **Independent Storage:** Benchmarks append to `tools/benchmark-monitor/runs/<run_id>.jsonl` regardless of whether the dashboard is open. Opening the dashboard attaches to any active or historical run automatically.
- **No Fabricated Data:** Progress, ETA, hardware metrics, and architecture edges are derived strictly from observed events and system telemetry.

## 2. Event Schema (`v: 2`)

Each line in `tools/benchmark-monitor/runs/<run_id>.jsonl` is a UTF-8 JSON object:

| Field | Type | Description |
|---|---|---|
| `v` | `2` | Protocol version (`v: 1` remains supported for backward compatibility) |
| `event_id` | `string` | Unique monotonic ID (`<run_id>-000001`) |
| `run_id` | `string` | Unique benchmark run identifier |
| `benchmark` | `string` | Human-readable benchmark name |
| `benchmark_type` | `string` | `coach`, `holdout`, `stockfish`, `bot_calibration`, `worker_pool`, `browser`, `native_vs_wasm`, or custom |
| `ts` | `string` | ISO-8601 timestamp with timezone/UTC offset |
| `event` | `string` | `run_start`, `run_done`, `run_cancelled`, `stage_start`, `stage_done`, `case_start`, `case_done`, `case_skipped`, `component_start`, `component_done`, `warning`, `error` |
| `phase` | `string?` | Optional project phase (e.g. `Phase 4`) |
| `stage` | `string?` | Current execution stage |
| `counts` | `object` | `{ total, completed, passed, failed, skipped, pending }` |
| `variant` / `model` | `string?` | Active AI model or Stockfish engine variant |
| `case_id` / `case_label` | `string\|number?` | Active test case identifier and label |
| `repeat` / `total_repeats` | `number?` | Current repetition index and total repetitions |
| `position` | `object?` | `{ fen, move_number, side_to_move, san, uci }` (auto-parsed from `fen` if omitted) |
| `config` | `object?` | `{ depth, multipv, workers, threads, ... }` |
| `metrics` | `object?` | `{ latency_ms, ttft_ms, nps, nodes, tps, prompt_tokens, output_tokens, elapsed_ms }` |
| `component` / `status` | `string?` | Architecture node state (`orchestrator`, `contexts`, `stockfish`, `fastapi`, `ollama`, `gpu`, `validator`, `quality`, `results`) |
| `from` / `to` | `string?` | Explicit architecture edge to animate when a real transfer occurs |
| `outcome` | `string?` | `passed`, `failed`, or `skipped` on `case_done` |
| `severity` | `string` | `info`, `warning`, or `error` |
| `message` | `string?` | Human-readable status or error message |

## 3. Adapters & Usage

### Python (`tools/benchmark-monitor/adapters/telemetry.py`)

```python
from tools.benchmark_monitor.adapters.telemetry import BenchmarkTelemetry

t = BenchmarkTelemetry("Stockfish Benchmark", benchmark_type="stockfish", phase="Phase 3", total=30)
t.run_start(config={"depth": 18, "multipv": 3, "threads": 4, "workers": 1})
t.stage_start("wasm_single_thread")
t.case_start(case_id=1, variant="Stockfish 19 Lite WASM", fen=fen)
t.case_done(case_id=1, variant="Stockfish 19 Lite WASM", outcome="passed", metrics={"latency_ms": 412.5, "nps": 820000})
t.run_done()
```

### JavaScript / TypeScript (`tools/benchmark-monitor/adapters/telemetry.mjs`)

```js
import { createTelemetry } from '../../tools/benchmark-monitor/adapters/telemetry.mjs';

const telemetry = createTelemetry({
  benchmark: 'Independent Holdout Evaluation',
  benchmarkType: 'holdout',
  phase: 'Phase 4',
  total: 30,
});
telemetry.runStart({ config: { depth: 18, multipv: 3 } });
telemetry.caseStart({ caseId: 1, variant: 'Stockfish 19 Lite', fen });
telemetry.caseDone({ caseId: 1, variant: 'Stockfish 19 Lite', outcome: 'passed', metrics: { latency_ms: 390 } });
telemetry.runDone();
```

### Environment Variables

- `CHESSLENS_BENCHMARK_AGENT`: Agent or operator name (`AGY`, `Codex`, `Gemini`, `Claude`, `Manual`, or custom). Defaults to `Unknown` when unset; ownership is never guessed from process names.
- `CHESSLENS_AGENT_SESSION_ID`: Optional agent session identifier.
- `CHESSLENS_TELEMETRY_DIR`: Override output directory (defaults to `tools/benchmark-monitor/runs`).
- `CHESSLENS_TELEMETRY_FILE`: Write to an explicit `.jsonl` file path.
- `CHESSLENS_TELEMETRY_DISABLED=1`: Disable telemetry emission completely.

### Agent Attribution (`attribution` on `run_start`)

Every `run_start` event records:
`agent`, `agent_session_id`, `run_id`, `git_branch`, `git_commit`, `working_dir`, `started_at`, `script_name`, `pid`, and `ppid`. Exported results (`/api/export`) preserve this `attribution` block.

## 4. Dashboard Integration

Run `tools/benchmark-monitor/launch.bat` (or `py -3 tools/benchmark-monitor/server.py`) and open `http://127.0.0.1:8765`.
The dashboard automatically discovers all `.jsonl` files in `tools/benchmark-monitor/runs/` alongside legacy `tests/benchmarks/coach_benchmark_results.json`, renders an interactive chessboard for reported FENs, tracks per-variant progress and ETA, synchronizes hardware telemetry with stages, and lets you switch between historical sessions.
