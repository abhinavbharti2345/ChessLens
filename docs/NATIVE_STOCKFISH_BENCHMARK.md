# Native Stockfish comparison plan

No performance benchmark was run during Phase 6 implementation. AGY's parallel audit may load the same host, so comparison runs must wait for coordination.

The authorized Phase 6B run is recorded in [Phase 6B results and recommendations](NATIVE_STOCKFISH_PHASE6B.md).

## Paired comparison

Compare native Stockfish with WASM Lite and WASM Full using the same frozen PGN, positions, depth, MultiPV, thread budget, and Hash budget. The harness fixes Threads to one, verifies the effective native settings, pins each variant to its own persistent browser adapter and rotates replay order by repetition. Use a fresh dedicated FastAPI instance for a cold native result. The harness marks existing native processes as reused. The fresh browser profile still shares the operating system's file cache.

Report these outcomes separately:

- Engine start and first-position latency (cold), then warm per-position latency.
- Full-game review throughput and live-board response latency.
- Host CPU and RAM deltas from each search window, plus process CPU and resident memory from the monitor during sustained replays. Host samples can include unrelated activity and short searches may have no measurable CPU ticks. Browser WASM workers do not have individual operating-system PIDs.
- Depth, nodes, NPS, MultiPV and WDL availability/results.
- Best move and score agreement; downstream classification agreement using the unchanged classifier.
- Failures, timeouts, cancelled searches, and unsupported engine options.

Do not treat WASM Lite and Full as equivalent NNUE strength if their networks differ. Publish exact network names/hashes and include the comparison both with a matched network (when available) and with each product's shipped default network.

## Run the harness

Start the dedicated Vite and FastAPI servers as described in [Native Stockfish](NATIVE_STOCKFISH.md). From the worktree root:

```powershell
$chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
$env:CHESSLENS_BENCHMARK_AGENT = 'Codex'
node tests/benchmarks/benchmark-native-vs-wasm.mjs --chrome $chrome --origin http://127.0.0.1:5187 --smoke
```

Smoke runs nine depth-4 searches across three variants. Full replay requires explicit `--execute --pgn <one-game.pgn> --native-binary <verified-executable>`. Pass `--depth`, `--multipv`, `--hash` and `--repeats` to set the common budget. JSON is saved under `test-results/` or at `--output`. It includes the PGN and artifact hashes, initialization, per-position latency and first PV timing, scores, best moves, NPS, nodes, host samples, replay throughput and paired classification agreement. Replay throughput measures the sequential search path and excludes application scheduling, storage and rendering. Positions with no legal move are omitted from searches. Classification uses the unchanged core classifier without opening-book overrides and compares only positions with enough evaluation data.

The Lite and Full WASM artifact hashes identify the shipped networks indirectly. For a matched-network experiment, verify matching network files and releases separately before attributing differences to the runtime. The runner records advertised native network names. The native binary argument should identify the executable configured on the dedicated API.

## Telemetry contract

The [depth-4 smoke result](../tests/benchmarks/phase6b/smoke/native_vs_wasm-20261229T113435Z-7e5f17.json) and [event log](../tests/benchmarks/phase6b/smoke/native_vs_wasm-20261229T113435Z-7e5f17.jsonl) record nine successful searches at `2554a5b`. The archive uses a project-relative working directory. These checks precede the full Phase 6B measurements.

Use the existing v2 JSONL adapter from `tools/benchmark-monitor/adapters/telemetry.mjs` for a browser driven comparison, or `telemetry.py` for a Python-only native diagnostic. Set `CHESSLENS_BENCHMARK_AGENT=Codex` before `run_start`; preserve the adapter's recorded branch, commit, PID, and script attribution. Use benchmark type `native_vs_wasm`, emit case events for each paired position and variant, and include only measured metrics.

The runner records browser startup, parsed positions, accepted native SSE requests, actual UCI searches and PIDs, observed WASM PVs, evaluation completion, classification, and results written. The monitor uses these events for the comparison topology. GPU and Ollama nodes are unused.

## Run gate

Wait for AGY's accuracy/classification audit and an agreed low-load window before running. The frozen position set should include opening, middlegame and endgame cases plus forced and non-forced tactical lines. Keep the set out of the checker development loop and publish its checksum with results.
