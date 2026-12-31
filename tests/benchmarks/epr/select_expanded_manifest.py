"""Select, chronologically split, player-disjointly isolate, and freeze the Phase 8B.2 expanded dataset (~1,000 games).

Partitions:
- `train` (2026-06-01 .. 2026-09-30): ~600 games (reusing Phase 8B.1's 140 train games + fresh multi-day/multi-hour API games).
- `cal`   (2026-10-01 .. 2026-10-31): ~200 games (disjoint split-conformal calibration ONLY — never fits model weights).
- `val`   (2026-11-01 .. 2026-11-30): ~200 games (fresh multi-day/multi-hour API games ONLY — player-disjoint from train, cal, and legacy_8b1_val).
- `legacy_8b1_val` (2026-11-01): 60 previously inspected Phase 8B.1 val games (kept strictly separate for regression continuity only).
- `frozen_test` (2026-12-01 onward): 0 games (strictly sealed!).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import random
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from extract_lichess_games import canonical_game_hash  # noqa: E402


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 16), b""):
            h.update(chunk)
    return h.hexdigest()


def game_mid_band(rec: dict) -> str:
    avg = (rec["whiteElo"] + rec["blackElo"]) / 2.0
    for name, hi in (("u800", 800), ("800_1099", 1100), ("1100_1399", 1400), ("1400_1699", 1700),
                     ("1700_1999", 2000), ("2000_2299", 2300), ("2300_2599", 2600)):
        if avg < hi:
            return name
    return "2600_plus"


def stratified_pick(records: list[dict], limit: int, seed: int, *, prefer_api: bool = True, soft_player_cap: int = 3) -> list[dict]:
    """Select up to `limit` games deterministically, balancing (pool, mid_band) strata and player diversity."""
    if len(records) <= limit:
        return list(records)
    rng = random.Random(seed)
    strata: dict[tuple[str, str], list[dict]] = defaultdict(list)
    for r in records:
        strata[(r["timeControlPool"], game_mid_band(r))].append(r)
    for k in strata:
        if prefer_api:
            api = sorted([r for r in strata[k] if r.get("origin") == "phase8b2_api_ndjson"], key=lambda x: x["id"])
            non_api = sorted([r for r in strata[k] if r.get("origin") != "phase8b2_api_ndjson"], key=lambda x: x["id"])
            rng.shuffle(api)
            rng.shuffle(non_api)
            strata[k] = api + non_api
        else:
            strata[k].sort(key=lambda x: x["id"])
            rng.shuffle(strata[k])
    keys = sorted(strata.keys())
    player_counts: Counter[str] = Counter()
    picked: list[dict] = []
    picked_ids: set[str] = set()
    # Two passes: first obey soft_player_cap for wide participant diversity, then relax if needed
    for enforce_cap in (True, False):
        idx = {k: 0 for k in keys}
        while len(picked) < limit:
            progressed = False
            for k in keys:
                if len(picked) >= limit:
                    break
                b = strata[k]
                while idx[k] < len(b):
                    cand = b[idx[k]]
                    idx[k] += 1
                    if cand["id"] in picked_ids:
                        continue
                    wp, bp = cand["whitePlayerId"], cand["blackPlayerId"]
                    if enforce_cap and (player_counts[wp] >= soft_player_cap or player_counts[bp] >= soft_player_cap):
                        continue
                    picked.append(cand)
                    picked_ids.add(cand["id"])
                    player_counts[wp] += 1
                    player_counts[bp] += 1
                    progressed = True
                    break
            if not progressed:
                break
    return picked


def summarize(records: list[dict]) -> dict:
    players = {p for r in records for p in (r["whitePlayerId"], r["blackPlayerId"]) if p}
    hours = Counter(r.get("utcHour") for r in records if r.get("utcHour") is not None)
    dows = Counter(r.get("dayOfWeek") for r in records if r.get("dayOfWeek"))
    gaps = sorted(abs(r["whiteElo"] - r["blackElo"]) for r in records)
    n = len(gaps)
    return {
        "games": len(records),
        "playerGameRows": len(records) * 2,
        "uniquePlayers": len(players),
        "pools": dict(sorted(Counter(r["timeControlPool"] for r in records).items())),
        "bandsBySide": dict(sorted((Counter(r["whiteBand"] for r in records) + Counter(r["blackBand"] for r in records)).items())),
        "months": dict(sorted(Counter(r["utcMonth"] for r in records).items())),
        "uniqueDates": len({r["utcDate"] for r in records}),
        "uniqueUtcHours": len(hours),
        "daysOfWeek": dict(sorted(dows.items())),
        "origins": dict(sorted(Counter(r.get("origin", "unknown") for r in records).items())),
        "apiSources": dict(sorted(Counter(r.get("apiSource", r.get("eventType", "unknown")) for r in records).items())),
        "provisionalKnownGames": sum(1 for r in records if r.get("provisionalKnown")),
        "results": dict(sorted(Counter(r["result"] for r in records).items())),
        "dateRange": [min(r["utcDate"] for r in records), max(r["utcDate"] for r in records)] if records else None,
        "absEloGapMedian": gaps[n // 2] if n else None,
        "absEloGapWide150Share": round(sum(1 for g in gaps if g >= 150) / n, 4) if n else None,
        "poolBandCellsPresent": len({
            (r["timeControlPool"], b) for r in records for b in (r["whiteBand"], r["blackBand"])
        }),
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--reused-8b1", type=Path, default=Path("tests/benchmarks/epr/dev_games.jsonl"))
    parser.add_argument("--candidates", type=Path, default=Path("tests/benchmarks/epr/expanded_candidates.jsonl"))
    parser.add_argument("--download-manifest", type=Path, default=Path("tests/benchmarks/epr/expanded_download.manifest.json"))
    parser.add_argument("--out-jsonl", type=Path, default=Path("tests/benchmarks/epr/expanded_games.jsonl"))
    parser.add_argument("--out-manifest", type=Path, default=Path("tests/benchmarks/epr/expanded_games.manifest.json"))
    parser.add_argument("--train-target", type=int, default=600)
    parser.add_argument("--cal-target", type=int, default=200)
    parser.add_argument("--val-target", type=int, default=200)
    parser.add_argument("--seed", type=int, default=20261231)
    args = parser.parse_args()

    legacy_train: list[dict] = []
    legacy_val: list[dict] = []
    for ln in args.reused_8b1.read_text(encoding="utf-8").splitlines():
        if not ln.strip():
            continue
        r = json.loads(ln)
        r.setdefault("provisionalKnown", False)
        if r["split"] == "train":
            r["origin"] = "phase8b1_reused_train"
            r["apiSource"] = r.get("eventType", "unknown")
            r["dayOfWeek"] = datetime.strptime(r["utcDate"], "%Y-%m-%d").strftime("%a")
            legacy_train.append(r)
        elif r["split"] == "val":
            r["origin"] = "phase8b1_legacy_val"
            r["apiSource"] = r.get("eventType", "unknown")
            r["dayOfWeek"] = datetime.strptime(r["utcDate"], "%Y-%m-%d").strftime("%a")
            legacy_val.append(r)

    new_candidates: list[dict] = []
    for ln in args.candidates.read_text(encoding="utf-8").splitlines():
        if ln.strip():
            new_candidates.append(json.loads(ln))

    # Strict canonical dedup + sealed-period guard
    dropped = Counter()
    all_raw = legacy_train + new_candidates
    by_id: dict[str, dict] = {}
    conflicting: set[str] = set()
    for r in all_raw:
        if r["utcDate"] >= "2026-12-01":
            raise AssertionError(f"SEALED PERIOD VIOLATION in manifest selection: {r['id']} {r['utcDate']}")
        gid = r["id"]
        if gid in conflicting:
            continue
        if gid in by_id:
            prev = by_id[gid]
            if (prev["gameHash"] == r["gameHash"] and prev["result"] == r["result"]
                and prev["whiteElo"] == r["whiteElo"] and prev["blackElo"] == r["blackElo"]
                and prev["utcDate"] == r["utcDate"]):
                dropped["exact_source_id_duplicate"] += 1
            else:
                conflicting.add(gid)
                del by_id[gid]
                dropped["conflicting_source_id_quarantined"] += 1
        else:
            by_id[gid] = r

    # Reserve legacy_8b1_val players & hashes so fresh val/cal/train never collide with legacy_8b1_val
    reserved_players = {p for r in legacy_val for p in (r["whitePlayerId"], r["blackPlayerId"])}
    reserved_hashes = {r["gameHash"] for r in legacy_val}

    # Chronological buckets (STRICT calendar cutoffs!)
    buckets: dict[str, list[dict]] = {"val": [], "cal": [], "train": []}
    for r in by_id.values():
        d = r["utcDate"]
        if "2026-11-01" <= d <= "2026-11-30":
            # Only fresh API NDJSON games go into val!
            if r.get("origin") == "phase8b2_api_ndjson":
                buckets["val"].append(r)
            else:
                dropped["val_non_api_excluded"] += 1
        elif "2026-10-01" <= d <= "2026-10-31":
            buckets["cal"].append(r)
        elif "2026-06-01" <= d <= "2026-09-30":
            buckets["train"].append(r)
        else:
            dropped["outside_development_window"] += 1

    # Reserve splits in reverse chronological order: val -> cal -> train
    split_kept: dict[str, list[dict]] = {"val": [], "cal": [], "train": []}
    for sp in ("val", "cal", "train"):
        # Deterministic ordering favoring reused 8B.1 train (free features!) and API NDJSON
        ordered = sorted(
            buckets[sp],
            key=lambda r: (
                0 if r.get("origin") == "phase8b1_reused_train" else (1 if r.get("origin") == "phase8b2_api_ndjson" else 2),
                r["id"],
            ),
        )
        for r in ordered:
            wp, bp = r["whitePlayerId"], r["blackPlayerId"]
            gh = r["gameHash"]
            if wp in reserved_players or bp in reserved_players:
                dropped[f"{sp}_player_overlap_with_later_or_legacy"] += 1
                continue
            if gh in reserved_hashes:
                dropped[f"{sp}_repeat_hash_overlap"] += 1
                continue
            split_kept[sp].append({**r, "split": sp})
        # Wait: reserve ONLY players of games actually *selected* in this split below?
        # Even stricter: reserve all kept players BEFORE sampling the earlier split!
        for r in split_kept[sp]:
            reserved_players.add(r["whitePlayerId"])
            reserved_players.add(r["blackPlayerId"])
            reserved_hashes.add(r["gameHash"])

    # Now pick stratified subsets: always keep all valid reused 8B.1 train games first (saves recompute)
    reused_tr_valid = [r for r in split_kept["train"] if r.get("origin") == "phase8b1_reused_train"]
    fresh_tr_valid = [r for r in split_kept["train"] if r.get("origin") != "phase8b1_reused_train"]
    picked_tr = reused_tr_valid + stratified_pick(fresh_tr_valid, max(0, args.train_target - len(reused_tr_valid)), args.seed + 10, prefer_api=True)
    picked_cal = stratified_pick(split_kept["cal"], args.cal_target, args.seed + 20, prefer_api=True)
    picked_val = stratified_pick(split_kept["val"], args.val_target, args.seed + 30, prefer_api=True)

    # Verify strict post-selection invariants across ALL 4 partitions!
    all_parts = {"train": picked_tr, "cal": picked_cal, "val": picked_val, "legacy_8b1_val": legacy_val}
    part_players = {k: {p for r in rs for p in (r["whitePlayerId"], r["blackPlayerId"])} for k, rs in all_parts.items()}
    part_hashes = {k: {r["gameHash"] for r in rs} for k, rs in all_parts.items()}
    part_ids = {k: {r["id"] for r in rs} for k, rs in all_parts.items()}
    for a, b in (("train", "cal"), ("train", "val"), ("cal", "val"), ("train", "legacy_8b1_val"), ("cal", "legacy_8b1_val"), ("val", "legacy_8b1_val")):
        assert not (part_players[a] & part_players[b]), f"Player overlap: {a} & {b}"
        assert not (part_hashes[a] & part_hashes[b]), f"Hash overlap: {a} & {b}"
        assert not (part_ids[a] & part_ids[b]), f"Game ID overlap: {a} & {b}"
    if picked_tr and picked_cal:
        assert max(r["utcDate"] for r in picked_tr) < min(r["utcDate"] for r in picked_cal), "train must precede cal"
    if picked_cal and picked_val:
        assert max(r["utcDate"] for r in picked_cal) < min(r["utcDate"] for r in picked_val), "cal must precede val"

    # Primary expanded manifest holds ONLY train + cal + val (~1000 games); legacy_8b1_val is tracked separately!
    primary = sorted(picked_tr + picked_cal + picked_val, key=lambda r: (r["split"], r["utcDate"], r["id"]))
    args.out_jsonl.parent.mkdir(parents=True, exist_ok=True)
    with args.out_jsonl.open("w", encoding="utf-8") as handle:
        for r in primary:
            # Verify canonical hash integrity before freezing
            assert r["gameHash"] == canonical_game_hash(r["initialFen"], r["uciMoves"])
            handle.write(json.dumps(r) + "\n")

    dl_manifest = json.loads(args.download_manifest.read_text(encoding="utf-8")) if args.download_manifest.exists() else {}
    manifest = {
        "schemaVersion": "8b.2",
        "createdAt": datetime.now(timezone.utc).isoformat(),
        "seed": args.seed,
        "sealedFuturePeriod": "2026-12-01 onward (ZERO games fetched, included, or inspected)",
        "attrition": {
            "legacy8b1TrainRead": len(legacy_train),
            "legacy8b1ValHeldSeparately": len(legacy_val),
            "newCandidatesRead": len(new_candidates),
            "droppedReasons": dict(sorted(dropped.items())),
            "postDisjointPoolSizes": {k: len(v) for k, v in split_kept.items()},
            "selectedCounts": {
                "train": len(picked_tr),
                "cal": len(picked_cal),
                "val": len(picked_val),
                "primaryTotal": len(primary),
            },
        },
        "downloadAccounting": dl_manifest.get("downloadAccounting"),
        "coverage": {
            "primaryAll": summarize(primary),
            "train": summarize(picked_tr),
            "cal": summarize(picked_cal),
            "val": summarize(picked_val),
            "legacy8b1ValDiagnostic": summarize(legacy_val),
        },
        "files": {
            "expandedGamesJsonl": {
                "path": str(args.out_jsonl).replace("\\", "/"),
                "sha256": sha256_file(args.out_jsonl),
                "bytes": args.out_jsonl.stat().st_size,
            },
        },
        "invariantsVerified": {
            "zeroPlayerOverlapAllPairs": True,
            "zeroGameIdOverlapAllPairs": True,
            "zeroRepeatHashOverlapAllPairs": True,
            "strictlyChronologicalTrainBeforeCalBeforeVal": True,
            "zeroFrozenTestRows": True,
            "allHashesRecomputedAndVerified": True,
        },
    }
    args.out_manifest.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({
        "selected": manifest["attrition"]["selectedCounts"],
        "pools": manifest["coverage"]["primaryAll"]["pools"],
        "uniqueDates": manifest["coverage"]["primaryAll"]["uniqueDates"],
        "uniqueUtcHours": manifest["coverage"]["primaryAll"]["uniqueUtcHours"],
        "daysOfWeek": manifest["coverage"]["primaryAll"]["daysOfWeek"],
        "poolBandCells": {k: manifest["coverage"][k]["poolBandCellsPresent"] for k in ("train", "cal", "val")},
        "origins": manifest["coverage"]["primaryAll"]["origins"],
    }, indent=2))


if __name__ == "__main__":
    main()
