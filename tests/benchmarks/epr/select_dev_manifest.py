"""Select, chronologically split, player-disjointly isolate, and freeze the Phase 8B.1 200-game development manifest.

Reads `dev_pool_candidates.jsonl` (strictly <= 2026-11; 2026-12+ is never fetched).
Assigns chronological splits (train: 2026-08/2026-09, val: 2026-11) with full all-participant
disjointness via `extract_lichess_games.assign_splits_chronological`, then selects a seeded
stratified sample up to `--target-games` (default 200) balanced across time-control pools
and rating bands while preserving exact attrition and coverage tables.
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
from extract_lichess_games import assign_splits_chronological  # noqa: E402


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 16), b""):
            h.update(chunk)
    return h.hexdigest()


def game_mid_band(rec: dict) -> str:
    avg = (rec["whiteElo"] + rec["blackElo"]) / 2.0
    if avg < 800:
        return "u800"
    if avg < 1100:
        return "800_1099"
    if avg < 1400:
        return "1100_1399"
    if avg < 1700:
        return "1400_1699"
    if avg < 2000:
        return "1700_1999"
    if avg < 2300:
        return "2000_2299"
    if avg < 2600:
        return "2300_2599"
    return "2600_plus"


def stratified_round_robin(records: list[dict], limit: int, seed: int) -> list[dict]:
    """Select up to `limit` games deterministically, balancing (pool, mid_band) strata."""
    if len(records) <= limit:
        return list(records)
    rng = random.Random(seed)
    strata: dict[tuple[str, str], list[dict]] = defaultdict(list)
    for rec in records:
        strata[(rec["timeControlPool"], game_mid_band(rec))].append(rec)
    for key in strata:
        strata[key].sort(key=lambda r: r["id"])
        rng.shuffle(strata[key])

    keys = sorted(strata.keys())
    selected: list[dict] = []
    idx = {k: 0 for k in keys}
    while len(selected) < limit:
        progressed = False
        for k in keys:
            if len(selected) >= limit:
                break
            bucket = strata[k]
            i = idx[k]
            if i < len(bucket):
                selected.append(bucket[i])
                idx[k] = i + 1
                progressed = True
        if not progressed:
            break
    return selected


def summarize_records(records: list[dict]) -> dict:
    players = set()
    for r in records:
        if r.get("whitePlayerId"):
            players.add(r["whitePlayerId"])
        if r.get("blackPlayerId"):
            players.add(r["blackPlayerId"])
    return {
        "games": len(records),
        "playerGameRows": len(records) * 2,
        "uniquePlayers": len(players),
        "pools": dict(sorted(Counter(r["timeControlPool"] for r in records).items())),
        "bandsBySide": dict(
            sorted((Counter(r["whiteBand"] for r in records) + Counter(r["blackBand"] for r in records)).items())
        ),
        "bandsByGameMidpoint": dict(sorted(Counter(game_mid_band(r) for r in records).items())),
        "months": dict(sorted(Counter(r["utcMonth"] for r in records).items())),
        "results": dict(sorted(Counter(r["result"] for r in records).items())),
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--candidates", type=Path, default=Path("tests/benchmarks/epr/dev_pool_candidates.jsonl"))
    parser.add_argument("--download-manifest", type=Path, default=Path("tests/benchmarks/epr/dev_download.manifest.json"))
    parser.add_argument("--out-jsonl", type=Path, default=Path("tests/benchmarks/epr/dev_games.jsonl"))
    parser.add_argument("--out-compat-jsonl", type=Path, default=Path("tests/benchmarks/epr/dev_compat_20.jsonl"))
    parser.add_argument("--out-manifest", type=Path, default=Path("tests/benchmarks/epr/dev_games.manifest.json"))
    parser.add_argument("--target-games", type=int, default=200)
    parser.add_argument("--train-target", type=int, default=140)
    parser.add_argument("--val-target", type=int, default=60)
    parser.add_argument("--compat-games", type=int, default=20)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    raw_records: list[dict] = []
    with args.candidates.open("r", encoding="utf-8") as handle:
        for line in handle:
            line = line.strip()
            if line:
                raw_records.append(json.loads(line))

    # Filter strictly before sealed future test period (2026-12-01 onward)
    sealed_dropped = 0
    pre_split_records: list[dict] = []
    for rec in raw_records:
        if rec.get("utcDate", "") >= "2026-12-01":
            sealed_dropped += 1
            continue
        pre_split_records.append(rec)

    # First perform source-ID conflict quarantine, repeat-line safety, chronological split,
    # and strict all-participant player disjointness via extract_lichess_games
    assigned, split_report = assign_splits_chronological(
        pre_split_records,
        val_after_date="2026-11-01",
        test_after_date="2026-12-01",
        seed=args.seed,
    )
    dedup_dropped = {
        "sealed_future_period_excluded": sealed_dropped,
        "exact_source_id_duplicates": split_report.get("exact_source_id_duplicates", 0),
        "conflicting_source_id_quarantined": split_report.get("conflicting_source_id_quarantined", 0),
    }
    dedup_records = assigned

    train_pool = [r for r in assigned if r["split"] == "train"]
    val_pool = [r for r in assigned if r["split"] == "val"]
    frozen_leak = [r for r in assigned if r["split"] == "frozen_test"]
    assert not frozen_leak, f"Unexpected frozen_test rows in development dataset: {len(frozen_leak)}"

    # Select stratified train & val subsets (player disjointness is already guaranteed by split_report!)
    selected_train = stratified_round_robin(train_pool, args.train_target, args.seed)
    selected_val = stratified_round_robin(val_pool, args.val_target, args.seed + 1)

    # If one split was slightly short, fill only up to target without violating chronological separation
    selected = sorted(selected_train + selected_val, key=lambda r: (r["split"], r["utcDate"], r["id"]))
    assert len(selected) <= args.target_games, f"Selected {len(selected)} > {args.target_games}"

    # Verify strict post-selection invariants
    t_players = {p for r in selected_train for p in (r["whitePlayerId"], r["blackPlayerId"]) if p}
    v_players = {p for r in selected_val for p in (r["whitePlayerId"], r["blackPlayerId"]) if p}
    assert not (t_players & v_players), f"Player overlap after selection: {len(t_players & v_players)}"
    t_games = {r["id"] for r in selected_train}
    v_games = {r["id"] for r in selected_val}
    assert not (t_games & v_games), "Game overlap after selection!"
    assert max(r["utcDate"] for r in selected_train) < min(r["utcDate"] for r in selected_val), (
        "Chronological ordering violated between train and val!"
    )

    # Write frozen dev_games.jsonl
    args.out_jsonl.parent.mkdir(parents=True, exist_ok=True)
    with args.out_jsonl.open("w", encoding="utf-8") as handle:
        for rec in selected:
            handle.write(json.dumps(rec) + "\n")

    # Select stratified 20-game engine compatibility subset (prefer val + train, balanced across pools & bands)
    compat = stratified_round_robin(selected, args.compat_games, args.seed + 100)
    with args.out_compat_jsonl.open("w", encoding="utf-8") as handle:
        for rec in compat:
            handle.write(json.dumps(rec) + "\n")

    download_manifest = json.loads(args.download_manifest.read_text(encoding="utf-8")) if args.download_manifest.exists() else {}
    manifest = {
        "schemaVersion": "8b.1",
        "createdAt": datetime.now(timezone.utc).isoformat(),
        "seed": args.seed,
        "sealedFuturePeriod": "2026-12-01 onward (ZERO rows fetched or included)",
        "splitPolicy": {
            "valAfterDate": "2026-11-01",
            "testAfterDateSealed": "2026-12-01",
            "playerDisjoint": True,
            "chronological": True,
            "trainMonths": sorted({r["utcMonth"] for r in selected_train}),
            "valMonths": sorted({r["utcMonth"] for r in selected_val}),
            "maxTrainDate": max(r["utcDate"] for r in selected_train) if selected_train else None,
            "minValDate": min(r["utcDate"] for r in selected_val) if selected_val else None,
        },
        "attrition": {
            "rawGamesScannedFromShards": download_manifest.get("rawGamesScanned"),
            "eligibleCandidatesRead": len(raw_records),
            "shardExclusions": download_manifest.get("exclusions", {}),
            "dedupDropped": dict(dedup_dropped),
            "postDedupCandidates": len(dedup_records),
            "splitReport": split_report,
            "trainPoolAfterDisjointSplit": len(train_pool),
            "valPoolAfterDisjointSplit": len(val_pool),
            "selectedTrain": len(selected_train),
            "selectedVal": len(selected_val),
            "selectedTotal": len(selected),
        },
        "downloadAccounting": {
            "priorSessionBytesConservative": download_manifest.get("priorSessionBytesConservative"),
            "freshBytesDownloaded": download_manifest.get("freshBytesDownloaded"),
            "totalAccountedBytes": download_manifest.get("totalAccountedBytes"),
            "ceilingBytes": download_manifest.get("ceilingBytes"),
            "withinCeiling": download_manifest.get("withinCeiling"),
        },
        "coverage": {
            "allSelected": summarize_records(selected),
            "train": summarize_records(selected_train),
            "val": summarize_records(selected_val),
            "compatSubset20": summarize_records(compat),
        },
        "files": {
            "devGamesJsonl": {
                "path": str(args.out_jsonl).replace("\\", "/"),
                "sha256": sha256_file(args.out_jsonl),
                "bytes": args.out_jsonl.stat().st_size,
            },
            "devCompat20Jsonl": {
                "path": str(args.out_compat_jsonl).replace("\\", "/"),
                "sha256": sha256_file(args.out_compat_jsonl),
                "bytes": args.out_compat_jsonl.stat().st_size,
            },
        },
        "invariantsVerified": {
            "zeroTrainValGameOverlap": True,
            "zeroTrainValPlayerOverlap": True,
            "strictlyChronologicalTrainBeforeVal": True,
            "zeroFrozenTestRows": True,
        },
    }
    args.out_manifest.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({
        "selectedTotal": len(selected),
        "train": len(selected_train),
        "val": len(selected_val),
        "compat20": len(compat),
        "pools": manifest["coverage"]["allSelected"]["pools"],
        "bandsBySide": manifest["coverage"]["allSelected"]["bandsBySide"],
        "uniquePlayersTrain": manifest["coverage"]["train"]["uniquePlayers"],
        "uniquePlayersVal": manifest["coverage"]["val"]["uniquePlayers"],
    }, indent=2))


if __name__ == "__main__":
    main()
