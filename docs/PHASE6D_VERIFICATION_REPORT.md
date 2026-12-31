---
type: verification-report
project: ChessLens
domain: Engine Integration
status: verified
updated: 2026-12-31
---

# Phase 6D Independent Integration Verification Report

- **Verified Commits:** `ef6bddc` (implementation) and `23f7259` (`codex/phase6d-native-play-bot`)
- **Verification Branch:** `agy/phase6d-verification` (`.worktrees/phase6d-verification`)

## 1. Confirmed Bug Found & Fixed

### Cross-Session Native Release Race on Immediate Rematch (`apps/web/src/features/play-bot/botSession.ts`)
- **Issue:** `createBotSession()` previously stored the in-flight `DELETE /api/v1/engine/bot/{uuid}` cleanup promise in a per-session `releasing` variable. Calling `stopMatch()` -> `startMatch()` (for example clicking **Rematch** immediately after **Resign**, checkmate, or timeout) discarded the prior session reference before `DELETE` completed on FastAPI. When the replacement session immediately sent `POST /api/v1/engine/bot/{new_uuid}`, `NativeReviewPool.start()` could reject it with `409 Conflict` (`"Another local analysis or Ollama request is active."`), triggering an unintended fallback to `WASM Lite`.
- **Fix:** Tracked `pendingNativeRelease` at module scope in [botSession.ts](../apps/web/src/features/play-bot/botSession.ts), chaining `native.close()` from `cancelSearch()` and awaiting `releasing ?? pendingNativeRelease` prior to `openNativeBot()` on the subsequent search. Added a targeted regression test in [usePlayBotStore.test.ts](../apps/web/src/features/play-bot/tests/usePlayBotStore.test.ts) confirming immediate `resign -> startMatch` awaits lease release, stays on `'native'`, preserves Elo-limited handicapped `bestMoveUci`, and deducts undone clock increments cleanly on `takeback`.

## 2. Correctness Audit Summary

| Area | Verification Scope & Evidence | Status |
|---|---|---|
| Native / WASM Parity & Defaults | `backend` defaults to `'wasm'` (`WASM Lite`), AI Coach default remains `qwen3:8b`; `getBotConfigForElo` uses Skill 0 (`MultiPV` 10/6/5) for `< 1320`, native `UCI_LimitStrength` + `UCI_Elo` + Skill 20 (`MultiPV` 3) for `1320..3189`, and unrestricted Skill 20 (`d=18`, `MultiPV` 3) for `>= 3190`. | Verified |
| Elo-Limited `bestmove` & Perspectives | `selectBotCandidateMove` returns handicapped `bestMoveUci` whenever `bestMoveUci !== pv1Uci`; `engineScoreToMoverCp` and `isMoverForcedMate` normalize White-perspective engine scores to side-to-move; `test_dedicated_bot_strength_history_and_isolation` confirms White/Black sign and WDL symmetry plus UCI history (`position startpos moves ...`). | Verified |
| Clock Accounting & Pacing | `tickClock()` advances `clockMark = performance.now()` monotonically on UI intervals, search completion, player moves, takebacks, and resignation; residual delay computes `targetDelayMs - (delayStart - thinkStartMs)` (covering init, API overhead, and search without double counting), bounded by `remainingMs - executionReserveMs`. | Verified |
| Lifecycle, Cancellation & Fallback | Verified timeout expiry without UI ticks, cancellation on `takeback`, `resign`, `Quit`, rematch, navigation (`pagehide`/unmount), terminal checkmate (no extra engine search), stale late-result / late-save rejection, and one-shot native-to-WASM fallback. | Verified |
| Process Isolation & Completion Future | Verified exclusive `purpose="bot"` lease (`1` worker, `1` thread, `32 MiB` hash) retires its UCI subprocess before any subsequent review/bot/live worker starts; verified `NativeStockfishService.events()` drains `analysis.wait()` in `anyio.CancelScope(shield=True)` even when `shutdown(retire=True)` clears `self._engine` first, with a new `NativeReviewPool` pool-release regression test in [test_native_bot.py](../apps/api/tests/test_native_bot.py) producing zero unretrieved loop exceptions. | Verified |

## 3. Saved Benchmark & Checksum Audit (`tests/benchmarks/phase6d/results/`)

- **Archive Integrity (`SHA256SUMS`):** All 5 archived SHA-256 digests (`bot_calibration-20261231T054424Z-824fcd.jsonl.gz`, `bot_calibration-20261231T060803Z-ae9d22.jsonl.gz`, `games.jsonl.gz`, `phase6d-1798697251531.jsonl.gz`, `summary.json`) matched 100%.
- **Independent Replay (`summarize.py` & custom Python check):** Recomputing [summary.json](../tests/benchmarks/phase6d/results/summary.json) from `games.jsonl.gz` via `summarize.py` produced identical pair counts, outcomes, latencies, and clock error bounds:
  - **Rows:** `97` raw rows (`caseId: 1` empty zero-ply row excluded -> `96` valid games = `48` pairs: `40` `bullet_1_0` Instant + `8` `bullet_2_1` Human/Fast).
  - **Counts & Legality:** Native `48` games / `3,190` plies / `1,594` bot moves; WASM `48` games / `3,034` plies / `1,516` bot moves; all `6,224` plies replayed legally by `python-chess`.
  - **Elo-Limited Handicapped Moves & Pacing:** Within `1320 <= elo < 3190`, `407` native and `335` WASM `bestMoveUci` values differed from `pvUci[0]` and were preserved verbatim; across `52` short-pacing (`human`/`fast`) turns per backend, `34` native and `30` WASM turns injected delays `> 1 ms`.
  - **Capped Games & Limitations:** At Elo `2400`, `5/8` games per backend reached the 120-ply cap (`6/8` pairs unfinished); all `8` `bullet_2_1` pacing games hit the 12-ply cap by design. Max clock discrepancy was `0.135 ms` (native) and `0.120 ms` (WASM) with `0` timeouts. The original `824fcd` trace recorded WASM bot dispatches as `source: 'wasm'` and opponent as `'wasm-st'`, whereas the updated `paired.mjs` (`23f7259`, trace `phase6d-1798697251531.jsonl.gz`) emits `'wasm-mt'` vs `'WASM ST reference'` (`'wasm-st'`). Results do not establish calibrated human Elo or strength advantage between backends.

## 4. Real-Chrome AGY Verification (`tests/benchmarks/phase6d/verify-agy.mjs`)

Executed in real Chromium CDP against isolated localhost FastAPI (`127.0.0.1:8028`, `stockfish-windows-x86-64-universal.exe`, `NATIVE_REVIEW_RESERVE_MB=1024`) and Vite (`127.0.0.1:5198`) with `CHESSLENS_BENCHMARK_AGENT=AGY`. All 9 checks passed (zero Stockfish processes remained after server shutdown):

1. `native-history-and-elo`: Passed (single native PID `22052` reused across turns, UCI history preserved, `uci_elo: 1400`, `limit_strength: true`).
2. `rapid-resign-rematch`: Passed (immediate click from `Resign` -> `Rematch` awaited prior lease release and stayed on `'native'` with fresh PID `55724`, zero fallback).
3. `takeback-delay`: Passed (cancelled native search/delay under `human` pacing and released lease cleanly).
4. `navigation-release`: Passed (navigating away aborted in-flight turn and released lease).
5. `native-flag`: Passed (`live` analysis stayed `idle` under resource coordinator preemption; `bullet_1_0` expired cleanly at `0 ms` / `0` plies).
6. `native-failure-wasm-fallback`: Passed (mid-search native failure fell back once to WASM Lite with status notice `"Native Stockfish unavailable. Playing with WASM Lite."`).
7. `live-uci-isolation`: Passed (subsequent `/engine/status` acquired fresh PID `60332` cleanly separated from prior bot processes).
8. `default-wasm`: Passed (Play Bot defaults to `'wasm'` / WASM Lite with `0` native calls).
9. `wasm-flag`: Passed (`bullet_1_0` expired cleanly at `0 ms` / `0` plies under WASM).

*(Host memory note: With ~1,700–1,880 MiB free host RAM on this 16 GiB desktop while WASM/IDE tools were open, an initial run under the default `2048 MiB` reserve correctly triggered the native admission guard and fell back to WASM Lite; re-running with `NATIVE_REVIEW_RESERVE_MB=1024` verified the full native path.)*

## 5. Final Verification Suite Results

- `pnpm typecheck`: **Passed** (exit `0` across all 6 workspace packages).
- `pnpm test:packages`: **Passed** (`engine-core` 8/8, `chess-core` 6/6, `analysis-core` 24/24; **38 passed**).
- `pnpm test:web`: **Passed** (34 test files, **84 passed**, `0` failures).
- `pnpm build:web`: **Passed** (`tsc -b && vite build` in 4.28s, 2107 modules).
- `uv run pytest` (with `STOCKFISH_SMOKE_BINARY` set): **Passed** (**34 passed**, `0` skipped; 2 existing Starlette/asyncio deprecation warnings).
- `graphify update .`: Updated knowledge graph cleanly after code edits.

## 6. Integration Readiness

- **Status:** Ready to integrate (`23f7259` + `botSession.ts` cross-session release fix and regression tests on `agy/phase6d-verification`), while retaining **WASM Lite** as default, existing pacing/Elo presets, and `qwen3:8b` AI Coach defaults.
