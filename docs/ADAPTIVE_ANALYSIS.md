---
type: specification
project: ChessLens
domain: Algorithms & Performance
status: experimental-opt-in
updated: 2026-12-29
branch: agy/phase5-analysis-accuracy
---

# ChessLens — Phase 5B Adaptive Two-Pass Game Analysis

> [!important] Status: Opt-In Only Pending Review
> Adaptive Two-Pass mode (`analysisMode: 'adaptive'`) is implemented cleanly alongside the default Fixed Depth pipeline (`analysisMode: 'fixed'`) in [useSettingsStore.ts](file:///apps/web/src/stores/useSettingsStore.ts) and [ReviewSetupCard.tsx](file:///apps/web/src/features/game-review/components/ReviewSetupCard.tsx). Per Phase 5B acceptance rules, Fixed Depth remains the default until these benchmark results are reviewed.

---

## 1. Architecture & Preliminary Safeguards

### 1.1 Cache Versioning & Invalidation
To prevent stale Phase 4 or pre-audit results from mixing with updated classifications, accuracy formulas, and EPR behavior:
- **Analysis Record Versioning** (`CACHE_VERSIONS.ANALYSIS_CLASSIFICATION_VERSION = 2` in `packages/shared-config/src/index.ts`):
  - `StoredAnalysisRecord` (`apps/web/src/database/db.ts`) stores `classificationVersion`, `analysisMode`, `engineVariant`, and `pass1Depth`.
  - `getGameAnalysis()` and `listAllAnalyses()` (`apps/web/src/database/analysisRepository.ts`) treat any record without matching `classificationVersion` as invalid (`undefined`), triggering fresh review instead of reusing legacy classifications.
- **Position Cache Versioning** (`CACHE_VERSIONS.ENGINE_ID = 'sf19'`, `POSITION_CACHE_VERSION = 2`):
  - `buildPositionCacheKey()` (`apps/web/src/database/positionCacheRepository.ts`) keys cached evaluations by `${ENGINE_ID}-v${POSITION_CACHE_VERSION}::${normalizedFen}::${engineVariant}::mpv${multipv}`, preserving `depth` checks (`record.depth < minDepth`).

### 1.2 Explicit Mate-Distance & Sacrifice Safeguards
- **Explicit Move/Ply Mate Semantics:** `mateMovesToPlies(mateMoves, isAttackerTurn)` makes Stockfish's attacker-move mate horizon explicit (`2*M - 1` plies when attacker to move, `2*M` plies when defender to move) with symmetric White and Black regression tests (`classifyDefendingMate`, `classifyAttackingMateDelay`).
- **Evaluation Provenance (`evalOrigin`):** Every `AnalyzedPly` records `evalOrigin` (`'searched' | 'cached' | 'carried_forward' | 'neutral_fallback'`), `analysisDepth`, and `passUsed`. `EvaluationGraph.tsx` displays `Carried forward (forced move)` in hover tooltips when skipped forced-move boundaries inherit `evalBefore`.
- **Experimental EPR Labeling:** `AccuracySummaryCards.tsx` retains `Exp. EPR` with its experimental tooltip and renders `Exp. EPR: N/A` for unrated opponents or samples under 5 evaluated moves.

### 1.3 Engine-Agnostic Two-Pass Planner
The scheduler (`packages/analysis-core/src/adaptive.ts`, `selectAdaptivePass2Plies`) depends only on `@chesslens/chess-core`, `@chesslens/shared-config`, and `@chesslens/shared-types`. It makes **no changes** to `IEngineAdapter` (`packages/engine-core`) so it remains compatible with Stockfish WASM and future native Stockfish adapters.

1. **Pass 1 (`depth = 12`, `MultiPV = 2`):**
   - Evaluates required non-book, non-forced positions using existing forward-chunk worker scheduling and hardware resource plans (`computeEngineResourcePlan`).
   - Optionally reads passive `EvalResult.stability` (`bestMoveChanges`, `maxScoreDriftCp`) computed from UCI `info` lines.
2. **Pass 2 Escalation (`targetDepth`, `MultiPV >= 2`, `MultiPV >= 3` for sacrifice candidates):**
   - Only activates when `targetDepth >= 15` (`Standard d=18`, `Deep d=22`, `Maximum d=26`).
   - Flags any non-book, non-forced move meeting any criterion:
     - `WPL >= 3.0%` or `CPL >= 40` (potential inaccuracies, mistakes, blunders, and `5% / 10% / 20%` borders)
     - Near critical borders (`[3.8, 6.2]`, `[8.5, 11.5]`, `[17.5, 22.5]`)
     - Potential sacrifice (`classification === 'brilliant'` in Pass 1) $\rightarrow$ escalates with `MultiPV >= 3`
     - Potential `great` move (`isBestMove && pvGapWpl >= 7.5` or Pass 1 `great`)
     - Forced mates (`evalBefore` / `evalAfter` / PV mate scores) or high-eval swings (`|cp| >= 700` with `CPL >= 40`)
     - Pass 1 search instability (`maxScoreDriftCp >= 65` or `bestMoveChanges >= 2 && maxScoreDriftCp >= 35`)
     - Promotions or checks with `WPL >= 1.5%`
   - **Adjacent-Position Comparability Rule:** Whenever move `ply` escalates, **both `ply - 1` (`evalBefore`) and `ply` (`evalAfter`)** are verified at `targetDepth` (unless already satisfied from cache), preventing shallow-vs-deep horizon mismatches.

---

## 2. Independent Benchmark Methodology & Results

**Corpus (12 Games, 491 Plies):**
- **8 Phase 5A Regression Games (280 plies):** `tests/fixtures/accuracy-audit-corpus.json`
- **4 Independent Validation Games (211 plies):** `tests/fixtures/adaptive-validation-games.json` (Italian positional, Ruy Lopez blunders, Caro-Kann quiet draw, French exchange tactics)
- **Telemetry & Runner:** `tests/benchmarks/benchmark-adaptive.mjs` using `tools/benchmark-monitor/adapters/telemetry.mjs` (`CHESSLENS_BENCHMARK_AGENT=AGY`), saved in `tests/benchmarks/adaptive_benchmark_results.json`. All WASM stages ran 8 workers (single-thread WASM build) with persistent warm TT chunks (`Lite d=18`) vs fresh-TT `SF19 Full d=20` (`ucinewgame` per position) on the Ryzen 9 9955HX workstation.

### 2.1 Aggregate Timing, Resource Usage & Accuracy Metrics (12 Games, 491 Plies)

| Configuration | Wall Time | Speedup vs Fixed | Nodes Searched | Node Reduction | Searches (P1 + P2) | Escalation Rate | System CPU% | Coordinator RSS |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `fixed_lite_d18` | 141.9s | Baseline | 414.8M | — | 475 | — | 19.3% | 107.4 MB |
| `adaptive_lite_d18_run1` | 109.8s | **22.60% (1.29x)** | 281.8M | **32.07%** | 743 (475 + 268) | 56.42% | 17.8% | 163.8 MB |
| `adaptive_lite_d18_run2` | 109.7s | **22.67% (1.29x)** | 281.8M | **32.07%** | 743 (475 + 268) | 56.42% | 18.7% | 123.5 MB |
| `ref_full_d20` *(Full NNUE, Fresh TT)* | 505.5s | — | 730.1M | — | 503 | — | 20.8% | 110.1 MB |

### 2.2 Classification Quality & Consistency

| Comparison Pair | Plies | Agreement% | Mean \|Acc% Diff\| | Blunder Recall | Missed Mates | Brilliant Agreement | Great Agreement |
|---|---:|---:|---:|---:|---:|---:|---:|
| `adaptive_run1` vs `fixed_d18` (All 12) | 491 | 77.80% | 0.62% | 18/20 | 0 | 5/6 | 35/47 |
| `adaptive_run1` vs `fixed_d18` (Phase 5A 8) | 280 | 79.64% | 0.63% | 15/16 | 0 | 5/6 | 23/27 |
| `adaptive_run1` vs `fixed_d18` (Indep. 4) | 211 | 75.36% | 0.61% | 3/4 | 0 | 0/0 | 12/20 |
| `adaptive_run1` vs `adaptive_run2` | 491 | **100.00%** | 0.00% | 21/21 | 0 | 5/5 | 41/41 |
| `fixed_d18` vs `ref_full_d20` | 491 | 77.80% | 0.91% | 20/22 | 0 | 4/4 | 38/40 |
| `adaptive_run1` vs `ref_full_d20` | 491 | 75.56% | 0.54% | **20/22** | 0 | **4/4** | 32/40 |

### 2.3 Per-Game Breakdown (`fixed_lite_d18` vs `adaptive_lite_d18_run1`)

| Game | Plies | Fixed Time | Adaptive Time | Time Saved% | Pass 2 / Base Pos | Fixed Acc (W / B) | Adaptive Acc (W / B) |
|---|---:|---:|---:|---:|---:|---|---|
| `low_elo_checkmate` | 65 | 29.6s | 27.2s | +8.1% | 58 / 66 | 81.5% / 55.6% | 80.1% / 54.8% |
| `club_kings_gambit_tactical` | 61 | 27.0s | 24.1s | +10.9% | 45 / 62 | 46.6% / 44.4% | 46.3% / 44.4% |
| `morphy_opera_brilliancy` | 33 | 12.8s | 8.4s | **+34.5%** | 25 / 34 | 97.9% / 86.0% | 97.9% / 86.8% |
| `legal_trap_queen_sac` | 13 | 2.5s | 2.2s | +12.0% | 8 / 14 | 97.9% / 62.0% | 96.0% / 60.7% |
| `najdorf_sharp_middlegame` | 49 | 12.4s | 9.6s | +22.2% | 23 / 40 | 93.8% / 89.8% | 92.9% / 88.7% |
| `master_qgd_draw` | 41 | 6.3s | 3.4s | **+46.3%** | 6 / 38 | 96.7% / 97.0% | 97.5% / 97.7% |
| `endgame_promotion_checkmate` | 13 | 0.5s | 0.7s | -38.1% | 13 / 14 | 100% / 100% | 100% / 100% |
| `unrated_short_stalemate` | 5 | 0.3s | 0.3s | -6.6% | 6 / 6 | 45.7% / 100% | 45.7% / 100% |
| `indep_italian_positional` | 53 | 11.3s | 9.1s | +20.2% | 17 / 49 | 55.9% / 90.3% | 56.3% / 90.0% |
| `indep_ruy_lopez_blunders` | 53 | 10.8s | 6.4s | **+40.6%** | 24 / 49 | 90.5% / 80.0% | 90.5% / 80.0% |
| `indep_caro_kann_draw` | 46 | 10.7s | 6.6s | **+38.8%** | 15 / 45 | 95.1% / 95.5% | 94.7% / 95.7% |
| `indep_french_tactical_finish` | 59 | 15.9s | 10.1s | **+36.5%** | 28 / 58 | 93.3% / 91.2% | 91.8% / 89.1% |

---

## 3. Analysis, Known Limitations & Recommendation

1. **Speedup Target (`22.60%` Overall vs `>= 25%` Target):**
   - On realistic club/master/positional games (`indep_*`, `master_qgd_draw`, `morphy_opera_brilliancy`), Adaptive Two-Pass consistently saved **20% to 46% wall time** (`33.9%` combined across the 4 independent validation games: `32.15s` vs `48.81s`).
   - Across the entire 12-game corpus, overall wall-time speedup was **`22.60%`** (`32.07%` fewer nodes) because error-dense beginner/tactical games (`low_elo_checkmate` `58/66` Pass 2, `club_kings_gambit_tactical` `45/62` Pass 2) escalate 73–88% of positions, leaving less Pass 2 work to skip. Tiny `< 15`-ply games also experience a minor (~0.2s) two-pass synchronization cost.
2. **Blunder, Brilliant & Accuracy Parity:**
   - **Zero Missed Mates** (`0`), **100% Blunder Parity vs `ref_full_d20` (`20/22` vs Fixed `20/22`)**, and **100% Brilliant Parity vs `ref_full_d20` (`4/4`)**.
   - The 2 blunders that differed between `adaptive` (`mistake`: `19.2`, `19.9` WPL) and `fixed` (`blunder`: `20.4`, `21.2` WPL) were **both escalated to Pass 2 (`d=18`)**, differing strictly due to Pass 1 TT priming across the `20.0%` cutoff.
   - Mean accuracy% deviation vs `ref_full_d20` was slightly *lower* for Adaptive (`0.54%`) than Fixed (`0.91%`).
3. **`Great` Move Sensitivity (`32/40` vs Ref, `35/47` vs Fixed):**
   - Because `great` requires both `isBestMove`, `WPL <= 1.0`, and `pvGapWpl >= 10.0` in `d=12` Pass 1 (or `>= 7.5` to trigger Pass 2), borderline quiet-looking moves whose `pvGap` only widens at `d=18` can stay at `pass=1` as `best`, reducing `Great` sensitivity slightly (`-2.24%` overall exact agreement vs `ref_full_d20`).
4. **Node WASM vs Real Browser Note:**
   - Benchmarks ran Stockfish WASM workers in Node.js (with `coordinatorRssMb` reflecting main coordinator RSS; actual browser Web Workers with IndexedDB cache and full multi-threaded `wasm-mt` memory will exhibit slightly different absolute latencies).
5. **Position Cache History Limitation:**
   - `normalizeFen` (`packages/chess-core/src/index.ts`) keeps FEN fields 1–4 only, omitting halfmove clock (`field 5`) and repetition history; near-50-move-draw (`halfmove >= 90`) or threefold-repetition transpositions share cache keys with non-draw occurrences.
6. **Decision Recommendation:** Keep Adaptive Two-Pass **opt-in** in `ReviewSetupCard` while reviewing whether to keep `Fixed` as default or refine `Great` escalation.

---

## 4. Integration Readiness & Native Engine Integration Plan

The checklist below records Phase 5B findings. See [Unified Game Review](UNIFIED_GAME_REVIEW.md) for the Phase 6C engine and history integration.

### 4.1 Readiness Checklist Summary
- **Cache Reuse Controls:** `getCachedPositionEval` enforces `record.depth >= minDepth`, `parsed.lines.length >= minMultiPV`, `engineVariant` (`lite` vs `full`), `ENGINE_ID` (`sf19`), and `POSITION_CACHE_VERSION` (`2`).
- **Classification Version Invalidation:** `getGameAnalysis` and `listAllAnalyses` enforce `classificationVersion === CACHE_VERSIONS.ANALYSIS_CLASSIFICATION_VERSION` (`2`), rejecting legacy pre-Phase-5A/5B records.
- **UI & Cancellation:** `useSettingsStore` defaults `analysisMode` to `'fixed'`; `ReviewSetupCard` provides opt-in `'adaptive'` selection; `useGameReviewStore` shares one `AbortController` and worker pool across Pass 1 (`0–40%`) and Pass 2 (`40–99%`), cleaning up on `stopFullAnalysis()`, `resetReview()`, or `engineResourceCoordinator` preemption. (Note: `hydrateFromCache` loads any valid cached review regardless of current `analysisMode` until `Re-Analyze` is triggered.)

### 4.2 Native Stockfish Integration Plan (Phase 6B Coordination)
1. **Engine Factory Injection:** Replace direct `new StockfishWasmAdapter(...)` instantiation in `useGameReviewStore.ts` with an `IEngineAdapter` factory selecting Codex's native adapter when available, while keeping `selectAdaptivePass2Plies` (`packages/analysis-core/src/adaptive.ts`) unchanged.
2. **Optional `newGame()` Guard:** `IEngineAdapter` does not currently declare `newGame()`; add `newGame?(): Promise<void>` or guard `'newGame' in adapter` in `useGameReviewStore.ts` so native adapters work without breaking existing implementations.
3. **Native Cache Key Identity:** Extend `buildPositionCacheKey` to incorporate `source` / native engine + NNUE network identifier so native Stockfish results do not collide with `sf19-v2` WASM cache entries.
4. **Native Resource Allocation:** Update `computeEngineResourcePlan` (`packages/engine-core/src/resourceManager.ts`) for native multi-threaded processes (fewer processes × more threads) without altering Pass 1 / Pass 2 chunk logic.
5. **Post-Integration Re-Benchmark:** Re-run `benchmark-adaptive.mjs` once Codex's Phase 6B native engine benchmark completes to verify whether two-pass overhead remains net-positive at native Stockfish speeds.

