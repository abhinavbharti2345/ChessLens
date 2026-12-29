# Phase 4 Independent Holdout Report

## Scope and provenance

- Frozen dataset: 30 positions, 3 repetitions per model and position, 2 models, 180 completed inferences.
- Dataset SHA-256: `99082d8eada427af129f8fcb24d82da089e255d6a63d424b65559f5cc3e6df5e` (verified before and after inference).
- Agent attribution: Codex; branch `codex/phase4-holdout-audit`.
- Models: `qwen3:8b` and `qwen3.5:9b`.
- Identical generation settings: thinking disabled, temperature 0.15, context 4096, streaming enabled, same prompt/context builder, same endpoint and request shape. No explicit output token cap was sent; default Ollama/model generation limit applies.
- Model order alternated by position and repetition.
- Checker corrections from AGY commit `89f4002` were integrated before inference. Checker tests: 5 passed.

## Automated factual checks

“Error” below means a run flagged by the corrected automated checker; it is not ground truth. This holdout was not used to tune the checker, and qualitative scoring remains blinded.

| Model | Checker-flagged | Rate | Empty |
|---|---:|---:|---:|
| qwen3:8b | 9/90 | 10.0% | 0 |
| qwen3.5:9b | 11/90 | 12.2% | 0 |

Paired run-level difference (qwen3.5 minus qwen3): +2.2%; position-cluster bootstrap 95% CI [-7.8%, +12.2%]. Position-level “any flagged in three repeats” difference: +3.3% (95% CI [-23.3%, +30.0%]).

Across the 90 matched run pairs, the checker flagged only qwen3.5 in 10, only qwen3 in 8, both in 1, and neither in 71. Across 30 position clusters, at least one repetition was flagged only for qwen3.5 on 8 positions, only for qwen3 on 7, for both on 1, and for neither on 14.

Detected flag types by model are in `holdout-summary.json`. Because the checker may have false positives and false negatives, these rates should not be read as independently verified factual error rates. Use the blinded qualitative packet for human assessment.

## Performance and resources

| Model | Median latency | P95 latency | Median TTFT | Mean generation speed |
|---|---:|---:|---:|---:|
| qwen3:8b | 8.19s | 9.87s | 5.93s | 58.6 tok/s |
| qwen3.5:9b | 10.72s | 12.45s | 8.17s | 40.3 tok/s |

Paired mean latency difference (qwen3.5 minus qwen3): +1.61s; position-cluster bootstrap 95% CI [+0.76, +2.45]s. Hardware statistics and sample counts are in `holdout-summary.json`; telemetry is host-wide and cannot reliably attribute GPU memory to the benchmark process. Samples show substantial RAM and VRAM use, with GPU activity and VRAM changing between inference bursts. Per-process GPU memory and CPU temperature were unavailable.

## Statistical interpretation

The 90 paired run comparisons are repeated three times on each of only 30 positions. Confidence intervals therefore resample positions as clusters, not 90 runs as independent observations. Repetition consistency is descriptive, not a substitute for 90 independent positions. The dataset is a small, fixed holdout; generalization uncertainty remains meaningful.

## Coverage and limitations

The frozen set covers openings (6), middlegames (6), endgames (5), tactical cases (6), defense (4), and positional cases (3). Forced-mate and delayed-mate positions are not separately balanced or represented as dedicated strata; the preparation documented limited mate coverage. Do not claim broad mate-finding validation from this evaluation. The holdout was not expanded or changed after freezing.

The original blind key was not opened. The new qualitative review file contains shuffled A/B answers and blank rubric ratings; model identities are kept in a local-only key excluded from the commit. The report does not reveal the A/B mapping.

## Artifacts and recommendations

- `holdout-results.json`: all 180 raw prompts’ responses and Ollama timing/token metadata plus checker outputs.
- `holdout-telemetry.jsonl`: sampled CPU, RAM, GPU, VRAM, clocks, temperature, power, Ollama and process telemetry.
- `holdout-summary.json`: paired and per-model statistics with position-cluster bootstrap intervals.
- `holdout-blind-review.json`: blinded answer pairs and empty rating fields; apply `holdout-rubric.md` without consulting raw model labels.
- `holdout-rubric.md`: five 1–5 dimensions and preference guidance.

Complete blinded human scoring before unblinding. Treat automated checker deltas as screening evidence only. For future claims about forced or delayed mate explanations, prepare a separately frozen mate-focused holdout and evaluate it independently.
