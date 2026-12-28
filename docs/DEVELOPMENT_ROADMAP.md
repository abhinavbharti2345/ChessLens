---
type: roadmap
project: ChessLens
domain: Planning
status: specification
updated: 2026-12-28
---

# ChessLens — Development Roadmap

> [!info] Document Status
> **Phased Implementation Plan** — Last Updated: `2026-12-28`

---

## Phase 1: Application Foundation & Design System
- **Deliverables:** Vite + React 19 + TypeScript project scaffold, Tailwind CSS + shadcn/ui dark theme tokens, top-level routing for all 9 pages, Zustand base stores, Dexie.js DB initialization, COOP/COEP Vite dev headers.
- **Dependencies:** None.
- **Tasks:** Initialize repo, configure ESLint/Prettier/Vitest, implement design tokens (`UI_UX_GUIDELINES.md`), build `AppShell` & responsive navigation.
- **Acceptance Criteria:** App builds cleanly, routes render placeholder views, `window.crossOriginIsolated === true` in dev, dark theme tokens applied.

## Phase 2: Interactive Chessboard & Game Import
- **Deliverables:** Interactive `react-chessboard` + `chess.js` controller, move navigation, board flipping, alternative variation branching, and all 7 import methods (Chess.com, Lichess, PGN file, PGN paste, FEN, Manual Setup, Local History).
- **Dependencies:** Phase 1.
- **Tasks:** Build `ChessBoardContainer`, `MoveHistoryPanel`, `ChessComClient` (sequential), `LichessClient` (NDJSON + 429 cooldown), PGN/FEN parser, and Dexie `games` persistence.
- **Acceptance Criteria:** Users can import games from Chess.com/Lichess/PGN/FEN, step through moves via clicks/keyboard, flip board, and explore legal alternative lines.

## Phase 3: Stockfish Integration
- **Deliverables:** Stockfish WASM Web Worker manager, hardware capability detector, single-threaded fallback, 4 performance presets (Quick/Standard/Deep/Maximum), MultiPV lines, live eval bar, best-move arrows, and `positionCache` in Dexie.
- **Dependencies:** Phase 2.
- **Tasks:** Integrate `stockfish` npm package, implement UCI parser with White-perspective score normalization, throttled progressive streaming, cancellation/termination, and `Settings` engine controls.
- **Acceptance Criteria:** UI stays at 60 FPS during analysis; single-threaded fallback activates automatically if `crossOriginIsolated` is false; cached positions return instantaneously.

## Phase 4: Game Review & Move Classification
- **Deliverables:** Full-game analysis orchestrator, Win% logistic model, WPL/CPL calculator, 10-tier move classifier (including Brilliant sacrifice & Great uniqueness checks), tactical pattern detector, and local ECO opening matcher.
- **Dependencies:** Phase 3.
- **Tasks:** Implement `ANALYSIS_ALGORITHMS.md` formulas, mate-handling edge cases, classification badges on board & move list, and golden-game Vitest suite.
- **Acceptance Criteria:** Full-game analysis classifies every ply deterministically; all golden-game and mathematical invariant tests pass.

## Phase 5: Accuracy Calculations & Evaluation Graphs
- **Deliverables:** Per-move & Game Accuracy (White/Black), Estimated Performance Rating (EPR), interactive Recharts Evaluation Graph, and Classification Summary Counts grid inside the unified Game Review workspace.
- **Dependencies:** Phase 4.
- **Tasks:** Implement accuracy & EPR formulas, build click-to-jump `EvalGraph` (with React 19 `react-is` alignment), and persist `StoredAnalysis` to Dexie.
- **Acceptance Criteria:** Re-opening an analyzed game hydrates accuracy cards, eval graph, and badges in < 50 ms without re-running Stockfish.

## Phase 6: Qwen3 AI Coaching
- **Deliverables:** `AIProvider` interface, `DirectOllamaProvider`, `DeterministicFallbackProvider`, optional FastAPI backend (`/api/v1/health`, `/api/v1/coach/stream`), structured context payload builder, `chess.js` move validator, and AI Coach UI (move explain, summary, chat, skill levels).
- **Dependencies:** Phase 4.
- **Tasks:** Implement streaming SSE/NDJSON, `<think>` handling, `AbortController` cancellation, `aiCache` in Dexie, and move-pill validation.
- **Acceptance Criteria:** Streaming explanations work with local `qwen3:8b`, illegal hallucinated moves are filtered, and offline Ollama triggers graceful deterministic fallback.

## Phase 7: Game Library & Training Features
- **Deliverables:** Searchable/filterable Game Library, Mistake Trainer (spaced-repetition puzzles from user blunders/mistakes + AI hints), Opening Explorer (ECO + personal stats), Dashboard analytics, and standalone AI Coach page.
- **Dependencies:** Phase 5 & Phase 6.
- **Tasks:** Build `MistakePuzzle` generator, interactive puzzle board with hint progression, Opening Explorer tree, and JSON/PGN export/import.
- **Acceptance Criteria:** Users can filter their library, solve puzzles generated from their own mistakes, and view opening win-rate statistics.

## Phase 8: Performance Optimization
- **Deliverables:** Virtualized move list & library table, memory-capped hash allocation, optional FastAPI native Stockfish offload (`/api/v1/engine/analyze`), and bundle code-splitting.
- **Dependencies:** Phase 7.
- **Tasks:** Profile main-thread frame times during Maximum-depth analysis, optimize Recharts re-renders, implement LRU eviction for `positionCache`.
- **Acceptance Criteria:** Zero UI jank during full-game analysis; large PGNs (200+ moves) and libraries (1,000+ games) scroll smoothly.

## Phase 9: Testing, Security & Deployment
- **Deliverables:** Full Playwright E2E suite, Pytest backend suite, Docker + Docker Compose setup (Nginx with COOP/COEP + FastAPI + native Stockfish), security audit, and GPL-3.0 licensing notices.
- **Dependencies:** Phase 8.
- **Tasks:** Write E2E & security tests, finalize `Dockerfile`s & `docker-compose.yml`, verify production headers, and complete documentation sync.
- **Acceptance Criteria:** All CI gates pass; `docker compose up` launches a working self-hosted ChessLens instance with multi-threaded WASM and Ollama coaching.
