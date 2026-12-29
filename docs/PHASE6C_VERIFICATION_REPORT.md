---
type: verification-report
project: ChessLens
domain: Engine Integration
status: verified
updated: 2026-12-30
---

# Phase 6C Independent Integration Verification Report

- **Target Commit Verified:** `e8a7f51` (`codex/phase6c-unified-review`)
- **Verification Branch:** `agy/phase6c-verification`
- **Regression Fixtures Integrated From:** `f93a248` (`agy/phase5-analysis-accuracy`)

## 1. Confirmed Findings & Fixes

### Claimable Draws vs Automatic Terminal Draws
- **Issue 1 (`packages/chess-core/src/index.ts`):** `inspectPositionForHint` previously gated moves with `chess.isDraw()`, which in `chess.js` returns `true` for claimable draws such as `halfmove >= 100` (50-move rule) as well as automatic draws (`stalemate`, `insufficient material`). A playable `halfmove = 100` position with a legal winning move (`Ra8+`) therefore returned `move: null`, causing Hint Mode (`generateDeterministicHint`) to falsely label it a terminal draw.
- **Issue 2 (`apps/web/src/features/game-review/utils/reviewEngine.ts` & `useGameReviewStore.ts`):** `gameHistory` and `resolveFallbackEvalAfter` previously relied on `board.isDraw()`, treating claimable 50-move (`100 <= halfmove < 150`) and ongoing 3-fold repetition positions identically to automatic draws even when the game continued.
- **Fix:** Added `getHalfmoveClock`, `isAutomaticTerminalDraw`, and `isClaimableDraw` to `@chesslens/chess-core`. Updated `inspectPositionForHint` and `resolveFallbackEvalAfter` to treat only stalemate, insufficient material, 75-move (`halfmove >= 150`), and 5-fold repetition as automatic draws, and updated `gameHistory` to mark a claimable draw as `isDrawAfter` only when it occurs on the final ply of a `1/2-1/2` game.

### Regression Fixture & Smoke Script Findings
- **Fixture Illegal-FEN Correction (`tests/fixtures/unified-engine-regression-cases.json`):** Updated `fenHalfmove2` / `fenHalfmove100` rook placement from `e2` (`4R3`, giving check to `Ke8` with White to move) to `a2` (`R7`), and updated `checkmateWhiteWins` from adjacent kings (`6Qk/6K1`) to `7k/6Q1/5K2/8/8/8/8/8 b - - 0 1` so both Stockfish WASM and `python-chess` validation accept every fixture. Added `fenHalfmove150` and `fivefoldRepetitionPgn`.
- **Smoke Cancellation Selector Note (`tests/benchmarks/smoke-unified-review.mjs`):** Codex's smoke script queried `/stop/i` on `button.innerText` (`smoke-unified-review.mjs:217`), whereas `apps/web/src/pages/GameReview/index.tsx` renders `<span>Cancel</span>` alongside an SVG `<StopIcon>`, causing the smoke script's `native-cancel` check to time out (`assert(cancelled)` at line 226). Real cancellation in the browser works cleanly and is verified in `tests/benchmarks/verify-phase6c-browser.mjs`.

## 2. Correctness Verification Summary

| Verification Criterion | Verification Mechanism | Status |
|---|---|---|
| Native, WASM Lite & WASM Full cache isolation | `positionCacheRepository.ts` + `unifiedEngineRegressionPrep.test.ts` | Verified |
| Engine build & exact NNUE SHA-256 identity | `engineAdapterFactory.ts` (`wasmIdentity`), `review_pool.py` + tests | Verified |
| Search depth & MultiPV cache compatibility | `getCachedPositionEval` + `unifiedEngineRegressionPrep.test.ts` | Verified |
| Halfmove clock & repetition-history isolation | 5-field FEN + `EnginePositionHistory` + `reviewCacheIdentity.test.ts` + `unifiedEngineRegressionPrep.test.ts` | Verified |
| Actual UCI `position ... moves ...` transmission | `StockfishWasmAdapter` (`buildPositionFenCommand`), `NativeStockfishAdapter`, `test_native_review_pool.py` | Verified |
| Claimable draws vs automatic terminal draws | `@chesslens/chess-core`, `reviewEngine.ts`, `useGameReviewStore.ts`, `NativeStockfishService` probe | Verified (Fixed) |
| Fixed vs adaptive review restoration & version gate | `hydrateFromCache` provenance match + `analysisCacheVersion.test.ts` + Chrome | Verified |
| White/Black evaluation perspective & symmetry | `normalizeScoreToWhite` + `analyzePly` + `test_native_stockfish_service.py` | Verified |
| Mate, stalemate & insufficient material handling | `StockfishWasmAdapter.test.ts` + `resolveFallbackEvalAfter` + Chrome `Rd8#` / `e8=Q#` | Verified |
| Cancellation during both Pass 1 and Pass 2 | `unifiedReviewFlow.test.ts` + `unifiedEngineRegressionPrep.test.ts` + Chrome `opera-cancel-midrun` | Verified |
| Native worker crash recovery & native-to-WASM restart | `test_native_review_pool.py` (`transport.kill()`) + `unifiedEngineRegressionPrep.test.ts` + Chrome | Verified |
| Shared resource-budget enforcement | `engineResourceCoordinator` preemption + `NATIVE_REVIEW_MAX_WORKERS=2` / `reserve_mb=1024` | Verified |

## 3. Real-Browser Verification (Chrome CDP)

Executed via `tests/benchmarks/verify-phase6c-browser.mjs` against dedicated localhost FastAPI (`127.0.0.1:8009`, `stockfish-windows-x86-64-universal.exe`, capped at `NATIVE_REVIEW_MAX_WORKERS=2`, `NATIVE_REVIEW_RESERVE_MB=1024`, `ENGINE_MAX_THREADS=2`, `ENGINE_MAX_HASH_MB=64`) and Vite dev server (`127.0.0.1:5196`) under conservative `Eco` worker settings (~4.1 GiB free host RAM at run start):

1. **`native-fixed`:** Passed (`2` native workers, `13` classified plies on `endgame_promotion_checkmate`).
2. **`native-restore`:** Passed (`0` native search calls; explicit restore from setup after reload).
3. **`opera-cancel-midrun`:** Passed (33-ply `morphy-opera-1858.pgn` cancelled mid-search via UI `Cancel` button, returned cleanly to setup, `0` partial records saved).
4. **`opera-recover-after-cancel`:** Passed (`33` plies completed after prior cancellation under Native Adaptive Two-Pass, verified `passUsed === 2` escalation and final `Rd8#` checkmate).
5. **`native-to-wasm-fallback`:** Passed (mid-review native transport failure cleanly restarted the entire review on `wasm-mt` with notice `"Native review failed. Restarted the entire review with WASM."`).
6. **`wasm-full-switching`:** Passed (`SF 19 Full` completed with `nn-1a298aa575a0.nnue@sha256:...` provenance; reloading with `SF 19 Lite` selected rejected incompatible restore and kept setup open with mismatch notice).

## 4. Verification Command Results

- `pnpm typecheck`: **Passed** (exit `0` across all 7 workspace projects).
- `pnpm test:packages`: **Passed** (`engine-core`: 8/8, `chess-core`: 5/5, `analysis-core`: 24/24; 37 total tests).
- `pnpm test:web`: **Passed** (34 files, **77 passed**, `0` failures).
- `uv run pytest` (with `STOCKFISH_SMOKE_BINARY` set): **Passed** (**29 passed**, `0` skipped).
- `pnpm build:web`: **Passed** (`tsc -b && vite build` in `4.14s`).

## 5. Known Limitations

- **Single-FEN History Context:** `chess.js` evaluates threefold repetition only across moves replayed within a game history (`gameHistory`). Calling `inspectPositionForHint` on a standalone FEN string without move history cannot detect threefold/fivefold repetition and checks only halfmove clock (`>= 100` vs `>= 150`), stalemate, and insufficient material.
- **Root-Position Repetition in Engine Search:** By UCI convention, both native Stockfish 19 and WASM Stockfish return a normal `cp` search evaluation (e.g., `+28 cp` on ply 8 of a 3-fold opening cycle) rather than forcing `cp 0` or `bestmove (none)` at root unless a drawing line repeats deeper in search; draw termination in review therefore depends on `gameHistory` / PGN result semantics.
- **Desktop Native Budget Assumptions:** Real-browser checks used conservative `Eco` (`2` workers, `64 MB` hash ceiling) with ~4.1 GiB free RAM; higher worker counts (`Balanced` / `Performance`) remain memory-constrained on 16 GiB hosts when heavy desktop workloads run concurrently.
