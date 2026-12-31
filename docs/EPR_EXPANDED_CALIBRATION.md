---
type: benchmark
project: ChessLens
domain: Analysis & Calibration
status: review-pending
phase: 8B.2
updated: 2026-12-31
base_commit: 736f007
branch: agy/phase8b-expanded-calibration
---

# ChessLens Phase 8B.2 — Expanded 1,000-Game EPR Calibration Study

> [!important] Decision — NO-GO for Production EPR Release & 8,000-Game Sweep
> - **Track A (no opponent rating):** Chess play features carry strong signal (`mlp_compact_stable`: **`377.35` MAE**, `ridge_stable_continuous`: **`391.02` MAE**, **`-93.20` Elo / `-19.25%`** vs context-only Ridge, 95% CI `[-128.02, -61.01]`), passing **7/8** acceptance gates. **However**, single-game 80% / 90% split-conformal intervals span **`1,103–1,515` Elo**, extreme bands collapse (`2600_plus` bias **`-775.87`**, 80% coverage **`14%`**), and **every Track A model fails the cross-engine drift gate** (`Native D12 → WASM Lite D18`: mean `27.46–74.54`, p95 `71.75–194.61`).
> - **Track B (known opponent rating):** Once pregame `opponentRating` and game result/color are known (`offset_result_color`: **`71.75` MAE**), adding Stockfish features provides **zero practical gain** (`offset_stable_continuous`: `73.15` MAE, **`+1.40` worse** than result+color, 95% CI `[+0.06, +2.80]`; **`-0.47`** vs `opponent_only`, CI `[-3.41, +2.50]` crosses zero).
> - **Scope preserved:** Zero production changes (`packages/*`, `apps/*` untouched), zero default changes (`WASM Lite`, `Fixed Depth`, `qwen3:8b`), zero access to `2026-12-01+` frozen test data, no 8,000-game sweep launched.

Related: [[EPR_DEVELOPMENT_AUDIT]] | [[EPR_DEVELOPMENT_STUDY]] | [[EPR_CALIBRATION]] | [[EPR_METHODOLOGY_AUDIT]] | [[BENCHMARK_TELEMETRY]]

---

## 1. Summary of Audit Follow-Up & Engineering Safeguards

Starting from audited commit `736f007` (preserving all 10 existing hardening tests in `test_epr_pipeline.py`):

- **New Phase 8B.2 config frozen before evaluation:** [phase8b2_config.json](file:///c:/CS/CS%20Projects/Web-Projects/chess%20analyzer/.worktrees/phase8b-expanded-calibration/tests/benchmarks/epr/phase8b2_config.json) defines split ranges, `64 MiB` new-download ceiling, `stableContinuousFeatures` (excluding noisy discrete tiers), candidate models, `train`-only Group K-Fold penalty grid, acceptance criteria, and abstention thresholds.
- **Temporal & rating-band diversity + explicit provisional filtering:** `fetch_expanded_sample.py` combines 3 streamed HTTP 206 seed prefixes (`2026-06`, `2026-07`, `2026-10`, validated with `read_prefix`) with polite (`1.35 s` spacing, **0 HTTP 429s**) Lichess API NDJSON queries across randomized multi-day windows strictly `< 2026-12-01`. Captures exact `UTCDate`, `utcHour` (`0..23`), `dayOfWeek`, `apiSource`, and rejects games with `provisional: true`.
- **Resumable, RAM-guarded, cached extraction:** `extract_epr_features_resumable.mjs` enforces the shipped `2,048 MiB` free-RAM reserve (`384 MiB`/worker), supports up to `4` persistent Native Stockfish workers (`1t × 32 MiB hash`), caches positions persistently in JSONL, writes per-game outputs incrementally, and seeds exact-provenance games from Phase 8B.1 (`133` reused train games).
- **Strict 3-way evaluator (`train`/`cal`/`val`):** `evaluate_phase8b2.py` enforces `validate_three_way_pairs` (complete 2-side games, zero case-insensitive player overlap, zero game/hash overlap, strictly chronological `train < cal < val`, refuses `frozen_test`), rejects duplicate JSON keys, selects Ridge `alpha` strictly via `train`-only player-disjoint 5-fold Group CV, and calibrates split-conformal 80% / 90% intervals strictly on disjoint `cal` (reporting row, focal-side, and game-max quantiles).
- **New regression tests:** `test_phase8b2.py` (3 new tests) covering NDJSON sealed-cutoff/provisional/sanitization enforcement, 3-way split overlap/date rejection, and `cal`-only conformal quantile isolation.

### Bug Caught During Extraction (Fixed Before Reporting)

> [!warning] Orientation & `bestMove` Bug Caught & Resolved
> On the first extraction attempt (`task-4502`), inspecting `production_heuristic_epr` (`MAE = 371.48`, `bias = -174.80`, `40` rows clamped at `400`, `mean_acc = 58.19` on new API games vs `76.44` on reused Phase 8B.1 games) immediately exposed two bugs in `extract_epr_features_resumable.mjs`:
> 1. `parseUciInfoLine(line)` omitted its `sideToMove` second argument (inverting White's scores).
> 2. `parseBestMoveLine(bestLine)` returns a string rather than `{ bestMove }` (leaving `bestMoveUci` empty).
>
> Both bugs (plus checkmate terminal scoring) were fixed, a fail-fast starting-position probe (`[Sanity OK] Start position best=e2e4, score=23 cp (White perspective)`) was added, the bad cache/JSONL were deleted, and the entire 867-game extraction was cleanly rerun (`task-4529`). Parity immediately matched: `phase8b1_reused_train` `mean_acc = 76.44` (`bestMoveMatch = 0.3630`) vs `phase8b2_api_ndjson` `mean_acc = 76.20` (`bestMoveMatch = 0.3560`).

---

## 2. Bounded Download Accounting (`<= 64 MiB` New Budget)

Historical Phase 8B.1 download (`12,646,816 B` of its `16 MiB` ceiling) is tracked separately and **not** counted as headroom.

| Component | Bytes | MiB | Notes |
|---|---:|---:|---|
| Probes + cancelled rapid-fetch reserve (`task-4467`) | `7,471,104` | `7.13` | `128 KiB` discovery probes + `7 MiB` conservative reserve |
| Stage 1 `2026-06`, `2026-07`, `2026-10` Range prefixes | `6,291,456` | `6.00` | `2 MiB` each (`18,095` eligible seed records) |
| Stage 2 API NDJSON (`461` reqs, `451` 200 OK, **`0` 429**) | `3,845,763` | `3.67` | **`4,696` eligible games** (`424` provisional filtered out) |
| **Total New Accounted** | **`17,608,323`** | **`16.79`** | **Strictly within `67,108,864 B` (`64.00 MiB`) ceiling** |
| Remaining headroom | `49,500,541` | `47.21` | Unused |
| `2026-12-01+` (`frozen_test`) | `0` | `0.00` | **Never requested or inspected** |

Manifest: `tests/benchmarks/epr/expanded_download.manifest.json`.

---

## 3. Frozen 1,000-Game Dataset & Diversity

Manifest: `tests/benchmarks/epr/expanded_games.manifest.json` (`seed=20261231`).
- `expanded_games.jsonl`: `2,130,285 B`, SHA-256 `44a83a632e10b8bf7604b802a7ae787e9fc5f005ed0bf8628e294bece1fdfa68`.
- **Attrition:** `140` reused 8B.1 train + `5,318` new candidates (`4,696` API + `622` rare-cell prefix fallbacks) → `184` dropped for cross-split/legacy player overlap (`val: 4`, `cal: 90`, `train: 90`) → `2,608 train` / `1,447 cal` / `1,219 val` → stratified selection **`1,000` games** (`600 / 200 / 200`).
- **Previously inspected Phase 8B.1 `val` (`60` games, `2026-11-01`):** kept strictly isolated in `legacy_8b1_val` (zero player, ID, or hash overlap with `train`, `cal`, or `val`).

| Partition | Games | Rows | Unique Players | Date Range | Unique Dates | UTC Hours | Provisional Known | Pool×Band Cells | `|ΔElo|` Med (`>=150`) |
|---|---:|---:|---:|---|---:|---:|---:|---:|---|
| `train` | `600` | `1,200` (`1,198` elig.*) | `896` | `2026-06-01..2026-09-26` | `99` | `24` | `443` | `29/32` | `49` (`12.3%`) |
| `cal` | `200` | `400` | `294` | `2026-10-01..2026-10-30` | `25` | `24` | `198` | `28/32` | `47` (`9.5%`) |
| `val` | `200` | `400` | `288` | `2026-11-03..2026-11-29` | `24` | `24` | **`200`** | `26/32` | `54` (`9.5%`) |
| `legacy_8b1_val` | `60` | `120` | `120` | `2026-11-01` | `1` | N/A | `0` | `29/32` | `42` (`8.3%`) |

*\*One train game (`lichess:RIIMTIez`) had `< 5` evaluated moves per side (`w: 3`, `b: 4`) and was excluded from fitting after pair validation.*

- **Time-control pools (`1,000` primary games):** `blitz: 324`, `bullet: 309`, `rapid: 233`, `classical: 134`.
- **Days of week (`1,000` primary games):** `Mon: 125`, `Tue: 197`, `Wed: 129`, `Thu: 121`, `Fri: 141`, `Sat: 179`, `Sun: 108`.
- **API game sources (`1,000` primary games):** `pool: 683`, `standard` (reused/prefix): `142`, `lobby: 72`, `arena: 59`, `friend: 22`, `tournament` (prefix): `17`, `swiss: 4`, `api: 1`.
- **Draws (`1,000` primary games):** `36` (`3.6%`: `18` train, `10` cal, `8` val).
- **Rating bands (by side, `2,000` primary rows):** `u800: 213`, `800_1099: 282`, `1100_1399: 305`, `1400_1699: 305`, `1700_1999: 328`, `2000_2299: 226`, `2300_2599: 195`, `2600_plus: 146`.

> [!note] Sampling & Clustering Caveats
> Because `soft_player_cap = 3` allowed up to 3 games per player within a single split, `1,478` unique players contribute `2,000` primary rows (`train: 896`, `cal: 294`, `val: 288`). Stratified quotas also over-weight `classical` and extreme rating bands relative to raw Lichess traffic; aggregate metrics describe this stratified development sample rather than population-weighted Lichess traffic.

---

## 4. Runtime, Throughput & RAM Compliance (`task-4529`)

Native Stockfish 19 (`buildSha256: 45bc8e49…`, advertised `nn-1a298aa575a0.nnue`, `d=12, mpv=2, 1t, 32 MiB hash, fixed`, `classificationVersion=2`, `positionCacheVersion=2`):

| Metric | Value |
|---|---:|
| Games total / seeded / newly analyzed | `1,000` / `133` / `867` |
| Workers spawned (RAM-guarded, `max=4`) | **`2`** (`initialFreeRam = 3,088 MiB`) |
| Shipped reserve / minimum observed free RAM | `2,048 MiB` / **`2,518 MiB`** (`+470 MiB` margin!) |
| Peak process-tree RSS (`node` + `2× Stockfish`) | **`925.1 MiB`** (`node: 384.6`, `sf: 542.3`) |
| New wall time / throughput | `791.9 s` (`13m12s`) / **`69.64 pos/s`** (`25.72 ms/pos`) |
| Searched positions / persistent cache hits | `55,151` / **`3,264`** (`5.59%` hit rate) |
| Total nodes | `2.05B` |
| `validPv2Rate` across all `2,000` rows | **`1.0000`** |

*(An earlier `3`-worker run `task-4502` ran at `87.58 pos/s` with `minFreeRam = 2,622 MiB` and `peakCombinedRss = 1,202.9 MiB`, demonstrating ~`270 MiB` per Stockfish worker; its outputs were discarded after catching the UCI parsing bug noted above.)*

---

## 5. Development Evaluation (`val`: 400 Rows / 200 Games / 288 Players)

Full JSON: `tests/benchmarks/epr/expanded_study_results.json`. Conformal quantiles `Cov80`/`Cov90` are calibrated strictly on disjoint `cal` (`400` rows / `200` games).

### Track A — No Opponent Rating (Own Play Only)

| Estimator | `alpha` (CV) | MAE | RMSE | MedAE | Bias | Cov80 (Width / fQ / gQ) | Cov90 (Width) |
|---|---:|---:|---:|---:|---:|---|---|
| `constant_train_mean` | — | `504.34` | `600.20` | `466.00` | `+17.67` | `0.802` (`1711.8` / `855.9` / `890.1`) | `0.905` (`1963.8`) |
| `constant_train_median` | — | `503.43` | `600.08` | `461.00` | `-12.91` | `0.792` (`1659.0` / `841.5` / `886.5`) | `0.922` (`2007.0`) |
| `result_only_train_median` | — | `505.76` | `601.64` | `455.50` | `+5.96` | `0.810` (`1694.0` / `847.0` / `882.0`) | `0.892` (`1982.0`) |
| `ridge_context_only` | `5.0` | `484.22` | `573.33` | `465.44` | `+7.58` | `0.775` (`1490.2` / `741.6` / `787.5`) | `0.900` (`1799.3`) |
| `ridge_accuracy_only` | `5.0` | `452.03` | `556.77` | `386.12` | `+13.87` | `0.802` (`1539.9` / `795.4` / `879.1`) | `0.912` (`1879.5`) |
| `spline_accuracy_only` | — | `451.35` | `556.23` | `386.42` | `+16.50` | `0.815` (`1543.4` / `794.7` / `859.7`) | `0.905` (`1857.0`) |
| `ridge_stable_continuous` | `25.0` | **`391.02`** | `477.76` | `341.18` | `+13.15` | `0.752` (`1118.0` / `568.8` / `665.3`) | `0.873` (`1491.7`) |
| `ridge_stable_no_outcome` | `25.0` | `399.28` | `482.04` | `344.56` | `+13.90` | `0.735` (`1136.0` / `569.8` / `647.4`) | `0.892` (`1515.4`) |
| `ridge_own_engine_complexity_context` | `100.0` | `384.25` | `469.68` | `338.46` | `+13.72` | `0.760` (`1118.7` / `559.6` / `629.4`) | `0.877` (`1484.8`) |
| `ridge_full_no_outcome` | `100.0` | `390.78` | `472.24` | `339.31` | `+14.90` | `0.738` (`1100.6` / `551.4` / `653.5`) | `0.887` (`1499.5`) |
| `ridge_full_plus_opp_observed` | `100.0` | `381.61` | `467.68` | `342.28` | `+15.46` | `0.750` (`1114.2` / `576.9` / `621.1`) | `0.882` (`1481.5`) |
| **`mlp_compact_stable`** | — | **`377.35`** | **`465.59`** | **`320.27`** | `+20.39` | `0.755` (`1102.9` / `541.4` / `643.0`) | `0.890` (`1514.8`) |
| `gbdt_stable_continuous` | — | `404.12` | `493.35` | `358.16` | `+16.87` | `0.802` (`1291.2` / `645.6` / `719.9`) | `0.882` (`1607.1`) |

*(Note: `fQ` = focal-side half-width, `gQ` = game-max half-width from `cal`.)*

### Track B — Known Opponent Rating

| Estimator | `alpha` (CV) | MAE | RMSE | MedAE | Bias | Cov80 (Width) | Cov90 (Width) |
|---|---:|---:|---:|---:|---:|---|---|
| `production_heuristic_epr` | — | `174.58` | `215.50` | `158.00` | `+11.61` | `0.802` (`570.0`) | `0.900` (`712.0`) |
| `opponent_plus_score_shift` (`±200`) | — | `180.49` | `197.90` | `180.00` | `0.00` | `0.790` (`486.0`) | `0.865` (`542.0`) |
| `unresidualized_ridge_full` | `5.0` | `77.66` | `110.28` | `56.43` | `+1.35` | `0.765` (`210.1`) | `0.850` (`276.8`) |
| `opponent_only` | — | `73.62` | `112.31` | `53.50` | `0.00` | `0.820` (`214.0`) | `0.900` (`288.0`) |
| **`offset_result_color`** | `1000.0` | **`71.75`** | `109.12` | `52.35` | `0.00` | `0.800` (`208.6`) | `0.900` (`284.6`) |
| `offset_context` | `1000.0` | `71.75` | `109.13` | `52.30` | `+0.06` | `0.797` (`208.5`) | `0.900` (`284.2`) |
| `offset_accuracy` | `1000.0` | `71.74` | `109.09` | `52.26` | `-0.01` | `0.802` (`209.0`) | `0.902` (`284.7`) |
| `offset_stable_continuous` | `1000.0` | `73.15` | `109.72` | `52.98` | `-0.08` | `0.785` (`203.8`) | `0.865` (`262.5`) |
| `offset_full_40` | `1000.0` | `72.97` | `109.35` | `51.59` | `+0.02` | `0.770` (`202.5`) | `0.863` (`265.5`) |
| `offset_gbdt_stable` | — | `72.18` | `109.01` | `51.22` | `-0.35` | `0.760` (`200.0`) | `0.882` (`271.8`) |

*(Note: `13` of `400` validation rows hit the `400` floor clamp in `production_heuristic_epr`.)*

### Gap-Stratified Track B Slice (`eval` only)

| Pairing Gap | Rows (Games) | `opponent_only` | `offset_result_color` | `offset_stable_continuous` | `offset_full_40` | `production_heuristic_epr` |
|---|---:|---:|---:|---:|---:|---:|
| Tight (`|ΔElo| < 150`) | `362` (`181`) | `52.92` | **`52.25`** | `54.27` | `54.31` | `169.40` |
| Wide (`|ΔElo| >= 150`) | `38` (`19`) | `270.89` | `257.50` | `253.02` | `250.70` | **`223.92`** |

### Paired Cluster-Bootstrap 95% CIs (`200` Game Clusters, Row-Weighted `A − B`)

| Contrast | `ΔMAE` | 95% CI | Interpretation |
|---|---:|---|---|
| `ridge_stable_continuous − constant_train_median` | `-112.41` | `[-151.27, -74.10]` | Strong Track A gain |
| `ridge_stable_continuous − ridge_context_only` | `-93.20` | `[-128.02, -61.01]` | Strong Track A engine signal (`-19.25%`) |
| `ridge_stable_continuous − ridge_accuracy_only` | `-61.01` | `[-91.99, -29.67]` | Beyond single accuracy number |
| `ridge_stable_continuous − ridge_own_engine_complexity_context` | `+6.77` | `[-0.47, +13.79]` | Inconclusive vs full 40, much lower drift |
| `mlp_compact_stable − ridge_stable_continuous` | `-13.67` | `[-25.36, -3.11]` | Nonlinear gain on stable features |
| `gbdt_stable_continuous − ridge_stable_continuous` | `+13.11` | `[-10.10, +35.72]` | Trees not better than Ridge |
| `offset_stable_continuous − opponent_only` | `-0.47` | `[-3.41, +2.50]` | **No proven gain over anchor** |
| `offset_stable_continuous − offset_result_color` | `+1.40` | `[+0.06, +2.80]` | **Significantly worse than result+color** |
| `offset_full_40 − opponent_only` | `-0.65` | `[-3.71, +2.55]` | No proven gain |
| `offset_stable_continuous − unresidualized_ridge_full` | `-4.51` | `[-7.27, -1.70]` | Fixed-offset beats L2-shrunk anchor |
| `offset_stable_continuous − production_heuristic_epr` | `-101.43` | `[-114.10, -88.38]` | Massive error reduction vs legacy formula |

### Subgroup Bias, Conditional Coverage & Short Games

*All subgroups have `< 100` independent games and are descriptive only.*

| Rating Band | `n` | Track A Ridge MAE / Bias (`c80` / `c90`) | Track A MLP MAE / Bias | Track B Offset MAE / Bias (`c80`) | `opponent_only` MAE |
|---|---:|---|---|---|---|
| `u800` | `45` | `454.28` / **`+440.62`** (`0.69` / `0.84`) | `476.84` / `+476.84` | `94.05` / `+28.39` (`0.67`) | `89.96` |
| `800_1099` | `55` | `461.54` / `+304.92` (`0.66` / `0.84`) | `371.01` / `+331.96` | `74.90` / `-9.56` (`0.67`) | `73.16` |
| `1100_1399` | `62` | `345.07` / `+285.97` (`0.77` / `0.90`) | `308.78` / `+259.88` | `54.40` / `-13.30` (`0.84`) | `56.32` |
| `1400_1699` | `65` | `279.41` / `+168.52` (`0.94` / `0.98`) | `308.39` / `+181.94` | `71.62` / `+14.37` (`0.86`) | `72.26` |
| `1700_1999` | `67` | `207.28` / `-81.81` (`0.98` / `1.00`) | `211.15` / `-84.01` | `70.55` / `-1.58` (`0.87`) | `70.03` |
| `2000_2299` | `41` | `383.58` / `-320.31` (`0.78` / `0.93`) | `389.36` / `-343.76` | `64.86` / `+1.27` (`0.85`) | `64.41` |
| `2300_2599` | `37` | `532.02` / **`-532.02`** (`0.62` / `0.76`) | `494.25` / `-494.25` | `86.87` / `+2.12` (`0.70`) | `91.16` |
| `2600_plus` | `28` | `775.87` / **`-775.87`** (**`0.14` / `0.43`**) | `767.38` / `-767.38` | `81.45` / `-32.69` (`0.71`) | `88.68` |

| Time-Control Pool | `n` | Track A Ridge MAE (Bias) | Track B Offset | Track B Result | `opponent_only` |
|---|---:|---:|---:|---:|---:|
| `bullet` | `128` | `465.57` (`-177.39`) | `67.08` | `67.08` | `67.56` |
| `blitz` | `132` | `386.03` (`+1.89`) | `82.07` | `80.27` | `80.12` |
| `rapid` | `92` | `333.34` (`+177.08`) | `79.60` | `77.17` | `81.09` |
| `classical` | `48` | `316.44` (`+238.00`) | `52.45` | `50.36` | `57.62` |

- **Short games & OOD abstention (`val` = 400 rows):**
  - `5–9` eval moves: `10` rows (`A: 348.50`, `B_off: 75.44`, `opp: 69.90`)
  - `10–19` eval moves: `74` rows (`A: 380.14`, `B_off: 66.20`, `opp: 70.43`)
  - `20+` eval moves: `316` rows (`A: 394.91`, `B_off: 74.71`, `opp: 74.49`)
  - OOD (`|z| > 4.0` on `>= 2` core continuous features): `3` rows flagged; combined with `< 10` eval moves → `13` withheld, `387` retained (`Track A retained MAE = 394.50`, `Track B retained MAE = 73.17`).

---

## 6. Cross-Engine Prediction Drift (`Native D12 → WASM Lite D18`, 20 Paired Games)

Reused `dev_features.json`, `dev_compat_native_d18.json`, and `dev_compat_wasm_lite_d18.json` with identical weights & scalers trained on the expanded `600`-game Phase 8B.2 `train` split. Transfer gate: `mean <= 20` **and** `p95 <= 50`.

| Model | `D12 → WASM Lite D18` (Mean / p95 / Max / Gate) | `D12 → Native D18` (Mean / p95 / Max / Gate) | `D18 → WASM Lite D18` (Mean / p95 / Max / Gate) |
|---|---|---|---|
| `ridge_own_engine_complexity_context` (`full_40`) | `74.54` / `194.61` / `303.97` ❌ | `58.40` / `118.75` / `165.09` ❌ | `67.63` / `195.38` / `325.87` ❌ |
| `ridge_stable_continuous` | `39.84` / `92.61` / `97.21` ❌ | `46.34` / `115.85` / `146.95` ❌ | `45.33` / `124.70` / `143.15` ❌ |
| `mlp_compact_stable` | `30.75` / `71.75` / `94.96` ❌ | `37.41` / `96.20` / `119.63` ❌ | `42.81` / `122.85` / `147.99` ❌ |
| `gbdt_stable_continuous` | `31.62` / `99.33` / `155.90` ❌ | `35.77` / `157.55` / `205.64` ❌ | `35.07` / `123.49` / `157.55` ❌ |
| `ridge_accuracy_only` | `29.52` / `126.98` / `255.78` ❌ | `30.97` / `114.28` / `282.99` ❌ | `23.31` / `63.49` / `119.73` ❌ |
| `spline_accuracy_only` | `27.46` / `149.09` / `215.63` ❌ | `29.20` / `96.32` / `238.57` ❌ | `23.08` / `56.28` / `142.84` ❌ |
| `offset_stable_continuous` | `2.96` / `7.91` / `12.26` ✅* | `3.61` / `7.09` / `15.12` ✅* | `2.85` / `7.31` / `9.60` ✅* |
| `offset_full_40` | `3.55` / `11.14` / `12.61` ✅* | `3.94` / `8.50` / `13.67` ✅* | `3.44` / `7.60` / `10.61` ✅* |
| `production_heuristic_epr` | `12.72` / `31.00` / `84.00` ✅ | `13.00` / `40.00` / `76.00` ✅ | `14.93` / `42.00` / `79.00` ✅ |

*\*Low drift in Track B `offset_*` models is solely due to strong L2 shrinkage (`alpha=1000`) onto the invariant `opponentRating` anchor, not engine portability.*

- **Provenance-aware affine scaling (`val10` test):** Fitting per-feature slope/intercept on the 10 legacy train games reduced `ridge_stable_continuous` drift only slightly (`47.38 → 44.91` mean, `92.61 → 81.82` p95, `97.21 → 89.51` max) — still **failing** the transfer gate.
- **Implication:** High feature correlation (`r > 0.98` in Phase 8B.1) does **not** make Track A models interchangeable across engines/depths/NNUEs. Removing noisy discrete tiers cut max drift by **>3×** (from `303.97` to `97.21` Elo; `94.96` for MLP), **yet** production Track A models must be trained and validated per supported engine configuration (or withheld).

---

## 7. Acceptance Gate Scorecard & Go / No-Go Recommendation

| Pre-Registered Contrast | MAE Gain | `%` | CI>0 | RMSE≤ | `|Bias|≤30` | Cov80±5pp | Cov90±5pp | Drift≤20/50 | Overall |
|---|---:|---:|---|---|---|---|---|---|---|
| Track A `ridge_stable_continuous` vs `ridge_context_only` | `+93.20` | `19.25%` | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ | **FAIL (7/8)** |
| Track B `offset_stable_continuous` vs `opponent_only` | `+0.47` | `0.64%` | ❌ | ✅ | ✅ | ✅ | ✅ | ✅* | **FAIL (5/8)** |
| Track B `offset_stable_continuous` vs `offset_result_color` | `-1.40` | `-1.95%` | ❌ | ❌ | ✅ | ✅ | ✅ | ✅* | **FAIL (4/8)** |

### Go / No-Go for Expansion to `2,000+` Games

- **NO-GO** on releasing any numerical EPR replacement into production or launching the `8,000`-game sweep.
- **NO-GO** on expanding **matched-pair Lichess Track B** pregame-rating prediction: `opponent_only` + result/color already achieves `71.75` MAE, and engine features hurt by `1.40` Elo (`CI [+0.06, +2.80]`).
- **CONDITIONAL GO (research only, separate approval required)** for `2,000+` games **only if** the objective is explicitly reframed to:
  1. **Multi-game rolling "Estimated Play Level" (Track A)** aggregating 5–10 games per player to shrink the unusable `1,100+` Elo single-game interval width.
  2. **Engine-specific calibration** trained directly on the exact shipped engine/depth/NNUE (or `Quick` vs `Standard` separate models).
  3. **Wide-mismatch (`|ΔElo| >= 150`) or score-residual TPR diagnostics**, rather than predicting pregame ratings of tightly matched Lichess opponents.
- **Explicit abstention policy recommended for any future prototype:**
  - **Unavailable:** `< 5` evaluated moves, missing PV2/engine provenance, unknown time-control pool, unvalidated engine configuration.
  - **Withhold numerical estimate:** `5–9` evaluated moves.
  - **Low-confidence warning:** provisional opponent/player, `|z| > 4.0` on `>= 2` core continuous features, or extreme rating-band regions (`< 800` or `>= 2300` without multi-game aggregation).

---

## 8. Limitations & Excluded Scratch Files

- Only `19` validation games had `|ΔElo| >= 150`, and only `36/1,000` games ended in draws (`3.6%`).
- Cross-engine compatibility subset remains `20` legacy games (`10` train / `10` val), not a fresh multi-day `WASM Lite D18` sample.
- `api` NDJSON games include `provisional: true` filtering, whereas the `159` reused/prefix games (`133` 8B.1 + `26` prefix) lack explicit provisional metadata.
- Intermediate candidate dump (`expanded_candidates.jsonl`, `11.2 MiB`), raw position cache (`position_cache_d12_mpv2.jsonl`), and resumable JSONL (`expanded_games_features.jsonl`) are kept untracked locally; the frozen manifest, game JSONL, final features, results, scripts, tests, and completed AGY telemetry log are committed cleanly.
