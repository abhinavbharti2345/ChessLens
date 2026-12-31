"""Leakage-safe baseline EPR estimator evaluation harness for ChessLens Phase 8A.

Does NOT modify production EPR formulas or tune on any frozen test split.
Metrics: MAE, RMSE, median absolute error, mean signed bias, per-band bias/MAE,
optional 80%/90% prediction-interval coverage, and short-game reliability buckets.
"""
from __future__ import annotations

import argparse
import json
import math
from collections import defaultdict
from pathlib import Path
from statistics import median
from typing import Any


def compute_metrics(
    actual: list[float],
    predicted: list[float],
    bands: list[str] | None = None,
    eval_counts: list[int] | None = None,
    lower_80: list[float] | None = None,
    upper_80: list[float] | None = None,
    lower_90: list[float] | None = None,
    upper_90: list[float] | None = None,
) -> dict[str, Any]:
    if not actual:
        return {"n": 0}
    assert len(actual) == len(predicted)
    errors = [p - a for a, p in zip(actual, predicted)]
    abs_errors = [abs(e) for e in errors]
    n = len(actual)
    result: dict[str, Any] = {
        "n": n,
        "mae": round(sum(abs_errors) / n, 2),
        "rmse": round(math.sqrt(sum(e * e for e in errors) / n), 2),
        "median_abs_error": round(median(abs_errors), 2),
        "mean_signed_bias": round(sum(errors) / n, 2),
    }
    if lower_80 is not None and upper_80 is not None:
        cov80 = sum(1 for a, lo, hi in zip(actual, lower_80, upper_80) if lo <= a <= hi) / n
        result["interval_coverage_80"] = round(cov80, 4)
    if lower_90 is not None and upper_90 is not None:
        cov90 = sum(1 for a, lo, hi in zip(actual, lower_90, upper_90) if lo <= a <= hi) / n
        result["interval_coverage_90"] = round(cov90, 4)

    if bands is not None:
        by_band: dict[str, list[tuple[float, float]]] = defaultdict(list)
        for a, p, b in zip(actual, predicted, bands):
            by_band[b].append((a, p))
        result["by_band"] = {
            b: {
                "n": len(pairs),
                "mae": round(sum(abs(p - a) for a, p in pairs) / len(pairs), 2),
                "bias": round(sum(p - a for a, p in pairs) / len(pairs), 2),
            }
            for b, pairs in sorted(by_band.items())
        }

    if eval_counts is not None:
        buckets: dict[str, list[tuple[float, float]]] = defaultdict(list)
        for a, p, c in zip(actual, predicted, eval_counts):
            if c < 5:
                key = "lt5"
            elif c < 10:
                key = "5_9"
            elif c < 20:
                key = "10_19"
            else:
                key = "20_plus"
            buckets[key].append((a, p))
        result["short_game_buckets"] = {
            k: {
                "n": len(pairs),
                "mae": round(sum(abs(p - a) for a, p in pairs) / len(pairs), 2),
                "bias": round(sum(p - a for a, p in pairs) / len(pairs), 2),
            }
            for k, pairs in sorted(buckets.items())
        }
    return result


def assert_no_leakage(rows: list[dict[str, Any]]) -> None:
    forbidden = {"evaluatedRating", "whiteElo", "blackElo", "whiteName", "blackName"}
    for row in rows:
        for group in ("featuresNoOpponent", "featuresOpponentObserved", "featuresWithOpponent"):
            keys = set((row.get(group) or {}).keys())
            bad = keys & forbidden
            if bad:
                raise AssertionError(f"Leakage detected in {group}: {sorted(bad)}")


def evaluate_baselines(rows: list[dict[str, Any]], fit_rows: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    assert_no_leakage(rows)
    rated = [r for r in rows if r.get("isRated") and r.get("evaluatedRating") is not None]
    if not rated:
        return {"error": "No rated player-game rows found."}
    fit_pool = [r for r in (fit_rows or rated) if r.get("isRated") and r.get("evaluatedRating") is not None]
    mean_rating = sum(r["evaluatedRating"] for r in fit_pool) / len(fit_pool)
    med_rating = float(median(r["evaluatedRating"] for r in fit_pool))

    actual = [float(r["evaluatedRating"]) for r in rated]
    bands = [r["ratingBand"] for r in rated]
    eval_counts = [int(r["featuresNoOpponent"]["evaluatedMoveCount"]) for r in rated]

    prod_preds = [float(r["currentProductionEpr"]) for r in rated]
    mean_preds = [mean_rating for _ in rated]
    med_preds = [med_rating for _ in rated]
    opp_score_preds = [
        float(r["featuresWithOpponent"]["opponentRating"]) + 400.0 * (float(r["featuresNoOpponent"]["gameScore"]) - 0.5)
        for r in rated
        if r["featuresWithOpponent"]["opponentRating"] is not None
    ]
    opp_actual = [float(r["evaluatedRating"]) for r in rated if r["featuresWithOpponent"]["opponentRating"] is not None]
    opp_bands = [r["ratingBand"] for r in rated if r["featuresWithOpponent"]["opponentRating"] is not None]
    opp_counts = [int(r["featuresNoOpponent"]["evaluatedMoveCount"]) for r in rated if r["featuresWithOpponent"]["opponentRating"] is not None]

    return {
        "evaluatedRows": len(rated),
        "unratedRowsExcluded": len(rows) - len(rated),
        "baselines": {
            "production_heuristic_epr": compute_metrics(actual, prod_preds, bands, eval_counts),
            "constant_mean": compute_metrics(actual, mean_preds, bands, eval_counts),
            "constant_median": compute_metrics(actual, med_preds, bands, eval_counts),
            "opponent_elo_plus_score_shift": compute_metrics(opp_actual, opp_score_preds, opp_bands, opp_counts),
        },
    }


def _self_test() -> None:
    m = compute_metrics([1000.0, 2000.0], [1100.0, 1800.0], ["800_1099", "2000_2299"], [8, 25], [900.0, 1750.0], [1150.0, 2050.0])
    assert m["mae"] == 150.0
    assert m["mean_signed_bias"] == -50.0
    assert m["interval_coverage_80"] == 1.0
    m_partial = compute_metrics([1000.0, 2000.0], [1100.0, 1800.0], lower_80=[900.0, 1750.0], upper_80=[1150.0, 1950.0])
    assert m_partial["interval_coverage_80"] == 0.5
    assert m["short_game_buckets"]["5_9"]["n"] == 1
    assert m["short_game_buckets"]["20_plus"]["n"] == 1
    try:
        assert_no_leakage([{"featuresNoOpponent": {"evaluatedRating": 1500}}])
        raise AssertionError("Leakage guard failed to raise")
    except AssertionError as exc:
        assert "Leakage detected" in str(exc)
    print("evaluate_epr_estimators self-test passed.")


def main() -> None:
    parser = argparse.ArgumentParser(description="Evaluate EPR baseline estimators on extracted feature rows.")
    parser.add_argument("--features", type=Path, required=False)
    parser.add_argument("--out", type=Path, required=False)
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()

    if args.self_test:
        _self_test()
        return
    if not args.features:
        parser.error("--features is required unless --self-test is passed.")

    payload = json.loads(args.features.read_text(encoding="utf-8"))
    report = {
        "provenance": payload.get("provenance"),
        "featureSummary": payload.get("summary"),
        "evaluation": evaluate_baselines(payload.get("rows", [])),
    }
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
