# Optional benchmark event protocol

The current Phase 4 runner is not modified and does not emit this protocol. A future coordinated runner may append UTF-8 JSON Lines to `tools/benchmark-monitor/events.jsonl`; one JSON object per line, append-only. Event timestamps are UTC RFC 3339 with an offset. The monitor reads complete, valid lines, retains a bounded recent-event window, and never blocks benchmark execution on monitor I/O. The monitor does not create this file.

## Event shape

Required fields:

```json
{
  "v": 1,
  "event_id": "run-20261229-000042",
  "ts": "2026-12-29T12:00:04.128+05:30",
  "stage": "warm_52x3_runs",
  "event": "component_start",
  "component": "ollama",
  "status": "active",
  "severity": "info",
  "model": "qwen3:8b",
  "case_id": 7,
  "repeat": 2,
  "message": "Inference started"
}
```

`stage` is one of `cold_start`, `warm_52x3_runs`, `think_10_runs`, `stockfish_active_20_runs`, or a future named stage. `event` describes a real transition such as `stage_start`, `case_start`, `component_start`, `component_wait`, `component_done`, `case_done`, `case_skipped`, `stage_done`, or `run_done`. `component` identifies `orchestrator`, `contexts`, `stockfish`, `fastapi`, `ollama`, `gpu`, `validator`, `quality`, or `results`. `status` is `idle`, `active`, `processing`, `waiting`, or `failed`.

Optional fields:

```json
{
  "from": "ollama",
  "to": "validator",
  "elapsed_ms": 1874.2,
  "metrics": {"prompt_tokens": 800, "output_tokens": 95, "ttft_ms": 38, "generation_tokens_per_second": 52.8},
  "error_code": null,
  "message": "Inference completed"
}
```

`from` and `to` may be used to animate a diagram connection only when the event explicitly confirms the transfer. Do not infer edges from resource utilization, model-loaded state, timestamps, or stage order. `metrics` should contain measured values only. `case_done` must include `outcome` (`passed`, `failed`, or `skipped`) and timings; those outcomes must be emitted by the stage that owns the check. `case_start` should include the exact model, stage, case ID, and repeat so the monitor can show the active test. Avoid including prompts, full model responses, FENs, or other user/game data. Keep the file append-only for the run and rotate it between runs.

## Suggested event sequence

For an inference: `case_start` → `component_start` for the actual path → `component_done` with measured response metrics → `component_start` for `validator` → `component_done` with outcome → `case_done`. If FastAPI is bypassed, emit no FastAPI events. Emit Stockfish events only while the corresponding engine work is actually running. The benchmark must continue normally if the event file cannot be opened; a warning to stderr is enough.

## Compatibility

Use stable `event_id` values and include the exact case/repetition identifiers. The monitor can then derive current stage, per-model progress, exact active test, validator results, timelines, node states, and observed edges without inspecting prompts or guessing from periodic telemetry. Keep existing result JSON as the canonical aggregate output.
