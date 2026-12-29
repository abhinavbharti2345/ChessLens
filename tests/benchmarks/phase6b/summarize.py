"""Validate the Phase 6B artifacts and generate compact, reproducible statistics."""

import argparse
import gzip
import hashlib
import json
from collections import Counter
from datetime import datetime
from pathlib import Path
from statistics import median, quantiles

import chess

MIB = 2**20
VARIANTS = ("native", "lite", "full")


def percentile95(values):
    return quantiles(values, n=100, method="inclusive")[94] if len(values) > 1 else (
        values[0] if values else None
    )


def read(path):
    if path.exists():
        return path.read_text(encoding="utf-8")
    with gzip.open(path.with_suffix(path.suffix + ".gz"), "rt", encoding="utf-8") as source:
        return source.read()


def load(path):
    return json.loads(read(path))


def load_lines(path):
    return [json.loads(line) for line in read(path).splitlines() if line]


def groups(iterable, key):
    grouped = {}
    for item in iterable:
        grouped.setdefault(key(item), []).append(item)
    return grouped


def process_metrics(samples, category):
    snapshots = [sample for sample in samples if sample[category]]
    previous = {}
    cpu_s = elapsed = 0
    for sample in snapshots:
        now = sample["monotonic_s"]
        for proc in sample[category]:
            if proc["pid"] in previous:
                _, last_cpu = previous[proc["pid"]]
                cpu_s += max(0, proc["cpu_s"] - last_cpu)
            previous[proc["pid"]] = now, proc["cpu_s"]
    if snapshots:
        elapsed = snapshots[-1]["monotonic_s"] - snapshots[0]["monotonic_s"]
    return {
        "samples": len(snapshots),
        "peak_rss_mib": max((sum(p["rss_bytes"] for p in s[category]) for s in snapshots), default=0)
        / MIB if snapshots else None,
        "sampled_cpu_s": cpu_s if elapsed > 0 else None,
        "average_cores": cpu_s / elapsed if elapsed > 0 else None,
    }


def analyze_browser(folder):
    fixtures = Path(__file__).resolve().parent / "fixtures"
    all_rows = []
    starts = {}
    series = {}
    comparison_runs = []
    for fixture in sorted(fixtures.glob("*.pgn")):
        stem = fixture.stem
        data = load(folder / f"{stem}.json")
        events = load_lines(folder / f"{stem}.events.jsonl")
        proc_samples = load_lines(folder / f"{stem}.processes.jsonl")
        assert "error" not in data and data["attribution"]["agent"] == "Codex"
        # The browser runner hashes the canonical UTF-8 text returned by readFile.
        assert data["pgnSha256"] == hashlib.sha256(fixture.read_bytes()).hexdigest()
        assert data["options"] == {"depth": 18, "multipv": 3, "hashMb": 32, "threads": 1}
        assert events[0]["event"] == "run_start" and events[-1]["event"] == "run_done"
        assert events[0]["attribution"] == data["attribution"]
        assert events[-1]["counts"]["passed"] == len(data["rows"])
        assert events[-1]["counts"]["pending"] == events[-1]["counts"]["failed"] == 0
        unique_keys = {(row["variant"], row["repeat"], row["caseId"]) for row in data["rows"]}
        assert len(unique_keys) == len(data["rows"])
        events_for_case = {(e["variant"], e["repeat"], e["case_id"]): e
                           for e in events if e["event"] == "case_done"}
        assert len(events_for_case) == len(unique_keys)
        native_starts = [e for e in events if e["event"] == "component_start" and
                         e.get("component") == "stockfish" and e.get("variant") == "native"]
        assert len(native_starts) == len(data["rows"]) // 3
        assert len({e["pid"] for e in native_starts}) == 1
        assert all(e["config"] == {"threads": 1, "hash_mb": 32, "multipv": 3} for e in native_starts)
        for replay in groups(data["rows"], lambda row: row["repeat"]).values():
            order = [tuple(r["fen"] for r in replay if r["variant"] == v) for v in VARIANTS]
            assert order[0] == order[1] == order[2]
        for row in data["rows"]:
            ev = events_for_case[row["variant"], row["repeat"], row["caseId"]]
            assert ev["position"]["fen"] == row["fen"]
            assert ev["metrics"]["latency_ms"] == row["latency_ms"] and ev["outcome"] == "passed"
            evaluation = row["evaluation"]
            board = chess.Board(row["fen"])
            assert evaluation["fen"] == row["fen"] and row["latency_ms"] > 0
            assert chess.Move.from_uci(evaluation["bestMoveUci"]) in board.legal_moves
            assert 0 < len(evaluation["lines"]) <= min(3, board.legal_moves.count())
            for line in evaluation["lines"]:
                pv_board = board.copy(stack=False)
                for move in line["pvUci"]:
                    uci = chess.Move.from_uci(move)
                    assert uci in pv_board.legal_moves, (stem, row["caseId"], line)
                    pv_board.push(uci)
        all_rows.extend({"fixture": stem, **row} for row in data["rows"])
        starts[stem] = data["initialization"]
        series[stem] = data["series"]
        stage_bounds = {}
        for event in events:
            if event["event"] in {"stage_start", "stage_done"}:
                stage_bounds.setdefault(event["stage"], {})[event["event"]] = datetime.fromisoformat(event["ts"]).timestamp()
        comparison_runs.append({
            "fixture": stem, "attribution": data["attribution"], "pgn_sha256": data["pgnSha256"],
            "assets": data["artifactHashes"], "counts": events[-1]["counts"],
            "run_wall_s": (datetime.fromisoformat(events[-1]["ts"]) -
                           datetime.fromisoformat(events[0]["ts"])).total_seconds(),
            "stages": {key: {
                "stage_wall_s": stage_bounds[key]["stage_done"] - stage_bounds[key]["stage_start"],
                **{category: process_metrics(samples, category) for category in ("stockfish", "chrome", "api")},
            } for key, samples in groups(
                (row for row in proc_samples if row["stage"] in stage_bounds), lambda row: row["stage"],
            ).items()},
        })

    by_variant = groups(all_rows, lambda row: row["variant"])
    engine = {}
    for variant, rows in by_variant.items():
        warm = [row for row in rows if not row["first_search"]]
        first_pvs = [row["first_pv_ms"] for row in warm if "first_pv_ms" in row]
        evals = [row["evaluation"]["lines"][0] for row in rows]
        host_cpu = [row["host_cpu_pct"] for row in warm if row["host_cpu_pct"] is not None]
        engine[variant] = {
            "searches": len(rows), "warm_searches": len(warm),
            "warm_median_ms": median(row["latency_ms"] for row in warm),
            "warm_p95_ms": percentile95([row["latency_ms"] for row in warm]),
            "first_pv_median_ms": median(first_pvs), "first_pv_p95_ms": percentile95(first_pvs),
            "first_pv_samples": len(first_pvs),
            "positions_per_search_second": len(rows) * 1000 / sum(row["latency_ms"] for row in rows),
            "median_nodes": median(line["nodes"] for line in evals),
            "median_nps": median(line["nps"] for line in evals),
            "depth_histogram": Counter(str(line["depth"]) for line in evals),
            "pv_count_histogram": Counter(str(len(row["evaluation"]["lines"])) for row in rows),
            "wdl_rows": sum("wdl" in line for line in evals),
            "warm_host_cpu_median_pct": median(host_cpu) if host_cpu else None,
            "cold_search_ms": {row["fixture"]: row["latency_ms"] for row in rows if row["first_search"]},
            "replay_s": {fixture: [row["search_ms"] / 1000 for row in entries if row["variant"] == variant]
                         for fixture, entries in series.items()},
        }

    lookup = {(row["fixture"], row["caseId"], row["repeat"], row["variant"]): row for row in all_rows}
    pair_stats = {}
    for variant in ("lite", "full"):
        pairs = [(row, lookup[row["fixture"], row["caseId"], row["repeat"], variant])
                 for row in by_variant["native"]]
        scores = [(a["evaluation"]["lines"][0]["score"], b["evaluation"]["lines"][0]["score"])
                  for a, b in pairs]
        cp_differences = [abs(a["value"] - b["value"]) for a, b in scores if a["type"] == b["type"] == "cp"]
        labels = []
        for fixture, fixture_series in series.items():
            for repeat in (1, 2, 3):
                native = next(s for s in fixture_series if s["variant"] == "native" and s["repeat"] == repeat)
                paired = next(s for s in fixture_series if s["variant"] == variant and s["repeat"] == repeat)
                labels.extend((fixture, idx, a, b) for idx, (a, b) in
                              enumerate(zip(native["classification"], paired["classification"], strict=True))
                              if a is not None and b is not None)
        pair_stats[variant] = {
            "pairs": len(pairs),
            "best_move_agreement": sum(a["evaluation"]["bestMoveUci"] == b["evaluation"]["bestMoveUci"]
                                       for a, b in pairs),
            "both_cp": len(cp_differences), "median_abs_cp_diff": median(cp_differences),
            "p95_abs_cp_diff": percentile95(cp_differences),
            "exact_mate_pairs": sum(a["type"] == b["type"] == "mate" and a == b for a, b in scores),
            "any_mate_pairs": sum("mate" in {a["type"], b["type"]} for a, b in scores),
            "classification_pairs": len(labels), "classification_agreement": sum(a == b for _, _, a, b in labels),
            "classification_distinct_game_plies": len({(fixture, idx) for fixture, idx, _, _ in labels}),
            "paired_median_latency_ratio": median(b["latency_ms"] / a["latency_ms"] for a, b in pairs),
        }
    unique_fens = {" ".join(row["fen"].split()[:4]) for row in all_rows}
    return {"runs": comparison_runs, "starts": starts, "variants": engine, "pairs": pair_stats,
            "unique_board_states": len(unique_fens)}


def analyze_sweep(folder):
    data = load(folder / "sweep.json")
    events = load_lines(folder / "sweep.events.jsonl")
    assert events[-1]["event"] == "run_done"
    assert data["attribution"]["agent"] == "Codex"
    assert events[-1]["counts"]["passed"] == sum(len(p["rows"]) for p in data["plans"])
    positions = {case["id"] for case in data["cases"]}
    assert len(positions) == 48 and len(data["plans"]) == 12
    results = {}
    for variant, plans in groups(data["plans"], lambda p: p["variant"]).items():
        assert len(plans) == 2
        for plan in plans:
            assert {r["id"] for r in plan["rows"]} == positions and len(plan["rows"]) == len(positions)
            assert all(r["depth"] == 18 for r in plan["rows"])
        rows = [row for plan in plans for row in plan["rows"]]
        results[variant] = {
            "positions_per_second": len(rows) * 1000 / sum(p["elapsed_ms"] for p in plans),
            "individual_replay_pps": [p["positions_per_second"] for p in plans],
            "first_pv_median_ms": median(row["first_pv_ms"] for row in rows),
            "latency_median_ms": median(row["latency_ms"] for row in rows),
            "latency_p95_ms": percentile95([row["latency_ms"] for row in rows]),
            "peak_rss_mib": max(p["peak_rss_bytes"] for p in plans) / MIB,
            "cpu_s_per_position": sum(p["engine_cpu_s"] for p in plans) / len(rows),
            "avg_active_cores": 1000 * sum(p["engine_cpu_s"] for p in plans) / sum(p["elapsed_ms"] for p in plans),
            "setup_median_s": median(p["setup_s"] for p in plans),
        }
    return {"attribution": data["attribution"], "counts": events[-1]["counts"], "variants": results}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--omit-sweep", action="store_true")
    args = parser.parse_args()
    summary = {"browser": analyze_browser(args.directory)}
    if not args.omit_sweep:
        summary["native_sweep"] = analyze_sweep(args.directory)
    print(json.dumps(summary, indent=2))
