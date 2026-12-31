---
type: verification
project: ChessLens
domain: Analysis & Calibration
status: verified
phase: 8D
updated: 2027-01-01
base_commit: 4ad4874
branch: agy/phase8d-verification
---

# ChessLens Phase 8D — Final Independent Verification Report

> [!tip] Verdict — READY FOR INTEGRATION
> Commit **`4ad4874`** (`Verify Phase 8B.2 and withhold unvalidated ratings in Phase 8C game reviews`) passes all independent Phase 8D verification checks, including real Chrome testing of fresh and restored Game Reviews. Zero production defects were found, zero production source edits were needed, and all calibration datasets, reports, and shipped defaults are preserved intact.

Related: [[EPR_FINAL_VERIFICATION]] | [[EPR_EXPANDED_CALIBRATION]] | [[EPR_DEVELOPMENT_AUDIT]] | [[ANALYSIS_ALGORITHMS]] | [[PHASE6_INTEGRATION]]

---

## 1. Verification Checklist & Results

| # | Check | Status | Evidence |
|---|---|---|---|
| 1 | Fresh & cached Game Reviews no longer display unvalidated numerical EPR | **PASS** | `AccuracySummaryCards.tsx` renders **Estimated rating unavailable** / *“One game gives too little evidence to estimate a player’s rating reliably.”* once when both accuracies are ready. Verified in Vitest, built chunk `GameReview-Lwh0iWV_.js`, and real Chrome (fresh + restored). |
| 2 | All user-facing EPR references (summaries, history, stats, exports, coach context) & known player ratings intact | **PASS** | Exact word-boundary scan across `apps/` and `packages/` found zero remaining UI/history/stats/export/coach numerical EPR strings. `db.ts` keeps optional legacy `whiteEPR?` / `blackEPR?` fields for backward compatibility only. `computeEstimatedPerformanceRating` stays isolated in `packages/analysis-core` for research reproducibility. Known player ratings (`1500`, `1520`) remain intact on Game Review, Dashboard Recent Games, and Game Library. |
| 3 | Accuracy, move classifications, evaluation graphs & analysis modes unaffected | **PASS** | `computeReviewSummaryStats` retains identical accuracy calculation; all 10 move classifications, Evaluation Graph, Fixed/Adaptive modes, and Quick/Standard/Deep/Maximum presets passed automated tests and real Chrome check. |
| 4 | Existing cached review compatibility without reanalysis or cache deletion | **PASS** | `unifiedEngineRegressionPrep.test.ts` confirms legacy records with `whiteEPR`/`blackEPR` restore plies, accuracies, and provenance without copying legacy EPR into presentation state and without cache-version bump or migration. Real Chrome reload + **Restore saved review** restored immediately with no Stockfish rerun. |
| 5 | UCI parser regressions & research cache invalidation | **PASS** | Audited `tests/benchmarks/epr/epr_uci.mjs` and `test_epr_uci.mjs`: `parseUciInfoLine(line, side)` normalizes both sides once, `parseBestMoveLine` handles string output, playable positions fail on missing `bestmove`, terminal checkmate/stalemate scores are correct, `extractionKey` namespaces with `'phase8b2-white-score-bestmove-v1'`, and `positionKey` / `gameKey` isolate search settings, history, split, and metadata. **3/3 passed**. |
| 6 | Real Chrome verification, targeted tests, typechecks, production build & Graphify | **PASS** | Full results in §2 and §3 below. |
| 7 | Calibration datasets, research artifacts, reports & production defaults preserved | **PASS** | `audit_phase8b2.py` reproduced all saved Phase 8B.2 artifacts. Shipped defaults verified intact: `preset: 'standard'`, `engineVariant: 'lite'`, `analysisMode: 'fixed'`, `DEFAULT_MODEL: 'qwen3:8b'`, `DEFAULT_BOARD_THEME: 'obsidian-slate'`. No new datasets fetched, no calibration rerun, no `2026-12-01+` frozen test access, no Phase 7 started. |

---

## 2. Real Chrome Verification (`http://127.0.0.1:4178/`)

Served the production build (`pnpm --filter @chesslens/web preview --host 127.0.0.1 --port 4178 --strictPort`) and imported the 16-ply rated PGN `Alice (1500)` vs `Bob (1520)`, `1-0`.

| Flow | Engine / Header | White / Black Accuracy | Classification Counts (W/B) | Known Ratings | Unavailable Notice | `/EPR/` Matches | Console Errors |
|---|---|---|---|---|---:|---:|---:|
| Fresh review (`Quick d=12`) | `Stockfish 19 WASM Lite (MT) · Fixed d=12 · MultiPV 2` | `98.8%` / `98.9%` | Great `1/0`, Best `4/5`, Excellent `0/1`, Book `3/2` | `1500` / `1520` | `1` exact match | `0` | `0` |
| Reload + Restore (`Quick d=12`) | `Restored · Stockfish 19 WASM Lite (MT) · Fixed d=12 · MultiPV 2` | `98.8%` / `98.9%` | Identical | `1500` / `1520` | `1` exact match | `0` | `0` |

- Evaluation Graph rendered cleanly in both fresh and restored views.
- After reload at the default `Standard d=18` preset, Game Review showed the expected mismatch notice (`"A saved review uses a different engine or search configuration."`), and switching back to `Quick d=12` + **Restore saved review** restored immediately with no Stockfish rerun.
- Two minor DevTools accessibility advisories (`form field missing id/name`) were noted; non-blocking and unrelated to Phase 8D.

---

## 3. Automated Checks Executed

| Command | Result |
|---|---|
| `pnpm typecheck` | **Passed** (0 errors across all 6 workspace projects) |
| `pnpm test:packages` | **38 passed** (`engine-core: 8`, `chess-core: 6`, `analysis-core: 24`) |
| `pnpm test:web` | **90 passed** (35 test files) |
| `pnpm build:web` | **Passed** (`4.38 s`; `GameReview-Lwh0iWV_.js` contains unavailable notice and zero `Exp. EPR` / `whiteEPR` / `blackEPR`) |
| `node --test tests/benchmarks/epr/test_epr_uci.mjs` | **3 passed, 0 failed** (`958 ms`) |
| `python -B tests/benchmarks/epr/audit_phase8b2.py` | **Passed** (full study, independent Ridge, drift, and gate flags matched) |
| `python -B -m pytest -v -p no:cacheprovider tests/benchmarks/epr/test_phase8b2.py tests/benchmarks/epr/test_epr_pipeline.py` | **13 passed, 0 failed** (`2.62 s`, 1 `chess/engine.py` deprecation warning) |
| `graphify update .` | Rebuilt cleanly (`3520` nodes, `7978` edges, `207` communities) |

---

## 4. Scope & Integration Readiness

- **Issues found:** None.
- **Production changes in this branch:** None (documentation + Graphify refresh only).
- **Integration readiness:** **`4ad4874` is ready to integrate** as the Phase 8C/8D baseline. Keep `2026-12-01+` sealed and keep the 8,000-game sweep on hold.
