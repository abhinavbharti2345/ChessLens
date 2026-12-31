# ChessLens Phase 8A independent EPR methodology audit

**Decision — hold the calibration sweep.** The pilot reproduces as a pipeline check. Before fitting, establish the population, repair the split and evaluation boundaries, and validate production feature parity. The next scope worth approving is a small, development-only source and engine study.

**Scope.** I audited `4d2b3eadbe283416b1e1a3c891c21863dce380a1` in `codex/phase8-methodology-audit`. I used independent Python calculations, legal PGN replay, synthetic inputs to the actual Python functions, and archived engine output. I ran both Phase 8A script self-tests. I inspected public Lichess metadata only. No archive, new engine search, calibration fit, frozen test evaluation, or production change was needed. All source line references below are at the audited commit.

## Findings in priority order

| Severity | Finding | Required fix before proceeding |
|---|---|---|
| Critical | The evaluator fits constants on the scored rows by default. Its CLI takes all splits together. | Require explicit, nonempty training data and a separate scoring partition. Lock preprocessing, model choice and calibration before final access. |
| Critical | The split admits pre-cutoff and undated test games. Optional move-hash deduplication conflates different games and misses conflicting IDs. | Deduplicate by source identity, validate dates, reserve later games first and enforce player and game isolation. |
| High | Numeric headers alone qualify as rated. Established status and pool membership are unverified. | Use a verified modern frame and game-time eligibility. Downgrade the estimand if stability cannot be observed. |
| High | Paired records expose each other's target. The current key checks miss alternate and nested paths. | Enforce a typed, per-track allowlist and physically separate labels and audit metadata. |
| High | Byte-capped downloads can silently return empty or partial data. Prefix selection, attrition and quotas can distort the population. | Use complete, probability-sampled records with explicit rejection and retention counts. |
| High | The native depth-12 pilot differs from shipped WASM Lite Fixed. Mode metadata can claim adaptive analysis on a fixed search. | Validate against the deployed path and keep incompatible feature distributions separate. |
| High | Opponent rating and a rating-gap filter make the task partly a matchmaking prediction. Eight thousand games leave thin test cells. | Compare matched baselines and paired ablations within each track. Size claims by independent held-out games. |
| Medium | The metric helper accepts malformed interval inputs. Short games, forced moves and missing PVs can look deceptively precise. | Validate uncertainty inputs, track availability, and set abstention and subgroup rules in advance. |
| Medium | Parallel speed and memory projections transfer a different workload to a serial extractor. | Budget from measured batches and keep the shipped memory reserve. |

## 1. Formula and pilot reproduction

### What the current estimate measures

In `packages/analysis-core/src/index.ts:35–101,263–324` and `packages/shared-config/src/index.ts:65–67`, the engine score is White-relative. Clamp centipawns to ±1500 and compute White's percentage as `100 / (1 + exp(-0.00368208 × cp))`. Mate scores map by sign to 100, 0 or 50 for zero. Black uses the complement. The mover's win-probability loss (WPL) is the positive part of before minus after, in percentage points. A delivered mate overrides the post-move score. A drop from +2500 to +1600 gives zero WPL after clipping. Centipawn loss (CPL) also saturates, with nonzero mates mapped to ±1500.

Move accuracy is `clamp(103.1668 × exp(-0.04354 × WPL) − 3.1668, 0, 100)`. Book and forced moves receive 100. Review takes the arithmetic and harmonic means of eligible moves, floors each harmonic input at 1, averages the two means and rounds to one decimal. The store excludes book and forced moves, falling back to all moves for a side with none eligible. An empty list returns 100. I independently reproduced WPL and move accuracy to within 0.0000001 on all 491 saved controlled Native Fixed plies in Phase 6C. The pilot stores only aggregates. Its 24 pairs of rounded component means are consistent with the saved game accuracies.

For game accuracy \(A\), score \(S\) of 1, 0.5 or 0, and opponent rating \(O\), the implemented EPR is

```text
round(clamp(O + 200 × (S − 0.5) + 12 × (A − 75), 400, 3000))
```

The result adjustment is +100, 0 or −100. Missing opponent rating internally becomes 1500. The UI requires an opponent rating and at least five eligible moves for that side. See `apps/web/src/features/game-review/store/useGameReviewStore.ts:74–105`, `components/AccuracySummaryCards.tsx:47–60` in the same feature, and `apps/web/src/pages/GameReview/index.tsx:592–593`.

- **Floor.** The example in `docs/EPR_CALIBRATION.md:42–45` yields raw 89 and −83.6 at accuracies 52.0 and 49.7, so both display 400. For those ratings, the raw winner estimate hits the floor at accuracy ≤77.9167 (approximately) and the loser at ≤90.00 before rounding. The saved `low_elo_checkmate` pilot has 78.8 and 54.3, giving 411 and 400. The separate Lite depth-18 audit gives 454 and 400 at 81.5 and 55.6. The example demonstrates the mechanism. Its particular accuracies and the frequency of double floors in real games remain unverified.
- **Inversion.** Before rounding and clipping, winner minus loser is `200 − (winner rating − loser rating) + 12 × (winner accuracy − loser accuracy)`. For `morphy_opera_brilliancy`, the 400-point gap exceeds the combined 200-point result and 144-point accuracy offsets. White gets 2331 against Black's 2387. The separate depth-18 figures are 2425 and 2492. This is a property of the opposing anchors. A player can win despite weaker moves. This example gives no population error rate.
- **Context.** The King's Gambit gives 962 and 768, errors −278 and −442. The QGD draw gives 2959 and 2979. The 13-ply promotion fixture gives 2220 and 2050 from two 100 accuracies. The formula has no explicit complexity or sample-size adjustment. These examples cannot isolate the causal effect of sharpness. The five-ply unrated stalemate produces internal values 1148 and 1800, both gated by the UI.

### Independent check of saved rows

Inputs are in `tests/benchmarks/epr/`. Both original fixture files matched the SHA-256 values in `pilot_games.manifest.json` on this Windows checkout. I replayed all 12 records in `pilot_games.jsonl`, checked the move sequences and recomputed the 12 unique hashes from initial FEN, newline and space-separated UCI moves. I matched both colors by game and hash to `pilot_features.json`. All 24 EPRs reproduced from the result, opposite color's header and saved accuracy. The separate depth-18 examples come from `tests/benchmarks/accuracy_audit_postfix.json`, stage `std_lite_d18_run1`.

There are 491 plies, 28 book, 10 forced and 453 evaluated. For every non-book move with more than one legal choice I included its before and after position indices once per game. The per-game counts in file order are 66, 62, 34, 14, 40, 38, 14, 6, 49, 49, 45 and 58, totaling **475**. The book counts came from the saved rows and matched the archived reviews. This reproduces the position plan in `apps/web/src/features/game-review/utils/planReviewEvaluations.ts:13–34`.

I excluded the two unrated rows and computed prediction minus header rating, mean absolute error, root mean squared error, median absolute error and signed mean. All four saved baseline summaries and every populated band and length bucket match `pilot_baseline_eval.json` at stored precision. The last row below is an additional calculation. Units are rating points.

| Predictor | Rows | MAE | RMSE | Median AE | Bias |
|---|---:|---:|---:|---:|---:|
| Production formula on pilot features | 22 | 220.00 | 240.96 | 228.50 | +110.27 |
| Constant sample mean 1774.55 | 22 | 470.99 | 624.87 | 402.50 | 0.00 |
| Constant sample median 1835 | 22 | 466.36 | 627.78 | 395.00 | +60.45 |
| Opponent + 400 × (score − 0.5) | 22 | 140.00 | 152.52 | 165.00 | 0.00 |
| Opponent alone | 22 | 65.45 | 125.01 | 30.00 | 0.00 |

Production MAE by eligible moves is 285.00 for 5–9 (4 rows), 216.80 for 10–19 (5) and 201.23 for 20+ (13). The rated sample has no rows below five. Signed biases include −198.67 at 1100–1399 and +278.67 at 2000–2299, each based on three rows. No 800–1099 example exists. The two constants were fitted in sample. The result-shift baseline uses ±200, twice production's result term. With both colors included, the two opponent-only errors sum to zero for each game. The result shifts also cancel. Zero bias here is algebraic.

**Evidence limit.** The 11 nominally rated games include historical and constructed examples, a custom start and a 400-point mismatch. Two of the 12 starts are custom. All dates are missing, pools unknown and games unassigned. There are 24 distinct name strings, with no verified player histories. The two input fixture hashes establish file provenance only. These data support arithmetic and compatibility checks only.

## 2. Define the target before sampling

**Primary estimand.** Given the completed game, predict the player's recorded pregame Lichess rating in that exact speed pool among eligible established accounts in a specified modern period. Under squared loss the target is the conditional mean. Under absolute loss it is the conditional median. Specify the latter for an MAE-led study and report mean bias separately. The label is a noisy proxy for established skill. It depends on prior games, rating uncertainty and the pool. It is available for supervised evaluation after the game, with the evaluated rating withheld from prediction.

The standard archive example includes Glicko-2 ratings and rating changes but no game-time rating deviation (RD). Lichess defines provisional status by RD above 110. A present-day account lookup can reflect future play and account survival. Require an as-of record for both participants, or use a documented prior-only history rule with sufficient lookback and explicitly call it a proxy. Left-censored histories and unknown RD need their own counts. A minimum game count cannot certify RD. If neither is available, narrow the claim to **recorded pregame rating among sampled rated games**. [Lichess archive format](https://database.lichess.org/) · [Lichess provisional ratings](https://lichess.org/faq#provisional) · [Rating system](https://lichess.org/page/rating-systems)

**Single-game performance** needs a separate definition. A player's usual rating can be unchanged across an excellent and a poor game. A win against one opponent supplies one outcome and cannot identify a stable performance rating. For a game-quality product, define a move-quality percentile against a training-only reference matched on pool, length and pre-move difficulty. Report the number of opportunities and uncertainty. Validate against independent deeper evaluations or blinded move judgments, with repeated games per player to separate within-player variation from between-player skill. A rating residual measures surprise relative to an account, with no independent proof of performance. No transfer to unrated, bot, OTB or other platform games follows from this study.

**Matchmaking.** Conditioning on a gap ≤300 guarantees opponent-only absolute error ≤300. It also selects games using the hidden target, a condition unavailable for an unknown player at inference. In the fixtures, removing the single 400-point gap takes opponent-only MAE from 65.45 to 32.00, result-adjusted MAE from 140.00 to 134.00 and production MAE from 220.00 to 219.20. Use the natural eligible game distribution as primary, then report gap slices and a matched-only sensitivity analysis. Separate tournament and ordinary pairings, report target and opponent correlations, and evaluate against opponent alone. A low error in the known-opponent track may mainly describe who gets paired together.

## 3. Feature and leakage audit

I checked all 24 rows against the three exact feature lists in `tests/benchmarks/epr/config.json` and traced the inputs in `extract_epr_features.mjs:173–321,394–494`. The per-ply classifier consumes moves, scores, legal choices, best-move status and tactics. I found no evaluated rating, rating change or prior EPR used to generate the 40 base or three observed-opponent features. The one explicit opponent rating is isolated in its own dictionary **and** duplicated at row level. This finding applies to the present extraction path.

| Fields checked | Interpretation and required treatment |
|---|---|
| `gameAccuracy`, `arithmeticMoveAccuracy`, `harmonicMoveAccuracy` | Three closely related summaries of the same moves. Retain one for the simplest baseline. All can be 100 with no eligible evidence. Use an availability flag and abstain for zero. |
| `evaluatedMoveCount`, `bookPlies`, `forcedPlies`, `evaluatedMoveRatio`, `isShortGame` | Exposure and exclusions. The short flag is count <10, distinct from the five-move UI threshold. Book takes precedence over forced. Retain counts and test sensitivity to opening-book version. |
| `meanWpl`, `medianWpl`, `p90Wpl`, `maxWpl`, `stdWpl`, `wplIqr` | Engine-dependent loss distribution. Quantiles use floor of \(p(n-1)\), including the lower middle for even counts. Standard deviation uses divisor \(n\). Empty lists give zeros. Tail summaries are unstable on short games. |
| `meanCpl`, `medianCpl`, `p90Cpl`, `acplCapped500` | Mover-relative nonnegative differences after score clipping. The last caps each loss at 500 before averaging. Mate and decisive positions can saturate. Compare with and without this correlated family. |
| `bestRate`, `excellentRate`, `goodRate`, `inaccuracyRate`, `mistakeRate`, `blunderRate`, `greatRate`, `brilliantRate`, `bestMoveMatchRate` | The first eight partition evaluated moves up to rounding. The final rate compares played UCI with best UCI and can overlap other tiers. Drop one redundant rate for linear fits. Check rare counts and version the classifier. |
| `lateGameWplDelta`, `highLossBurstRate`, `sharpSwingCount` | Second half minus first half of eligible moves, adjacent eligible pairs with both losses >10 divided by possible pairs, and absolute swings ≥15 including gains. These are sequence and exposure signals. The halves can straddle chess phases. Compare counts with rates. |
| `meanLegalMoves`, `meanPvGapWpl`, `criticalPlyRate`, `tacticalPatternRate` | Legal choices and the pre-move top-two probability gap describe opportunity. Critical means gap ≥10. Missing second PV becomes zero and resembles an equal choice. Track valid PV count, use missing values and gate incomplete searches. Tactical patterns depend on play and analysis. Separate these from pre-move difficulty. |
| `gameLengthPlies`, `isWhite`, `reachedEndgame` | Completion context and color. The endgame flag is simply ≥40 plies. Rename it or replace it with a defined material-based phase. Length can encode early resignations and time losses. |
| `gameScore`, `endedByCheckmate`, `isDraw` | Completed-game outcome, final SAN ending in `#`, and a deterministic draw flag. Legitimate only for a post-game task. Include an outcome-free comparison. Result can reflect time forfeits or resignations. |
| `opponentGameAccuracy`, `opponentMeanWpl`, `opponentBlunderRate` | Observed opponent play without an explicit rating. This can proxy opponent skill and matchmaking. Keep as an optional block in both tracks, separate from own-play-only results. It has the same short-game and engine caveats. |
| `opponentRating` | Allowed only in the known-opponent track, from the other player's verified pregame header. Missing values route to the no-rating model. Never substitute 1500 as a measured rating. |

### Failure paths and regression tests

- **Critical fit boundary.** `evaluate_epr_estimators.py:94–126,148–165` uses `fit_rows or rated`. Omission and an empty training list both fit on evaluation labels. The CLI ignores split membership. It can mix pools and include test rows during selection. The pilot contains no frozen rows. Require explicit partitions and fail on empty training, overlap, unassigned rows, or an unsupported pool. The training job should have no test-label access. Fit scalers, imputers, spline knots, category maps, shrinkage priors and feature selection on training folds only. Use development validation for selection and a disjoint calibration subset for intervals.
- **Direct and indirect leakage.** The five-name checks in `extract_epr_features.mjs:293–320` and `evaluate_epr_estimators.py:84–91` omit even `externalId` and `gameHash` from the configured ban. A synthetic base dictionary containing `ratingBand`, `currentProductionEpr`, `whiteRatingDiff` and a nested `evaluatedRating` passed the Python guard. On every rated pilot row, the opposite row's `opponentRating` equals this row's target. A join, pivot or paired tensor can recover it exactly. The evaluated band is already a coarse label. The legacy EPR combines the opponent, accuracy and score and usually exposes the opponent anchor by inversion away from clamps. Keep it exclusively for comparison.
- **Raw headers and metadata.** `extract_lichess_games.py:151–178` preserves ratings, changes and normalized PGN. `packages/chess-core/src/index.ts:288–326` reads both names, ratings, result, event, date, opening and clock headers. A rating change depends on the outcome and rating system, and can reveal rating differences and uncertainty. Block both changes, postgame ratings, rating gaps, target-derived buckets, player and game IDs, hashes, site, title, event, raw text, timestamps, engine timings, sources, split and eligibility flags from the design matrix. Use source, speed and date only for routing, sampling or audit. Use sanitized moves and explicit approved context. Treat postgame labels and PGN annotations as privileged metadata.
- **Enforcement.** Export a flat numeric schema per track from one side at a time, using an exact allowlist, types, finite ranges and explicit missingness. Keep the side/game key outside the matrix for grouping and scoring. Reject unknown, nested or duplicate fields. Test by perturbing names, target, rating changes, IDs, legacy EPR and future metadata while holding the game and eligibility fixed. Both matrices must be unchanged. Altering only opponent Elo may change one known-track column. Check that swapping colors swaps the correct labels and that neither side can import the other row. Rebuild engine features from the same move stream after header redaction.

## 4. Deduplication and split integrity

The script self-test passes, including one duplicate and one cross-split edge. `extract_lichess_games.py:191–323,450–469` deduplicates only with `--assign-splits`. Its hash identifies a line of play. Distinct games can have identical moves, especially short games. Conversely, changed moves under the same site ID survive. The first record wins even when later metadata conflict. The parser accepts the final URL segment without validating the game ID. The pilot's unique hashes are a property of those fixtures.

The split assigns one bucket per lowercased player name. With reliable names, retained rows have disjoint participants, and the feature extractor emits White and Black together with the game split. Missing placeholders, renamed accounts and ambiguous names defeat identity guarantees. The date rule reserves all players in later months for test, then assigns remaining names 60/20/20. Earlier games whose endpoints both belong to test also enter test. Missing dates take the same path. A valid temporal holdout requires every test date to be later than development.

**Reproduced probes.** I called `assign_splits` with unique hashes for the same pair in January, February and an undated game, with cutoff February 2026. All three became `frozen_test`. A fourth record with the first ID and a new hash survived. A fifth with a different ID and the second hash disappeared. Case differences in player names were normalized. A synthetic January set of 8,000 games with unique names `w0,b0` through `w7999,b7999`, unique hashes and seed 42 produced the following counts.

| Input | Train | Validation | Test | Dropped |
|---|---:|---:|---:|---:|
| 8,000 January games | 2,896 | 326 | 333 early | 4,445 |
| Same input plus 4,000 February games reusing the first 4,000 pairs with new hashes | 1,442 | 157 | 4,156 early + 4,000 late | 2,245 |

For independent endpoints without forced players, expected retention is \(0.6^2+0.2^2+0.2^2=44\%\), with retained shares 81.8%, 9.1% and 9.1%. With early endpoint fraction \(q\) forced late, the approximate early probabilities of retention in train, validation and test are \([0.6(1-q)]^2\), \([0.2(1-q)]^2\) and \([0.2+0.8q]^2\). At half forced, those become 9%, 1% and 36%. Real pairing and repeat participation violate endpoint independence. Frequent players, tournament clusters and sparse bands can be affected differently. These are stress tests, with no measured population attrition.

**Replacement.**

1. Require a stable source-qualified game ID and normalized account identifiers for both sides. Validate one official game per ID and quarantine conflicting records. Recompute canonical start and UCI hash as a secondary check. Retain genuine distinct games with matching moves. Group exact repeat lines into one partition or exclude cross-partition repeats under a documented rule. Measure their impact on short-game coverage.
2. Verify full UTC dates and declared speed. Freeze a probability sample of later months first. Remove earlier games involving either test participant. Allocate earlier development windows to validation, interval calibration and training, excluding any endpoints already reserved for later windows. Quarantine missing or invalid dates. If all-participant disjointness costs too much, sample fewer repeat users or expand the frame. Report a separate chronological returning-player study only if approved.
3. Assign a game once, then emit exactly two distinct sides with the same split and provenance. Retain both even if one side is ineligible for scoring. Enforce pair counts, distinct source IDs, disjoint sets of **all** participants, strict dates and no shared repeat groups. Check these again after feature extraction. Seal a manifest of source versions, seed, exclusions and split hashes. Keep test labels outside development.
4. Tabulate before and after counts and retention per pool, target band, color, month, game length, rating gap, activity and event type. Compare player-weighted and game-weighted distributions and the share lost to repeat players. A split with enough total games can still leave a band empty. The strict target is generalization to later games with unseen participants.

## 5. Lichess ingestion and sampling

### Eligibility and speed

`extract_lichess_games.py:35–93,101–178,329–340` correctly implements the 40-increment duration estimate and boundaries at 180, 480 and 1500 seconds. My checks at 179/180, 479/480 and 1499/1500 switched pools as expected. PGN uses seconds. `5+3` means five seconds plus three seconds per move and maps to bullet at 125 seconds. Five minutes plus three is `300+3`, blitz at 420. The script folds 0–29 seconds into bullet, including `0+0`. Lichess separates UltraBullet there. Exclude UltraBullet from the four-pool study, reject invalid clocks, and quarantine unknown or conflicting speed tags. The archive's illustrative PGN itself has a Bullet event and `300+0`. Cross-check both fields and record disagreements. [Lichess time controls](https://lichess.org/faq#time-controls) · [Archive sample](https://database.lichess.org/)

- `isRated` tests for two integers. A synthetic `Casual Blitz game` with numeric headers passed as rated. Require a verified rated source and reconcile the event, variant and result with the source. The substring `lichess` in a filename is insufficient provenance. Standard start and explicit BOT titles are filtered by default. Validate names, identity, reasonable rating bounds, known terminal status and resolved UTF-8. Account for time losses, resignations, aborts and missing outcomes separately. The script defaults to one ply and never enforces the configured 12 plies, five evaluated moves or 300-point gap.
- A legal-prefix replay is insufficient. With a declared result, `1. e4 e5 2. e4 1-0` generated a parser error and still yielded a two-ply record. A truncated `1. e4 e5 2. Nf3` yielded three plies under the header result. Both accepted missing names as `?`. Reject parser errors and incomplete records, require a matching movetext result and compare replay with the stored start, moves and header. Validate the calendar, since `2026.13.12` became `2026-13`. The integer parser also drops signed positive changes such as `+1` while accepting `-4`. Keep changes out of features and parse signs correctly if used for source auditing.
- Use the exact band boundaries from `config.json` after range validation. The code's open-ended extremes otherwise absorb impossible values. Record counts of eligible players, games, and both player rows separately. Explicitly assess provisional, bot and missing-data exclusions by band.

### Archives and truncation

I checked the official monthly directory byte counts and game counts against `config.json`. The four size estimates agree after rounding. No monthly data were fetched. [Lichess standard directory](https://database.lichess.org/standard/) · [Monthly game counts](https://database.lichess.org/)

| Month | Compressed MiB | Games |
|---|---:|---:|
| 2013-01 | 16.9 | 121,332 |
| 2014-01 | 106.3 | 697,600 |
| 2020-01 | 13,111.6 | 46,800,709 |
| 2026-11 | 29,454.7 | 95,146,393 |

The two small early archives can test parsing. The population, clock mix, rating distributions and available annotations may differ over time. The official notes date PGN clock comments to April 2017. The directory gives total games, with no evidence of current band frequencies or how many accounts meet the stability criteria. I did not measure era drift or modern tail prevalence.

`extract_lichess_games.py:373–474` hashes local archives with `read_bytes()` before streaming. This allocates the full compressed file. The URL path accumulates up to 5,000,000 bytes by default, then calls a single-frame decompressor and catches all exceptions as empty text. The cap bounds the saved prefix, with possible network read-ahead and no decompressed-size bound. The game cap breaks individual input loops, so multiple sources can exceed it.

**Offline reproduction.** I replaced `httpx.stream` with a local response and ran the actual CLI entry point into temporary directories. With Python 3.14 `compression.zstd`, a 95-byte complete frame containing one two-ply PGN produced one row. At 94 bytes the same frame produced zero rows and successful completion. Two complete concatenated copies at 190 bytes produced one row with deduplication disabled. The single decompressor stops at the first frame. The local fixture was a PGN with `Event` set to `Rated Blitz game`, WhiteElo 1500, BlackElo 1530, Result `1-0` and movetext `1. e4 e5 1-0`, compressed with `zstd.compress`. This probe says nothing about actual monthly frame boundaries.

**Fix.** Stream the checksum and bounded incremental multi-frame decoding. Check frame completion, checksum where available, strict decoding and complete PGN boundaries. Keep only records from verified complete units. Fail loudly for empty, truncated or corrupt input and distinguish an intentional partial sample in the manifest. Record actual bytes, hashes, source version, frame and game counts, reject reasons and cap status. Add tests for multi-frame input, partial final frames and games, invalid UTF-8, zero output and global limits. Start only at verified frame boundaries.

### Sample design

Prefer a verified, already indexed or pre-sampled modern source with complete games, known inclusion probabilities and a documented population. Sample several recent months across days and UTC hours, with a strictly later reserve. Use seeded random selection within defined strata, or a uniform hash of official game IDs over an enumerated frame. A random hash of a prefix still samples only that prefix. A player export, tournament collection, public study or API convenience sample is useful for engineering checks with its own selection limits. A monthly prefix can overrepresent one time window or event. No suitable small probability sample has been verified yet.

Start with a natural distribution sample to measure pool, band, gap and activity frequencies. For rare cells, stratify by a randomly designated focal side (or a deterministic seed-based color choice) before outcome inspection. Count each game once against that quota, retain both rows and use the correct side-specific inclusion weights for population reporting. Keep a natural-distribution test or use prespecified probability weights. Report balanced macro results alongside population-weighted results. Never select a prediction model using the player's true band. If the frame or probabilities are unavailable, describe the observed sample and restrict claims accordingly.

## 6. Engine compatibility from saved matched games

`apps/web/src/stores/useSettingsStore.ts:35–39`, `packages/shared-config/src/index.ts:39–44,93–108` and `apps/web/src/features/game-review/utils/reviewEngine.ts:21–52` specify Standard, Balanced, WASM Lite, Fixed. Standard requests depth 18 and MultiPV 3. Game Review caps MultiPV at 2. Actual WASM variant and worker count depend on browser capabilities. Adaptive starts at depth 12, MultiPV 2, then selectively deepens adjacent positions. Optional Native uses Full. Search order, transposition state and resource plan can affect results even at equal nominal depth.

`tests/benchmarks/epr/extract_epr_features.mjs:18–36,100–159,360–386,394–470` uses one sequential UCI process and resets between games. It supplies the initial FEN and prior moves. The pilot records Stockfish 19 Native, depth 12, MultiPV 2, one thread, 32 MiB hash, fixed, classification and position-cache versions 2. The binary hash matches the Phase 6B sweep. The advertised network is `nn-1a298aa575a0.nnue`. The pilot lacks a verified network digest. WASM choices use single-thread Node wrappers and hash the script. The mode argument only changes provenance, while the search always uses a single fixed pass. Reject unsupported modes. The fallback uses FEN alone for draw checking and does not pass the production history-aware origin and adaptive pass tracking. Compare `useGameReviewStore.ts:356–382` and `packages/analysis-core/src/adaptive.ts:72–110`. Require complete depth and PV evidence or an explicit terminal exception.

I matched the 12 pilot IDs, starts and complete UCI sequences against cold records in `tests/benchmarks/phase6c/results/{controlled,balanced}/reviews.jsonl.gz`. The comparisons use the same 453 eligible moves, mean absolute differences across 24 side summaries and 22 rated EPRs. WPL denotes the absolute difference of each side's mean WPL. EPR was recomputed using identical ratings and outcomes. The pilot has no per-move labels for a depth-12 comparison.

| Pair | Accuracy pp, mean / max | Mean WPL difference, pp | EPR points, mean / max | Same move labels |
|---|---:|---:|---:|---:|
| Pilot Native d12 vs controlled Native d18 Fixed | 1.38 / 6.5 | 0.369 | 17.55 / 78 | Unavailable |
| Pilot Native d12 vs Balanced WASM Lite d18 Fixed | 1.33 / 7.9 | 0.355 | 16.73 / 95 | Unavailable |
| Controlled Native vs WASM Full, Fixed | 0 / 0 | 0 | 0 / 0 | 453/453 |
| Controlled Native vs WASM Full, Adaptive | 0 / 0 | 0 | 0 / 0 | 453/453 |
| Controlled Native Fixed vs Adaptive | 0.79 / 3.5 | 0.209 | 9.95 / 42 | 348/453 |
| Balanced Native Full vs WASM Lite, Fixed | 0.95 / 3.3 | 0.286 | 12.50 / 40 | 336/453 |
| Balanced Native Full vs WASM Lite, Adaptive | 0.70 / 3.1 | 0.221 | 9.18 / 37 | 333/453 |
| Balanced WASM Lite Fixed vs Adaptive | 0.67 / 2.1 | 0.188 | 8.41 / 25 | 346/453 |

Controlled Full used two workers, one thread each, 32 MiB hash and the same advertised network family. Balanced Native used 3–4 workers and Lite used 6–8 with `nn-61e7af4bb97d.nnue`. All target depths were 18 at MultiPV 2. Controlled results demonstrate parity on this corpus. The practical contrasts combine network, worker, scheduling and mode effects. No single factor can be assigned the whole difference. The 95-point maximum is a legacy formula difference on one fixture, with no implication for achieved calibration error.

**Phase 8B gate.** Use the real review pipeline to generate the reference features. On a development-only matched subset, compare Native Full d12 and d18, then WASM Full and Lite with the same position histories, search budgets and worker plans where possible. Compare production Standard separately, including actual ST/MT variants and adaptive escalation. Record exact binary, WASM and NNUE digests, engine options, book, classifier, depth per position, mode, worker count, hash, cache state, pass, origin and missing-PV flags. Test repetition and terminal positions, ties, tactical losses, short games and repeated runs. Check every feature's paired drift and resulting prediction and coverage shifts. Keep separate models or fit a training-only correction on matched games and validate on independent players. Require direct validation for each supported configuration. Never silently use a native proxy for unverified Lite data.

## 7. Coverage, models and evaluation

### How much evidence does 8,000 buy?

Eight bands × four pools × 250 games means 8,000 **retained** games if each game fills one focal quota. Two sides yield 16,000 rows, with shared positions and outcomes. A split of 60/20/20 at the game level gives 150 training, 50 validation and 50 test games per cell before eligibility exclusions. Dividing validation gives only 25 each for selection and interval calibration. With 8,000 input games and the original independent-endpoint split, expected test coverage is about 10 games per cell under ideal balance. Real cells need measured counts.

The table gives approximate 95% half-widths for coverage at nominal probability \(p\), using \(1.96\sqrt{p(1-p)/n}\). These are planning approximations for independent games, in percentage points. Repeated accounts and uneven weights reduce effective sample size. Simultaneous claims across 32 cells require more evidence.

| Independent test games per cell | 80% interval coverage | 90% interval coverage | Retained games for 32 cells at 20% test |
|---:|---:|---:|---:|
| 50 | ±11.1 | ±8.3 | 8,000 |
| 100 | ±7.8 | ±5.9 | 16,000 |
| 200 | ±5.5 | ±4.2 | 32,000 |
| 250 | ±5.0 | ±3.7 | 40,000 |
| 400 | ±3.9 | ±2.9 | 64,000 |

Use 8,000 for exploratory pooled modeling and preliminary pool-level comparisons. Mark cells below 100 independent games descriptive. Aim for at least 200 for subgroup error estimates, 250 for initial coverage checks and 400 or more for tighter claims. Count distinct participants, game clusters and effective weighted size. Re-estimate sample size from the development variance of paired error differences and desired detectable gain. If a rare subgroup cannot meet the threshold, restrict supported scope or collect more. Pooling with shrinkage can stabilize estimates while leaving uncertainty about individual cells.

### Candidates and comparisons

Use the same eligible rows and split for all comparisons within a track. Route by verified pool and speed. Start with separate speed models, or share coefficients with explicit pool interactions and report each pool separately. Select features and hyperparameters on development folds only. Log the data version, seed, schemas, fit IDs, parameters and out-of-fold predictions.

| Track | Baselines | Incremental questions |
|---|---|---|
| A — no rating | Training median and mean per pool, result-only conditional median by color and outcome, then length and color without engine data | Add own accuracy, richer own engine features, complexity, observed opponent play and outcome in separate blocks. How much do own moves add beyond context? |
| B — known opponent | Opponent alone, opponent + score shift of ±200, a training-fitted opponent and result regression, and the legacy EPR on the same engine path | Add each engine block to the strongest opponent and outcome baseline. Remove opponent rating and result separately. Does analysis improve on matchmaking alone? |

Also compare own-play-only with the observed-opponent block, and features available before each move with post-move labels. Match samples when disabling inputs. Report full versus reduced model changes in absolute error, bias and interval score by gap, pool and length. Use a training-only shuffle of engine features within pool and length as a negative control. Check that a target permutation removes predictive signal. Do not use target bins as predictors or fit a correction conditioned on the unknown true band.

1. **Regularized regression.** Begin with standardized ridge for the conditional mean. Compare penalized median or Huber regression for robustness. Include prespecified length and complexity interactions and plot coefficients and held-out residuals. Tune penalty with player-disjoint development folds.
2. **Generalized additive model.** Use penalized smooths of accuracy, loss, opportunity and log move count, with a small number of interactions. Plot fitted curves and data support. Compare constrained and unconstrained accuracy effects. A hard monotonic assumption across all complexities needs validation.
3. **Gradient-boosted trees.** Test shallow histogram trees with minimum leaf sizes, shrinkage, early stopping and a small tuning budget. Report grouped feature ablations and response curves. Compare quantile losses for interval endpoints. Require meaningful paired gains over the simpler model before accepting the extra complexity.

### Uncertainty, short games and release criteria

Use a development split such as 60% fit, 10% model selection, 10% interval calibration and 20% later frozen test, measured after filtering. All partitions must be disjoint by game and participants. Freeze the exact model, allowed features, interval recipe and metrics before opening the test once. Document any refit on combined development data before independent interval calibration. Keep the final set sealed during source, feature and model decisions.

- **Prediction intervals** target the observed pregame rating for a new eligible player-game. Fit lower and upper quantile models or a residual scale on training data. Use an independent calibration set for split conformal residuals or conformalized quantile intervals. For symmetric residuals use the ordered absolute error at rank \(\lceil(n+1)(1-\alpha)\rceil\) for a 1−α interval. Calibrate separate 80% and 90% levels. Use one preselected focal side per independent game with no reused participants for the simplest calibration design. For simultaneous two-side coverage, calibrate the maximum of the two errors per independent game. Define the claim explicitly. Empirical time shift, repeated players and weighting can break exchangeability. Do not claim guaranteed conditional coverage by band or across eras.
- **Evaluation.** Enforce equal lengths, aligned IDs, finite values, lower ≤ upper and nested levels. The current helper at `evaluate_epr_estimators.py:23–80` silently scored one interval for two targets as 50% coverage using a truncated zip and full denominator. Report empirical coverage, average and median width, tail misses and the interval score `width + 2/alpha × distance outside the interval`. Compare with constant training-only quantile intervals. Report both prediction intervals and statistical uncertainty about aggregate metrics separately.
- **Dependence.** Compute paired changes using the same games and weights. Keep both sides together in resampling. Where games share players, use independent connected player components as clusters or a validated dyadic variance estimator accounting for both endpoints. If one component dominates, report the limitation and collect more independent groups. Use at least 2,000 seeded resamples for paired 95% intervals and report cluster counts and effective sample sizes. Include month sensitivity. Predeclare primary contrasts and adjust simultaneous subgroup claims.
- **Subgroups.** Report MAE, RMSE, median AE, signed bias, tail absolute error, coverage, width, interval score and abstention by pool, true band, band × pool, length, color, rating gap, event, termination, month, engine and stability status. Give counts, unique games and players, missingness and weights. Report overall, macro and natural-distribution estimates. Keep target bands for evaluation only.
- **Short games.** Exclude fewer than 12 plies or fewer than five eligible moves for the focal side from primary scoring. Report the abstention rate and a separate diagnostic for <5. For 5–9, test training-only shrinkage toward a pool prior and wider intervals, with abstention if validation fails. Keep 10–19 and 20+ separate. Compare coverage at a common retained fraction to avoid rewarding selective omission of hard cases. An empty or all-forced game should never receive a confident estimate.

**Proposed gates for approval before fitting.** Require zero split or schema violations and complete production provenance. For each supported track and pool, require at least a 5% and 10-point MAE reduction over the strongest eligible non-engine baseline, with the paired 95% interval for improvement above zero. Require no increase in RMSE, absolute overall bias ≤30 points, and ≤75 points in adequately sized bands. Require empirical 80% and 90% coverages within five percentage points of nominal and lower 95% bounds of at least 70% and 80% respectively, plus improved interval score over the simple reference. Check these separately in the supported short-game and engine cohorts. Treat small cells as unverified. These thresholds are proposals for the next study. If the known-opponent model fails to add value, retain the simple baseline for comparison. A failed final test requires a new independent evaluation after revisions.

## 8. Resource reproduction and Phase 8B execution plan

### Verified arithmetic and limits

The 12 recorded game times sum to 15,437.4 ms. Wall time is 15,450.2 ms, a 12.8 ms difference. The extractor starts the wall clock after initialization and stops before output serialization (`extract_epr_features.mjs:371–392,494–522`). Dividing 475 by 15.4502 gives **30.74394 positions/s**, or 39.58 positions/game. The saved 28.85 ms mean search time implies about 13.70 seconds of search. The aggregate 21,723,978 nodes and mean latency lack per-search records for independent verification. Node accounting uses the first PV's last stored node count, which can precede the final MultiPV line. The wall estimate is for extraction after setup, excluding download, parsing into the dataset, model fitting and evaluation.

I recomputed the Phase 6B throughput from the two trials per selected configuration, each with 48 positions, using elapsed milliseconds and the maximum saved engine RSS. Inputs are `tests/benchmarks/phase6b/results/sweep.json.gz` and `native_resource_sweep.py:67–138`. These runs used depth 18, MultiPV 3 and 128 MiB total hash.

| Workers × threads | Hash per worker | Positions/s | Peak engine RSS | 1,000 games at pilot position count |
|---|---:|---:|---:|---:|
| 1 × 1 | 128 MiB | 1.522 | 359 MiB | 7.22 h |
| 4 × 1 | 32 MiB | 4.886 | 978 MiB | 2.25 h |
| 8 × 1 | 16 MiB | 8.172 | 1,742 MiB | 1.35 h |

The archived peaks correspond to about 0.96 and 1.70 GiB at four and eight workers. At the pilot's 39.58 positions/game, 8,000 games imply 316,667 positions. The original 316,800 used rounded 39.6. Serial depth-12 time is **2.86 h**. Applying Phase 6B speedups of 3.21 and 5.37 gives **53.5 and 32.0 minutes**. The arithmetic checks out. Those times assume transferable scaling across depths, positions, hash policies and implementations. The current extractor has no parallel worker pool. At 60 searched positions per game the serial estimate becomes 4.34 h at the same throughput. The 1,000-game deeper sensitivity estimate uses MultiPV 3, whereas Standard Game Review uses 2. Neither gives a direct browser time budget.

On LF-normalized saved bytes, games occupy 21,203 bytes and features 46,142 bytes. Separate gzip compression gave 5,136 and 5,515 bytes. Windows checkout line endings change sizes. The 8,000-game extrapolation is 44.9 MB uncompressed and 7.1 MB gzip using decimal MB, excluding reports and telemetry. The original 45 MB is consistent and 10 MB gzip is a plausible allowance. Repeated fixture headers make compression uncertain. These sizes describe saved records. Input transfer, per-position logs, temporary buffers, indexes and model artifacts need separate budgets.

**RAM.** `apps/api/app/services/engine/review_pool.py:26–62` reserves 384 MiB per worker above the default 2,048 MiB system reserve in `apps/api/app/core/config.py:4,20`. One, two, four and eight workers require at least 2,432, 2,816, 3,584 and 5,120 MiB free before ancillary allocations. The reported 2.85 GiB free permits at most two under that policy, with only about 102 MiB left above the reservation at two. Four is unsupported at that snapshot. I could not independently verify free RAM, disk or pilot peak RSS. The standalone script bypasses the review pool and retains input and output in memory. Start with one worker, stream bounded batches, measure whole-process peak RSS and free memory including browser, Node and Python, and pause before breaching the reserve. Keep other heavy workloads separate. Recheck memory at each increase. No change to shipped budgets is proposed.

### Stages and approval boundaries

The November 2026 directory size divided by its game count gives about 325 compressed bytes/game in the full archive. Use that as a planning unit only. At 10% net retention, 8,000 usable games need about 26 MB of compressed-equivalent input. At 2% they need about 130 MB. Small standalone shards may compress differently. Rare-cell quotas, transport overhead, eligibility and split losses may dominate. Measure bytes per retained game and per limiting cell before expansion. These estimates assume an existing sampled source, with no whole-archive scan or arbitrary compressed range extraction.

| Stage | Retained games | Compressed input at 10% / 2% yield | Pilot serial d12 estimate | Raw games + features |
|---|---:|---:|---:|---:|
| 1. Source and matched development check | 200 | 0.65 / 3.25 MB | 4.3 min | 1.1 MB |
| 2. Development pilot | 2,000 | 6.5 / 32.5 MB | 43 min | 11.2 MB |
| 3. Exploratory coverage | 8,000 | 26 / 130 MB | 2.86 h | 44.9 MB |
| 4. Initial subgroup precision | 40,000 | 130 / 650 MB | 14.3 h | 224.5 MB |

1. **Before acquisition**, implement the split, typed export, frame integrity and evaluation gates in a separate approved change. Add the synthetic regressions above. Specify the target, sampling frame, eligibility, versions, metrics and approval limits. Confirm a source of modern complete sampled records. Stop if the only route is a large archive.
2. **Small development study.** Use an initial aggregate download ceiling of 16 MiB for complete sampled shards, across multiple time windows. Report distributions and attrition first. Run up to 200 development games, with a matched engine subset of 20–30 across lengths and tactical profiles. At the historical single-worker d18 MultiPV 3 rate, 30 games would take about 13 minutes per configuration. Measure actual browser and native timings separately. No frozen data or model selection at this stage.
3. **Development expansion.** If the frame, split and feature parity pass review, target 1,000–2,000 retained development games. Run the baselines and candidate ablations, estimate the effective sample size and per-cell acquisition cost, then revise the budget using measured throughput, RAM and retained bytes. Fix supported configurations and acceptance criteria.
4. **Exploratory evaluation.** Seek separate approval for the 8,000-game budget. Set the later reserve and isolate its labels before any fitting on the corresponding development sample. Use a manifest with deterministic splits and provenance. Publish paired development results and coverage limitations. Choose the final sample size before consuming a frozen test. If 8,000 is insufficient, expand using new independent windows before final testing or restrict claims.
5. **Final evaluation.** Score the locked models once. Report weighted and unweighted results, uncertainty, excluded groups, engine sensitivity and failure cases. A larger stage needs separate approval and a realistic rare-cell frame. Leave production EPR and all defaults unchanged pending review.

### Reproduction notes

From the audit root, use the API Python environment with `python-chess` and `compression.zstd`. The following checks require only the saved records. The metric reproduction uses neither the evaluator nor the extraction script.

```python
import json, math, statistics as stats
from pathlib import Path

base = Path("tests/benchmarks/epr")
data = json.loads((base / "pilot_features.json").read_text())
rows = [r for r in data["rows"] if r["isRated"]]
target = [r["evaluatedRating"] for r in rows]
for r in data["rows"]:
    score = 0.5 if r["result"] == "1/2-1/2" else int(
        (r["result"] == "1-0") == (r["side"] == "w")
    )
    f = r["featuresNoOpponent"]
    assert score == f["gameScore"]
    opp = 1500 if r["opponentRating"] is None else r["opponentRating"]
    raw = opp + 200 * (score - 0.5) + 12 * (f["gameAccuracy"] - 75)
    assert r["currentProductionEpr"] == math.floor(max(400, min(3000, raw)) + 0.5)

for predict in (
    lambda r: r["currentProductionEpr"],
    lambda r: stats.mean(target),
    lambda r: stats.median(target),
    lambda r: r["opponentRating"] + 400 * (r["featuresNoOpponent"]["gameScore"] - 0.5),
    lambda r: r["opponentRating"],
):
    e = [predict(r) - r["evaluatedRating"] for r in rows]
    a = list(map(abs, e))
    print([round(x, 2) for x in (
        stats.mean(a), math.sqrt(stats.mean(v * v for v in e)),
        stats.median(a), stats.mean(e)
    )])
```

For the split stress test, run the following with `tests/benchmarks/epr` on the Python import path.

```python
from collections import Counter
from extract_lichess_games import assign_splits

def record(i, month):
    return dict(id=f"{month}-{i}", gameHash=f"{month}-{i}",
                whiteName=f"w{i}", blackName=f"b{i}", utcMonth=month)

early = [record(i, "2026-01") for i in range(8000)]
late = [record(i, "2026-02") for i in range(4000)]
for games in (early, early + late):
    kept, counts = assign_splits(games, seed=42, test_after_month="2026-02")
    print(counts, Counter((g["utcMonth"], g["split"]) for g in kept))
```

**Verification boundary.** Both `extract_lichess_games.py --self-test` and `evaluate_epr_estimators.py --self-test` passed. The independent checks used saved aggregates and archived plies. Actual pilot engine latency, raw UCI output, current machine headroom, real sampling yields, provisional status, temporal population shifts and out-of-sample accuracy remain unverified. No test set was used for tuning. The audit supports a bounded development study after the blocking fixes.
