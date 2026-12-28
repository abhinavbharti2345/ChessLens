---
type: architecture
project: ChessLens
domain: Stack
status: specification
updated: 2026-12-28
---

# ChessLens — Technology Stack & Licensing

> [!info] Document Status
> **Verified Baseline Specification** — Last Updated: `2026-12-28`

---

## 1. Proposed & Verified Technology Stack

| Component | Technology | License | React 19 / Runtime Compatibility | Notes |
|---|---|---|---|---|
| **Frontend Framework** | React 19 + TypeScript + Vite | MIT | Native | Vite provides fast HMR and custom HTTP header configuration for COOP/COEP. |
| **Styling** | Tailwind CSS | MIT | Native | Utility-first styling with CSS custom properties for dark theme tokens. |
| **UI Components** | shadcn/ui (Radix UI primitives) | MIT | Compatible | Copy-pasted into `src/components/ui/`; full code ownership. |
| **Icons** | Lucide React | ISC | Compatible | Lightweight tree-shakeable SVG icons. |
| **State Management** | Zustand | MIT | Compatible | Minimal boilerplate, fine-grained selectors, easy Web Worker integration. |
| **Chessboard UI** | `react-chessboard` | MIT | Compatible (React 19) | Supports drag-and-drop, custom arrows, square highlights, board flipping. |
| **Chess Rules & PGN** | `chess.js` (v1.0+) | BSD-2-Clause | Native TypeScript | Built-in `.d.ts` types; handles legal moves, FEN, PGN parsing, game state. |
| **Chess Engine (Browser)** | `stockfish` (Stockfish WASM) | **GPL-3.0** (engine) / MIT (wrapper) | Browser Web Worker | Ships single-threaded & multi-threaded (`SharedArrayBuffer`) WASM builds. |
| **Background Processing** | Web Workers (Browser API) | Web Standard | Native | Keeps UI main thread responsive during engine analysis & PGN parsing. |
| **Charts** | Recharts (`v2.15+` or `v3.x`) | MIT | Requires `react-is` aligned to React 19 | Used for evaluation graph, accuracy breakdown, and dashboard trends. |
| **AI Model** | Qwen3 8B (`qwen3:8b`) | Apache-2.0 | Local via Ollama | Pre-installed in user's Ollama environment; no other model required. |
| **AI Runtime** | Ollama | MIT | Local HTTP/REST (`localhost:11434`) | Supports streaming responses, model options, and local execution. |
| **Optional Backend** | Python 3.12+ + FastAPI | MIT | ASGI (Uvicorn) | Optional proxy for Ollama, CORS/auth hygiene, and native Stockfish offload. |
| **Local Database** | IndexedDB + Dexie.js | Apache-2.0 | Browser Standard | Core Dexie.js is Apache-2.0 (avoid proprietary Dexie Cloud add-on). |
| **Frontend Testing** | Vitest (+ Testing Library) | MIT | Native Vite integration | Fast unit/integration testing for analysis math, stores, and components. |
| **E2E Testing** | Playwright | Apache-2.0 | Cross-browser | Automated UI flows, WASM worker verification, responsive layout checks. |
| **Backend Testing** | Pytest (+ `httpx`) | MIT | Python 3.12+ | FastAPI route, schema, and Ollama/Stockfish adapter tests. |
| **Containerization** | Docker + Docker Compose | Apache-2.0 | Linux/Windows/macOS | Multi-service local/self-hosted deployment. |

---

## 2. Library Compatibility & Verification Notes

### 2.1 React 19 & Recharts
- Earlier Recharts `2.x` releases had peer-dependency conflicts and blank-render bugs with React 19 due to `react-is` version mismatches.
- **Requirement:** Pin Recharts to `>=2.15.0` (or `3.x`) and explicitly align `react-is` to `^19.0.0` in `package.json` (`overrides` / `resolutions` if needed).

### 2.2 Stockfish WASM (`stockfish` npm package)
- Modern `stockfish` npm builds provide multiple variants:
  - **Multi-threaded (Full / Lite):** Uses `SharedArrayBuffer` across Web Workers for multi-core search (`setoption name Threads value N`). Requires **Cross-Origin Isolation** (`COOP: same-origin` and `COEP: require-corp`).
  - **Single-threaded (e.g., `*-single.js`):** Works without COOP/COEP headers as a guaranteed fallback, but `Threads` remains fixed at `1`.
- **Recommendation:** Bundle both a multi-threaded WASM build (primary) and a single-threaded WASM build (automatic fallback when `window.crossOriginIsolated === false`).

### 2.3 `chess.js` v1.0+
- Written natively in TypeScript; do **not** install `@types/chess.js`.
- Note API differences from legacy `0.x` (e.g., `loadPgn` instead of `load_pgn`, `isCheckmate` instead of `in_checkmate`, strict error throwing on invalid moves unless `{ strict: false }` or `try/catch` is used).

### 2.4 Open-Source Licensing Compliance (Critical)
- **GPL-3.0 Copyleft Impact:** Stockfish's engine core is licensed under **GPL-3.0**. Distributing Stockfish WASM inside the ChessLens web bundle requires that the combined distributed application comply with **GPL-3.0** (source availability, license notices, and GPL-3.0-compatible project licensing).
- All other selected frontend/backend dependencies use permissive licenses (MIT, BSD-2-Clause, ISC, Apache-2.0), which are compatible with GPL-3.0.
- **Project License Recommendation:** License ChessLens under **GPL-3.0** (or separate the optional FastAPI backend under MIT/Apache-2.0 if it communicates with native Stockfish purely as an external subprocess over UCI stdio, while keeping the WASM-bundled frontend GPL-3.0).

---

## 3. Recommended Additions & Refinements

The following additions complement the core stack without introducing paid services or unnecessary complexity:

| Addition | Purpose | License | Reasoning |
|---|---|---|---|
| `python-chess` (Backend) | PGN/FEN validation & native Stockfish UCI wrapper | GPL-3.0 | Battle-tested Python library for optional native Stockfish analysis and server-side move validation. |
| `pydantic` + `pydantic-settings` | FastAPI request/response schemas & env config | MIT | Ships with FastAPI; ensures strict API contracts and typed configuration. |
| `httpx` | Async HTTP client in FastAPI | BSD-3-Clause | Streams Ollama `/api/chat` and `/api/generate` NDJSON responses cleanly. |
| `clsx` + `tailwind-merge` | Conditional class merging for shadcn/ui | MIT | Standard utilities required by shadcn/ui components. |
| `comlink` (Optional) | Typed RPC wrapper over Web Workers | Apache-2.0 | Simplifies typed async communication with Stockfish and analysis workers (or use a lightweight custom typed wrapper to minimize bundle size). |
| Local ECO Opening Dataset | Opening name & ECO code lookup | CC0 / Public Domain (e.g., Lichess `chess-openings`) | Enables offline opening identification without external API calls. |

---

## 4. Unresolved Technical Decisions

> [!important] Open Decisions for Phase 1 / Phase 3 Validation
> The following decisions are intentionally marked open for Phase 1 / Phase 3 validation:

1. **Project License Scope:** Whether the entire repository uses **GPL-3.0** or uses a dual-boundary structure (GPL-3.0 for frontend/WASM bundle, MIT for standalone docs/backend).
2. **Stockfish WASM Variant:** Exact choice between `stockfish-*-lite` (~7 MB) vs. `stockfish-*-full` (~60+ MB NNUE) for default browser download size vs. evaluation strength, or lazy-loading the full NNUE weights on demand.
3. **Web Worker RPC:** Custom typed `postMessage` wrapper vs. `comlink`.
4. **Ollama Direct Browser Calls vs. FastAPI Proxy:** Whether the browser calls `http://localhost:11434` directly (requires `OLLAMA_ORIGINS` CORS configuration by the user) or routes through the optional FastAPI backend by default when running locally. (Architecture supports both via the `AIProvider` abstraction.)
