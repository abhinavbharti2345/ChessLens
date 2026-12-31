---
type: moc
project: ChessLens
domain: Index
status: specification
updated: 2026-12-28
---

# ChessLens Documentation Index

> [!info] Project Status
> **Phase 8 integration complete** — See [[DEVELOPMENT_ROADMAP]] for the verified baseline and [[PHASE6_INTEGRATION]] for the engine release checks.

Welcome to the **ChessLens** documentation hub. ChessLens is a free, open-source, privacy-first chess analysis and AI coaching platform powered by **Stockfish** (WASM & optional native) and **Qwen3 8B** via **Ollama**.

---

## Visual Maps & Views

- **Architecture & Docs Map:** [[ChessLens Architecture.canvas|ChessLens Architecture Canvas]]
- **Documentation Database:** [[ChessLens Docs.base|ChessLens Docs Base]]

---

## Documentation Directory

| Document | Description |
|---|---|
| [[PROJECT_OVERVIEW]] | Vision, problem statement, core principles, target personas, and non-goals |
| [[PROJECT_STRUCTURE]] | Monorepo directory tree, module boundaries, naming conventions, and extension guide |
| [[TECH_STACK]] | Verified technology stack, React 19 compatibility, GPL-3.0 licensing, and open decisions |
| [[SYSTEM_ARCHITECTURE]] | High-level Mermaid architecture, data flow diagrams, module boundaries, and AI provider abstraction |
| [[FEATURE_SPECIFICATION]] | Detailed functional requirements for imports, analysis, coaching, and all 9 application pages |
| [[UI_UX_GUIDELINES]] | Original dark visual identity, design tokens, wireframes, responsive layouts, and accessibility |
| [[CHESS_ENGINE]] | Stockfish WASM/native integration, 4 performance presets, hardware detection, and COOP/COEP headers |
| [[NATIVE_STOCKFISH]] | Optional desktop engine setup, UCI lifecycle, verification and future integration |
| [[NATIVE_STOCKFISH_BENCHMARK]] | Paired native vs WASM comparison protocol and telemetry requirements |
| [[NATIVE_STOCKFISH_PHASE6B]] | Measured native vs WASM results and native worker recommendations |
| [[UNIFIED_GAME_REVIEW]] | Native and WASM review pools, engine provenance, cache and verification |
| [[COMBINED_ENGINE_BENCHMARK]] | Phase 6C Chrome measurements, matched networks, practical profiles and recommendations |
| [[NATIVE_PLAY_BOT]] | Phase 6D optional native bot, clock and process lifecycle, Chrome verification and paired games |
| [[PHASE6_INTEGRATION]] | Integrated ancestry, shipped defaults, release checks and known limitations |
| [[PHASE6D_VERIFICATION_REPORT]] | Independent Phase 6D native Play Bot correctness, benchmark audit, and Chrome verification report |
| [[PHASE6C_VERIFICATION_REPORT]] | Independent Phase 6C correctness, real-browser, and draw-distinction verification report |
| [[UNIFIED_ENGINE_REGRESSION_CHECKLIST]] | Independent Phase 6C regression fixture and integration verification checklist |
| [[ANALYSIS_ALGORITHMS]] | Win% logistic model, 10-tier move classification formulas, accuracy, EPR, tactics, and edge cases |
| [[ANALYSIS_ACCURACY_AUDIT]] | Phase 5A independent accuracy, classification, EPR, and Stockfish reference benchmark audit |
| [[EPR_CALIBRATION]] | Phase 8A EPR audit, dataset design, leakage-free splits, pilot telemetry, and Phase 8B estimates |
| [[EPR_DEVELOPMENT_STUDY]] | Phase 8B.1 audit fixes, 200-game modern Lichess development study, engine compatibility check, and revised full-study proposal |
| [[EPR_EXPANDED_CALIBRATION]] | Phase 8B.2 1,000-game diverse development study, split-conformal calibration, cross-engine drift analysis, and go/no-go decision |
| [[EPR_FINAL_VERIFICATION]] | Independent Phase 8B.2 audit, Phase 8C Game Review rating policy and multi-game research proposal |
| [[PHASE8D_VERIFICATION]] | Independent Phase 8D verification of `4ad4874` (UI, cache compatibility, tests, real Chrome check, integration readiness) |
| [[GAME_REVIEW_COMPLETION_AUDIT]] | Independent audit of `5d6adcf` (`bestmove (none)` handling, lifecycle/persistence fixes, real Chrome verification) |
| [[ADAPTIVE_ANALYSIS]] | Phase 5B adaptive two-pass review architecture, cache versioning, and benchmark results |
| [[AI_COACH]] | Qwen3 8B via Ollama integration, structured context payload, move validation, streaming, and fallback |
| [[AI_COACH_BENCHMARK]] | Phase 4 local Ollama benchmark (`qwen3:8b` vs `qwen3.5:9b`), accuracy, latency, and hardware metrics |
| [[DATA_STORAGE]] | Local-first IndexedDB + Dexie.js schema, caching, LRU eviction, and backup/export |
| [[API_SPECIFICATION]] | Optional FastAPI REST/SSE contracts and Chess.com/Lichess rate-limited client specs |
| [[PERFORMANCE]] | Performance targets, Web Worker pooling, two-tier caching, and UI rendering optimizations |
| [[TESTING_STRATEGY]] | Vitest, Playwright, and Pytest verification strategy, golden-game suite, and CI gates |
| [[DEPLOYMENT]] | Static SPA & Docker Compose self-hosting, COOP/COEP headers, env vars, and security checklist |
| [[DEVELOPMENT_ROADMAP]] | 9-phase implementation plan with deliverables, dependencies, and acceptance criteria |

---

## Single Source of Truth Conventions

- **Evaluations & Math:** [[CHESS_ENGINE]] & [[ANALYSIS_ALGORITHMS]] are authoritative for score normalization, classification thresholds, and accuracy formulas.
- **AI Contracts:** [[AI_COACH]] & [[API_SPECIFICATION]] are authoritative for prompt payloads and SSE endpoints.
- **Unresolved Decisions:** Tracked explicitly in [[TECH_STACK#4. Unresolved Technical Decisions|TECH_STACK §4]].
