# ChessLens Phase 8B.1 independent development audit

**Decision — approve only a bounded development expansion after source and memory checks.** The 200-game study is reproducible. The saved train and validation sets are separated correctly. Several protections were incomplete for future inputs. This branch repairs those paths and adds offline regression tests. I would hold the 8,000-game sweep and any numerical EPR release.

**Scope.** Audited `9543fa5` on `codex/phase8b-development-audit`. The earlier [methodology audit](EPR_METHODOLOGY_AUDIT.md) and [development study](EPR_DEVELOPMENT_STUDY.md) provide the claims checked below. All computations used existing development artifacts in `tests/benchmarks/epr/`. I did not fetch archives, run Stockfish, inspect the reserved period starting 2026-12-01, tune a model on that period or change production. The study estimates recorded pregame Lichess ratings from completed games. It cannot establish stable playing strength or assign an independent rating to the quality of one game.

## 1. Verification and remaining blockers

| Severity | Finding at the audited commit | Disposition |
|---|---|---|
| High | Full game membership and player overlap could evade the evaluator after filtering short sides. Date ordering was enforced in the selector only. | Fixed before eligibility filtering. Rechecked saved rows and adversarial cases. |
| High | The range downloader buffered the entire HTTP response before checking size and could silently ignore bad UTF-8. | Fixed with streamed range checks, strict decoding and empty-shard rejection. Historical transfer counts remain manifest evidence. |
| High | The first-hour sample, unknown provisional status and engineered quotas limit the population claim. | Open. Require documented sampling and as-of eligibility before expanding. |
| High | Native D12 predictions drift materially on Lite D18. The observed residual model advantage is inconclusive. | Open. Validate each supported configuration and compare with strong non-engine baselines. |
| Medium | Duplicate game IDs with changed participants or dates could be treated as exact duplicates. Invalid source tags and missing clocks could enter. | Fixed for the strict source path. |
| Medium | The bootstrap silently truncated mismatched arrays and weighted games equally even when only one side qualified. | Fixed for row-level MAE with whole-game resampling. Existing paired results reproduce exactly. |
| Medium | Training residual quantiles were labeled diagnostic, but they lack independent calibration and hide extreme-band misses. | Open. Require separate calibration and external validation. |
| Medium | Local zstd ingestion still materializes the compressed file and decoded text. Prefix decoding can use the clean portion of an incomplete frame. | Limit to bounded shards. Require complete independently verifiable units for representative sampling. |

### Pipeline checks and corrections

- **Fitting.** `evaluate_epr_estimators.py` partitions explicit train and validation rows, refuses unknown splits and fits constants, conditional medians, standardization, Ridge and boosted trees on train. The saved metrics reproduce from that procedure. A regression shifts validation labels and the corresponding paired opponent ratings by 500. The training constant's signed bias shifts by −500. Validation can still influence model selection through repeated comparisons. The 60 games are development evidence.
- **Isolation.** `extract_lichess_games.py` reserves later participants and repeat-line hashes before earlier games. `select_dev_manifest.py` uses the November boundary and excludes the sealed period. I checked all 200 source IDs, 200 distinct hashes and exactly one White and one Black feature row per game. The 140 training games cover August 1 and September 1, with 277 player IDs. All 60 validation games are November 1, with 120 player IDs. The sets are disjoint. Identity means normalized account name, with no cross-account or historical alias verification.
- **Reproduced defect.** A validation side sharing a training participant could be hidden by setting its eligible count to four. The old check saw only the surviving side. The new `validate_development_pairs` checks all participants, dates, side identity, shared game metadata, speed and reciprocal opponent ratings first. It rejects missing or duplicated sides, shared identities including case variants, reversed or equal dates and out-of-window development inputs. The selector and offline audit check repeated hashes. The feature file alone lacks move hashes, so repeat-line validation still depends on the game manifest.
- **Leakage.** The matrices use 40 base features, three optional observed-opponent features and one explicit opponent rating. The no-rating matrix excludes the rating column. I verified both sides against source labels and that the sanitized PGNs omit ratings, names and changes. The top-level fields still carry targets, band, identity, legacy EPR and opponent ratings. Joining the paired rows exposes each target through the opposite rating. Keep the existing one-side allowlist and never flatten raw rows. The evaluator now rejects duplicate JSON keys. The feature extractor requires sanitized PGN and compares parsed moves, start and result with the saved record. Previously it could fall back to raw PGN. The optional observed-opponent block uses chess behavior, a potential matchmaking proxy.
- **Source validation.** The strict parser now requires a Lichess site prefix, a rated event prefix and a recognized clock. It checks parser errors, standard starts, legal moves, result tokens, speed conflicts, title, player names, rating bounds and calendar dates. Same-ID records with changed players, date or speed now quarantine. A synthetic `Unrated` event, an unrelated host ending in `lichess.org` and a missing clock reproduce the earlier acceptance gaps. The deduplication check compares game identity and analysis-relevant metadata. A repeated move sequence with a different official game ID can remain within one partition.
- **Transport.** `fetch_dev_sample.py` now checks HTTP 206, the requested range, identity encoding and bounded body length before decoding. Tests use local responses, including ignored range, short and oversized bodies. The UTF-8 decoder tolerates only an incomplete final character on a partial prefix. Corrupt zstd and empty eligible shards fail. A server can still send bytes before the client closes a rejected response. The session cap is an accounting policy, with no independent network-level guarantee. The prefix path trims at a PGN boundary and validates the result token. It cannot verify the unfinished frame's checksum. The local whole-file path needs a separate streaming change before large-source use.
- **Evaluation.** Interval lengths, finite values, endpoint order and nesting are checked. The bootstrap now rejects missing or mismatched vectors. With two zero-error sides in one game and a single 90-point error in another, the row-weighted mean difference is 30. The previous equal-game mean was 45. Resampling whole games and dividing by the sampled eligible row count preserves the intended metric. All 60 validation games here have two eligible sides.

## 2. Manifest and sampling audit

Both file digests and sizes match the Windows CRLF bytes in `dev_games.manifest.json`. The 20-game compatibility sample is an exact subset. I replayed the sanitized PGNs with python-chess, checked every legal UCI sequence and recomputed each SHA-256 from initial FEN, newline and space-separated moves. The script verifies both colors, player IDs, rating labels, pool and result against the game records. All 400 saved production EPR values match the formula. All 400 have valid PV2 rate 1 and at least five eligible moves. These are saved-feature checks. Search depth, UCI output and engine/network identity cannot be independently authenticated from the aggregates alone.

| File | Bytes | SHA-256 |
|---|---:|---|
| `dev_games.jsonl` | 482,428 | `e289218606af7b15458a138b694ae1410f5937d6dffd53483ce472d3e9ecd1c9` |
| `dev_compat_20.jsonl` | 46,190 | `a7e58b68cfd9fadcbfa641ca3d23ddcd3af3325fe972f1005663a8a9d7f24e56` |

`dev_download.manifest.json` records three 2,097,152-byte responses, each starting at byte zero with a truncated trailing frame. Fresh total 6,291,456 bytes plus the prior 6,355,360-byte allowance equals **12,646,816 bytes**, leaving **4,130,400 bytes** below 16 MiB. The prior figure includes a 4 MiB reserve for an aborted attempt. The three counts sum to 18,878 parsed games. Subtract 616 exclusions and 833 earlier games sharing validation players to obtain 17,429 candidates, split 11,264 and 6,165. The manifest's `postDedupCandidates` is a post-split count. I verified the arithmetic and selected files. The compressed shards, prior network logs and full candidate set are unavailable here. Their hashes, exclusion decisions, sampling seed replay and actual transfer volume remain unverified.

### Selection effects

The archive prefixes cover only the beginning of day one in August, September and November according to the download manifest. Selected records confirm those dates, with no retained UTC time to independently confirm exact hours. Monthly prefix selection gives later hours and dates zero probability. Local time, geography, player availability, tournament scheduling and speed mix can change across the day. A second month with the same UTC window cannot correct that. The training sample includes 18 tournament games and validation has none. Validation is a single day, so date and event effects are confounded. No direction or magnitude of full-month bias can be estimated from these data.

Selection balances pool and **game midpoint** band. It greatly changes the observed mix even relative to the prefix candidates. Classical rises from 87/18,262 games (0.48%) to 30/200 (15%). The under-800 side share rises from 534/36,524 (1.46%) to 36/400 (9%). The 2600+ share rises from 312/36,524 (0.85%) to 26/400 (6.5%). This is useful for stress testing. The aggregate MAE describes this selected sample. A bootstrap within it cannot recover unobserved hours or correct sampling weights.

| Band | Train sides | Validation sides |
|---|---:|---:|
| Under 800 | 25 | 11 |
| 800–1099 | 41 | 17 |
| 1100–1399 | 43 | 18 |
| 1400–1699 | 42 | 19 |
| 1700–1999 | 45 | 18 |
| 2000–2299 | 31 | 19 |
| 2300–2599 | 36 | 9 |
| 2600+ | 17 | 9 |

Only 28 of 32 band × speed cells occur in train and 29 in validation. Both miss rapid 2600+, classical under 800 and classical 2600+. Train also misses classical 2300–2599. Validation has one side each in rapid and classical 2300–2599. Rated headers do not establish game-time rating deviation or non-provisional status. Use recorded pregame rating as the proxy unless independently verified historical eligibility becomes available.

## 3. Reproduction and model interpretation

`audit_development.py` compares the complete saved study with the evaluator rerun on stored features, including band/length metrics, interval scores and all five paired intervals. All four pool slices reproduce, including their separate bootstrap intervals. I also independently solved the 11 Ridge fits using Cholesky factorization, rebuilt both shallow tree ensembles and recomputed the five pooled paired intervals. All matched to published precision. The independent code uses the declared column groups, with separate fit and resampling implementations. It uses 2,000 draws of 60 sorted game IDs with replacement, seed 42, both sides kept together and zero-based endpoints 49 and 1949.

| Development predictor | MAE | RMSE |
|---|---:|---:|
| Train median | 492.09 | 587.99 |
| Color and result median | 495.70 | 588.77 |
| Context Ridge | 471.52 | 571.42 |
| Accuracy-only Ridge | 432.66 | 547.81 |
| Own engine + context Ridge | 393.33 | 489.34 |
| Own engine + complexity + context Ridge | 373.59 | 465.59 |
| Same without outcome | 364.77 | 451.18 |
| Full plus observed opponent | 378.38 | 491.33 |
| Own engine + complexity + context trees | 408.02 | 507.16 |
| Legacy EPR on D12 inputs | 160.38 | 200.42 |
| Opponent alone | 67.57 | 99.08 |
| Opponent + fixed ±200 score shift | 166.03 | 182.55 |
| Opponent + result and color Ridge | 78.02 | 105.62 |
| Opponent + result, color and accuracy Ridge | 80.01 | 107.81 |
| Opponent + own engine + context Ridge | 89.64 | 119.06 |
| Opponent + own engine + complexity + context Ridge | 86.90 | 116.41 |
| Same plus observed opponent | 91.48 | 120.99 |
| Opponent + engine + complexity + context trees | 105.91 | 138.11 |

| Paired MAE difference, first minus second | Points | 95% interval |
|---|---:|---:|
| Own full Ridge − median | −118.51 | [−183.64, −52.03] |
| Own full Ridge − result median | −122.12 | [−186.59, −54.45] |
| Own trees − own full Ridge | +34.44 | [−16.43, +84.33] |
| Known full Ridge − opponent alone | +19.33 | [+7.19, +32.05] |
| Known full Ridge − legacy | −73.48 | [−95.37, −51.35] |
| Own full Ridge − context Ridge, additional audit contrast | −97.93 | [−159.43, −37.41] |

The last comparison is useful evidence that move features add information without a rating anchor in this sample. The tree interval crosses zero, so the reported disadvantage cannot establish overfitting by itself. The pool-specific known Ridge beats legacy only in bullet, by 1.02 points. It loses in blitz, rapid and classical by 4.48, 38.89 and 1.14 points respectively. This corrects the generalization in the study's per-pool prose. Validation has only 10–21 games per speed.

### Residual Ridge and matchmaking

The exploratory model is \(O + f(X)\), with opponent rating \(O\) fixed at coefficient one. Fit \(f\) on training targets \(Y-O\) using the 40 base columns and a penalized standardized linear fit with an unpenalized intercept. This keeps the anchor out of the penalty and shrinks the estimated correction. All four published penalty diagnostics reproduce.

| Penalty | MAE | RMSE | Bias | Δ vs opponent | 95% interval |
|---:|---:|---:|---:|---:|---:|
| 10 | 67.93 | 94.03 | +1.72 | +0.37 | [−6.97, +7.79] |
| 50 | 66.54 | 93.14 | +0.65 | −1.03 | [−7.62, +5.51] |
| 200 | 65.96 | 93.86 | +0.27 | −1.61 | [−6.78, +3.60] |
| 1000 | 65.97 | 95.92 | +0.04 | −1.60 | [−4.47, +1.35] |

The median rating gap is 44.5 across all games and 41.5 in validation. The validation correlation between opponent and target is 0.986. Opponent-only signed errors cancel exactly across both players. The fixed-offset model with penalty 200 improves MAE by only 2.4% versus that anchor. Its MAE is **0.27 points higher** than an offset model using only result and color at the same penalty, with interval [−2.64, +3.19]. Against offset plus context the difference is +0.25 [−2.64, +3.18]. Against offset plus result, color and accuracy it is +0.13 [−2.68, +2.95]. These extra comparisons use the existing diagnostic penalty, with no further search.

For the 55 games with gap below 150, opponent-only and residual MAE are 49.60 and 50.16. The five wider-gap games give 265.20 and 239.69. The small overall gain is concentrated there. No evidence yet supports incremental engine value in the known-opponent track. The four penalties were explored on the same validation cohort. The intervals hold the fitted model and selected sample fixed and omit selection uncertainty. Use train-only model selection, a separate calibration partition and new development validation before a decision. The hidden rating gap is suitable for evaluation only.

## 4. Estimator sensitivity to engine changes

I fit each model once on the 280 Native D12 training rows and applied the same coefficients and scaling to the three saved feature sets joined by game and side. No per-engine refit. All 20 matched games have both sides, with 10 training and 10 validation games. The table shows mean absolute prediction change, maximum absolute change, mean signed change (destination minus source) and validation-only mean absolute change in rating points. The residual diagnostic uses penalty 200. The legacy row uses the saved formula outputs.

| Change | Estimator | Mean absolute | Maximum | Signed | Validation only |
|---|---|---:|---:|---:|---:|
| Native D12 → Native D18 | Own full Ridge | 88.85 | 265.69 | −4.24 | 103.65 |
| | Known full Ridge | 19.93 | 56.36 | −1.54 | 20.46 |
| | Residual | 5.07 | 18.26 | −0.11 | 3.80 |
| | Legacy | 13.00 | 76 | −7.25 | 15.60 |
| Native D12 → WASM Lite D18 | Own full Ridge | 120.10 | 447.19 | +51.07 | 97.08 |
| | Known full Ridge | 22.05 | 74.17 | +7.65 | 18.53 |
| | Residual | 5.29 | 14.49 | +0.47 | 4.85 |
| | Legacy | 12.72 | 84 | +5.78 | 13.70 |
| Native D18 → WASM Lite D18 | Own full Ridge | 88.90 | 429.32 | +55.31 | 66.22 |
| | Known full Ridge | 18.70 | 77.40 | +9.19 | 13.49 |
| | Residual | 4.75 | 31.88 | +0.58 | 4.01 |
| | Legacy | 14.93 | 79 | +13.03 | 17.60 |

Opponent-only drift is zero by construction. The low residual drift reflects the fixed anchor and strong shrinkage. It provides little evidence for engine portability in the no-rating model. The D18 comparison changes engine and network, and the saved WASM run uses a single-thread Node wrapper. Browser worker scheduling, cached positions and adaptive escalation are outside this experiment. Keep separate configuration identities. Validate on the actual review path or withhold estimates for that path. Verify build, NNUE, book, classification, pass, search and cache provenance before combining runs.

## 5. Bias, uncertainty and abstention

| Validation slice | Sides | Own full MAE / bias | Known full MAE / bias | Residual MAE / bias | Opponent MAE |
|---|---:|---:|---:|---:|---:|
| Under 800 | 11 | 519.74 / +292.45 | 85.42 / +57.38 | 52.29 / −6.38 | 71.45 |
| 2600+ | 9 | 718.25 / −718.25 | 148.40 / −140.03 | 91.81 / −10.26 | 82.44 |
| 5–9 eligible moves | 5 | 579.61 / −470.95 | 76.87 / −58.77 | 61.42 / +19.22 | 75.20 |

The own model underpredicts every 2600+ side. Its 10–19 move group has 16 sides and bias +244.66, while 99 sides at 20+ have bias +25.44. There are no below-five examples. The short and extreme groups are too small to estimate reliable subgroup performance. Strong central shrinkage and case mix are plausible explanations. The data cannot separate their causes.

| Model | 80% coverage / width | 90% coverage / width |
|---|---:|---:|
| Own full Ridge | 78.33% / 1084.28 | 85.83% / 1363.83 |
| Known full Ridge | 85.83% / 283.35 | 90.83% / 379.54 |
| Residual 200, additional diagnostic | 80.83% / 206.70 | 88.33% / 276.75 |
| Opponent alone | 80.00% / 206 | 88.33% / 288 |

Widths use absolute residual quantiles from the same training rows used to fit. The residual diagnostic uses the same rank rule. The own 80% interval misses seven of nine 2600+ sides and four of eleven under-800 sides. Even its 90% interval misses four of nine at 2600+. Nominal overall coverage can hide unusable intervals. For future calibration, use a disjoint player and game partition, one preselected focal side per independent game or a game-level maximum for simultaneous coverage. Assess temporal drift, weighted coverage, interval score and width on a separate development partition. Avoid claiming conditional guarantees from pooled coverage.

**Product recommendation.** Support an unavailable state for fewer than five eligible moves, missing evidence, unknown pool, unvalidated engine settings and inputs outside demonstrated support. For 5–9 moves withhold a numerical estimate until separately validated. For longer games consider a low-confidence range only if calibrated and sufficiently narrow. Avoid hiding large errors through clipping. A no-rating estimate with a thousand-point interval is unlikely to be useful. A known-opponent estimate should disclose how much comes from the opponent anchor. None of these recommendations changes production.

## 6. Proposed Phase 8B.2 gates and budget

1. **Source check first.** Identify an already sampled or frame-indexed modern rated source with known inclusion probabilities, stable game and account IDs, complete records and timestamps. Use only approved months before December 2026. Sample across dates, weekdays and weekends and all UTC hours. Verify speed, activity, tournament, rating and termination distributions. Use random selection within a documented frame. Avoid arbitrary compressed byte offsets or repeated byte-zero requests. If a suitable source cannot be obtained within budget, stop. Use a natural sample for estimates and separately weighted rare-cell supplements. Keep both sides together. Count attrition by split, player, pool and band before extraction.
2. **1,000 retained development games.** Use a new independent sample to test distribution shift, reserving later development windows and all their players first. Use roughly 60% training, 20% interval calibration and 20% development validation, with player-disjoint training folds for model selection. Treat the existing 200 as exploratory. Require exact integrity checks and report missing cells. Compare opponent alone, offset plus result, offset plus context, accuracy-only, regularized linear and spline models before richer features. Lock the primary contrasts and candidate penalties before scoring.
3. **Expand toward 2,000 only after a second review.** Increase independent participant and rare-cell coverage. Use a matched production-engine development subset to check drift, and measure sample-specific throughput and RAM before choosing a wider run. Gate any cross-engine transfer on mean absolute prediction change ≤20 points and 95th percentile ≤50, with validation on the production path. Otherwise train separately or abstain. Keep the independent period sealed throughout. Do not use development labels to judge the final release.
4. **Decision criteria.** Require at least a 5% and 10-point MAE gain versus the strongest eligible non-engine baseline with a positive lower paired 95% improvement bound, no RMSE increase, absolute bias ≤30 overall and ≤75 in supported bands. Require 80% and 90% empirical coverage within five points of target, improved interval score and a prespecified useful width. Report abstentions at equal coverage. Treat fewer than 100 independent subgroup games as descriptive. Require at least 200 for initial subgroup error claims. Even 2,000 games at 20% validation average only 12.5 focal games per cell under ideal balance. The larger study should be justified by measured attrition, uncertainty and a feasible sampling frame.

### Resource assumptions

The observed prefix cost is 6,291,456 / 18,262 ≈ 345 compressed bytes per eligible candidate before selection. Assuming 10% or 2% net yield, 1,000 retained games need about 3.45 or 17.25 MB, and 2,000 need about 6.9 or 34.5 MB. These are planning scenarios. The actual selection retained 200 of 18,262, equivalent to 31.5 MB per thousand at that rate. Rare strata can cost more. Request a new cumulative ceiling of 16 MiB initially, including probes and retries, with a separate approval to extend to 32 MiB total. Stop on budget exhaustion. The old 16 MiB accounting has only 4,130,400 bytes remaining and does not authorize new downloads.

| Saved extraction | Observed time | 1,000 games at observed mix | 2,000 games |
|---|---:|---:|---:|
| Native D12, 200 games | 399.86 s | 33.3 min | 66.6 min |
| Native D18, 20 games | 584.22 s | 8.1 h | 16.2 h |
| WASM Lite D18, 20 games | 1100.14 s | 15.3 h | 30.6 h |

These are serial projections excluding setup, retries and model selection. The first run used 13,579 searches, the paired runs 1,256 each. The mixes differ. A 30-game two-engine D18 check would cost about 42 minutes at the observed per-game rates. Start with a small bounded batch and reforecast from actual position counts.

The saved peak Node RSS is 238.4, 173.8 and 171.5 MiB respectively. It excludes separate child processes and does not establish total peak RAM. The reported 1,354–1,481 MiB free during earlier runs falls below the shipped 2,048 MiB reserve alone. Under the review pool rule, one worker needs at least 2,432 MiB available before ancillary costs. Require sufficient free RAM for the reserve, one 384 MiB worker and measured Node, Python and browser overhead. Start with one thread, 32 MiB hash and small streamed batches. Pause if the reserve would be breached. The standalone extractor bypasses the production coordinator. No parallel forecast is justified here.

## 7. Reproduction and verification

From the repository root, use the ChessLens API Python environment with Python 3.14, python-chess, httpx and pytest. The audit script reads only named development files and writes no results over the originals.

```text
python -B tests/benchmarks/epr/audit_development.py
python -B -m pytest -q -p no:cacheprovider tests/benchmarks/epr/test_epr_pipeline.py
python -B tests/benchmarks/epr/extract_lichess_games.py --self-test
python -B tests/benchmarks/epr/evaluate_epr_estimators.py --self-test
node --check tests/benchmarks/epr/extract_epr_features.mjs
graphify update .
```

The original five targeted tests passed. The revised suite passed 10 tests with one python-chess event-loop deprecation warning. Both self-tests, the offline reproduction, JS syntax check and Graphify update passed. The script records reproducible calculations for the residual diagnostics, ablations and paired prediction drift. The saved engine and dataset artifacts remain intact. No live network or new engine behavior was verified. The next stage requires approval.
