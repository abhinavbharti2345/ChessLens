---
type: roadmap
project: ChessLens
domain: Planning
status: specification
updated: 2027-01-01
---

# ChessLens — Development Roadmap

> [!info] Document Status
> **Phase 8 closed** on `integration/phase8-baseline` · Updated `2027-01-01`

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
- **Deliverables:** Per-move & Game Accuracy (White/Black), the legacy Estimated Performance Rating (EPR) formula for research, interactive Recharts Evaluation Graph, and Classification Summary Counts grid inside the unified Game Review workspace. Phase 8C governs rating presentation.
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

## Phase 8: EPR Research and Game Review Rating Policy — Closed

The integration branch starts at [Phase 8D verification](PHASE8D_VERIFICATION.md), commit `394412e`. Its direct ancestry from the [Phase 6 baseline](PHASE6_INTEGRATION.md) at `f687dd7` includes every Phase 8 research, implementation and verification commit.

| Stage | Commits | Outcome |
| --- | --- | --- |
| 8A | `4d2b3ea`, `62cc087` | [Formula and pilot study](EPR_CALIBRATION.md) and [independent methodology audit](EPR_METHODOLOGY_AUDIT.md) |
| 8B.1 | `9543fa5`, `736f007` | [200-game development study](EPR_DEVELOPMENT_STUDY.md) and [pipeline audit](EPR_DEVELOPMENT_AUDIT.md) |
| 8B.2 and 8C | `35c1fb5`, `4ad4874` | [1,000-game study](EPR_EXPANDED_CALIBRATION.md), [independent reproduction and rating policy](EPR_FINAL_VERIFICATION.md) |
| 8D | `394412e` | Independent verification of fresh and restored reviews in Chrome, automated checks and production build |

All three acceptance comparisons failed at least one gate. Game Review displays **Estimated rating unavailable** with a brief explanation once both accuracy values are ready. Fresh and restored reviews retain accuracy, classifications and evaluation graphs. The numerical formula, datasets, evaluation scripts, results and telemetry remain available for research. The larger sweep and multi-game Estimated Play Level proposal require separate approval.

The shipped defaults remain WASM Lite with Fixed depth and the Standard preset for Game Review, WASM Lite for Play Bot, and `qwen3:8b` with thinking disabled for AI Coach. The native review memory reserve remains 2,048 MiB. Phase 7 remains planned.

### Planned performance optimization

These goals from the original roadmap remain separate from the Phase 8 closure.

- **Deliverables:** Virtualized move list & library table, memory-capped hash allocation, optional FastAPI native Stockfish offload (`/api/v1/engine/analyze`), and bundle code-splitting.
- **Dependencies:** Phase 7.
- **Tasks:** Profile main-thread frame times during Maximum-depth analysis, optimize Recharts re-renders, implement LRU eviction for `positionCache`.
- **Acceptance Criteria:** Zero UI jank during full-game analysis; large PGNs (200+ moves) and libraries (1,000+ games) scroll smoothly.

## Phase 9: Testing, Security & Deployment
- **Deliverables:** Full Playwright E2E suite, Pytest backend suite, Docker + Docker Compose setup (Nginx with COOP/COEP + FastAPI + native Stockfish), security audit, and GPL-3.0 licensing notices.
- **Dependencies:** Phase 8 and the planned performance optimization work.
- **Tasks:** Write E2E & security tests, finalize `Dockerfile`s & `docker-compose.yml`, verify production headers, and complete documentation sync.
- **Acceptance Criteria:** All CI gates pass; `docker compose up` launches a working self-hosted ChessLens instance with multi-threaded WASM and Ollama coaching.
