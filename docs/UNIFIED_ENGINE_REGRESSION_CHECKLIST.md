---
type: verification-checklist
project: ChessLens
domain: Engine Integration
status: phase6c-verification
updated: 2026-12-30
---

# Unified Engine Integration — Phase 6C Verification Checklist

This checklist pairs the independent regression fixtures (`tests/fixtures/unified-engine-regression-cases.json`, `apps/web/tests/unifiedEngineRegressionPrep.test.ts`) with Codex's integrated Phase 6C implementation (`e8a7f51`).

- [x] **Cache Key & Identity Isolation:** `positionCacheKey` + `PositionCacheContext` isolate `native`, `lite`, `full`, exact SHA-256 `build`/`network` identities, `halfmove` clock (`fen.split(/\s+/).slice(0, 5)`), `EnginePositionHistory`, depth, and MultiPV.
- [x] **UCI Position History Transmission:** Both `StockfishWasmAdapter` (`buildPositionFenCommand`) and `NativeStockfishAdapter` (`initial_fen` + `moves`) transmit full move histories from `initialFen`.
- [x] **Claimable vs Automatic Terminal Draws:** `@chesslens/chess-core` (`isAutomaticTerminalDraw`, `isClaimableDraw`), `gameHistory`, `resolveFallbackEvalAfter`, and `inspectPositionForHint` distinguish claimable 50-move / 3-fold positions from automatic stalemate, insufficient material, 75-move, and 5-fold draws.
- [x] **Cancellation & Native-to-WASM Restart:** Adaptive Pass 1 and Pass 2 abort cleanly without saving partial records; mid-review native failures discard prior evaluations and restart cleanly on WASM.
- [x] **Shared Resource Coordination:** `engineResourceCoordinator` preempts lower-priority live/bot tasks when review holds the shared lease, and API limits enforce memory/CPU ceilings.
- [x] **Real Browser Verification:** Execute real Chrome verification across review restoration, cancellation, native failure + WASM fallback, switching engines/modes, and a longer PGN (`tests/benchmarks/verify-phase6c-browser.mjs`).
- [x] **Full Verification Gate:** Run `pnpm typecheck`, `pnpm test:packages`, `pnpm test:web`, `uv run pytest`, `pnpm build:web`, and `graphify update .`.
