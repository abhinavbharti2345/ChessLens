"""Check full-game Chrome reviews against the PGNs and aggregate paired measurements."""
import argparse
import gzip
import hashlib
import io
import json
import random
from collections import Counter, defaultdict
from pathlib import Path
from statistics import mean, median, quantiles

import chess.pgn

HERE = Path(__file__).resolve().parent
MIB = 2**20
LABELS = ("blunder", "brilliant", "great")
STAGES = ("cold", "warm", "positions", "restore")


def lines(folder, name):
    path = folder / (name + ".jsonl")
    if path.is_file():
        data = path.read_bytes()
    else:
        data = gzip.decompress(path.with_suffix(".jsonl.gz").read_bytes())
    return [json.loads(line) for line in data.splitlines() if line]


def corpus():
    texts = {}
    for filename in ("accuracy-audit-corpus", "adaptive-validation-games"):
        fixtures = json.loads((HERE.parents[1] / "fixtures" / (filename + ".json")).read_text(encoding="utf8"))
        texts.update({g["id"]: g["pgn"] for g in fixtures})
    for path in (HERE / "fischer-spassky-1972.pgn", HERE.parent / "phase6b/fixtures/lasker-capablanca-1914.pgn"):
        texts[path.stem] = path.read_text(encoding="utf8")
    games = {}
    for name, pgn in texts.items():
        game = chess.pgn.read_game(io.StringIO(pgn))
        assert not game.errors, name
        board = game.board()
        fens = [board.fen()]
        moves = []
        for move in game.mainline_moves():
            moves.append(move.uci())
            board.push(move)
            fens.append(board.fen())
        games[name] = (hashlib.sha256(pgn.encode()).hexdigest(), moves, fens)
    assert len({tuple(m) for _, m, _ in games.values()}) == len(games) == 14
    return games


def validate(row, games):
    digest, moves, fens = games[row["game"]]
    assert row["sha256"] == digest
    p = row["provenance"]
    assert p["mode"] == row["mode"] and p["threads"] == 1 and p["hashMb"] == 32
    assert (p["depth"], p["multipv"]) == (18, 2)
    assert (p["engine"]["source"] == "native") == (row["backend"] == "native")
    assert [l["uci"] for l in row["plies"]] == moves
    assert [l["fenAfter"] for l in row["plies"]] == fens[1:]
    events = row["events"]
    positions = [e for e in events if e["type"] == "position"]
    searches = [e for e in positions if e["origin"] == "searched"]
    if row["stage"] == "restore":
        assert row["restored"] and not positions
        return
    assert not row["restored"]
    assert len([e for e in events if e["type"] == "pool"]) == 1
    assert len([e for e in events if e["type"] == "search"]) == len(searches)
    assert len([e for e in positions if e["pass"] == 1]) == row["input"]["base"]
    assert len(positions) == sum(e["positions"] for e in events if e["type"] == "pass")
    if row["stage"] in ("cold", "warm"):
        assert not any(e["origin"] == "cached" for e in positions)
    for e in positions:
        assert e["fen"] == e["result"]["fen"] == fens[e["ply"]]
        assert e["result"]["source"] == p["engine"]["source"]
        if e["result"]["depth"] > 0 and e["origin"] == "searched":
            assert e["result"]["depth"] >= e["depth"]
            assert e["result"]["lines"][-1]["nodes"] > 0
    if row["mode"] == "fixed":
        assert all((e["depth"], e["multipv"], e["pass"]) == (18, 2, 1) for e in positions)


def stats(values):
    if not values:
        return None
    return {"median": median(values), "p95": quantiles(values, n=100, method="inclusive")[94]
            if len(values) > 1 else values[0], "mean": mean(values), "n": len(values)}


def resources(rows, samples, group):
    peaks, cores, cpu = [], [], []
    for r in rows:
        series = [s for s in samples[r["caseId"]] if s[group]]
        if not series:
            continue
        peaks.append(max(sum(p["rss_bytes"] for p in s[group]) for s in series) / MIB)
        last = {}
        seconds = 0
        for sample in series:
            for proc in sample[group]:
                pid, value = proc["pid"], proc["cpu_s"]
                seconds += max(0, value - last.get(pid, value))
                last[pid] = value
        elapsed = series[-1]["unix"] - series[0]["unix"]
        if elapsed > 0:
            cores.append(seconds / elapsed)
            cpu.append(seconds)
    return {"peak_mib": max(peaks, default=None), "median_peak_mib": median(peaks) if peaks else None,
            "mean_cores": mean(cores) if cores else None, "sampled_cpu_s": sum(cpu) if cpu else None,
            "sampled_reviews": len(peaks), "cpu_reviews": len(cores)}


def performance(rows, samples):
    events = [e for r in rows for e in r["events"]]
    positions = [e for e in events if e["type"] == "position"]
    searches = [e for e in positions if e["origin"] == "searched"]
    actual = [e for e in searches if e["result"]["depth"] > 0]
    final = [e["result"]["lines"][-1] for e in actual]
    base = sum(e["pass"] == 1 for e in positions)
    second = sum(e["pass"] == 2 for e in positions)
    hits = sum(e["origin"] == "cached" for e in positions)
    eligible = sum(e["origin"] != "reused" and e["result"]["depth"] > 0 for e in positions)
    all_samples = [s for r in rows for s in samples[r["caseId"]]]
    return {
        "reviews": len(rows), "plies": sum(len(r["plies"]) for r in rows),
        "workers": dict(Counter(r["provenance"]["workers"] for r in rows)),
        "total_ms": sum(r["duration"] for r in rows), "review_ms": stats([r["duration"] for r in rows]),
        "position_ms": stats([e["ms"] for e in positions]), "search_ms": stats([e["ms"] for e in actual]),
        "pool_ms": stats([e["ms"] for e in events if e["type"] == "pool"]),
        "init_ms": stats([e["ms"] for e in events if e["type"] == "init"]),
        "native_init_ms": stats([e["initMs"] for e in events if e["type"] == "search" and e.get("initMs", 0) > 1]),
        "nodes": sum(l["nodes"] for l in final), "nps": stats([l["nps"] for l in final if l["nps"]]),
        "searches": len(actual), "terminal": len(searches) - len(actual), "base": base, "pass2": second,
        "pass2_pct": 100 * second / base if base else None, "position_hits": hits, "eligible": eligible,
        "hit_pct": 100 * hits / eligible if eligible else None, "restores": sum(r["restored"] for r in rows),
        "system_pct": mean(s["systemPct"] for s in all_samples) if all_samples else None,
        "min_available_mib": min((s["available"] / MIB for s in all_samples), default=None),
        "native": resources(rows, samples, "native"), "chrome": resources(rows, samples, "chrome"),
    }


def compare(pairs):
    match = compared = evaluated = evaluated_match = 0
    deltas = []
    counts = {label: Counter() for label in LABELS}
    games = []
    for left, right in pairs:
        assert left["game"] == right["game"] and left["sha256"] == right["sha256"]
        a, b = left["plies"], right["plies"]
        assert len(a) == len(b)
        same = 0
        for x, y in zip(a, b):
            assert x["uci"] == y["uci"]
            lx, ly = x["classification"], y["classification"]
            same += lx == ly
            if lx not in ("book", "forced") and ly not in ("book", "forced"):
                evaluated += 1
                evaluated_match += lx == ly
            for label in LABELS:
                counts[label]["reference"] += lx == label
                counts[label]["candidate"] += ly == label
                counts[label]["both"] += lx == ly == label
        compared += len(a)
        match += same
        delta = [right[s] - left[s] for s in ("whiteAccuracy", "blackAccuracy")
                 if left[s] is not None and right[s] is not None]
        deltas.extend(delta)
        games.append({"game": left["game"], "stage": right["stage"], "match": same, "plies": len(a),
                      "reference_workers": left["provenance"]["workers"],
                      "candidate_workers": right["provenance"]["workers"],
                      "accuracy_delta_pp": delta, "reference_ms": left["duration"], "candidate_ms": right["duration"]})
    by_game = defaultdict(list)
    for game in games:
        by_game[game["game"]].append(game)
    # Repetitions of the same PGN travel together. Never treat individual plies
    # or cold and warm runs of the same game as independent observations.
    intervals = None
    if len(by_game) > 1:
        rng = random.Random(614)
        blocks = list(by_game.values())
        ratios, agreements = [], []
        for _ in range(5000):
            draw = [g for block in rng.choices(blocks, k=len(blocks)) for g in block]
            ratios.append(sum(g["candidate_ms"] for g in draw) / sum(g["reference_ms"] for g in draw))
            agreements.append(100 * sum(g["match"] for g in draw) / sum(g["plies"] for g in draw))
        intervals = {}
        for key, values in (("time_ratio", ratios), ("pct", agreements)):
            q = quantiles(values, n=1000, method="inclusive")
            intervals[key] = [q[24], q[974]]
    return {
        "pairs": len(pairs), "matches": match, "plies": compared, "pct": 100 * match / compared,
        "evaluated_match": evaluated_match, "evaluated": evaluated,
        "evaluated_pct": 100 * evaluated_match / evaluated if evaluated else None,
        "accuracy_mae_pp": mean(map(abs, deltas)), "accuracy_signed_pp": mean(deltas),
        "accuracy_max_abs_pp": max(map(abs, deltas)), "labels": counts,
        "time_ratio": sum(g["candidate_ms"] for g in games) / sum(g["reference_ms"] for g in games),
        "median_time_ratio": median(g["candidate_ms"] / g["reference_ms"] for g in games),
        "median_abs_time_change_pct": median(abs(g["candidate_ms"] / g["reference_ms"] - 1) * 100 for g in games),
        "game_bootstrap_95": intervals,
        "games": games,
    }


def summarize(folder, games, partial=False):
    events = lines(folder, "events")
    rows = lines(folder, "reviews")
    samples = defaultdict(list)
    for sample in lines(folder, "samples"):
        samples[sample["caseId"]].append(sample)
    assert events[0]["attribution"]["agent"] == "Codex"
    done = {e["case_id"]: e for e in events if e["event"] == "case_done" and e["outcome"] == "passed"}
    skipped = [r for r in rows if "skipped" in r]
    rows = [r for r in rows if "skipped" not in r]
    if not partial:
        assert events[-1]["event"] == "run_done"
        assert events[-1]["counts"]["passed"] == len(rows) == len(done)
        assert events[-1]["counts"]["skipped"] == len(skipped) * len(STAGES)
        assert len(rows) + 4 * len(skipped) == len(games) * 4 * len(STAGES)
    groups = defaultdict(list)
    index = {}
    for r in rows:
        validate(r, games)
        variant = r["backend"] + "-" + r["mode"]
        key = (variant, r["stage"], r["game"])
        assert key not in index
        if not partial:
            assert done[r["caseId"]]["metrics"]["latency_ms"] == r["duration"]
        index[key] = r
        groups[variant].append(r)
    result = {
        "attribution": events[0]["attribution"], "config": events[0]["config"], "skipped": skipped,
        "status": events[-1]["event"], "counts": events[-1]["counts"], "summary": {}, "paired": {},
        "engines": {r["backend"]: r["provenance"]["engine"] for r in rows},
    }
    for variant, group in groups.items():
        by_stage = {s: [r for r in group if r["stage"] == s] for s in STAGES}
        by_stage["uncached"] = by_stage["cold"] + by_stage["warm"]
        result["summary"][variant] = {s: performance(items, samples) for s, items in by_stage.items() if items}
        paired = {}
        references = {
            "wasm-fixed": (), "native-fixed": ("wasm-fixed",),
            "wasm-adaptive": ("wasm-fixed",), "native-adaptive": ("native-fixed", "wasm-fixed", "wasm-adaptive"),
        }
        for reference in references[variant]:
            pairs = [(index[(reference, r["stage"], r["game"])], r) for r in by_stage["uncached"]
                     if (reference, r["stage"], r["game"]) in index]
            if pairs:
                if result["config"]["category"] == "controlled":
                    for a, b in pairs:
                        assert a["provenance"]["workers"] == b["provenance"]["workers"]
                        if a["mode"] == b["mode"] == "fixed":
                            assert sorted(e["ply"] for e in a["events"] if e["type"] == "position") == sorted(
                                e["ply"] for e in b["events"] if e["type"] == "position")
                paired[reference] = compare(pairs)
        for stage in ("warm", "positions", "restore"):
            first = "cold" if stage == "warm" else "warm" if stage == "positions" else "positions"
            pairs = [(index[(variant, first, r["game"])], r) for r in by_stage[stage]
                     if (variant, first, r["game"]) in index]
            if pairs:
                paired[first + "_to_" + stage] = compare(pairs)
                if stage == "warm":
                    matched = [(a, b) for a, b in pairs
                               if a["provenance"]["workers"] == b["provenance"]["workers"]]
                    if matched and len(matched) != len(pairs):
                        paired["same_workers_cold_to_warm"] = compare(matched)
        result["paired"][variant] = paired
    return result


def compare_profiles(balanced, performance):
    def uncached(folder):
        return {(r["game"], r["backend"], r["mode"], r["stage"]): r for r in lines(folder, "reviews")
                if r.get("stage") in ("cold", "warm")}

    base, candidate = uncached(balanced), uncached(performance)
    pairs = defaultdict(list)
    for pos, row in candidate.items():
        if pos in base:
            pairs[row["backend"] + "-" + row["mode"]].append((base[pos], row))
    return {name: compare(group) for name, group in pairs.items()}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("directories", nargs="+", type=Path)
    parser.add_argument("--partial", action="store_true")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    games = corpus()
    results = {folder.name: summarize(folder, games, args.partial) for folder in args.directories}
    folders = {folder.name: folder for folder in args.directories}
    if "balanced" in folders and "performance" in folders:
        results["performance"]["vs_balanced"] = compare_profiles(folders["balanced"], folders["performance"])
    if args.output:
        args.output.write_text(json.dumps(results, indent=2) + "\n", encoding="utf8")
    for name, result in results.items():
        print(name, result["status"], result["counts"])
        for config, stages in result["summary"].items():
            data = stages["uncached"]
            print(config, data["reviews"], round(data["total_ms"] / 1000, 2), "s",
                  data["workers"], data["searches"], "searches")


if __name__ == "__main__":
    main()
