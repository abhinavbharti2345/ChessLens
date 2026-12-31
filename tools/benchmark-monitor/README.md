# ChessLens Benchmark Control Center

Standalone, read-only localhost dashboard for ChessLens benchmark artifacts and machine telemetry. It does not import or patch the benchmark runner, does not write result files, and does not send requests to Ollama or FastAPI.

## Launch on Windows

1. Open PowerShell or Command Prompt in this folder.
2. Run `launch.bat`.
3. Open `http://127.0.0.1:8765`.

Python 3.10+ is required. Install the optional telemetry dependencies once with `py -m pip install -r requirements.txt`. Without them, process, CPU and RAM details are marked unavailable. NVML may also report unavailable when NVIDIA drivers do not expose it. The dashboard uses a read-only `ollama ps` query and does not unload or invoke models.

Set `CHESSLENS_MONITOR_PORT` before launching to choose another localhost port. The server binds only to `127.0.0.1`; it rejects non-local Host/Origin headers. Stop it with Ctrl+C in the launch window.

## Run selection and execution states

The repository includes a curated set of completed historical runs. The consolidated Phase 4–8 records use project-relative working directories. Their event IDs, timestamps, metrics and branch attribution come from the original logs. New local runtime traces are ignored by Git. The Phase 6C and 6D performance traces are archived with their results under `tests/benchmarks/`.

Auto selection prioritizes active sessions; when more than one is active, the run selector lists each active run first. With no active session, Auto selects the newest retained session. Choosing a run manually keeps that selection while snapshots update. The connection pill reports monitor connectivity separately from the run status.

Structured events can terminate a run as `completed`, `cancelled`, `failed`, or `interrupted`. A live run with a registered process that has exited is marked interrupted. When process telemetry is unavailable, a run with no event for five minutes is marked interrupted. Terminal elapsed time is frozen, failed/cancelled/interrupted ETA is N/A, and count fields explicitly reported as zero stay zero.

## What is observable now

The monitor reads `tests/benchmarks/coach_benchmark_results.json` and samples process/hardware telemetry. Result JSON is checkpointed by the benchmark at block/stage boundaries, and individual run records have no timestamp. The dashboard therefore counts saved result entries, labels the current case and ETA unavailable, and timestamps monitor observations rather than pretending they are inference timestamps. Test failures mean automated checker or Markdown flags exist in that saved record. They are not a human quality score. The current runner has no skipped-test field, so skipped is unavailable.

The architecture diagram is selected from the observed benchmark type (Stockfish, AI Coach, or bot calibration). FastAPI appears only if configuration, events, or process telemetry show that path. Edges animate only for fresh structured events with matching `from` and `to` components. GPU inference is highlighted only when GPU process telemetry matches Ollama and utilization is nonzero; an installed GPU or loaded model alone is not evidence of inference. Historical runs have idle component states and no connection animations.

The diagram separates architecture dependencies (solid), resource relationships (dashed), and recent observed transfers (animated). Its layered topology branches for parallel bot participants and for direct Ollama/FastAPI proxy paths when evidence supports them. Click a node for its dependencies, activity evidence, metrics, related processes, and recent events. Use the zoom buttons, drag the background to pan, and reset the view to return to the automatic layout. The graph reflows after viewport changes; the mobile layout stacks layers vertically. The dashboard grid puts architecture beside the position on desktop, then stacks panels on tablet and phone widths.

Stockfish metrics include depth, MultiPV, NPS, nodes, workers, threads and latency when reported. AI Coach metrics include active model, TTFT, token rate, counts and latency when reported. Missing readings display N/A; measured zero remains zero. Historical chessboards are labelled as the last observed position and are not presented as the current position.

Per-core utilization uses an ordered grid with processor number, measured percentage, and a load heatmap. A missing per-core sample is shown as unavailable. If the selected run has no FEN, the square board area explains that no position was reported instead of rendering an empty board.

Process discovery is scoped to the project root and recognized ChessLens command lines. Structured event attribution includes agent, branch, commit, run ID, worktree, script and process IDs. Legacy runs without these fields remain attributed to Unknown.

## Future event stream

`protocol.md` defines an optional JSONL event contract for future benchmark runs. It is only a design; this monitor does not integrate the active AGY run with it. A future runner can emit exact progress and component transitions without changing the existing results JSON contract.

## Data handling

The local server serves only this folder's static files and aggregate monitor snapshots. It does not expose arbitrary filesystem paths. The UI keeps a small in-memory utilization history and recent observation timeline for the current browser session. It does not persist telemetry.
