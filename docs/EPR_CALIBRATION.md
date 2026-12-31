---
type: research-design
project: ChessLens
domain: Algorithms & Calibration
status: phase8a-complete-awaiting-review
updated: 2026-12-31
baseline_commit: f687dd7
branch: agy/phase8-epr-calibration
---

# Phase 8A — EPR Audit & Calibration Dataset Preparation

> [!important] Phase 8A Scope & Constraints
> - **Baseline:** `integration/phase6-baseline` (`f687dd7`)
> - **Branch:** `agy/phase8-epr-calibration` (isolated worktree)
> - **No Production Changes:** Production EPR formulas, `packages/*`, `apps/*`, defaults (`WASM Lite`, `Fixed Depth`, `qwen3:8b`), and frozen holdouts remain unchanged.
> - **No Large Archive Download:** Only a small offline **12-game pilot** (`475` searched positions, native Stockfish 19 `d=12, multipv=2`) was executed to validate the extraction, feature, telemetry, and evaluation pipeline.

---

## 1. Audit of Existing EPR & Accuracy Pipeline

### 1.1 Production Formulas (`packages/analysis-core/src/index.ts`, `packages/shared-config/src/index.ts`)

1. **Score normalization & Win%:**
   - `CP_CLAMP = 1500` (`[-1500, +1500]`).
   - $\text{Win\%}_{\text{White}}(cp) = \frac{100}{1 + e^{-0.00368208 \cdot \text{clamp}(cp, -1500, 1500)}}$, with `mate > 0 -> 100.0`, `mate < 0 -> 0.0`, `mate === 0 -> 50.0`.
   - $\text{WPL}_i = \max(0, \text{Win\%}_{\text{before}} - \text{Win\%}_{\text{after}})$ (mover perspective).
2. **Per-move & aggregate game accuracy:**
   - $\text{Acc}_i = \text{clamp}(103.1668 \cdot e^{-0.04354 \cdot \text{WPL}_i} - 3.1668,\ 0,\ 100)$.
   - `GameAccuracy = round_1((A + H) / 2)`, where $A$ is arithmetic mean and $H$ is harmonic mean floored at `1.0` per move (`computeGameAccuracy`), evaluated over non-book, non-forced moves in `computeReviewSummaryStats`.
3. **Estimated Performance Rating (`computeEstimatedPerformanceRating`):**
   $$\text{EPR}_S = \text{round}\left(\text{clamp}\left(R_{\text{opp}} + 400 \cdot (W_S - 0.5) \cdot 0.5 + (\text{GameAccuracy}_S - 75) \cdot 12,\ 400,\ 3000\right)\right)$$
   - Defaults `opponentElo` to `1500` when missing.
   - `AccuracySummaryCards.tsx` displays `"Exp. EPR: N/A"` when the opponent is unrated or evaluated non-book/non-forced move count is `< 5`.

### 1.2 Root Cause of Unrealistic Estimates (Including Both Players Receiving `EPR 400`)

Four compounding structural flaws explain unrealistic outputs:

1. **Fixed `75%` accuracy pivot across all rating brackets and complexities:**
   - In the documented real beginner game (`M3STAA (320) vs Zer1x_04 (265)`, `1-0`, accuracies `52.0%` / `49.7%`):
     - White: $265 + 100 + (52.0 - 75) \times 12 = 89 \xrightarrow{\text{clamp}} 400$
     - Black: $320 - 100 + (49.7 - 75) \times 12 = -83.6 \xrightarrow{\text{clamp}} 400$
   - Because the `(GameAccuracy - 75) * 12` slope penalizes every accuracy point below `75%` by `-12` Elo regardless of pool or game volatility, **both** winner and loser floor at `400` in typical sub-600 games.
2. **Opponent-Elo anchor dominance (inversions):**
   - In `morphy_opera_brilliancy` (`2450 vs 2050`, `1-0`), at `d=12` pilot analysis White achieved **`90.1%`** accuracy and Black **`78.1%`** (checkmated on move 17), yet production EPR gave **Black `2387` > White `2331`** (`+56` higher for the losing side!). At `d=18` (`accuracy_audit_postfix.json`), White `97.9%` received **`2425`** vs Black `86.0%` **`2492`**. The `R_opp` anchor (`+400` gap) overrides the `200`-point result adjustment (`400 * 0.5 * 1.0 = 200`).
3. **Complexity & tactical-sharpness blindness:**
   - `club_kings_gambit_tactical` (`1240 vs 1210`, `1-0`) produced `46.0% / 44.0%` accuracy and EPR **`962 / 768`** (`-278 / -442` below pregame rating) purely because a sharp King's Gambit depresses accuracy for both players simultaneously.
   - Conversely, quiet high-accuracy draws (`master_qgd_draw`, `2710 vs 2695`, `97.0% / 97.4%`) inflate both players to **`2959 / 2979`**, and short winning endgames (`endgame_promotion_checkmate`, `1850 vs 1820`, 13 plies, `100% / 100%`) inflate to **`2220 / 2050`**.
4. **Hardcoded `1500` fallback on unrated games & `CP_CLAMP = 1500` saturation:**
   - `unrated_short_stalemate` (`None vs None`, 5 plies) computes **`1148 / 1800`** internally before UI gating hides it as `N/A`.
   - Clamping centipawns and mates to `±1500` treats dropping from `+2500` to `+1600` as zero loss (`WPL = 0`, `Acc = 100`).

---

## 2. Measurable Calibration Target & Proxy-Label Limitations

Two distinct estimands must **not** be conflated:

1. **Primary Target (Single-Game Expected Rating Proxy — Track A & Track B):**
   - Given engine-derived move quality features from a single rated game (within a specific rating pool and time-control pool), predict the **expected pregame rating** of the evaluated player among established, non-provisional players in that pool.
   - **Track A (`noOpponentRating`):** Uses only move quality, position complexity, tactical errors, game length, color, and result. **Does not use opponent Elo.** Directly answers *"What rating bracket does this single game resemble?"* and works on unrated games / Play vs Bot.
   - **Track B (`withOpponentRating`):** Adds `opponentRating` (only when genuinely rated; never defaulted to `1500`) alongside `opponentObserved` metrics (`opponentGameAccuracy`, `opponentMeanWpl`, `opponentBlunderRate`).
2. **Limitations of Pregame Ratings as Proxy Labels:**
   - **High single-game variance:** A player's rating summarizes dozens/hundreds of games; any single game can be played `±300–600` Elo above or below their rating due to tilt, fatigue, opening familiarity, or tactical luck.
   - **Opponent-matching tautology:** In paired online matchmaking, `opponentRating` is typically within `±50–150` Elo of `evaluatedRating`. A naive `opponentRating + 400*(score - 0.5)` baseline therefore looks artificially accurate (MAE `140` on our pilot!) even with zero chess analysis. Models in Track A (`noOpponentRating`) must be evaluated separately from Track B (`withOpponentRating`).
   - **Pool & era drift:** Lichess Glicko-2, Chess.com Glicko, and FIDE Elo differ in mean and variance by hundreds of points and drift across years. Calibration models must remain **pool-specific** and **time-control-specific** (`bullet`, `blitz`, `rapid`, `classical`).
   - **Provisional/bot/sandbagging noise:** Games involving bots (`BOT`), unrated games, aborted games, or large rating diffs/high RD must be filtered from primary calibration fitting.
   - **Disclosure requirement:** Even after Phase 8B calibration, any single-game estimate must be labeled as an **estimated game performance / bracket**, never an official or exact player rating.

---

## 3. Openly Available Dataset Sources (No Large Archives Downloaded)

Inspected via lightweight HTTP `HEAD` / index checks only (no archive downloaded):

- **Primary recommended source:** Lichess Standard Rated Database (`CC0`), index at `https://database.lichess.org/standard/list.txt` (`167` monthly `.pgn.zst` archives from `2013-01` through `2026-11`).
- **Observed archive sizes (`HEAD Content-Length`):**
  - `2013-01`: `16.9 MiB` (small, but early-era rating pool shift — suitable for pipeline tests only)
  - `2014-01`: `106.3 MiB`
  - `2020-01`: `13,111.6 MiB` (`~12.8 GiB`)
  - `2026-11`: `29,454.7 MiB` (`~28.8 GiB`)
- **Policy:** Do not download multi-gigabyte recent monthly archives without explicit approval. Phase 8B should either use an explicitly approved bounded byte-streamed subset (Python 3.14 stdlib `compression.zstd`) across two distinct recent months (e.g., Month $T$ for `train`/`val`, Month $T+1$ for `frozen_test`) or a pre-approved smaller archive.

---

## 4. Representative Dataset Design (`tests/benchmarks/epr/config.json`)

- **Rating bands (8):** `u800`, `800_1099`, `1100_1399`, `1400_1699`, `1700_1999`, `2000_2299`, `2300_2599`, `2600_plus`.
- **Time-control pools (4, kept separated):**
  - `bullet`: `est < 180 s` (`base + 40 * inc`)
  - `blitz`: `180 <= est < 480 s`
  - `rapid`: `480 <= est < 1500 s`
  - `classical`: `est >= 1500 s`
- **Target size:** `250` games per band × `8` bands × `4` pools = **`8,000` games (`16,000` player-game rows**, balanced White & Black per game).
- **Eligibility filters:** Standard start position only, rated games only (integer `WhiteElo` & `BlackElo`), no `BOT` title, valid legal PGN replayed by `python-chess`, decisive or draw result (`1-0`, `0-1`, `1/2-1/2`). Primary fit requires `>= 12` plies and `>= 5` evaluated non-book/non-forced moves per side; shorter games are preserved separately in the `lt5` / `5_9` short-game reliability buckets.

---

## 5. Candidate Features & Strict Leakage Prevention

Defined in [config.json](../tests/benchmarks/epr/config.json) and computed in [extract_epr_features.mjs](../tests/benchmarks/epr/extract_epr_features.mjs):

- **Forbidden inputs (hard assertion in both JS extractor and Python evaluator):** `evaluatedRating`, `whiteElo`, `blackElo`, `whiteName`, `blackName`, `externalId`, `gameHash`.
- **`featuresNoOpponent` (40 features — Track A):**
  - Accuracy: `gameAccuracy`, `arithmeticMoveAccuracy`, `harmonicMoveAccuracy`, `evaluatedMoveCount`, `bookPlies`, `forcedPlies`, `evaluatedMoveRatio`.
  - Loss distributions: `meanWpl`, `medianWpl`, `p90Wpl`, `maxWpl`, `stdWpl`, `wplIqr`, `meanCpl`, `medianCpl`, `p90Cpl`, `acplCapped500`.
  - Classification rates: `bestRate`, `excellentRate`, `goodRate`, `inaccuracyRate`, `mistakeRate`, `blunderRate`, `greatRate`, `brilliantRate`, `bestMoveMatchRate`.
  - Consistency & volatility: `lateGameWplDelta` (second half − first half), `highLossBurstRate` (consecutive `WPL > 10` moves), `sharpSwingCount` (`|ΔWin%| >= 15`).
  - Complexity & context: `meanLegalMoves`, `meanPvGapWpl`, `criticalPlyRate` (`pvGapWpl >= 10`), `tacticalPatternRate`, `gameLengthPlies`, `isWhite`, `reachedEndgame` (`ply >= 40`), `gameScore`, `endedByCheckmate`, `isDraw`, `isShortGame`.
- **`featuresOpponentObserved` (3 features — no pregame rating required):** `opponentGameAccuracy`, `opponentMeanWpl`, `opponentBlunderRate`.
- **`featuresWithOpponent` (1 feature — Track B only):** `opponentRating` (`null` when unrated, never defaulted to `1500`).

---

## 6. Leakage-Free Splits & Evaluation Protocol

Implemented in [extract_lichess_games.py](../tests/benchmarks/epr/extract_lichess_games.py) (`assign_splits`):

1. **Duplicate removal:** SHA-256 hash of `initialFen + "\n" + uciMoves`.
2. **Player-identity disjointness:** Every player maps to exactly one split (`train` 60%, `val` 20%, `frozen_test` 20%); games connecting players across different splits are dropped so no player appears in more than one split.
3. **Temporal holdout (`--test-after-month YYYY-MM`):** Games in the later UTC month(s) and their participating players are routed strictly to `frozen_test`, preventing temporal leakage.
4. **Frozen test integrity:** Never train, select features, or tune hyperparameters on `frozen_test`. Report results separately by rating pool and time-control pool.

### Baselines & Metrics ([evaluate_epr_estimators.py](../tests/benchmarks/epr/evaluate_epr_estimators.py))

- **Baselines:** `production_heuristic_epr`, `constant_train_mean`, `constant_train_median`, `opponent_elo_plus_score_shift`.
- **Metrics:** `MAE`, `RMSE`, `median_abs_error`, `mean_signed_bias`, per-band `MAE` and signed bias (`by_band`), 80%/90% prediction-interval coverage (`interval_coverage_80` / `90`), and short-game reliability buckets (`lt5`, `5_9`, `10_19`, `20_plus` evaluated moves).
- **Proposed Phase 8B model candidates:**
  1. Regularized linear / Ridge regression (`noOpponentRating` and `withOpponentRating`).
  2. Monotonic spline / GAM accuracy-to-rating curve per time-control pool.
  3. Gradient-boosted trees with quantile regression (`p10`/`p50`/`p90` for empirical 80% uncertainty intervals).
  4. Hierarchical pool/band calibration with empirical-Bayes shrinkage toward the prior on short games (`< 15` evaluated moves).

---

## 7. Phase 8A Pipeline & Pilot Validation Results

### Scripts Added (`tests/benchmarks/epr/`)
- [config.json](../tests/benchmarks/epr/config.json): Calibration specification, bands, pools, features, and metrics.
- [extract_lichess_games.py](../tests/benchmarks/epr/extract_lichess_games.py): Stdlib (`compression.zstd`) + `python-chess` + `httpx` extractor, byte-capped URL streaming, deduplication, leakage-free splitting, and `BenchmarkTelemetry` (`AGY`).
- [extract_epr_features.mjs](../tests/benchmarks/epr/extract_epr_features.mjs): Runs the real `@chesslens/chess-core`, `@chesslens/engine-core`, `@chesslens/analysis-core`, and `planReviewEvaluations.ts` pipeline via Vite SSR against Native Stockfish or WASM Lite/Full, recording full provenance and emitting live v2 `AGY` telemetry.
- [evaluate_epr_estimators.py](../tests/benchmarks/epr/evaluate_epr_estimators.py): Leakage guard + baseline metric evaluator.

### Pilot Run Provenance & Throughput (12 Local Fixture Games, 475 Positions)
- **Self-tests:** `extract_lichess_games.py --self-test` (zstd roundtrip, dedup, player/temporal disjointness) and `evaluate_epr_estimators.py --self-test` (metrics, coverage, leakage guard) both passed.
- **Engine provenance:** `Stockfish 19` native (`buildSha256: 45bc8e4969147db9c2eb533810637994619bff0eacc81ccfd9854394901bcbd0`, `nn-1a298aa575a0.nnue`, `depth=12`, `multipv=2`, `threads=1`, `hashMb=32`, `analysisMode=fixed`, `classificationVersion=2`, `positionCacheVersion=2`).
- **Performance:** `15.45 s` wall time, `475` searched positions (`39.6` avg/game), `28.85 ms` mean position latency, **`30.74 pos/s`** single-thread, `21,723,978` nodes.
- **Artifact sizes:** `pilot_games.jsonl` (`21,215 B`, `~1.77 KB/game`), `pilot_features.json` (`46,142 B`, `~3.85 KB/game`), `pilot_baseline_eval.json` (`6,590 B`).

### Pilot Baseline Comparison (`22` Rated Rows; `2` Unrated Rows Excluded)

> [!warning] Diagnostic Pilot Only
> These 12 curated fixture games span multiple eras and lack uniform time-control pools. Do **not** draw calibration conclusions from `n = 22`; numbers below validate the harness and quantify existing failure modes.

| Estimator | `n` | MAE | RMSE | Median AE | Signed Bias |
|---|---:|---:|---:|---:|---:|
| `production_heuristic_epr` | 22 | `220.00` | `240.96` | `228.50` | `+110.27` |
| `constant_mean` | 22 | `470.99` | `624.87` | `402.50` | `0.00` |
| `constant_median` | 22 | `466.36` | `627.78` | `395.00` | `+60.45` |
| `opponent_elo_plus_score_shift` | 22 | `140.00` | `152.52` | `165.00` | `0.00` |

On this pilot, `production_heuristic_epr` shows `+110.27` overall bias (`-198.67` in `1100_1399`, `+278.67` in `2000_2299`, `+266.50` in `2600_plus`, `+113.00` in `u800`) and `+80` Elo worse MAE than the pure `opponent_elo_plus_score_shift` baseline that ignores Stockfish altogether.

---

## 8. Estimated Full Phase 8B Benchmark Requirements

Extrapolated linearly from measured pilot throughput (`39.6 pos/game`, `30.74 pos/s` 1t native `d=12, mpv=2`) and Phase 6B native worker scaling (`3.21×` at `4×1t`, `5.37×` at `8×1t`):

| Workload (`8,000` games, `~316,800` positions) | Raw + Feature Disk | Est. Wall Time (`1×1t`) | Est. Wall Time (`4×1t`, `~0.98 GiB` RSS) | Est. Wall Time (`8×1t`, `~1.74 GiB` RSS) |
|---|---:|---:|---:|---:|
| Primary sweep (`d=12, multipv=2`, native) | `~45 MB` raw (`~10 MB` `.gz`) | `~2.9 hr` | `~53 min` | `~32 min` |
| Sensitivity subset (`1,000` games, `d=18, mpv=3`, native `1.52 pos/s` 1t from Phase 6B) | `~6 MB` raw | `~7.2 hr` | `~2.2 hr` | `~1.3 hr` |

- **Host readiness:** `345.1 GB` free disk easily fits extracted data and features. Memory headroom (`~2.85 GiB` free at pilot time on a `16 GiB` laptop) favors **`4×1t`** (or sequential `2×1t`) when desktop apps are active; avoid `8×1t` unless sufficient free RAM is confirmed.

---

## 9. Readiness & Next Step

Phase 8A preparation is complete and ready for **independent Codex review** before launching any Lichess subset download or Phase 8B full feature sweep.
