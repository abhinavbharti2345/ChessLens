---
type: specification
project: ChessLens
domain: Performance
status: specification
updated: 2026-12-28
---

# ChessLens — Performance & Optimization

> [!info] Document Status
> **Performance Engineering Specification** — Last Updated: `2026-12-28`

---

## 1. Performance Goals & Budgets

> [!note] Design Targets vs. Measured Results
> The metrics below are **design targets** to be verified during Phase 8 & Phase 9 benchmarking, not measured results.

| Metric | Target | Mechanism |
|---|---|---|
| **UI Frame Rate During Analysis** | 60 FPS (zero main-thread jank) | All Stockfish & PGN parsing offloaded to Web Workers; throttled state updates. |
| **Board Move Latency** | < 16 ms | Synchronous `chess.js` validation + optimistic React state update. |
| **Cached Game Re-open** | < 50 ms | Instant hydration from Dexie.js `analyses` table. |
| **Initial JS Bundle (excl. WASM)** | < 350 KB gzipped | Route-based code splitting (`React.lazy`) + tree-shaken Lucide/Recharts. |
| **Stockfish WASM Load** | Lazy-loaded | Loaded only when entering Analysis/Review/Trainer, not blocking Dashboard FCP. |

---

## 2. Web Worker & Threading Strategy

1. **Dedicated Engine Worker:** Stockfish WASM runs in its own Web Worker. In `wasm-mt` mode (when `crossOriginIsolated === true`), Stockfish spawns `N` pthread sub-workers using `SharedArrayBuffer`.
2. **Throttled UCI Parsing:** Raw `info` lines can fire hundreds of times per second. The worker wrapper buffers intermediate `info` updates and emits at most **10 UI updates/sec** (every 100ms) plus the final `bestmove` immediately.
3. **Single-Threaded Fallback:** When `crossOriginIsolated === false` (e.g., misconfigured static host), ChessLens seamlessly falls back to `wasm-st` (`Threads = 1`) without crashing.

---

## 3. Caching & Progressive Rendering

- **Two-Tier Cache:**
  1. **In-Memory LRU (Session):** Instant lookup when scrubbing back and forth through the move list.
  2. **IndexedDB `positionCache` (Persistent):** Normalized FEN (ignoring halfmove clock when appropriate, or exact 4-field FEN + castling/en-passant) keyed with `depth` and `multipv`. Opening book positions (`1. e4`, `1. d4`, etc.) are analyzed once and reused across all future games.
- **Progressive Analysis:**
  - The user does **not** wait for all 80 plies to finish before interacting.
  - As each ply completes, the evaluation graph, move classification badge, and running accuracy update live.
  - **Priority Preemption:** If the user clicks ply 35 while ply 12 is analyzing, the user can inspect ply 35 immediately, or prioritize analyzing the current board position.

---

## 4. UI Rendering Optimizations

- **Virtualized Move List & Game Library:** For 200+ move games or 5,000+ game libraries, use windowed/virtualized rendering so DOM node count stays constant.
- **Memoized Evaluation Graph:** Recharts `<AreaChart>` uses memoized data arrays and disables expensive SVG animations during live streaming updates (`isAnimationActive={false}` while analyzing).
- **WASM Memory Hygiene:** Cap `Hash` option on memory-constrained devices (`navigator.deviceMemory <= 4` -> max `64 MB`) and reuse a single long-lived Stockfish Worker instance rather than spawning/destroying per ply.

---

## 5. Measured Benchmark Results & Hardware Optimization (`2026-12-29`)

> [!info] Hardware & Environment
> Node/WASM benchmarks ran on **AMD Ryzen 9 9955HX (16 physical cores, 32 logical threads)** (`tests/benchmarks/`). Browser verification also ran in **real Chrome** against Vite preview (`http://localhost:4173`) with `crossOriginIsolated = true`, `SharedArrayBuffer = true`, and `navigator.hardwareConcurrency = 32`.

### 5.1 Stockfish 19 WASM Binary Comparison (Single Position, `depth=10`, `MultiPV=3`)

| Build | Threads UCI Range | Init + Search (ms) | Nodes | NPS |
|---|---|---:|---:|---:|
| `stockfish-19-lite-single.js` (1T) | `min 1 max 1` | 154 ms | 30,484 | 762,100 |
| `stockfish-19-lite.js` (MT, 4T) | `min 1 max 32` | 633 ms | 142,492 | 2,908,000 |
| `stockfish-19-single.js` (1T) | `min 1 max 1` | 499 ms | 28,683 | 387,608 |
| `stockfish-19.js` (MT, 4T) | `min 1 max 32` | 1,018 ms | 104,950 | 1,639,843 |

### 5.2 Batch Game Review Worker-Pool Benchmarks (34 Positions, Sicilian Najdorf, `MultiPV=2`, Lite MT)

#### Depth = 14

| Config (Workers × Threads) | Scheduling | Init (ms) | Search (ms) | Total (ms) | Throughput (pos/s) | Sys CPU % |
|---|---|---:|---:|---:|---:|---:|
| `2w × 1t (2T)` (old baseline) | static | 444 | 4,491 | 4,935 | 6.89 | 16.2% |
| `4w × 1t (4T)` | dynamic | 479 | 2,994 | 3,473 | 9.79 | 18.3% |
| `4w × 2t (8T)` | dynamic | 607 | 2,414 | 3,021 | 11.25 | 32.9% |
| `8w × 1t (8T)` | dynamic | 569 | 1,909 | 2,478 | 13.72 | 30.8% |
| `8w × 1t (8T)` | static | 574 | 1,600 | 2,174 | 15.64 | 31.4% |
| **`12w × 1t (12T)`** | **dynamic** | **668** | **1,641** | **2,309** | **14.73** | **48.0%** |
| `16w × 1t (16T)` | dynamic | 974 | 1,658 | 2,631 | 12.92 | 67.7% |
| `4w × 4t (16T)` | dynamic | 912 | 2,571 | 3,483 | 9.76 | 47.8% |
| `8w × 2t (16T)` | dynamic | 720 | 1,789 | 2,509 | 13.55 | 51.1% |
| `8w × 3t (24T)` | dynamic | 966 | 2,093 | 3,059 | 11.11 | 58.1% |
| `4w × 6t (24T)` | dynamic | 1,380 | 2,919 | 4,299 | 7.91 | 57.7% |

#### Depth = 18 (Standard Preset)

| Config (Workers × Threads) | Scheduling | Init (ms) | Search (ms) | Total (ms) | Throughput (pos/s) | Sys CPU % |
|---|---|---:|---:|---:|---:|---:|
| `4w × 2t (8T)` | dynamic | 621 | 15,434 | 16,056 | 2.12 | 26.6% |
| `8w × 1t (8T)` | dynamic | 549 | 8,344 | 8,892 | 3.82 | 26.7% |
| `8w × 2t (16T)` | dynamic | 720 | 7,436 | 8,157 | 4.17 | 51.2% |
| **`12w × 1t (12T)`** | **dynamic** | **666** | **6,739** | **7,405** | **4.59** | **37.4%** |

- **Key Finding:** For batch Game Review, `N workers × 1 thread` dramatically outperforms multi-threaded workers (`12w × 1t` completes `d=18` in **7.41 s** vs **16.06 s** for `4w × 2t` — **2.17× faster**), while Lazy SMP multi-threading (`2–6 threads/worker`) incurs `pthread` initialization and duplicate node search overhead. Above `12` workers, WASM worker initialization (`974 ms`) and memory contention reduce net throughput.

#### Scheduling Accuracy & Consistency Verification (`benchmark-queue-vs-chunks.ts`, 110 Plies, 3 Runs Each, `8w × 1t`, `d=18`, `MultiPV=2`)

Compared against a **`d=22`, `MultiPV=3`, fresh-hash-per-move** reference (`80,911 ms` across the 3 benchmark games):

| Scheduler | Run 1 | Run 2 | Run 3 | Mean Time | Mean Agreement vs `d=22` | 3-Run Exact Consistency |
|---|---:|---:|---:|---:|---:|---:|
| **`forward_chunks`** (contiguous) | `22,264 ms` (`99/110`) | `21,031 ms` (`99/110`) | `22,436 ms` (`99/110`) | `21,910 ms` | **`99.0/110 (90.0%)`** | **`110/110 (100.0%)`** |
| `dynamic_queue` (work-stealing) | `21,564 ms` (`96/110`) | `21,151 ms` (`97/110`) | `21,379 ms` (`101/110`) | `21,365 ms` | `98.0/110 (89.1%)` | `97/110 (88.2%)` (13 flipped plies) |

- **Decision:** Reverted `useGameReviewStore.ts` to **contiguous `forward_chunks`** (`buildWorkerChunks`). Non-deterministic worker stealing altered transposition-table sharing order across runs, hurting both mean agreement (`89.1%` vs `90.0%`) and 3-run classification stability (`88.2%` vs `100.0%`) for only a `~0.5 s` speedup.

#### 12 Single-Threaded Workers vs. 12 Multithreaded-Build (`Threads=1`) Workers (`benchmark-st-vs-mt1t.mjs`, 34 Positions, `d=18`, `MultiPV=2`)

| Configuration | Init (ms) | Cold Search (ms) | Cold Total (ms) | Warm Search (ms) | Avg NPS / Worker | Sys CPU % |
|---|---:|---:|---:|---:|---:|---:|
| `12 × Lite-ST` (`stockfish-19-lite-single.js`) | 362 | 6,296 | 6,658 | 5,654 | 723,703 | 24.9% |
| **`12 × Lite-MT` (`stockfish-19-lite.js`, `Threads=1`)** | 652 | **5,106** | **5,758** | **4,513** | **920,552** | 28.8% |

- Despite higher pthread runtime startup (`652 ms` vs `362 ms`), the MT WASM binary set to `Threads=1` achieved **27.2% higher per-worker NPS** and finished the 34-position `d=18` cold pass **13.5% faster** end-to-end (`5,758 ms` vs `6,658 ms`).

### 5.3 Real Chrome Verification (`http://localhost:4173`, `crossOriginIsolated = true`, `32` Cores)

- **Environment & Selected WASM Variant:** `window.crossOriginIsolated = true`, `SharedArrayBuffer = true`, `navigator.hardwareConcurrency = 32`. UI displays **`WASM Multi-Thread`**; Settings `Balanced` power mode reports `Review: 8w × 1t (32MB/w)` and `Multi-Threaded (8 threads)`.

#### In-Browser `benchmark-browser.mjs` Matrix (`go depth 12`, `MultiPV 3`)

| Build | Threads Option Range | Init (ms) | Search (ms) | Nodes | NPS | Main-Thread JS Heap |
|---|---|---:|---:|---:|---:|---|
| `Lite ST` (`/engines/stockfish-19-lite-single.js`, 1T) | `min 1 max 1` | 98.24 | 90.45 | 85,814 | 1,009,576 | `8.71 → 8.51 MB` (full suite) |
| `Lite MT` (`/engines/stockfish-19-lite.js`, 4T) | `min 1 max 32` | 548.83 | 209.44 | 199,970 | 3,703,148 | — |
| `Full ST` (`/engines/stockfish-19-single.js`, 1T) | `min 1 max 1` | 480.84 | 135.42 | 75,103 | 573,305 | — |
| `Full MT` (`/engines/stockfish-19.js`, 4T) | `min 1 max 32` | 927.58 | 274.60 | 244,011 | 2,033,425 | — |

#### Full Uncached PGN Reviews in Chrome (`Standard d=18`, Position Cache Cleared Before Each Run)

| Run | Engine Build | Plies | Total Review Time | Worker Pool Span | Workers × Threads | Hash / Worker | Peak Main-Thread JS Heap | Errors |
|---|---|---:|---:|---:|---:|---:|---:|---|
| **Cold Lite** | `SF 19 Lite` (`stockfish-19-lite.js`) | 26 | `4,595.11 ms` | `4,536.73 ms` | `6 × 1t` | `32 MB` | `19.86 MB` (`7.28 → 18.69 MB`) | `0` |
| **Warm Lite** (same tab) | `SF 19 Lite` (`stockfish-19-lite.js`) | 26 | `4,526.57 ms` | `4,503.82 ms` | `8 × 1t` | `32 MB` | `18.53 MB` (`10.85 → 18.53 MB`) | `0` |
| **Full NNUE** (reloaded) | `SF 19 Full` (`stockfish-19.js`) | 20 | `8,198.88 ms` | `8,162.85 ms` | `4 × 1t` | `32 MB` | `13.01 MB` (`9.61 → 11.33 MB`) | `0` |

*(Note: Cold Lite and Warm Lite used different PGNs and therefore different worker counts—`6 × 1t` vs `8 × 1t`—because `computeEngineResourcePlan` caps workers to the number of required non-book uncached plies in each game.)*

#### Cancellation & Concurrent Feature Resource Limits in Chrome
- **Cancellation (`SF 19 Full Deep d=22`, 4 workers):** Both clicking `Cancel` mid-review (`12%` / `7,792.45 ms`) and navigating away (`/review/1` → `/`) stopped and terminated all 4 workers immediately (`activeWorkersRemaining: 0`, `0` stale updates/errors over 2 s). Direct mid-search aborts (`go depth 20` stopped at `depth 6`) finished in `0.030 ms` with `0` post-abort messages (`Lite` `13.70 MB` peak JS heap, `Full` `16.86 MB` peak JS heap).
- **Concurrent Features (`Live Analysis` → `Re-Analyze` Review / `Play Bot`):** Triggering `Re-Analyze` or navigating to `/play` while Live Analysis (`Threads=2`, `Hash=64`) was active sent `'stop'` immediately to the background Live worker so active searching threads never exceeded the active feature's budget (`8` active Review threads, or `2` active Play Bot threads). Note that the stopped Live worker stays instantiated (paused) until replaced/disposed (`9` instantiated workers / `10` configured threads max observed, `8` actively searching).

### 5.4 Centralized `EngineResourceManager` (`packages/engine-core/src/resourceManager.ts`)

- **Power Modes (`Eco`, `Balanced`, `Performance`, `Maximum`):**
  - Batch `review`: `N × 1t` contiguous forward chunks (`Eco` up to 2w, `Balanced` up to 8w, `Performance` up to 10w, `Maximum` up to 12w on Lite; memory-capped `<= 4w` on Full NNUE).
  - Interactive `live` & `play-bot`: Single worker with `1–6` threads when `crossOriginIsolated === true`.
- **Anti-Oversubscription (`engineResourceCoordinator`):** Acquiring `review` or `play-bot` automatically aborts background `live` analysis so foreground and background tasks never contend for threads or WASM memory.

### 5.5 Humanized Bot Engine V2 Strength Calibration (`calibrate-bot-v2.mjs`)

Paired openings across 20 varied lines with alternating colors (`Stockfish 19 Lite WASM`):

| Matchup | Games | Search Cap | Score | Win Rate (95% CI) | Relative Elo Diff | Illegal Moves |
|---|---:|---:|---:|---:|---:|---:|
| `800 vs 400` | 40 | 200 ms | `33.5 - 6.5` | `83.8% ± 8.1%` | `+285` | 0 |
| `1200 vs 800` | 40 | 200 ms | `29.0 - 11.0` | `72.5% ± 11.6%` | `+168` | 0 |
| `1320 vs 1319` | 40 | 200 ms | `31.5 - 8.5` | `78.8% ± 10.5%` | `+228` | 0 |
| `1600 vs 1200` | 100 | 250 ms | `94.0 - 6.0` | `94.0% ± 4.0%` | `+478` | 0 |
| `1600 vs 1200` | 40 | 500 ms | `36.0 - 4.0` | `90.0% ± 8.0%` | `+382` | 0 |
| `2000 vs 1600` | 40 | 250 ms | `27.0 - 13.0` | `67.5% ± 10.8%` | `+127` | 0 |
| `2400 vs 2000` | 40 | 250 ms | `29.5 - 10.5` | `73.8% ± 10.5%` | `+179` | 0 |
| `2800 vs 2400` | 40 | 250 ms | `32.0 - 8.0` | `80.0% ± 7.7%` | `+241` | 0 |
| `3200 vs 2800` | 40 | 250 ms | `39.5 - 0.5` | `98.8% ± 2.4%` | `+759` | 0 |

### 5.6 Known Limitations

- Elo presets (`400–3200`) represent approximate relative strength and Stockfish `UCI_Elo` (`1320–3190`) calibration—not externally calibrated human FIDE/Chess.com ratings.
- `performance.memory.usedJSHeapSize` measures the Chrome main-thread JS heap; Worker/WASM linear memory resides in separate worker allocations outside the main-thread heap counter.
- No automated `qwen3.5:9b` vs `qwen3:8b` AI coach benchmark script exists in `tests/benchmarks/`; only `qwen3:8b` is configured as the default coach model.
