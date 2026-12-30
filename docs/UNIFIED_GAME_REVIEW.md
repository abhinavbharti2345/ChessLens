# Phase 6C unified Game Review

Phase 6C combines Phase 5A/5B `d2b8960` and Phase 6A/6B `5c958b2` on their shared baseline `280d370`. The merge is recorded separately at `6bc0dfa`. The classification algorithms, adaptive target selection and forward chunk scheduling are the Phase 5 implementations.

## Choose the engine and strategy

Game Review defaults to Browser WASM and Fixed Depth. Fixed and Adaptive Two-Pass each work with either backend. On the desktop, configure a verified Stockfish 19 native binary on the localhost API and enable the web build with `VITE_ENABLE_NATIVE_ENGINE=true`. Choose **Native Stockfish (local)** in the Game Review setup. The WASM model control also sets which engine will be used if a native attempt has to restart.

Balanced requests four workers with one thread and 32 MiB Hash each. Eco requests two workers. Performance requests up to eight. The backend caps the actual pool by logical CPU headroom, available memory, the configured aggregate Hash budget and `NATIVE_REVIEW_MAX_WORKERS`. The memory estimate reserves 384 MiB per worker plus 2 GiB for the system and other software. Desktop operators can configure that headroom with `NATIVE_REVIEW_RESERVE_MB` (minimum 1,024 MiB). A CPU reserve of at least two logical processors, where available, leaves room for UI and external workloads. On hosts without an available-memory reading, the backend admits at most one worker.

## Execution and cancellation

The adapter factory creates either local browser workers or adapters for a leased native pool. Each native slot keeps its UCI process and transposition table warm across positions and both passes. Two requests cannot occupy the same slot. The backend admits one native review lease per API process and defers competing native live analysis and API-proxied Ollama work. In the browser, a review preempts live analysis and reserves local engine capacity. The app's coach uses its deterministic fallback during that review. Other applications and direct requests from outside the app remain governed by the OS. Start the desktop API with one Uvicorn worker so all leases share the same budget.

A failed native worker can be restarted once for the same search. The API pins the executable identity and the exported NNUE bytes for the lifetime of the lease, including a restarted worker. If the retry fails, the browser drops all evaluation results from the native attempt and starts both passes again on WASM using new working state. The final view identifies the engine that actually supplied the review. A busy lease or insufficient memory is reported explicitly so a second review cannot bypass those resource limits by starting a fallback pool.

Cancelling, leaving the page or shutting down the API releases its owned pool. Active SSE requests abort, and the native service drains UCI `bestmove` or closes its owned process. The backend reclaims an abandoned idle lease after 45 seconds. Cancellation and an attempt identity guard keep late results from changing a newer review.

## Cache and restored results

Review cache keys include the actual execution source, the build and exact NNUE identity, Fixed versus Adaptive, the pass, depth, MultiPV, threads, Hash and allocation size. WASM identity pins the shipped loader and module by SHA-256 and identifies the embedded network within that exact module. Native review hashes the executable and a Stockfish 19 export of the default network. The API pins the export in every worker. Engine artifacts can be updated together with the checked WASM fingerprint table.

Every reviewed position carries the original starting FEN and the legal prefix of PGN moves. Both adapters send that history to UCI. The native API validates the replay against the full target FEN. The position cache includes the halfmove clock and known history and gives bare FEN analysis a separate namespace. Review also replays known history when checking draw status. Cache hits still require sufficient depth and enough PV lines. Positions with no legal moves use the engine's terminal result and are excluded from position-cache writes.

Completed reviews retain provenance and the Phase 5 classification version check. A saved review is restored only when the game, requested mode and engine fingerprint match. Native restoration displays the original worker allocation even if today's memory limit would shrink a new pool. The review header shows the engine, strategy, depth and MultiPV, and exposes the build and NNUE identity in its tooltip. Records lacking provenance can still be retained in storage and need a new run before they can be restored in Game Review.

## Verification workflow

The API suite can exercise owned real processes by setting `STOCKFISH_SMOKE_BINARY` to the verified Stockfish executable. The test checks budget caps, two concurrent UCI slots, actual transmitted PGN history, process reuse, cancellation, recovery after killing a test-owned worker and cleanup.

For browser verification, start the opt-in Vite dev server and API on localhost, then run:

```powershell
$env:CHESSLENS_BENCHMARK_AGENT = 'Codex'
node tests/benchmarks/smoke-unified-review.mjs 'C:/Program Files/Google/Chrome/Application/chrome.exe' http://127.0.0.1:5196
```

The runner uses separate Chrome profiles for the native and WASM scenarios, the short Phase 5 promotion/checkmate PGN and the normal Game Review controls. It records the four combinations, restore, cancellation and a forced transport failure after native results arrive. Its v2 JSONL uses observed native SSE search acknowledgements, native PIDs and actual WASM worker messages. This is a correctness smoke. For performance comparisons, see [Phase 6B](NATIVE_STOCKFISH_PHASE6B.md). Play Bot remains on its existing WASM path pending clock and strength calibration.

## Integration verification

- The merged baseline passed workspace typechecks, 35 package tests, 65 web tests and 24 API tests. The initial baseline API pass skipped the optional real-binary smoke.
- Chrome ran all four combinations with real Stockfish and the bundled WASM engines and completed all 13 plies of the promotion/checkmate fixture in each combination. Those successes are recorded in the Codex trace `review-20261229T153057Z-9cdf58`. The same trace records a restore mismatch when Windows changed the available pool size. The integration now verifies the saved search settings and displays the original allocation.
- An earlier integrated Chrome pass could not acquire a native pool because the desktop had insufficient free memory. The final Phase 6C run passed both Chrome harnesses, including restore, cancellation and transport fallback. The API suite covers real UCI history, including repetition, concurrent worker limits, terminal scores, owned-process cancellation and recovery. See the [combined benchmark](COMBINED_ENGINE_BENCHMARK.md) for the final verification and measurements.
