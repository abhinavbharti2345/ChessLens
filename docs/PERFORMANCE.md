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
