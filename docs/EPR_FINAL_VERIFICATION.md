# ChessLens Phase 8B.2 verification and Phase 8C rating policy

**Decision — withhold numerical estimated ratings in Game Review.** The 1,000-game development study at `35c1fb5` reproduced. None of its three prespecified comparisons passed all gates. A model using moves alone learned a signal about pregame rating in this sample, but its predictions shifted substantially with the engine. With the opponent rating available, engine features added no reliable improvement over the simpler predictors. The results support keeping the 8,000-game sweep on hold.

This audit used the committed development inputs only. It did not request new data, rerun the calibration extraction or open the period reserved from 2026-12-01 onward. The [expanded study](EPR_EXPANDED_CALIBRATION.md) describes the original runs. The verification branch adds an [offline audit](../tests/benchmarks/epr/audit_phase8b2.py), targeted regressions, research cache safeguards and the Phase 8C presentation change.

## 1. Artifact and split verification

I recomputed the SHA-256 of `expanded_games.jsonl` on the Windows checkout. The 2,130,285 bytes matched `44a83a632e10b8bf7604b802a7ae787e9fc5f005ed0bf8628e294bece1fdfa68`. I replayed every sanitized PGN, verified the UCI sequences, results and position-history hashes and checked all 2,000 side rows against their source games. The 1,000 game IDs and 1,000 move hashes were unique. All paired rows agree on split, date, speed, color, identity and reciprocal ratings. All saved legacy EPRs reproduce from the recorded accuracy and result.

| Partition | Games | Eligible sides | Unique accounts | Dates | Games with API provisional status |
|---|---:|---:|---:|---|---:|
| Train | 600 | 1,198 | 896 | June 1–September 26 | 443 |
| Calibration | 200 | 400 | 294 | October 1–30 | 198 |
| Development validation | 200 | 400 | 288 | November 3–29 | 200 |
| Earlier Phase 8B.1 validation, separately reserved | 60 | Excluded | 120 | November 1 | 0 |

All dates are in 2026. The four sets of account IDs were disjoint. No primary game ID or move hash matched the earlier validation set. One training game had three and four evaluated moves respectively, so both sides were excluded. All 266 reused training feature dictionaries matched the earlier snapshot. The recorded study therefore contains 133 reused and 867 newly analyzed games.

**Sampling limits.** The download manifest accounts for 7,471,104 bytes of prior probes and reserve, 6,291,456 bytes of three archive prefixes and 3,845,763 bytes of API responses. The sum is 17,608,323 bytes. The selection arithmetic also reconciles. Of 140 earlier training games and 5,318 new candidates, 184 were dropped for player overlaps. The 5,274 remaining candidates supplied the 1,000 selected games. The original archive bytes, NDJSON responses, candidate dump, per-search log and position cache were unavailable. I could verify the selected files and accounting arithmetic. I could not independently replay collection, exclusions, transfer volume, or historic cache deletion.

The 461 reported API requests sampled games of players drawn from byte-zero monthly prefixes. Random date windows expand time coverage, but the initial accounts still reflect activity near the start of those months. The request caps of 12 or 16 games per account, availability, activity and the probability of meeting a selected player all influence inclusion. Validation spans 24 dates and all 24 UTC hours, yet 166 of 200 games are pool games. Midpoint-band and speed quotas, earlier-game reuse and later-player reservations further alter the mixture. In particular the 133 reused games lack hour fields. These are descriptive results for the selected cohort. No full-population inclusion weights are available.

The parser rejects either player's explicit `provisional: true`. The download manifest lists 424 such exclusions. An omitted flag is interpreted as false in the API path. The 841 API games carry `provisionalKnown` and 159 prefix or reused games lack this evidence. Of those 159, two enter calibration and 157 enter training. The selected files contain no original game-time rating deviation to independently certify stable accounts. The target is the recorded pregame rating in a Lichess speed pool. It reflects matchmaking and prior results. A single completed game does not establish a player's underlying skill or an independent performance rating.

## 2. Independent reproduction

The audit first runs the saved-data evaluator with the committed configuration and compares the serialized result to `expanded_study_results.json`. All 23 model summaries, subgroup tables, calibration quantiles, 11 paired intervals, abstention diagnostics, drift comparisons and three gate scorecards matched. The comparison normalizes JSON keys because penalty values are numeric in memory and strings on disk.

I separately solved eight Ridge fits by Cholesky factorization using training means and population standard deviations. I checked all four headline error measures, the calibration ranks and both validation coverage rates. I independently recomputed nine paired intervals, the Ridge and legacy drift statistics and the eight gate flags for each contrast. The tree and neural models were reproduced through the original evaluator. No engine searches were needed.

| Predictor | MAE | RMSE | Signed bias | 80% coverage / width | 90% coverage / width |
|---|---:|---:|---:|---:|---:|
| Train median | 503.43 | 600.08 | −12.91 | 79.25% / 1659.00 | 92.25% / 2007.00 |
| Context Ridge | 484.22 | 573.33 | +7.58 | 77.50% / 1490.16 | 90.00% / 1799.26 |
| Accuracy-only Ridge | 452.03 | 556.77 | +13.87 | 80.25% / 1539.89 | 91.25% / 1879.49 |
| Stable Ridge, no rating | 391.02 | 477.76 | +13.15 | 75.25% / 1117.99 | 87.25% / 1491.70 |
| Compact MLP, no rating | 377.35 | 465.59 | +20.39 | 75.50% / 1102.86 | 89.00% / 1514.81 |
| Legacy formula | 174.58 | 215.50 | +11.61 | 80.25% / 570.00 | 90.00% / 712.00 |
| Opponent alone | 73.62 | 112.31 | 0.00 | 82.00% / 214.00 | 90.00% / 288.00 |
| Opponent plus fitted result and color | 71.75 | 109.12 | 0.00 | 80.00% / 208.63 | 90.00% / 284.63 |
| Opponent plus stable engine correction | 73.15 | 109.72 | −0.08 | 78.50% / 203.79 | 86.50% / 262.49 |

**Model selection.** The evaluator checks game pairs before eligibility filtering. Columns are explicitly selected, with the opposite player's rating excluded from the no-rating track. The no-rating features still encode game outcome and move context. The known-rating model fits the residual of player rating minus opponent rating, adding the opponent back with fixed coefficient one. The grouped training folds contained 240, 240, 240, 240 and 238 sides. I verified that each game and each account appears in only one fold. Ridge penalties were selected on those folds, and the scaler is fitted within each training subset. The calibration and validation rows do not enter these fits. The saved config records the intended design, but the commit alone cannot establish when every candidate was chosen. Comparisons across many models on the same development validation cohort are exploratory. The earlier 20-game compatibility set had already informed feature selection.

**Uncertainty.** The saved paired intervals use 2,000 resamples of 200 whole games with replacement, seed 20261231. Both sides travel together. Because accounts recur across games, I repeated the three gate comparisons by resampling connected player components, retaining the row-weighted metric. There were 93 validation components, with at most four games per component. The reported intervals condition on fixed fitted models and the selected cohort.

| First model minus baseline | Δ MAE | Game bootstrap 95% | Player-component sensitivity 95% |
|---|---:|---:|---:|
| Stable Ridge minus context | −93.20 | [−128.02, −61.01] | [−136.30, −51.60] |
| Stable offset minus opponent | −0.47 | [−3.41, +2.50] | [−3.29, +2.41] |
| Stable offset minus result and color offset | +1.40 | [+0.06, +2.80] | [−0.17, +2.91] |

The third comparison loses its apparent statistical significance when repeated players are grouped. The known-rating model still fails to show incremental benefit. Its MAE was 54.27 versus 52.25 for the result and color baseline in 181 games with a rating gap under 150. In the 19 wider-gap games it was 253.02 versus 257.50. Such slices depend on a hidden target and cannot select a model at prediction time. Opponent-only errors cancel in pairs, so its zero aggregate bias is algebraic.

**Conformal calibration.** The row-level ranks are 321 and 361 of 400 absolute calibration errors. Stable Ridge radii were 559.0 and 745.9 points. The alternative one-side and game-maximum ranks are 161 and 181 of 200. The evaluator records these alternatives while the gate uses row intervals. I also checked simultaneous two-side coverage using the game-maximum radii. Stable Ridge covered both players in 73.0% and 88.5% of validation games. Stable offset covered 79.0% and 86.0%. The 200 calibration games represent only 97 connected components. Within-game dependence, repeated accounts, sampling and time shift undermine an exchangeability guarantee. Treat measured coverage as descriptive.

Overall bias hides serious failures. Stable Ridge averaged +440.62 points under 800 and −775.87 at 2600+. Its nominal 80% and 90% intervals covered only 4 and 12 of 28 sides at 2600+. Bullet bias was −177.39 and classical bias +238.00. The MLP still underpredicted the highest band by 767.38 on average. The short-game and outlier rules withheld 13 of 400 sides, and stable Ridge MAE on the remainder rose to 394.50. These results offer little basis for a trustworthy numerical display.

## 3. Cross-engine drift and acceptance

Using the same fitted weights and training scalers, I matched the earlier Native D12, Native D18 and WASM Lite D18 rows by game and side. The sample contains 20 games, including 10 earlier training games and 10 earlier validation games. Nine of the 20 also appear in expanded training. The validation-only drift uses the earlier 10-game cohort. The 95th percentile is the 38th sorted absolute difference of 40. The gate requires mean ≤20 and p95 ≤50 points.

| Estimator | D12 → Native D18 mean / p95 | D12 → Lite D18 mean / p95 | Native D18 → Lite D18 mean / p95 |
|---|---:|---:|---:|
| Full Ridge, no rating | 58.40 / 118.75 | 74.54 / 194.61 | 67.63 / 195.38 |
| Stable Ridge, no rating | 46.34 / 115.85 | 39.84 / 92.61 | 45.33 / 124.70 |
| Compact MLP | 37.41 / 96.20 | 30.75 / 71.75 | 42.81 / 122.85 |
| Stable offset | 3.61 / 7.09 | 2.96 / 7.91 | 2.85 / 7.31 |
| Legacy formula | 13.00 / 40.00 | 12.72 / 31.00 | 14.93 / 42.00 |

The stable no-rating model's validation-only D12 → Lite mean was 47.38. Affine adjustment using earlier training games reduced it to 44.91, with p95 still 81.82. All six tested no-rating transfer candidates failed. The low drift of the known-rating model partly reflects the fixed opponent anchor. The comparisons use single-thread fixed-depth snapshots. They do not establish compatibility for browser scheduling, adaptive searches or other builds.

The eight checks require ≥5% and ≥10 points of MAE gain, a positive lower bound for improvement, no RMSE increase, absolute overall bias ≤30, both coverages within five percentage points and passing D12 → Lite drift. Stable Ridge passed **7/8**, failing drift. Stable offset passed **5/8** against opponent alone, failing the two gain thresholds and the confidence bound. It passed **4/8** against result and color, also failing RMSE. The configured subgroup bias limit of 75 and minimum subgroup sizes are outside the eight flags. No band has 100 independent validation games. The extreme errors would preclude support even if the transfer issue were resolved.

## 4. UCI and cache verification

The corrected extraction path passes the FEN side to the shared UCI parser and reads the best move as a string. The regression harness uses the actual engine-core and chess-core modules with synthetic response lines. It checks positive and negative centipawns, mate sign, multiple PVs, lower-depth updates, ponder, both checkmate winners and stalemate. A missing move in a playable position now fails explicitly. The recorded starting-position sanity check alone would have missed a Black-perspective bug.

At the audited commit the research position key included engine, network, search settings, classification version and move history. The parser correction did not change any of those fields. A cache created before the correction could survive unless cleared. Completed game reuse also relied on the ID alone. The research extractor now uses a parser-specific namespace, history-sensitive position keys and a separate game fingerprint covering moves, assignment and metadata. Unversioned snapshots remain available for offline evaluation. They cannot silently seed new extractions. New cache tests check the old key and changes in search parameters, history, labels and split. This is independent of the browser review cache.

The evaluator now checks canonical dates, the sealed boundary, reciprocal opponent features and color before fitting. It refuses an incomplete eligible pair, preventing a one-sided game from splitting across folds. Engine comparisons reject missing, duplicate or mismatched rows rather than silently taking an intersection. The saved inputs still reproduce exactly. These tests do not reconstruct the historical raw UCI stream or prove which temporary cache entries were deleted.

## 5. Phase 8C presentation

After both accuracy values are available, Game Review displays **Estimated rating unavailable** once with the explanation “One game gives too little evidence to estimate a player’s rating reliably.” This applies to rated, unrated, short and restored reviews. The summary still shows both accuracies, names and classification counts. The page still passes the analyzed moves to the evaluation graph and other analysis components.

Fresh reviews no longer compute or persist numerical EPR. The database type accepts optional legacy fields. A compatible cached review restores its accuracy, plies and provenance without copying those fields into presentation state. Existing records remain usable without a migration or a cache-version bump. The legacy formula stays in analysis-core for research. No player or opponent rating is substituted. Engine, AI Coach and review settings retain their shipped defaults.

## 6. Future Estimated Play Level proposal

Treat this as a distinct research question. Define the target as a range of play quality over several completed games within one time-control pool, measured against an independent reference. Establish the reference with deeper matched analysis and blinded assessments of decision quality. If the intended target is established account strength, validate separately against historical pregame labels with verified stability. A public label should state which question the measure answers.

- Compare chronological windows of 5, 10 and 20 games per player with a single-game baseline. Aggregate eligible decision quality, difficulty and repeated error patterns. Limit the weight of any one long game and report the number of games and evaluated decisions. Separate opening familiarity, forced moves, time losses and opponent strength. Test an opponent-free model first.
- Lock each window before its outcome period. Keep entire accounts and connected game groups in one partition. Exclude overlapping windows across partitions. Use development-only training and calibration with independent later participants. Compare within-player repeatability and between-player discrimination. Measure whether adding games narrows intervals without degrading coverage.
- Validate separately on actual WASM Lite Fixed, Native and adaptive review paths. Require adequate independent players per supported subgroup, transfer within the 20/50-point limits, meaningful gains over context baselines, acceptable tail bias and calibrated intervals of useful width. Report abstentions and performance by pool and length. Withhold a range where evidence is sparse or engine provenance is unsupported.

This proposal requires separate approval. The independent period remains reserved.

## 7. Verification commands and results

Use the pinned workspace packages and a Python 3.14 environment with python-chess, httpx and pytest. From the repository root run

```text
python -B tests/benchmarks/epr/audit_phase8b2.py
python -B -m pytest -q tests/benchmarks/epr/test_phase8b2.py tests/benchmarks/epr/test_epr_pipeline.py
node --test tests/benchmarks/epr/test_epr_uci.mjs
pnpm typecheck
pnpm test:packages
pnpm test:web
pnpm build:web
graphify update .
```

The offline audit passed. The Python EPR suite passed 13 tests and the UCI harness passed three. The targeted web run passed 16 tests included in the full 90-test web suite. Package tests passed 38. Workspace typechecks, production build and Graphify passed. The built Game Review chunk contains the unavailable message and the old numerical label is absent.

The API suite passed all 34 tests using the existing API virtual environment and the SHA-256-verified Stockfish 19 executable from the Phase 6 worktree. From `apps/api`, set `STOCKFISH_SMOKE_BINARY` to that executable and run `python -B -m pytest -q`. The first run without that variable skipped six opt-in tests. The final run included them. Python reported dependency deprecation warnings for python-chess and Starlette. The verification used targeted native smoke searches only.
