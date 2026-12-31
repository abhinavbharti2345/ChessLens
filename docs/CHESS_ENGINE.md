---
type: specification
project: ChessLens
domain: Engine
status: specification
updated: 2026-12-28
---

# ChessLens — Chess Engine Integration (Stockfish)

> [!info] Document Status
> **Technical Specification** — Last Updated: `2026-12-28`

---

## 1. Engine Architecture Overview

Stockfish is the **authoritative evaluation source** for ChessLens. By default, ChessLens runs **Stockfish WASM** inside dedicated browser Web Workers. Users who self-host the optional FastAPI backend can also enable **Native Stockfish** for Maximum-depth analysis.

```mermaid
flowchart LR
    EngineSvc["EngineManager (Main Thread)"] --> Det["Capability Detector\n(crossOriginIsolated, cores, RAM)"]
    Det -- "COOP/COEP active" --> MT["Stockfish WASM Multi-Threaded Worker"]
    Det -- "No COOP/COEP" --> ST["Stockfish WASM Single-Threaded Worker"]
    EngineSvc -. "Optional Backend Mode" .-> Native["FastAPI -> Native Stockfish (UCI)"]

    classDef manager stroke:#38bdf8,stroke-width:1.8px;
    classDef worker stroke:#10b981,stroke-width:1.8px;
    classDef native stroke:#8b5cf6,stroke-width:1.8px;

    class EngineSvc,Det manager;
    class MT,ST worker;
    class Native native;
```

---

## 2. Performance Modes & Presets

ChessLens provides four configurable analysis presets. **Depth values are starting defaults, not guaranteed processing times**—actual duration depends on CPU cores, WASM vs. native execution, and position complexity.

| Mode | Default Depth | Default MultiPV | Default Hash (MB) | Intended Use Case |
|---|---:|---:|---:|---|
| **Quick** | 12 | 1 | 32 | Rapid triage, instant overview of major blunders |
| **Standard** | 18 | 3 | 64 | Default full-game review & move classification |
| **Deep** | 22 | 3 | 128 | Detailed tournament game review & subtle positional errors |
| **Maximum** | 26–30 (default 26) | 5 | 256 | Critical positions, opening prep, or native backend offload |

Users can also customize depth (8–32), thread count, hash size, and MultiPV (1–5) in **Settings** or the **Engine Controls** popover.

---

## 3. Hardware Capability Detection & Adaptive Allocation

On startup, `detectEngineCapabilities()` inspects the browser environment:

```typescript
export interface EngineCapabilities {
  crossOriginIsolated: boolean;
  sharedArrayBufferAvailable: boolean;
  hardwareConcurrency: number;
  deviceMemoryGB: number | null;
  recommendedThreads: number;
  recommendedHashMB: number;
  activeVariant: 'wasm-mt' | 'wasm-st' | 'native';
}
```

### Adaptive Allocation Rules
1. **Multithreading Check:**
   - If `window.crossOriginIsolated === true && typeof SharedArrayBuffer !== 'undefined'`, load the multi-threaded WASM build (`wasm-mt`).
   - Otherwise, automatically fall back to the single-threaded WASM build (`wasm-st`) and display a non-intrusive info badge in Engine Settings explaining that single-threaded mode is active.
2. **Thread Count (`Threads`):**
   - `recommendedThreads = crossOriginIsolated ? Math.max(1, Math.min(hardwareConcurrency - 1, 8)) : 1`
   - Leaves at least 1 logical core free for the UI main thread and browser compositor.
3. **Hash Memory (`Hash`):**
   - If `navigator.deviceMemory` is reported: cap default hash at `min(256, floor(deviceMemoryGB * 1024 * 0.05))` MB.
   - In `wasm-st` or mobile browsers, cap default hash at `64 MB` to prevent WASM linear memory OOM errors.

---

## 4. Cross-Origin Isolation (COOP / COEP) Requirements

Multi-threaded Stockfish WASM relies on `SharedArrayBuffer`, which browsers disable unless the top-level document is **cross-origin isolated**:

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

- **Verification:** `window.crossOriginIsolated === true`.
- **Static & Self-Hosted Requirement:** Vite dev server, Nginx, Docker, Vercel, Netlify, or Cloudflare Pages must serve these headers on the document and `Cross-Origin-Resource-Policy: same-origin` on worker/WASM assets.
- **External API Compatibility:** Chess.com and Lichess APIs are fetched via `fetch()` with CORS; `COEP: require-corp` does not block standard CORS `fetch()` responses when `Access-Control-Allow-Origin` is present, and external avatar images (if any) must either be omitted (privacy-first default) or use `crossorigin="anonymous"`.

## 4.1 Optional Native Stockfish

Native analysis is opt-in through `VITE_ENABLE_NATIVE_ENGINE=true`. The browser uses the localhost FastAPI `/engine/stream` route when the API reports a usable engine; otherwise it falls back to the existing WASM adapter. Native results are not read from or written to the WASM cache because the cache key does not include engine backend identity.

FastAPI owns one persistent UCI process. Searches are serialized, and requested Threads and Hash values are capped by `ENGINE_MAX_THREADS` and `ENGINE_MAX_HASH_MB`. `depth`, optional `movetime_ms`, and optional `nodes` are validated before execution. UCI progress is streamed as SSE. Closing the browser request stops the active search. The engine process is closed on API shutdown and recreated after a process failure. WDL is enabled only when the engine advertises `UCI_ShowWDL`.

Set `NATIVE_STOCKFISH_PATH` to a specific verified executable or to a directory containing Stockfish builds. See [[NATIVE_STOCKFISH]] for build selection, binary verification and the desktop setup.

The comparison benchmark is intentionally separate from normal analysis. Measure identical positions/settings across native and WASM Lite/Full; report cold/warm start, full-game throughput, live latency, CPU/RAM and classification agreement. Keep benchmark telemetry opt-in, use the shared v2 protocol, set `CHESSLENS_BENCHMARK_AGENT=Codex`, and emit architecture events only for observed process/search transitions. Performance runs require a coordinated window because they load CPU and memory.

Stockfish is GPL-3.0. When distributing a native binary, include its license and notices, the corresponding source or a valid source offer as required by GPL-3.0, and preserve the exact upstream version/build provenance. Do not bundle an unverified executable. Record the upstream release, build target, and SHA-256 of each approved binary in release materials.

---

## 5. UCI Protocol & Worker Lifecycle

### 5.1 Initialization Sequence
```text
-> uci
<- id name Stockfish ...
<- uciok
-> setoption name Threads value <N>
-> setoption name Hash value <MB>
-> setoption name MultiPV value <K>
-> isready
<- readyok
```

### 5.2 Position Evaluation & Progressive Streaming
For each position (FEN):
```text
-> position fen <FEN>
-> go depth <TARGET_DEPTH>
```
The worker parses `info` lines in real time:
- Extracts `depth`, `seldepth`, `multipv`, `score cp <val>` or `score mate <N>`, `nodes`, `nps`, `time`, and `pv <moves...>`.
- Throttles UI emissions (e.g., every ~100ms or on depth increment) so React/Recharts never choke on high-frequency UCI stdout.
- On `bestmove <uci>`, resolves the position promise and caches the final `EvalResult` in IndexedDB.

### 5.3 Cancellation & Preemption
- Navigating to a new board position during live analysis or clicking **Stop Analysis** sends `stop` to the worker.
- If the worker does not respond with `bestmove` within `1500ms` (e.g., stuck in a deep search), `EngineManager` terminates the Worker (`worker.terminate()`) and spawns a fresh Worker cleanly.

---

## 6. TypeScript Engine Interfaces

```typescript
export type EngineScore =
  | { type: 'cp'; value: number }      // Always normalized to White's perspective
  | { type: 'mate'; value: number };   // Positive = White mates in N, Negative = Black mates in N

export interface PrincipalVariation {
  multipv: number;
  depth: number;
  score: EngineScore;
  pvUci: string[];
  pvSan: string[];
  nodes: number;
  nps: number;
}

export interface EvalResult {
  fen: string;
  normalizedFen: string;
  depth: number;
  lines: PrincipalVariation[];
  bestMoveUci: string;
  bestMoveSan: string;
  timestamp: number;
  source: 'wasm-mt' | 'wasm-st' | 'native';
}
```

> [!note] Score Normalization Rule
> Stockfish's UCI `score` is always from the **side-to-move's** perspective. `EngineManager` immediately normalizes all scores to **White's perspective** (`+` favors White, `-` favors Black) upon parsing so all downstream classification, eval bar, and graph math remain consistent.

---

## 5. Humanized Bot Engine V2 (Play vs Stockfish)

The **Play vs Stockfish** feature (`apps/web/src/features/play-bot/`) defaults to Stockfish 19 WASM Lite. An opt-in [native desktop session](NATIVE_PLAY_BOT.md) shares the same V2 move selection and timing rules:

1. **Strength Calibration (No Double-Weakening):**
   - `1320–3189` Elo: Uses Stockfish native `UCI_LimitStrength = true` with `UCI_Elo` and `Skill Level = 20`. `MultiPV = 3` is used for complexity detection, and personality tie-breaking (`<= 12 cp`) runs only when Stockfish itself picked `PV1`—handicapped moves (`bestmove !== PV1`) are always preserved verbatim.
   - `< 1320` Elo: Uses empirically calibrated `depth = 1` + weighted MultiPV sampling (`5–10` candidates, calibrated `maxDropCp`) so `400 < 800 < 1200 < 1320 < 1600` scales monotonically.
   - `3190+` Elo: Unrestricted strength for the selected build (`Skill Level = 20`, `depth = 18`).
2. **Position Complexity Detection (`complexity.ts`):**
   - Classifies every position into `forced`, `obvious_recapture`, `familiar_opening`, `quiet`, `tactical`, or `critical` using MultiPV eval gaps (`PV1 - PV2`), mate threats, checks/captures, king safety heuristics, legal-move count, and game phase (`opening`, `middlegame`, `endgame`).
3. **Dynamic Clock Budgeting (`clockBudget.ts`):**
   - Estimates remaining moves, reserves an execution/render buffer (`140–220 ms`), and scales per-move budget by position complexity and time-control category (`bullet`, `blitz`, `rapid`, `untimed`).
   - Both adapters receive `go depth <d> movetime <ms>` limits. The match clock checks actual elapsed time before a move can commit.
4. **Personalities & Thinking Speeds (`candidateSelection.ts`, `constants.ts`):**
   - **Personalities:** `balanced`, `aggressive`, `defensive`, `tactical`, and `positional` (affecting opening preferences, narrow-tolerance tie-breaking, and thinking rhythm).
   - **Thinking Speeds:** `human` (default), `fast` (`~0.42x`), and `instant` (`0 ms` artificial delay), all abortable on quit, resign, takeback, or restart.
   - **Seeded RNG (`rng.ts`):** Optional `seed` parameter for deterministic testing and reproducible matches.
