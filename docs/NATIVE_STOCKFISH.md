# Native Stockfish

ChessLens uses Stockfish WASM by default. Native Stockfish is an opt-in desktop backend for post-game and standalone board analysis. It uses the same White-perspective centipawn and mate score contract as WASM. Native WDL is also normalized to White's perspective and included in the API response when available.

## Install and enable

1. Obtain the Windows universal build from the [official Stockfish 19 release](https://github.com/official-stockfish/Stockfish/releases/tag/sf_19), choosing x86-64 or ARM64 for your host. Verify the archive SHA-256 against the digest attached to the release asset before extraction. The x86-64 archive used for verification was `stockfish-windows-x86-64-universal.zip`, with SHA-256 `3c8bf1f9ea66a09350a40df4f632288285ac206d99f33ab5842c408fc30b48a7`. The extracted executable SHA-256 was `45bc8e4969147db9c2eb533810637994619bff0eacc81ccfd9854394901bcbd0`. These hashes apply to that exact release artifact.
2. Set `NATIVE_STOCKFISH_PATH` in `apps/api/.env` to the full path of the verified executable. A directory containing verified supported builds is also accepted. The universal build fits the recommended setup. On older releases, specialized names require detectable CPU flags from optional `py-cpuinfo`. An explicit path always selects the configured executable.
3. Set `VITE_ENABLE_NATIVE_ENGINE=true` in `apps/web/.env.local` and restart Vite or rebuild the desktop frontend. `ChessLens.exe` starts the local API and frontend. Manual API startup should use Uvicorn with `--host 127.0.0.1` and a single worker to keep one process budget. The main Analysis page labels the engine that produced the final evaluation. It retries the position with WASM if the native API is missing or the native search fails.

For desktop releases that distribute Stockfish, retain the exact revision, build target, network provenance, binary digest, license and notices, and the corresponding source or applicable GPL source offer. The fetch and extraction used for this verification were local. ChessLens does not auto-download an engine.

## Desktop runtime

- `GET /api/v1/engine/status` performs the UCI handshake when necessary. It reports the engine name, advertised options, network names when advertised, actual owned process PID and whether the process was reused. The existing shell and AI Coach health checks continue independently.
- `POST /api/v1/engine/stream` sends a search acknowledgement with effective options and process PID, throttled PV snapshots, then the final result and UCI `bestmove`. Requests support depth and optional node and time limits. The compatibility route `POST /api/v1/engine/analyze` returns the final result as JSON. Engine routes restrict clients to localhost and allowed origins. The API takes bounded chess inputs and engine options. The executable path comes only from server configuration.
- One UCI process per API worker serializes native searches. Unchanged configuration preserves the transposition table. Moving the board or leaving Analysis aborts the request. The backend drains `bestmove` after sending `stop` and drops the owned process if it cannot drain within 1.5 seconds. A subsequent request can recreate a failed process. FastAPI shutdown closes the owned process, and the Windows launcher also owns its child tree through a Job Object.
- Native Threads are capped by the requested value, advertised UCI bounds, `ENGINE_MAX_THREADS` and logical CPU count with one logical CPU reserved on multi-core machines. Hash is capped by the advertised limit and `ENGINE_MAX_HASH_MB`. These are per-API-worker limits. They neither measure Ollama load nor authorize parallel heavy workloads. Use conservative limits on systems that run Ollama concurrently. The browser resource coordinator keeps native live analysis behind an active review or Play Bot task in the same frontend.
- The WASM position cache stays specific to WASM. Native responses bypass it so a cached result cannot silently change the comparison or mix engine sources.

## Lightweight verification

Use `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm test:packages`, `pnpm test:web` and `pnpm build:web`. To exercise real UCI, set `STOCKFISH_SMOKE_BINARY` to the verified executable and run `python -m pytest` in `apps/api` from its virtualenv. The opt-in test covers mirrored White/Black scores, WDL, mates, MultiPV, node/time limits, option isolation, cancellation, owned-process recovery and cleanup.

For real-browser verification, start a dedicated localhost API and a Vite dev server with native mode enabled. If the ports differ from the default pair, set `VITE_API_BASE_URL` to the test API and add the exact Vite origin to the API's `ALLOWED_ORIGINS`. Then run:

```powershell
node tests/benchmarks/smoke-native-browser.mjs 'C:/Program Files/Google/Chrome/Application/chrome.exe' http://127.0.0.1:5187
```

The Ollama-related stall came from the origin test invoking Ollama's real streaming `/api/chat` endpoint. TestClient consumed the whole SSE body before returning, up to the provider's read timeout during a blocked read and potentially longer during generation. Its status assertion could also pass when a stream reported an error. The test now uses a deterministic stream and asserts that its content arrives for each allowed origin. The original stall cannot distinguish model startup from inference or another delayed upstream response.

## Game review and Play Bot plan

Game review should keep its existing position planning, scheduling, book logic and classifier. Add a review-specific adapter behind the current batch executor once the scheduling interface is agreed with AGY. Compare a persistent, bounded single-thread pool with the existing WASM plan. Give each job a cancellation boundary and record backend/network identity in cache keys before persisting native results. Verify per-ply output, ordering, partial completion and classification agreement with the same classifier.

Play Bot needs its own persistent engine session and Hash budget. Before making it eligible for native routing, verify actual support for strength limiting, Elo, skill level and per-move time control. Exercise clock deadlines, quit, resign, takeback and restart. Preserve the existing candidate selection, timing and bot calibration, and require comparable networks before interpreting strength differences.

Both future consumers need an agreed resource policy for the total threads and memory of all native processes, interactive priority under contention, and an explicit coexistence budget for Ollama. Route and exercise those jobs independently before changing any app defaults.

The comparison runner and workload gates are documented in [Native Stockfish benchmark preparation](NATIVE_STOCKFISH_BENCHMARK.md).
