"""Paired engine-feature compatibility check for Phase 8B.1.

Compares player-game feature rows extracted on the exact same 20-game stratified subset across:
- Native Full (d=12, mpv=2) [proposed calibration setting]
- Native Full (d=18, mpv=2) [higher-budget native reference]
- WASM Lite Fixed (d=18, mpv=2) [actual production default setting]

Reports paired mean signed delta, mean absolute drift, median absolute drift, max absolute drift,
Pearson correlation, and classification/throughput/RSS comparisons.
"""
from __future__ import annotations

import argparse
import json
import math
from pathlib import Path
from statistics import median


KEY_FEATURES = [
    ("gameAccuracy", "featuresNoOpponent"),
    ("meanWpl", "featuresNoOpponent"),
    ("medianWpl", "featuresNoOpponent"),
    ("p90Wpl", "featuresNoOpponent"),
    ("acplCapped500", "featuresNoOpponent"),
    ("blunderRate", "featuresNoOpponent"),
    ("mistakeRate", "featuresNoOpponent"),
    ("inaccuracyRate", "featuresNoOpponent"),
    ("bestMoveMatchRate", "featuresNoOpponent"),
    ("meanPvGapWpl", "featuresNoOpponent"),
    ("validPv2Rate", "featuresNoOpponent"),
    ("criticalPlyRate", "featuresNoOpponent"),
    ("tacticalPatternRate", "featuresNoOpponent"),
    ("currentProductionEpr", "auditOnly"),
]


def pearson(xs: list[float], ys: list[float]) -> float | None:
    if len(xs) < 2:
        return None
    mx = sum(xs) / len(xs)
    my = sum(ys) / len(ys)
    num = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    dx = math.sqrt(sum((x - mx) ** 2 for x in xs))
    dy = math.sqrt(sum((y - my) ** 2 for y in ys))
    if dx == 0 or dy == 0:
        return None
    return num / (dx * dy)


def index_rows(payload: dict) -> dict[tuple[str, str], dict]:
    out = {}
    for row in payload["rows"]:
        out[(row["gameId"], row["side"])] = row
    return out


def get_val(row: dict, key: str, group: str) -> float | None:
    if group == "auditOnly":
        v = row.get(key)
    else:
        v = row.get(group, {}).get(key)
    if v is None:
        return None
    f = float(v)
    return f if math.isfinite(f) else None


def compare_pair(name_a: str, data_a: dict, name_b: str, data_b: dict) -> dict:
    idx_a = index_rows(data_a)
    idx_b = index_rows(data_b)
    common = sorted(set(idx_a.keys()) & set(idx_b.keys()))
    metrics: dict[str, dict] = {}
    for key, group in KEY_FEATURES:
        xs: list[float] = []
        ys: list[float] = []
        for k in common:
            va = get_val(idx_a[k], key, group)
            vb = get_val(idx_b[k], key, group)
            if va is not None and vb is not None:
                xs.append(va)
                ys.append(vb)
        if not xs:
            metrics[key] = {"n": 0}
            continue
        diffs = [b - a for a, b in zip(xs, ys)]
        abs_diffs = [abs(d) for d in diffs]
        r = pearson(xs, ys)
        metrics[key] = {
            "n": len(xs),
            "meanA": round(sum(xs) / len(xs), 4),
            "meanB": round(sum(ys) / len(ys), 4),
            "meanSignedDriftBMinusA": round(sum(diffs) / len(diffs), 4),
            "meanAbsDrift": round(sum(abs_diffs) / len(abs_diffs), 4),
            "medianAbsDrift": round(median(abs_diffs), 4),
            "maxAbsDrift": round(max(abs_diffs), 4),
            "pearsonR": round(r, 4) if r is not None else None,
        }
    return {
        "pair": f"{name_a} vs {name_b}",
        "pairedPlayerGameRows": len(common),
        "pairedGames": len({k[0] for k in common}),
        "features": metrics,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--native-d12", type=Path, required=True)
    parser.add_argument("--native-d18", type=Path, required=True)
    parser.add_argument("--wasm-lite-d18", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()

    n12 = json.loads(args.native_d12.read_text(encoding="utf-8"))
    n18 = json.loads(args.native_d18.read_text(encoding="utf-8"))
    w18 = json.loads(args.wasm_lite_d18.read_text(encoding="utf-8"))

    result = {
        "schemaVersion": "8b.1",
        "engines": {
            "native_d12_mpv2": n12.get("provenance"),
            "native_d18_mpv2": n18.get("provenance"),
            "wasm_lite_d18_mpv2": w18.get("provenance"),
        },
        "throughputAndMemory": {
            "native_d12_mpv2": {k: v for k, v in n12.get("summary", {}).items() if k != "perGameMs"},
            "native_d18_mpv2": {k: v for k, v in n18.get("summary", {}).items() if k != "perGameMs"},
            "wasm_lite_d18_mpv2": {k: v for k, v in w18.get("summary", {}).items() if k != "perGameMs"},
        },
        "comparisons": {
            "native_d12_vs_wasm_lite_d18": compare_pair("native_d12", n12, "wasm_lite_d18", w18),
            "native_d18_vs_wasm_lite_d18": compare_pair("native_d18", n18, "wasm_lite_d18", w18),
            "native_d12_vs_native_d18": compare_pair("native_d12", n12, "native_d18", n18),
        },
    }
    args.out.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({
        "pairs": {k: v["pairedPlayerGameRows"] for k, v in result["comparisons"].items()},
        "native_d12_vs_wasm_lite_d18_accuracy": result["comparisons"]["native_d12_vs_wasm_lite_d18"]["features"]["gameAccuracy"],
        "native_d18_vs_wasm_lite_d18_accuracy": result["comparisons"]["native_d18_vs_wasm_lite_d18"]["features"]["gameAccuracy"],
    }, indent=2))


if __name__ == "__main__":
    main()
