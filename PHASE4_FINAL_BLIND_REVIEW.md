# Phase 4 Final Blind Review — Unblinded Results

## Provenance and validation

- Reviewer: independent ChatGPT AI qualitative assessment; **not human grading or expert adjudication**.
- Supplied grade file SHA-256: `4bafad20ac25f4676ac765f3d30d88c9c400feeea193658c7196f31eeb2b47f6`.
- Frozen holdout dataset SHA-256: `99082d8eada427af129f8fcb24d82da089e255d6a63d424b65559f5cc3e6df5e` (matched the grade file and frozen dataset).
- All 90 holdout pair IDs, all 180 response IDs, and position/repetition metadata matched `holdout-blind-review.json` exactly.
- All 90 holdout pair IDs matched the holdout key. The original 20 blinded position numbers matched the separate original benchmark key's 20 blind indices.
- All holdout instruction-following ratings remain null. No supplied grade was changed. No inference was rerun.

## Holdout qualitative scores

Each response was scored from 1 to 5 on four dimensions. The composite is the unweighted mean of those four dimensions; instruction following is excluded.

| Dimension | qwen3:8b | qwen3.5:9b | Difference (qwen3.5 − qwen3) | Position-cluster bootstrap 95% CI |
|---|---:|---:|---:|---:|
| Factual accuracy | 1.867 | 2.111 | +0.244 | [−0.111, +0.589] |
| Tactical insight | 1.933 | 2.311 | +0.378 | [+0.167, +0.600] |
| Strategic insight | 2.511 | 2.722 | +0.211 | [−0.089, +0.500] |
| Educational usefulness | 2.400 | 2.533 | +0.133 | [−0.144, +0.411] |
| Four-dimension composite | 2.178 | 2.419 | +0.242 | [−0.025, +0.497] |

Across 90 paired responses (three repeats at each of 30 positions), the reviewer preferred qwen3.5:9b on 51 pairs (56.7%), qwen3:8b on 31 (34.4%), and tied 8 (8.9%). Position-cluster bootstrap 95% intervals for these shares were 42.2–71.1%, 20.0–48.9%, and 3.3–15.6%, respectively. The qwen3.5-minus-qwen3 net preference share was 22.2 points, with a 95% interval of −6.7 to +50.0 points.

Bootstrap method: 30,000 percentile resamples of the 30 positions with replacement; every sampled position contributes all three repeats. Seed: `20261229`. The composite interval includes zero; the tactical-insight difference interval does not. Treat both as uncertain AI-assessment results, especially with only 30 position clusters.

### Qualitative factual severity

Severity is the reviewer's per-response qualitative label, not the automated checker's flag. These labels are provisional judgments.

| Severity | qwen3:8b | qwen3.5:9b |
|---|---:|---:|
| None | 3/90 (3.3%) | 6/90 (6.7%) |
| Minor | 15/90 (16.7%) | 17/90 (18.9%) |
| Major | 72/90 (80.0%) | 66/90 (73.3%) |
| Critical | 0/90 (0.0%) | 1/90 (1.1%) |
| Any severity above none | 87/90 (96.7%) | 84/90 (93.3%) |
| Major or critical | 72/90 (80.0%) | 67/90 (74.4%) |

Position-cluster 95% CI for the qwen3.5-minus-qwen3 rate difference: **any severity −11.1 to +4.4 percentage points**; **major/critical −20.0 to +8.9 points**. Lower rates favor qwen3.5. These estimates should not be treated as objective factual-error rates.

The grader marked the recommended move engine-supported on 58/90 qwen3:8b answers and 79/90 qwen3.5:9b answers. The supplied rubric defines “yes” narrowly: the answer identifies an actual top choice; it does not endorse every accompanying claim.

## Original 20-position qualitative review

The original review uses its own key and its supplied three dimensions. The composite below is the unweighted mean of those three dimensions.

| Dimension | qwen3:8b | qwen3.5:9b | Difference (qwen3.5 − qwen3) |
|---|---:|---:|---:|
| Factual accuracy | 2.70 | 3.50 | +0.80 |
| Tactical/strategic insight | 2.25 | 2.50 | +0.25 |
| Clarity/educational usefulness | 3.20 | 3.45 | +0.25 |
| Three-dimension composite | 2.717 | 3.150 | +0.433 |

The reviewer preferred qwen3.5:9b on 13/20 positions (65%), qwen3:8b on 6 (30%), and tied 1 (5%). The original grade file has no factual-severity labels, so original severity rates cannot be calculated without adding new judgments; none were added.

## Perspective and limitations

The assessment is an independent AI qualitative review, not a human evaluation. The submitted methodology says the reviewer saw aggregate benchmark outcomes in the conversation but did not see model identities before grading. That prior aggregate context could still anchor judgments. The reviewer assessed answers against the uploaded FEN and frozen Stockfish evidence, used side-to-move score interpretation converted to the mover's perspective, made no fresh engine searches, and performed no automated legality check. Severity and engine-support labels are therefore qualitative and provisional.

Exact holdout prompts and response/context templates were unavailable. Consequently, instruction following is intentionally null, and the four-dimension composite excludes it. Missing context formatting can affect how factual claims, requested depth, or usefulness are interpreted. The results do not establish how either model performed with the exact original prompt/context construction. The original review has three different dimensions and no severity labels, so its composite is not directly interchangeable with the holdout composite.

## Source artifacts

- Frozen blind packet: `holdout-blind-review.json`
- Original blind review and separate key: `tests/benchmarks/coach_blind_review.md`, `tests/benchmarks/coach_blind_key.json`
- Holdout answer-to-model key: local-only `holdout-blind-key.local.json`
- Supplied assessment: `chesslens-blind-grades.json` (local file, SHA-256 recorded above)
- Automated benchmark findings and performance: `HOLDOUT_REPORT.md` and `holdout-summary.json`
