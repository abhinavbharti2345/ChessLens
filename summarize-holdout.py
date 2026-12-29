import hashlib
import json
import math
import random
import statistics
from collections import defaultdict
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DATA = json.loads((ROOT / "holdout-positions.json").read_text(encoding="utf-8"))
RAW = json.loads((ROOT / "holdout-results.json").read_text(encoding="utf-8"))
EXPECTED_HASH = "99082d8eada427af129f8fcb24d82da089e255d6a63d424b65559f5cc3e6df5e"
assert hashlib.sha256((ROOT / "holdout-positions.json").read_bytes()).hexdigest() == EXPECTED_HASH
assert len(RAW["runs"]) == 180

MODELS = ["qwen3:8b", "qwen3.5:9b"]
by_key = {(r["case_id"], r["repeat"], r["model"]): r for r in RAW["runs"]}
assert len(by_key) == 180
positions = sorted({r["case_id"] for r in RAW["runs"]})


def flagged(r):
    return bool(r["errors"])


def percentile(xs, p):
    ys = sorted(xs)
    if not ys:
        return None
    k = (len(ys) - 1) * p
    lo, hi = math.floor(k), math.ceil(k)
    return ys[lo] if lo == hi else ys[lo] * (hi - k) + ys[hi] * (k - lo)


def ci_cluster(values_by_position, seed=20261229, samples=20000):
    rng = random.Random(seed)
    vals = []
    n = len(values_by_position)
    for _ in range(samples):
        pick = [values_by_position[rng.randrange(n)] for _ in range(n)]
        vals.append(sum(pick) / n)
    return [percentile(vals, 0.025), percentile(vals, 0.975)]


model_summary = {}
for m in MODELS:
    rs = [r for r in RAW["runs"] if r["model"] == m]
    lat = [r["total_s"] for r in rs]
    ttft = [r["ttft_s"] for r in rs]
    speeds = [r["eval_count"] / (r["eval_duration_ns"] / 1e9) for r in rs if r.get("eval_count") and r.get("eval_duration_ns")]
    errors = [r for r in rs if flagged(r)]
    error_types = defaultdict(int)
    for r in errors:
        for e in r["errors"]:
            error_types[e] += 1
    by_pos = {p: [flagged(by_key[p, rep, m]) for rep in range(1, 4)] for p in positions}
    pos_rates = [sum(v) / 3 for v in by_pos.values()]
    model_summary[m] = {
        "runs": len(rs),
        "checker_flagged_runs": len(errors),
        "checker_flag_rate": len(errors) / len(rs),
        "empty_responses": sum(r["empty_response"] for r in rs),
        "flag_types": dict(sorted(error_types.items())),
        "positions_with_any_flag": sum(any(v) for v in by_pos.values()),
        "mean_flag_rate_across_positions": statistics.mean(pos_rates),
        "median_latency_s": statistics.median(lat),
        "p95_latency_s": percentile(lat, 0.95),
        "mean_latency_s": statistics.mean(lat),
        "median_ttft_s": statistics.median(ttft),
        "p95_ttft_s": percentile(ttft, 0.95),
        "mean_ttft_s": statistics.mean(ttft),
        "total_output_tokens": sum(r.get("eval_count") or 0 for r in rs),
        "mean_output_tokens": statistics.mean([r.get("eval_count") or 0 for r in rs]),
        "median_generation_tokens_per_second": statistics.median(speeds) if speeds else None,
        "mean_generation_tokens_per_second": statistics.mean(speeds) if speeds else None,
    }

# Paired per-inference checker flag difference: qwen3.5 minus qwen3. Position is
# the resampling unit, keeping all three repeated evaluations together.
run_diffs_by_position = {}
position_any_diffs = []
latency_diffs_by_position = {}
discordance_35_only = 0
discordance_3_only = 0
both_flagged = 0
both_unflagged = 0
position_35_only = 0
position_3_only = 0
position_both_any = 0
position_neither_any = 0
for p in positions:
    run_diffs_by_position[p] = []
    latency_diffs_by_position[p] = []
    for rep in range(1, 4):
        a, b = by_key[p, rep, MODELS[0]], by_key[p, rep, MODELS[1]]
        run_diffs_by_position[p].append(int(flagged(b)) - int(flagged(a)))
        latency_diffs_by_position[p].append(b["total_s"] - a["total_s"])
        if flagged(b) and flagged(a):
            both_flagged += 1
        elif flagged(b):
            discordance_35_only += 1
        elif flagged(a):
            discordance_3_only += 1
        else:
            both_unflagged += 1
    any_3 = any(flagged(by_key[p, rep, MODELS[0]]) for rep in range(1, 4))
    any_35 = any(flagged(by_key[p, rep, MODELS[1]]) for rep in range(1, 4))
    if any_3 and any_35:
        position_both_any += 1
    elif any_35:
        position_35_only += 1
    elif any_3:
        position_3_only += 1
    else:
        position_neither_any += 1
    position_any_diffs.append(int(any(flagged(by_key[p, rep, MODELS[1]]) for rep in range(1, 4))) - int(any(flagged(by_key[p, rep, MODELS[0]]) for rep in range(1, 4))))
run_cluster_means = [statistics.mean(run_diffs_by_position[p]) for p in positions]
latency_cluster_means = [statistics.mean(latency_diffs_by_position[p]) for p in positions]
paired = {
    "direction": "qwen3.5:9b minus qwen3:8b",
    "run_pairs": 90,
    "position_clusters": 30,
    "run_pair_checker_flag_discordance": {"qwen3.5_only": discordance_35_only, "qwen3_only": discordance_3_only, "both_flagged": both_flagged, "neither_flagged": both_unflagged},
    "position_any_flag_discordance": {"qwen3.5_only": position_35_only, "qwen3_only": position_3_only, "both_any": position_both_any, "neither_any": position_neither_any},
    "checker_flag_rate_difference": statistics.mean([x for p in positions for x in run_diffs_by_position[p]]),
    "checker_flag_rate_difference_position_cluster_bootstrap_95_ci": ci_cluster(run_cluster_means),
    "positions_any_checker_flag_difference": statistics.mean(position_any_diffs),
    "positions_any_checker_flag_difference_bootstrap_95_ci": ci_cluster(position_any_diffs, seed=20261230),
    "mean_latency_difference_s": statistics.mean([x for p in positions for x in latency_diffs_by_position[p]]),
    "mean_latency_difference_position_cluster_bootstrap_95_ci_s": ci_cluster(latency_cluster_means, seed=20261231),
}

# Summarize the independently sampled host telemetry without claiming per-model
# attribution for system-wide GPU, RAM, clocks, or power readings.
telemetry = []
for line in (ROOT / "holdout-telemetry.jsonl").read_text(encoding="utf-8").splitlines():
    try:
        telemetry.append(json.loads(line))
    except json.JSONDecodeError:
        pass
valid = [x for x in telemetry if "system" in x and "gpu" in x]
hw = {}
for name, getter in [
    ("cpu_pct", lambda x: x["system"].get("cpu_pct")),
    ("ram_pct", lambda x: (x["system"].get("ram") or {}).get("pct")),
    ("gpu_pct", lambda x: x["gpu"].get("gpu_pct")),
    ("vram_used_mb", lambda x: x["gpu"].get("vram_used_mb")),
    ("gpu_temperature_c", lambda x: x["gpu"].get("temperature_c")),
    ("gpu_power_w", lambda x: x["gpu"].get("power_w")),
    ("gpu_clock_mhz", lambda x: x["gpu"].get("clock_mhz")),
]:
    xs = [v for x in valid if isinstance((v := getter(x)), (int, float))]
    hw[name] = {"samples": len(xs), "average": statistics.mean(xs) if xs else None, "peak": max(xs) if xs else None, "minimum": min(xs) if xs else None}
hw["sample_count"] = len(valid)
hw["sample_interval_seconds_target"] = 5
hw["limitations"] = "Host-wide samples; GPU process PIDs are visible but per-process VRAM was unavailable. CPU temperature sensor was unavailable."

summary = {
    "run_id": RAW["run_id"],
    "agent": "Codex",
    "dataset_sha256": EXPECTED_HASH,
    "position_count": len(positions),
    "repetitions_per_model_position": 3,
    "inference_count": len(RAW["runs"]),
    "generation_settings": RAW["generation"],
    "models": model_summary,
    "paired": paired,
    "hardware": hw,
}
(ROOT / "holdout-summary.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")

# Prepare blind A/B packets; the model mapping is stored separately and ignored
# by git. Reviewers receive neither raw results nor this mapping.
rng = random.SystemRandom()
blind_rows, key = [], {"run_id": RAW["run_id"], "pairs": {}}
for p in positions:
    for rep in range(1, 4):
        a, b = by_key[p, rep, MODELS[0]], by_key[p, rep, MODELS[1]]
        swap = bool(rng.getrandbits(1))
        aid, bid = f"P{p:02d}R{rep}-A", f"P{p:02d}R{rep}-B"
        left, right = (b, a) if swap else (a, b)
        blind_rows.append({"pair_id": f"P{p:02d}R{rep}", "position_id": p, "repeat": rep,
                           "A": {"response_id": aid, "text": left["text"]},
                           "B": {"response_id": bid, "text": right["text"]},
                           "ratings": {"factual_accuracy_A": None, "factual_accuracy_B": None,
                                       "tactical_insight_A": None, "tactical_insight_B": None,
                                       "strategic_insight_A": None, "strategic_insight_B": None,
                                       "educational_usefulness_A": None, "educational_usefulness_B": None,
                                       "instruction_following_A": None, "instruction_following_B": None,
                                       "preference": None, "notes": ""}})
        key["pairs"][f"P{p:02d}R{rep}"] = {"A_model": left["model"], "B_model": right["model"]}
(ROOT / "holdout-blind-review.json").write_text(json.dumps({"rubric_reference": "holdout-rubric.md", "pairs": blind_rows}, ensure_ascii=False, indent=2), encoding="utf-8")
(ROOT / "holdout-blind-key.local.json").write_text(json.dumps(key, indent=2), encoding="utf-8")

cats = defaultdict(int)
for c in DATA["positions"]:
    cats[c["category"]] += 1
report = f"""# Phase 4 Independent Holdout Report

## Scope and provenance

- Frozen dataset: 30 positions, 3 repetitions per model and position, 2 models, 180 completed inferences.
- Dataset SHA-256: `{EXPECTED_HASH}` (verified before and after inference).
- Agent attribution: Codex; branch `codex/phase4-holdout-audit`.
- Models: `qwen3:8b` and `qwen3.5:9b`.
- Identical generation settings: thinking disabled, temperature 0.15, context 4096, streaming enabled, same prompt/context builder, same endpoint and request shape. No explicit output token cap was sent; default Ollama/model generation limit applies.
- Model order alternated by position and repetition.
- Checker corrections from AGY commit `89f4002` were integrated before inference. Checker tests: 5 passed.

## Automated factual checks

“Error” below means a run flagged by the corrected automated checker; it is not ground truth. This holdout was not used to tune the checker, and qualitative scoring remains blinded.

| Model | Checker-flagged | Rate | Empty |
|---|---:|---:|---:|
| qwen3:8b | {model_summary['qwen3:8b']['checker_flagged_runs']}/90 | {model_summary['qwen3:8b']['checker_flag_rate']:.1%} | {model_summary['qwen3:8b']['empty_responses']} |
| qwen3.5:9b | {model_summary['qwen3.5:9b']['checker_flagged_runs']}/90 | {model_summary['qwen3.5:9b']['checker_flag_rate']:.1%} | {model_summary['qwen3.5:9b']['empty_responses']} |

Paired run-level difference (qwen3.5 minus qwen3): {paired['checker_flag_rate_difference']:+.1%}; position-cluster bootstrap 95% CI [{paired['checker_flag_rate_difference_position_cluster_bootstrap_95_ci'][0]:+.1%}, {paired['checker_flag_rate_difference_position_cluster_bootstrap_95_ci'][1]:+.1%}]. Position-level “any flagged in three repeats” difference: {paired['positions_any_checker_flag_difference']:+.1%} (95% CI [{paired['positions_any_checker_flag_difference_bootstrap_95_ci'][0]:+.1%}, {paired['positions_any_checker_flag_difference_bootstrap_95_ci'][1]:+.1%}]).

Across the 90 matched run pairs, the checker flagged only qwen3.5 in {discordance_35_only}, only qwen3 in {discordance_3_only}, both in {both_flagged}, and neither in {both_unflagged}. Across 30 position clusters, at least one repetition was flagged only for qwen3.5 on {position_35_only} positions, only for qwen3 on {position_3_only}, for both on {position_both_any}, and for neither on {position_neither_any}.

Detected flag types by model are in `holdout-summary.json`. Because the checker may have false positives and false negatives, these rates should not be read as independently verified factual error rates. Use the blinded qualitative packet for human assessment.

## Performance and resources

| Model | Median latency | P95 latency | Median TTFT | Mean generation speed |
|---|---:|---:|---:|---:|
| qwen3:8b | {model_summary['qwen3:8b']['median_latency_s']:.2f}s | {model_summary['qwen3:8b']['p95_latency_s']:.2f}s | {model_summary['qwen3:8b']['median_ttft_s']:.2f}s | {model_summary['qwen3:8b']['mean_generation_tokens_per_second']:.1f} tok/s |
| qwen3.5:9b | {model_summary['qwen3.5:9b']['median_latency_s']:.2f}s | {model_summary['qwen3.5:9b']['p95_latency_s']:.2f}s | {model_summary['qwen3.5:9b']['median_ttft_s']:.2f}s | {model_summary['qwen3.5:9b']['mean_generation_tokens_per_second']:.1f} tok/s |

Paired mean latency difference (qwen3.5 minus qwen3): {paired['mean_latency_difference_s']:+.2f}s; position-cluster bootstrap 95% CI [{paired['mean_latency_difference_position_cluster_bootstrap_95_ci_s'][0]:+.2f}, {paired['mean_latency_difference_position_cluster_bootstrap_95_ci_s'][1]:+.2f}]s. Hardware statistics and sample counts are in `holdout-summary.json`; telemetry is host-wide and cannot reliably attribute GPU memory to the benchmark process. Samples show substantial RAM and VRAM use, with GPU activity and VRAM changing between inference bursts. Per-process GPU memory and CPU temperature were unavailable.

## Statistical interpretation

The 90 paired run comparisons are repeated three times on each of only 30 positions. Confidence intervals therefore resample positions as clusters, not 90 runs as independent observations. Repetition consistency is descriptive, not a substitute for 90 independent positions. The dataset is a small, fixed holdout; generalization uncertainty remains meaningful.

## Coverage and limitations

The frozen set covers openings ({cats['opening']}), middlegames ({cats['middlegame']}), endgames ({cats['endgame']}), tactical cases ({cats['tactical']}), defense ({cats['defense']}), and positional cases ({cats['positional']}). Forced-mate and delayed-mate positions are not separately balanced or represented as dedicated strata; the preparation documented limited mate coverage. Do not claim broad mate-finding validation from this evaluation. The holdout was not expanded or changed after freezing.

The original blind key was not opened. The new qualitative review file contains shuffled A/B answers and blank rubric ratings; model identities are kept in a local-only key excluded from the commit. The report does not reveal the A/B mapping.

## Artifacts and recommendations

- `holdout-results.json`: all 180 raw prompts’ responses and Ollama timing/token metadata plus checker outputs.
- `holdout-telemetry.jsonl`: sampled CPU, RAM, GPU, VRAM, clocks, temperature, power, Ollama and process telemetry.
- `holdout-summary.json`: paired and per-model statistics with position-cluster bootstrap intervals.
- `holdout-blind-review.json`: blinded answer pairs and empty rating fields; apply `holdout-rubric.md` without consulting raw model labels.
- `holdout-rubric.md`: five 1–5 dimensions and preference guidance.

Complete blinded human scoring before unblinding. Treat automated checker deltas as screening evidence only. For future claims about forced or delayed mate explanations, prepare a separately frozen mate-focused holdout and evaluate it independently.
"""
(ROOT / "HOLDOUT_REPORT.md").write_text(report, encoding="utf-8")
print(json.dumps({"runs": len(RAW["runs"]), "summary": model_summary, "paired": paired, "hardware_samples": len(valid)}, indent=2))
