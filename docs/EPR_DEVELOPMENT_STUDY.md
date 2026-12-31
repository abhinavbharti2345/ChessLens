---
type: benchmark
project: ChessLens
domain: Analysis & Calibration
status: review-pending
phase: 8B.1
updated: 2026-12-31
base_commit: 62cc087
branch: agy/phase8b-development
---

# ChessLens Phase 8B.1 — EPR Development Study & Audit Corrections

> [!important] Scope & Non-Claims
> This document records the **Phase 8B.1** blocking-audit corrections, a bounded **200-game modern Lichess development study**, and a **paired 20-game engine-feature compatibility check** (`Native Full d=12` vs `Native Full d=18` vs `WASM Lite Fixed d=18`).
> - **No production code changed:** `packages/*`, `apps/*`, EPR formulas, and shipped defaults (`WASM Lite`, `Fixed Depth`, `qwen3:8b`) remain untouched.
> - **No frozen test data touched:** The future independent test period (`2026-12-01` onward) was never downloaded, inspected, or loaded.
> - **No 8,000-game sweep launched.**
> - **No calibrated human Elo or single-game performance accuracy is claimed.** All results below are development diagnostics from `140` training games and `60` validation games sampled from day-1 byte-0 archive prefixes.

Related: [[EPR_CALIBRATION]] | [[EPR_METHODOLOGY_AUDIT]] | [[ANALYSIS_ACCURACY_AUDIT]] | [[BENCHMARK_TELEMETRY]] | [[PHASE6_INTEGRATION]]

---

## 1. Blocking Audit Corrections (from [[EPR_METHODOLOGY_AUDIT]])

Every blocking defect identified in commit `62cc087` was fixed inside `tests/benchmarks/epr/` before any real-data study ran:

| Audit Finding | Resolution | Verified By |
|---|---|---|
| Evaluator `fit_rows or rated` fallback & split mixing | Removed `fit_rows` fallback in `evaluate_epr_estimators.py`. Requires explicit nonempty `train` and `val` partitions, refuses `frozen_test` rows, and calls `assert_strict_split_isolation` (zero game overlap, zero player overlap, matching `sourceRatingPool`). | `test_evaluator_blocks_frozen_test_overlap_leakage_and_bad_intervals`, `test_paired_bootstrap_and_model_fit_use_train_only` |
| Split admitting pre-cutoff/undated games into test; move-hash conflating games | `extract_lichess_games.py` uses `lichess:<8-char>` source IDs as primary keys, quarantines conflicting duplicate source IDs, reserves later splits first (`frozen_test` → `val` → `train`), checks all-participant player disjointness and secondary `gameHash` repeat-line overlap, validates calendar dates via `datetime.strptime`, and quarantines missing/invalid dates. | `test_source_id_conflict_quarantine_and_chronological_split_isolation` |
| Weak PGN eligibility (numeric headers alone) | Enforces `Rated` event header, rejects `BOT` titles, `UltraBullet`, `correspondence`, `game.errors`, placeholder `?` names, out-of-range Elo (`100..3600`), pool/time-control mismatches, and truncated movetext missing the declared result token. Strips player names, dates, ratings, and comments into `sanitizedPgn`. | `test_parser_rejects_casual_bot_ultrabullet_invalid_date_and_placeholder` |
| Partial feature blacklist & leakage risk | Replaced blacklist with explicit flat numeric allowlists (`NO_OPPONENT_OWN_ENGINE`, `NO_OPPONENT_COMPLEXITY`, `NO_OPPONENT_CONTEXT`, `NO_OPPONENT_CONTEXT_NO_OUTCOME`, `OPPONENT_OBSERVED`, `OPPONENT_RATING`). Rejects forbidden, unknown, nested, boolean, string, and non-finite fields. | `validate_flat_feature_dict` + `test_evaluator_blocks_frozen_test_overlap_leakage_and_bad_intervals` |
| Single-frame zstd & silent byte truncation | Switched to Python 3.14 stdlib `compression.zstd` multi-frame decompression (`decompress_zst_multiframe` fails on truncated input; `fetch_dev_sample.py` `decompress_complete_prefix` trims strictly at complete `\n\n` PGN boundaries and drops any movetext missing its result token). | `test_multiframe_zstd_and_truncation_failure` |
| Extractor `--mode` mismatch, missing PV2 validity & draw awareness | `extract_epr_features.mjs` rejects `--mode !== 'fixed'`, reads `sanitizedPgn`, tracks `validPv2Rate`, `remainingNonPawnMaterial`, `isEndgameByMaterial` (`<= 20`), `nodePeakRssMiB`, and uses history-aware `isAutomaticTerminalDraw` / `isClaimableDraw`. | Verified on 200 dev games (`validPv2Rate = 1.0000`) & 20-game engine compat runs |
| Malformed interval validation silently truncating `zip` | `compute_metrics` rejects length mismatches, non-finite bounds, `lower > upper`, and non-nested 80%/90% intervals, and computes Winkler interval scores. | `evaluate_epr_estimators.py --self-test` + pytest |
| Resource & RAM safety | All Stockfish runs executed strictly at `1 worker × 1 thread × 32 MiB hash` under low host free RAM (`1,354–1,481 MiB` free of `16,153 MiB` total). | Runtime peak RSS recorded below (`171.5–238.4 MiB` Node RSS) |

### Verification Commands

- `apps\api\.venv\Scripts\pytest.exe tests\benchmarks\epr\test_epr_pipeline.py -v` → **5/5 passed** (`0.57s`)
- `extract_lichess_games.py --self-test` → **passed**
- `evaluate_epr_estimators.py --self-test` → **passed**

---

## 2. Bounded Download Accounting (Strict 16 MiB Ceiling)

> [!warning] Sampling Caveat
> Initial Lichess `/api/games/user` queries hit `HTTP 429 Too Many Requests` (`task-4312`, aborted). Fetching switched to static CDN `Range: bytes=0-2097151` (`206 Partial Content`) prefixes across three modern 2026 months (`2026-08`, `2026-09`, `2026-11`). Each byte-0 prefix covers the **first UTC hour of day 1** (`2026-08-01`, `2026-09-01`, `2026-11-01`). This is suitable for a Phase 8B.1 development study and engine-feature check, **not** a uniform full-month probability sample.

| Component | Bytes | MiB | Notes |
|---|---:|---:|---|
| Conservative prior reserve | `6,355,360` | `6.06` | `63,777 B` discovery + `127 B` `429` probe + `2,097,152 B` two 1 MiB probes + `4,194,304 B` reserve for aborted `task-4312` |
| `2026-08` Range prefix (`0..2097151`) | `2,097,152` | `2.00` | `6,284` parsed, `6,083` eligible (`2` zstd frames, trailing truncated) |
| `2026-09` Range prefix (`0..2097151`) | `2,097,152` | `2.00` | `6,237` parsed, `6,014` eligible (`2` zstd frames, trailing truncated) |
| `2026-11` Range prefix (`0..2097151`) | `2,097,152` | `2.00` | `6,357` parsed, `6,165` eligible (`2` zstd frames, trailing truncated) |
| **Total Accounted** | **`12,646,816`** | **`12.06`** | **Strictly within `16,777,216 B` (`16.00 MiB`) ceiling** |
| `2026-12-01+` (`frozen_test`) | `0` | `0.00` | **Never requested or inspected** |

Manifest: `tests/benchmarks/epr/dev_download.manifest.json`.

---

## 3. Frozen 200-Game Development Dataset & Attrition

Manifest: `tests/benchmarks/epr/dev_games.manifest.json` (`seed=42`).

- `dev_games.jsonl`: `482,428 B`, SHA-256 `e289218606af7b15458a138b694ae1410f5937d6dffd53483ce472d3e9ecd1c9`
- `dev_compat_20.jsonl`: `46,190 B` (5 games per time-control pool, 40 unique players, all 8 rating bands)

### Attrition Pipeline

| Stage | Count | Reason / Details |
|---|---:|---|
| Raw games scanned from 3 shards | `18,878` | `6,284` (`2026-08`) + `6,237` (`2026-09`) + `6,357` (`2026-11`) |
| Excluded during strict parsing | `-616` | `too_few_plies: 312`, `ultrabullet: 105`, `bot_player: 93`, `not_rated_event: 91`, `correspondence: 11`, `truncated_movetext_missing_result: 4` |
| Eligible candidates | `18,262` | `0` exact duplicates, `0` conflicting source IDs, `0` invalid/missing dates |
| Dropped by player-disjoint chronological split | `-833` | `train_player_overlap_with_later_split: 833` (`val` reserved first) |
| Post-split pools | `17,429` | `train`: `11,264` (`17,837` players, `2026-08-01..2026-09-01`); `val`: `6,165` (`10,221` players, `2026-11-01`); `frozen_test`: `0` |
| **Frozen stratified selection** | **`200`** | **`train`: `140` games (`280` rows, `277` unique players); `val`: `60` games (`120` rows, `120` unique players)** |

Verified invariants: zero train/val game overlap, zero train/val player overlap, strictly chronological (`maxTrainDate = 2026-09-01 < minValDate = 2026-11-01`), zero `frozen_test` rows.

### Coverage (Selected 200 Games / 400 Player-Game Rows)

| Time Control Pool | Total Games | Train Games | Val Games | Compat Subset |
|---|---:|---:|---:|---:|
| `bullet` | `56` | `40` | `16` | `5` |
| `blitz` | `66` | `45` | `21` | `5` |
| `rapid` | `48` | `35` | `13` | `5` |
| `classical` | `30` | `20` | `10` | `5` |
| **Total** | **`200`** | **`140`** | **`60`** | **`20`** |

| Rating Band (by side) | All (400) | Train (280) | Val (120) | Compat (40) |
|---|---:|---:|---:|---:|
| `u800` | `36` | `25` | `11` | `6` |
| `800_1099` | `58` | `41` | `17` | `6` |
| `1100_1399` | `61` | `43` | `18` | `6` |
| `1400_1699` | `61` | `42` | `19` | `8` |
| `1700_1999` | `63` | `45` | `18` | `3` |
| `2000_2299` | `50` | `31` | `19` | `5` |
| `2300_2599` | `45` | `36` | `9` | `4` |
| `2600_plus` | `26` | `17` | `9` | `2` |

Other dataset properties:
- **Matchmaking tightness:** `|evaluatedRating - opponentRating|` has mean **`68.34`**, median **`44.50`**, p90 `144`, p95 `205`, max `537` (`56.5%` ≤ 50, `79.0%` ≤ 100, `94.5%` ≤ 200, `97.5%` ≤ 300).
- **Evaluated move counts:** min `6`, median `30.0`, max `99` (`lt5: 0`, `5_9: 10`, `10_19: 61`, `20_plus: 329`).
- **PV2 coverage:** `validPv2Rate = 1.0000` (min, mean, max) across all 400 rows.
- **Game accuracy range:** min `28.70`, mean `76.76`, max `98.20`.
- **Current production EPR clamps:** min `400`, max `3000`, `7` rows (`1.75%`) clamped at `400`.
- **Draw sparsity caveat:** Only `9` of `200` selected games (`4.5%`: `4` train, `5` val) ended `1/2-1/2` (`1-0: 95`, `0-1: 96`).

---

## 4. Development Study Results (`val`: 120 Rows / 60 Games / 120 Players)

Features extracted with **Native Stockfish 19** (`buildSha256: 45bc8e4969147db9c2eb533810637994619bff0eacc81ccfd9854394901bcbd0`, advertised `nn-1a298aa575a0.nnue`, `d=12, mpv=2, 1t, 32 MiB, fixed`, `classificationVersion=2`, `positionCacheVersion=2`). Results saved in `tests/benchmarks/epr/dev_study_results.json`.

> [!note] Interval Diagnostic Caveat
> `Cov80` and `Cov90` below use symmetric **in-sample training residual quantiles** as a development diagnostic only—they are **not** calibrated held-out conformal prediction intervals.

### Track A — No Opponent Rating (Own Play Only)

| Estimator | MAE | RMSE | MedAE | Bias | Cov80 (Width) | Cov90 (Width) |
|---|---:|---:|---:|---:|---:|---:|
| `constant_train_mean` | `492.36` | `588.15` | `447.50` | `+14.01` | `0.825` (`1697.2`) | `0.900` (`1940.8`) |
| `constant_train_median` | `492.09` | `587.99` | `449.00` | `-2.07` | `0.825` (`1665.0`) | `0.900` (`1963.0`) |
| `result_only_train_median` | `495.70` | `588.77` | `466.50` | `+31.16` | `0.825` (`1688.0`) | `0.925` (`1934.0`) |
| `ridge_context_only` | `471.52` | `571.42` | `463.36` | `+10.92` | `0.825` (`1552.5`) | `0.883` (`1751.4`) |
| `ridge_accuracy_only` | `432.66` | `547.81` | `329.78` | `+22.50` | `0.800` (`1504.9`) | `0.833` (`1784.5`) |
| `ridge_own_engine_plus_context` | `393.33` | `489.34` | `342.48` | `+20.49` | `0.775` (`1142.0`) | `0.858` (`1375.0`) |
| `ridge_own_engine_complexity_context` | **`373.59`** | `465.59` | `324.19` | `+33.99` | `0.783` (`1084.3`) | `0.858` (`1363.8`) |
| `ridge_full_no_outcome` | **`364.77`** | **`451.18`** | `314.27` | `+51.37` | `0.808` (`1150.6`) | `0.875` (`1439.7`) |
| `ridge_full_plus_opp_observed` | `378.38` | `491.33` | **`280.27`** | `+28.53` | `0.733` (`1025.5`) | `0.825` (`1349.1`) |
| `gbdt_own_engine_complexity_context` | `408.02` | `507.16` | `338.56` | `+26.94` | `0.717` (`1122.1`) | `0.817` (`1337.9`) |

**Key Track A findings:**
- Adding Stockfish own-engine + complexity features yields a large, statistically reliable improvement over constant/result baselines: `ridge_own_engine_complexity_context` vs `constant_train_median` = **`-118.51` MAE** (95% paired cluster-bootstrap CI `[-183.64, -52.03]`, `60` game clusters); vs `result_only_train_median` = **`-122.12`** (CI `[-186.59, -54.45]`).
- Complexity features (`meanPvGapWpl`, `criticalPlyRate`, `tacticalPatternRate`, `meanLegalMoves`, `remainingNonPawnMaterial`, `validPv2Rate`) improved MAE by `19.74` points over `ridge_own_engine_plus_context` (`393.33` → `373.59`), and removing game outcome slightly improved MAE to `364.77`.
- `ShallowGBDT` underperformed Ridge by `+34.44` MAE (CI `[-16.43, +84.33]`), indicating overfitting on `280` training rows.
- **Extreme-band regression to the mean remains severe:** `2600_plus` bias `-718.25` (MAE `718.25`), `2300_2599` bias `-369.62`, `1100_1399` bias `+394.91`, `800_1099` bias `+305.74`, `u800` bias `+292.45`. Single-game play alone does **not** recover a narrow rating estimate.

### Track B — Known Opponent Rating

| Estimator | MAE | RMSE | MedAE | Bias | Cov80 (Width) | Cov90 (Width) |
|---|---:|---:|---:|---:|---:|---:|
| `production_heuristic_epr` | `160.38` | `200.42` | `141.50` | `+30.12` | N/A | N/A |
| `opponent_only` | **`67.57`** | **`99.08`** | **`41.50`** | **`0.00`** | `0.800` (`206.0`) | `0.883` (`288.0`) |
| `opponent_plus_score_shift` (`±200`) | `166.03` | `182.55` | `174.00` | `0.00` | `0.883` (`494.0`) | `0.950` (`558.0`) |
| `ridge_opp_plus_result` | `78.02` | `105.62` | `53.76` | `+1.34` | `0.808` (`259.4`) | `0.892` (`326.6`) |
| `ridge_opp_plus_accuracy` | `80.01` | `107.81` | `58.70` | `+2.60` | `0.800` (`246.7`) | `0.900` (`367.8`) |
| `ridge_opp_plus_own_engine` | `89.64` | `119.06` | `67.93` | `+2.96` | `0.825` (`287.3`) | `0.900` (`365.2`) |
| `ridge_opp_plus_own_engine_complexity` | `86.90` | `116.41` | `63.29` | `+7.01` | `0.858` (`283.4`) | `0.908` (`379.5`) |
| `ridge_opp_plus_all_incl_observed` | `91.48` | `120.99` | `68.44` | `+6.30` | `0.825` (`275.9`) | `0.900` (`374.7`) |
| `gbdt_opp_plus_own_engine_complexity` | `105.91` | `138.11` | `82.74` | `+4.77` | `0.825` (`336.3`) | `0.908` (`464.3`) |

**Key Track B findings & root-cause diagnosis:**
- `ridge_opp_plus_own_engine_complexity` beats `production_heuristic_epr` by **`-73.48` MAE** (CI `[-95.37, -51.35]`), **but degrades `+19.33` MAE vs `opponent_only`** (CI **`[+7.19, +32.05]`**).
- Two structural reasons explain why naive Track B Ridge lost to `opponent_only`:
  1. **Tight matchmaking artifact:** Lichess pairs players closely by pregame Elo (median `|ΔElo| = 44.50`). Adding a naive `±200` score shift (`opponent_plus_score_shift`) blows MAE up from `67.57` to `166.03`, confirming single-game win/loss variance dominates rating differences in matched pools.
  2. **L2 shrinkage on `opponentRating`:** Standardizing and penalizing `opponentRating` alongside 39 features pulled extreme bands toward the train mean (`2300_2599` bias `-120.54`, `2600_plus` bias `-140.03`, `u800` bias `+57.38`).

#### Exploratory Fixed-Offset Residual Diagnostic (`opponentRating + Ridge(y - opponentRating)`)

Not part of the frozen `dev_study_results.json` evaluator run; run solely to guide Phase 8B.2 model design:

| Penalty `alpha` | MAE | RMSE | Bias | Diff vs `opponent_only` | Paired 95% CI |
|---:|---:|---:|---:|---:|---:|
| `10.0` | `67.93` | `94.03` | `+1.72` | `+0.37` | `[-6.97, +7.79]` |
| `50.0` | `66.54` | **`93.14`** | `+0.65` | `-1.03` | `[-7.62, +5.51]` |
| `200.0` | **`65.96`** | `93.86` | `+0.27` | `-1.61` | `[-6.78, +3.60]` |
| `1000.0` | `65.97` | `95.92` | `+0.04` | `-1.60` | `[-4.47, +1.35]` |

Removing shrinkage on `opponentRating` eliminated the `+19.33` penalty and reduced RMSE from `99.08` to `93.14`, **but** the 95% CI still crosses zero on `60` validation games—so no incremental win over `opponent_only` is claimed yet.

### Per-Time-Control Pool Slices (`dev_pool_slices.json`)

Every individual pool shows the exact same qualitative pattern (Track A Ridge improves over constant median; Track B naive Ridge beats production EPR or ties it while losing to `opponent_only`):

| Pool | Train / Val Games | Track A Const MAE | Track A Ridge MAE | Track B Prod MAE | Track B `opp_only` MAE | Track B Ridge MAE |
|---|---:|---:|---:|---:|---:|---:|
| `bullet` | `40` / `16` | `564.88` | `448.38` | `165.06` | `57.25` | `164.04` |
| `blitz` | `45` / `21` | `493.81` | `325.54` | `142.74` | `61.81` | `147.22` |
| `rapid` | `35` / `13` | `458.23` | `402.18` | `165.38` | `74.77` | `204.27` |
| `classical` | `20` / `10` | `375.10` | `278.03` | `183.45` | `86.80` | `184.59` |

*(Per-pool training sets contain only 40–90 rows, which is far too small for 39-feature Ridge; Phase 8B.2 must either fit separate models on substantially larger pools or pool with explicit time-control interaction/random effects.)*

### Short-Game Buckets (`val`, `n=120`)

| Bucket (`evaluatedMoveCount`) | `n` | Track A Ridge MAE (Bias) | Track B `opp_only` MAE (Bias) | Track B Prod MAE (Bias) |
|---|---:|---:|---:|---:|
| `5_9` | `5` | `579.61` (`-470.95`) | `75.20` (`+13.20`) | `248.60` (`-177.80`) |
| `10_19` | `16` | `327.63` (`+244.66`) | `26.06` (`-5.94`) | `193.88` (`+2.38`) |
| `20_plus` | `99` | `370.61` (`+25.44`) | `73.89` (`+0.29`) | `150.52` (`+45.10`) |

---

## 5. Paired Engine-Feature Compatibility Check (`dev_compat_20.jsonl`, 40 Rows)

All 20 stratified games (`5` per pool, `40` unique players, all 8 bands) were analyzed with three exact fixed-depth configurations (`1 worker × 1 thread × 32 MiB hash`, `multipv=2`). Artifact: `tests/benchmarks/epr/dev_engine_compat.json`.

### Provenance, Throughput & Memory

| Config | Engine & Network (SHA-256 prefix) | Games / Pos | Wall Time | `ms/pos` | `pos/s` | Total Nodes | Peak Node RSS |
|---|---|---:|---:|---:|---:|---:|---:|
| `native_d12` | Stockfish 19 (`nn-1a298aa575a0.nnue`, `45bc8e49…`) | `200` / `13,579` | `399.9 s` | `26.54` | **`33.96`** | `527.9M` | `238.4 MiB` |
| `native_d18` | Stockfish 19 (`nn-1a298aa575a0.nnue`, `45bc8e49…`) | `20` / `1,256` | `584.2 s` | `462.68` | `2.15` | `881.9M` | `173.8 MiB` |
| `wasm_lite_d18` | Stockfish 19 Lite WASM (`nn-61e7af4bb97d.nnue`, `2ecba877…`) | `20` / `1,256` | `1,100.1 s` | `873.34` | `1.142` | `1,053.8M` | `171.5 MiB` |

`native_d12` is **`15.8×` faster** than `native_d18` and **`29.7×` faster** than single-threaded `wasm_lite_d18`.

### Paired Feature Drift (`B - A`, `n = 40` Player-Game Rows)

| Feature | `native_d12` vs `wasm_lite_d18` (Drift / MAE / Max / `r`) | `native_d18` vs `wasm_lite_d18` (Drift / MAE / Max / `r`) | `native_d12` vs `native_d18` (Drift / MAE / Max / `r`) |
|---|---|---|---|
| `gameAccuracy` | `-0.10` / `1.63` / `14.10` / **`0.9838`** | `+1.14` / `1.29` / `6.60` / **`0.9965`** | `-1.23` / `1.71` / `15.60` / **`0.9849`** |
| `meanWpl` | `-0.06` / `0.30` / `1.06` / **`0.9952`** | `-0.31` / `0.34` / `1.16` / **`0.9976`** | `+0.25` / `0.39` / `1.82` / **`0.9950`** |
| `p90Wpl` | `+0.58` / `1.63` / `6.87` / **`0.9828`** | `-1.13` / `1.85` / `5.40` / **`0.9883`** | `+1.71` / `2.18` / `9.77` / **`0.9871`** |
| `acplCapped500` | `-7.69` / `8.86` / `33.23` / **`0.9870`** | `-4.97` / `7.16` / `19.77` / **`0.9917`** | `-2.72` / `6.43` / `33.87` / **`0.9875`** |
| `blunderRate` | `-0.002` / `0.015` / `0.125` / **`0.9298`** | `-0.012` / `0.016` / `0.125` / **`0.9356`** | `+0.010` / `0.015` / `0.095` / **`0.9554`** |
| `mistakeRate` | `+0.003` / `0.026` / `0.125` / `0.7657` | `+0.012` / `0.028` / `0.125` / `0.7853` | `-0.009` / `0.028` / `0.105` / `0.7743` |
| `inaccuracyRate` | `+0.011` / `0.033` / `0.100` / `0.8340` | `-0.005` / `0.035` / `0.125` / `0.8117` | `+0.015` / `0.039` / `0.188` / `0.7782` |
| `bestMoveMatchRate` | `+0.004` / `0.040` / `0.111` / **`0.9448`** | `-0.001` / `0.043` / `0.135` / **`0.9359`** | `+0.005` / `0.047` / `0.200` / **`0.9119`** |
| `meanPvGapWpl` | `-0.09` / `0.42` / `1.36` / **`0.9792`** | `-0.18` / `0.44` / `1.64` / **`0.9803`** | `+0.09` / `0.46` / `2.26` / **`0.9650`** |
| `tacticalPatternRate` | `+0.006` / `0.006` / `0.079` / **`0.9897`** | `-0.001` / `0.001` / `0.033` / **`0.9989`** | `+0.007` / `0.007` / `0.079` / **`0.9895`** |
| `criticalPlyRate` | `-0.004` / `0.014` / `0.150` / **`0.9377`** | `+0.001` / `0.018` / `0.083` / **`0.9341`** | `-0.004` / `0.021` / `0.120` / **`0.9156`** |
| `currentProductionEpr` | `+5.78` / `12.73` / `84.00` / **`0.9997`** | `+13.03` / `14.93` / `79.00` / **`0.9997`** | `-7.25` / `13.00` / `76.00` / **`0.9997`** |

**Engine compatibility recommendations:**
1. **`Native Full d=12, mpv=2` is an excellent calibration proxy** for continuous production features (`gameAccuracy r = 0.9838`, mean drift `-0.10 pp`; `meanWpl r = 0.9952`, mean drift `-0.06 pp`; `acplCapped500 r = 0.9870`), at **~30×** the speed of single-threaded `WASM Lite Fixed d=18`.
2. **Avoid relying on brittle discrete tier rates** (`mistakeRate r = 0.7657`, `inaccuracyRate r = 0.8340`) as primary calibration predictors; prefer continuous WPL, accuracy, and capped ACPL.
3. **Always run a held-out engine-transfer check** (`Native d=12` model scored on `WASM Lite Fixed d=18` features) before shipping any calibrated model, and include a tiny intercept/slope recalibration check for `acplCapped500` (`-7.69 cp` mean shift between `native_d12` and `wasm_lite_d18`).

---

## 6. Storage & Telemetry Artifacts

- **Telemetry (`AGY`, v2 JSONL):** `tools/benchmark-monitor/runs/` (`fetch_dev_sample.py` + `extract_epr_features.mjs` for 200-game `native_d12`, 20-game `native_d18`, and 20-game `wasm_lite_d18`).
- **Curated compact artifacts in `tests/benchmarks/epr/`:**
  - `dev_download.manifest.json` (`2,862 B`)
  - `dev_games.manifest.json` (`6,161 B`)
  - `dev_games.jsonl` (`482,428 B`)
  - `dev_compat_20.jsonl` (`46,190 B`)
  - `dev_features.json` (`753,362 B`)
  - `dev_compat_native_d18.json` (`75,948 B`)
  - `dev_compat_wasm_lite_d18.json` (`75,986 B`)
  - `dev_engine_compat.json` (`15,267 B`)
  - `dev_study_results.json` (`42,709 B`)
  - `dev_pool_slices.json` (`1,910 B`)
- **Excluded from git:** `dev_pool_candidates.jsonl` (`43.75 MiB` intermediate candidate dump) and `dev_raw.pgn` (`243,935 B` abandoned discovery probe).

---

## 7. Revised Full-Study Proposal (Awaiting Approval — NOT Launched)

Based on real measured throughput, RAM, and Phase 8B.1 modeling findings:

1. **Redefine targets before scaling:**
   - **Track A (no opponent rating — "Estimated Play Level"):** Predict player rating band / expected rating **with wide conformal intervals** (`±350–500` points realistic for single games), using continuous WPL/accuracy/complexity features and omitting brittle discrete tier buckets.
   - **Track B (known opponent rating — "Single-Game Performance"):** **Stop fitting unresidualized `opponentRating` + 39 features.** Test a **fixed-offset residual model** (`opponentRating + f(engine, complexity, score)`) *and* consider evaluating **wide-gap pairings (`|ΔElo| >= 150`)** or **multi-game player-level aggregation** so performance signal isn't drowned out by tight Lichess matchmaking (`median |ΔElo| = 44.50`).
   - Do **not** ship a single point-estimate "human Elo" for one game; display experimental ranges/uncertainty intervals once validated on frozen `2026-12+` data.
2. **Sample size & download plan (requires explicit user approval):**
   - Instead of an 8,000-game sweep on day-1 prefixes, start with a **2,000-game stratified multi-day/multi-month development sweep** (`500` per pool across `bullet`, `blitz`, `rapid`, `classical`, `2026-08..2026-10` train / `2026-11` val; keep `2026-12+` sealed for final one-shot test).
   - **Download budget:** Use multiple small Range reads (e.g., `20–30 MiB` total across distinct offsets if CDN supports seeking across valid zstd frame boundaries, or `~30–40 MiB` total including `classical` oversampling). **Note:** Because Lichess files are large zstd multi-frame streams, confirm frame-boundary seek support before attempting mid-file offsets; otherwise day-1 prefixes of more months remain safer.
3. **Compute & RAM budget (grounded in Phase 8B.1 timings):**
   - At `Native Full d=12, mpv=2` (`33.96 pos/s`, `~68` searched pos/game, `~2.0 s/game` on `1 worker × 1 thread × 32 MiB`):
     - `2,000` games on `1 worker`: **`~67 min`** (`~240 MiB` Node + native RSS).
     - `2,000` games on `4 workers × 1 thread` (only when `>= 3 GiB` free RAM): **`~18–22 min`** (`~1 GiB` peak RSS).
     - `8,000` games on `4 workers × 1 thread` (deferred): **`~70–90 min`** (`~30 MiB` JSONL/features).
   - By contrast, `WASM Lite Fixed d=18` on `1` thread would take **`~122 hours`** for `8,000` games—so keep **`Native Full d=12, mpv=2`** as the primary extraction engine and pair with a **`100`-game `WASM Lite Fixed d=18` transfer-validation subset** (~`90 min` single-threaded, or parallelized on browser/multi-worker Node).
4. **Statistical & validation upgrades for Phase 8B.2:**
   - Replace in-sample train residual quantiles with a dedicated **calibration split** (split-conformal intervals) before reporting coverage.
   - Include **fixed-offset residual Ridge**, **ElasticNet / stronger regularization**, **monotonic spline / GAM accuracy baseline**, and **multi-game aggregation simulation** (e.g. 5-game / 10-game rolling player rating estimate).
   - Keep `2026-12+` strictly sealed until final model selection and hyperparameters are frozen.

---

## 8. Known Limitations

- `140` train / `60` val games (`280` / `120` rows) are underpowered for tree models, per-pool fitting, and narrow bootstrap CIs.
- Monthly byte-0 prefixes sample only the first UTC hour of day 1 (`2026-08-01`, `2026-09-01`, `2026-11-01`).
- Only `9` drawn games (`4.5%`) were selected in the 200-game sample.
- Interval coverage uses in-sample training residuals (diagnostic only, not held-out calibrated conformal intervals).
- Pairing `WASM Lite d=18` in Node (`stockfish-19-lite-single.js`) tests the exact single-threaded WASM Lite NNUE network (`nn-61e7af4bb97d.nnue`), not multi-threaded browser scheduling.
