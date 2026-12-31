---
type: verification
project: ChessLens
domain: Engine & Game Review
status: verified
updated: 2027-01-01
base_commit: 5d6adcf
branch: agy/game-review-completion-audit
---

# Independent Audit of Codex Commit `5d6adcf` (`codex/game-review-completion`)

> [!tip] Verdict — PASS WITH FIXES APPLIED
> Codex commit **`5d6adcf`** fixed the root `bestmove (none)` hang cleanly across checkmate/stalemate positions and added atomic review/puzzle persistence. This independent audit uncovered and fixed **5 additional robustness/portability defects** across the WASM adapter, Native adapter, FastAPI Stockfish service, IndexedDB cancellation path, and adaptive progress transition. Real Chrome verification on the exact original affected game (`Hrithik219_vs_Zer1x_04_2026.12.27.pgn`, 126 plies ending in `63... Qeg2# 0-1`) completed cleanly in **`60.6 s`** with zero console errors.

Related: [[UNIFIED_GAME_REVIEW]] | [[PHASE6C_VERIFICATION_REPORT]] | [[CHESS_ENGINE]] | [[ANALYSIS_ALGORITHMS]] | [[PHASE8D_VERIFICATION]]

---

## 1. Defects Found & Fixed in `agy/game-review-completion-audit`

| Area | Defect Found | Fix Applied | Regression Test |
|---|---|---|---|
| `StockfishWasmAdapter.ts` | Lower-depth `info` lines could overwrite a deeper PV; playable `bestmove` accepted empty `lines` (faking `depth: options.depth`); syntactically valid but illegal `bestmove` fell back to raw UCI; `init()` ignored `AbortSignal`. | Guarded `pvMap` by `pvDepth >= prevLine.depth`; validated legality via `uciListToSan(fen, [parsedBest])[0]`; rejected empty `lines` on playable moves; forwarded `signal` into `init(signal)`. | `StockfishWasmAdapter.test.ts` (12 tests) |
| `NativeStockfishAdapter.ts` | Final SSE frame without trailing `\r?\n\r?\n` was dropped; malformed JSON threw raw `SyntaxError`; review path lacked rule-based `bestmove (none)` / `0000` / legality / non-empty-PV validation; live `stream` path had no 300s timeout. | Flushed trailing `buffer` on stream EOF; wrapped `JSON.parse` errors; applied checkmate/stalemate/playable/legality validation in review mode; applied 300s timeout to non-bot SSE searches. | `NativeStockfishAdapter.test.ts` (3 tests) |
| `apps/api/app/services/engine/stockfish_service.py` | `best.move is None` on a playable position emitted an empty `bestMoveUci: ""` result; dummy `info depth 0` lines prevented terminal mate/stalemate score override when `not any(board.legal_moves)`. | Rejected `best.move is None` with HTTP `503` whenever legal moves remain; always emitted exact rule-derived terminal mate/stalemate score and `depth: 0` when no legal moves exist. | `test_native_stockfish_service.py` (35/35 API pytest) |
| `apps/web/src/database/analysisRepository.ts` | `Promise.race([write, blocked])` left `write` rejection unhandled if cancelled/timed out while queued; `AbortSignal.any` / `AbortSignal.timeout` threw `TypeError` in environments lacking them (discovered in jsdom/Vitest). | Replaced `AbortSignal.any`/`timeout` with a portable `AbortController` + `setTimeout` (cleared in `finally`) and attached `void write.catch(() => {})` before `Promise.race`. | `analysisPersistence.test.ts` (3 tests) |
| `apps/web/src/features/game-review/store/useGameReviewStore.ts` | Adaptive reviews with `0` Pass-2 targets jumped straight from `40%` to `100%`. | Set `progress: 99` when entering `Classifying moves`; `100%` still occurs strictly after `saveCompletedReview` succeeds. | `unifiedReviewFlow.test.ts` (9 tests) |

---

## 2. Audit Checklist Results

1. **`bestmove (none)` & `0000` handling:** Verified on checkmate (White & Black winning), stalemate, `bestmove (none)`, and `bestmove 0000`. Real Stockfish 19 probes on `63... Qeg2#` (`8/5k1p/2p5/7P/6q1/8/6q1/7K w - - 5 64`) at **`d=18` and `d=22`**:
   - `WASM Lite`: `bestmove (none)` (`info depth 0 score mate 0`) at `d=18` and `d=22`.
   - `WASM Full`: `bestmove (none)` (`info depth 0 score mate 0`) at `d=18` and `d=22`.
   - `Native SF19`: `{'bestMoveUci': '', 'depth': 0, 'lines': [{'score': {'type': 'mate', 'value': -1, 'isCheckmate': True}}]}` at `d=18` and `d=22`.
2. **Claimable draws & insufficient material:** Verified `50-move rule` (`halfmove = 100`) and `K+B vs K` reject `bestmove (none)` / `0000` because legal moves remain.
3. **Playable unexpected no-move responses:** Rejected cleanly in `StockfishWasmAdapter`, `NativeStockfishAdapter`, and `stockfish_service.py` with recoverable errors; worker is terminated and subsequent retry initializes a fresh worker.
4. **Lifecycle, cancellation, fallback & timeouts:** Verified 300s search timeouts, `AbortSignal` propagation during `init()` and `analyzePosition()`, stale-callback rejection via `reviewEpoch`, Native-to-WASM full restart without mixing results, and unconfirmed native release error surfacing.
5. **Atomic review & puzzle persistence:** Verified `saveCompletedReview` uses a single `rw` transaction across `db.analyses` and `db.puzzles`, cancels cleanly without unhandled rejections, and `savePuzzlesForGame` never deletes existing or manually created puzzles (`bulkAdd` of missing `ply` keys only).
6. **Progress reporting:** Verified `Analyzing positions (X of Y)` → `Classifying moves` (`99%`) → `Releasing engines` → `Saving review` → `100%` only after successful persistence.

---

## 3. Real Chrome Test on Original Affected Game (`http://127.0.0.1:4179/`)

Isolated origin/database; user's original database and worktrees untouched.

- **PGN:** `C:\Users\Abhinav\Downloads\Hrithik219_vs_Zer1x_04_2026.12.27.pgn` (`Hrithik219 367` vs `Zer1x_04 278`, `126` plies, ending `63... Qeg2# 0-1`).
- **`Standard (d=18)` + `Eco` power mode (`WASM Lite MT`, `Fixed`, `MultiPV 2`):**
  - Completed `127 of 127` positions in **`~60.6 s`** (`57.2 s` active evaluation).
  - Stages observed: `Analyzing positions (0→127, 99%)` → `Releasing engines (99%)` → `Saving review (99%)` → Summary.
  - Accuracies: White **`51.8%`**, Black **`59.1%`** (avg `55.5%`).
  - Classification counts (W/B): Brilliant `0/0`, Great `2/1`, Best `19/14`, Excellent `7/16`, Good `7/7`, Book `0/0`, Inaccuracy `13/18`, Mistake `3/3`, Blunder `4/4`, Forced `8/0`.
  - Final move `63... Qeg2#`: `evalAfter: { type: 'mate', value: -1, isCheckmate: true }`, `accuracy: 100`, `winProbLoss: 0`, `centipawnLoss: 0`.
  - Evaluation Graph rendered cleanly (`svg 393×112`), `"Estimated rating unavailable"` appeared **`1×`**, `/EPR/` matches **`0`**, **`29` puzzles** saved (`9 Easy`, `4 Medium`, `16 Hard`), **`0` console errors**.
- **Reload & Restore:** Re-selecting `Eco` restored the saved `Standard (d=18)` review immediately without re-running Stockfish, matching all accuracies and counts.
- **`Deep (d=22)` + `Eco` cancellation:** Progressed cleanly (`8 of 127`, `6%`), cancelled cleanly back to Setup, leaving the saved `Standard (d=18)` review (`126` plies, `51.8%`/`59.1%`) and `29` puzzles intact with **`0` console errors**.

---

## 4. Automated Verification Results

| Check | Result |
|---|---|
| `pnpm typecheck` | **Passed** (0 errors across all 6 workspace projects) |
| `pnpm test:packages` | **38 passed** (`engine-core: 8`, `chess-core: 6`, `analysis-core: 24`) |
| `pnpm test:web` | **114 passed** (37 test files) |
| `apps/api` pytest (with `STOCKFISH_SMOKE_BINARY`) | **35 passed** (`12.86 s`, 2 dependency deprecation warnings) |
| `pnpm build:web` | **Passed** (`4.22 s`) |
| `graphify update .` | Rebuilt cleanly (`3550` nodes, `8062` edges, `219` communities) |

---

## 5. Remaining Non-Blocking Limitations / Follow-Ups

1. **`useSettingsStore` power mode is not persisted across reloads:** Reloading resets `Eco` (`2w × 16MB`) back to `Balanced` (`8w × 32MB`), causing strict provenance matching to show `"A saved review uses a different engine or search configuration."` until `Eco` is re-selected.
2. **Alternate mate-in-1 classification:** `63... Qeg2#` was classified as `"excellent"` (with `accuracy: 100`, `winProbLoss: 0`) because Stockfish returned the alternate mate-in-1 `63... Qgg2#` (`g4g2`). A small classifier check treating delivered checkmate (`#` / `isCheckmate: true`) as `"best"` can be handled separately.
3. **Live Analysis tab at terminal checkmate:** When inspecting ply 126 (`63... Qeg2#`), the Analysis tab's live engine readout displays `"Evaluating position..."` / `depth=0/18` for the `depth: 0` terminal result.
4. **Full `Deep (d=22)` 126-ply completion in Chrome:** Verified `d=22` terminal position directly on real `WASM Lite`, `WASM Full`, and `Native SF19`, plus `d=22` progress & clean cancellation (`8/127`) in Chrome; full 127-position `d=22` browser completion was not waited out due to runtime budget.
5. **Minor DevTools accessibility advisory:** One form-field `id`/`name` warning remains (unrelated to review completion).
