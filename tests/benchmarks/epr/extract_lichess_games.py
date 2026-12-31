"""Reproducible game extractor and leakage-free splitter for ChessLens Phase 8A EPR calibration.

Supports:
- Local JSON fixture corpora (--fixture-json)
- Local .pgn files (--pgn)
- Local .pgn.zst archives using Python 3.14 stdlib compression.zstd (--zst)
- Optional byte-capped HTTP streaming of .pgn.zst (--url + --max-bytes, disabled by default unless explicit)

Emits shared v2 JSONL benchmark telemetry (tools/benchmark-monitor/adapters/telemetry.py).
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import random
import re
import sys
import tempfile
from collections import Counter
from compression import zstd
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

import chess
import chess.pgn

REPO_ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO_ROOT / "tools" / "benchmark-monitor" / "adapters"))
from telemetry import BenchmarkTelemetry  # noqa: E402

TIME_CONTROL_RE = re.compile(r"^(\d+)\+(\d+)$")


def classify_time_control(raw: str | None) -> tuple[str, int | None]:
    if not raw or raw in {"-", "?"}:
        return "unknown", None
    match = TIME_CONTROL_RE.match(raw.strip())
    if not match:
        if raw.strip().isdigit():
            base = int(raw.strip())
            est = base
        else:
            return "unknown", None
    else:
        base, inc = int(match.group(1)), int(match.group(2))
        est = base + 40 * inc
    if est < 180:
        return "bullet", est
    if est < 480:
        return "blitz", est
    if est < 1500:
        return "rapid", est
    return "classical", est


def rating_band(elo: int) -> str:
    if elo < 800:
        return "u800"
    if elo < 1100:
        return "800_1099"
    if elo < 1400:
        return "1100_1399"
    if elo < 1700:
        return "1400_1699"
    if elo < 2000:
        return "1700_1999"
    if elo < 2300:
        return "2000_2299"
    if elo < 2600:
        return "2300_2599"
    return "2600_plus"


def utc_month_from_headers(headers: chess.pgn.Headers) -> str | None:
    raw = headers.get("UTCDate") or headers.get("Date") or ""
    parts = raw.strip().split(".")
    if len(parts) >= 2 and parts[0].isdigit() and parts[1].isdigit():
        return f"{int(parts[0]):04d}-{int(parts[1]):02d}"
    return None


def parse_int_header(headers: chess.pgn.Headers, key: str) -> int | None:
    raw = headers.get(key)
    if not raw or not str(raw).strip().lstrip("-").isdigit():
        return None
    return int(str(raw).strip())


def canonical_game_hash(initial_fen: str, uci_moves: list[str]) -> str:
    digest = hashlib.sha256()
    digest.update(initial_fen.encode("utf-8"))
    digest.update(b"\n")
    digest.update(" ".join(uci_moves).encode("utf-8"))
    return digest.hexdigest()


def extract_record(
    game: chess.pgn.Game,
    *,
    source_id: str,
    game_id: str,
    include_unrated: bool = False,
    allow_custom_fen: bool = False,
    min_plies: int = 1,
) -> dict[str, Any] | None:
    headers = game.headers
    variant = headers.get("Variant", "Standard").strip()
    if variant and variant.lower() != "standard":
        return None
    if headers.get("WhiteTitle", "").upper() == "BOT" or headers.get("BlackTitle", "").upper() == "BOT":
        return None

    white_elo = parse_int_header(headers, "WhiteElo")
    black_elo = parse_int_header(headers, "BlackElo")
    is_rated = white_elo is not None and black_elo is not None
    if not is_rated and not include_unrated:
        return None

    result = headers.get("Result", "*").strip()
    if result not in {"1-0", "0-1", "1/2-1/2"}:
        return None

    initial_fen = headers.get("FEN", chess.STARTING_FEN).strip()
    if not allow_custom_fen and initial_fen != chess.STARTING_FEN:
        return None

    board = chess.Board(initial_fen)
    uci_moves: list[str] = []
    try:
        for move in game.mainline_moves():
            if move not in board.legal_moves:
                return None
            uci_moves.append(move.uci())
            board.push(move)
    except Exception:
        return None

    if len(uci_moves) < min_plies:
        return None

    tc_raw = headers.get("TimeControl")
    pool, est_seconds = classify_time_control(tc_raw)
    game_hash = canonical_game_hash(initial_fen, uci_moves)
    white_name = headers.get("White", "Unknown").strip()
    black_name = headers.get("Black", "Unknown").strip()

    # Re-export normalized PGN string (headers + mainline moves only)
    exporter = chess.pgn.StringExporter(headers=True, variations=False, comments=False)
    pgn_text = game.accept(exporter)

    return {
        "id": game_id,
        "sourceId": source_id,
        "sourceRatingPool": "lichess" if "lichess" in source_id.lower() else "fixture",
        "gameHash": game_hash,
        "event": headers.get("Event", ""),
        "whiteName": white_name,
        "blackName": black_name,
        "whiteElo": white_elo,
        "blackElo": black_elo,
        "whiteRatingDiff": parse_int_header(headers, "WhiteRatingDiff"),
        "blackRatingDiff": parse_int_header(headers, "BlackRatingDiff"),
        "isRated": is_rated,
        "whiteBand": rating_band(white_elo) if white_elo is not None else "unrated",
        "blackBand": rating_band(black_elo) if black_elo is not None else "unrated",
        "timeControlRaw": tc_raw,
        "timeControlPool": pool,
        "estimatedSeconds": est_seconds,
        "utcMonth": utc_month_from_headers(headers),
        "result": result,
        "initialFen": initial_fen,
        "plyCount": len(uci_moves),
        "uciMoves": uci_moves,
        "pgn": pgn_text,
    }


def iter_fixture_games(path: Path) -> Iterator[tuple[str, str, chess.pgn.Game]]:
    entries = json.loads(path.read_text(encoding="utf-8"))
    for entry in entries:
        pgn_text = entry["pgn"]
        game = chess.pgn.read_game(io.StringIO(pgn_text))
        if game is not None:
            yield path.stem, entry.get("id", game.headers.get("Event", "fixture")), game


def iter_pgn_stream(handle: io.TextIOBase, source_id: str) -> Iterator[tuple[str, str, chess.pgn.Game]]:
    index = 0
    while True:
        game = chess.pgn.read_game(handle)
        if game is None:
            break
        index += 1
        site = game.headers.get("Site", "")
        game_id = site.rstrip("/").split("/")[-1] if "lichess.org/" in site else f"{source_id}_{index}"
        yield source_id, game_id, game


def assign_splits(
    records: list[dict[str, Any]],
    *,
    seed: int = 42,
    train_ratio: float = 0.6,
    val_ratio: float = 0.2,
    test_after_month: str | None = None,
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    """Assign train / val / frozen_test while enforcing:
    1. Duplicate-game removal via canonical gameHash.
    2. Optional temporal holdout (utcMonth >= test_after_month -> frozen_test).
    3. Strict disjoint player identities across splits (cross-split games dropped).
    """
    deduped: list[dict[str, Any]] = []
    seen_hashes: set[str] = set()
    dup_count = 0
    for rec in records:
        h = rec["gameHash"]
        if h in seen_hashes:
            dup_count += 1
            continue
        seen_hashes.add(h)
        deduped.append(rec)

    rng = random.Random(seed)
    player_split: dict[str, str] = {}
    forced_test_players: set[str] = set()
    if test_after_month:
        for rec in deduped:
            if rec.get("utcMonth") and rec["utcMonth"] >= test_after_month:
                forced_test_players.add(rec["whiteName"].lower())
                forced_test_players.add(rec["blackName"].lower())

    for p in forced_test_players:
        player_split[p] = "frozen_test"

    all_players = sorted(
        {
            p
            for rec in deduped
            for p in (rec["whiteName"].lower(), rec["blackName"].lower())
            if p not in player_split
        }
    )
    rng.shuffle(all_players)
    n_train = int(len(all_players) * train_ratio)
    n_val = int(len(all_players) * val_ratio)
    for i, player in enumerate(all_players):
        if i < n_train:
            player_split[player] = "train"
        elif i < n_train + n_val:
            player_split[player] = "val"
        else:
            player_split[player] = "frozen_test"

    kept: list[dict[str, Any]] = []
    dropped_cross_split = 0
    for rec in deduped:
        ws = player_split[rec["whiteName"].lower()]
        bs = player_split[rec["blackName"].lower()]
        if test_after_month and rec.get("utcMonth") and rec["utcMonth"] >= test_after_month:
            if ws == "frozen_test" and bs == "frozen_test":
                kept.append({**rec, "split": "frozen_test"})
            else:
                dropped_cross_split += 1
            continue
        if ws != bs:
            dropped_cross_split += 1
            continue
        kept.append({**rec, "split": ws})

    stats = {
        "input_records": len(records),
        "duplicates_removed": dup_count,
        "dropped_cross_split_player_edges": dropped_cross_split,
        "kept_records": len(kept),
    }
    return kept, stats


def _self_test() -> None:
    sample_pgn = (
        '[Event "Rated Blitz game"]\n'
        '[Site "https://lichess.org/test0001"]\n'
        '[UTCDate "2026.01.10"]\n'
        '[White "Alice"]\n'
        '[Black "Bob"]\n'
        '[WhiteElo "1500"]\n'
        '[BlackElo "1520"]\n'
        '[TimeControl "180+2"]\n'
        '[Result "1-0"]\n\n'
        '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 1-0\n'
    )
    with tempfile.TemporaryDirectory() as tmp:
        zst_path = Path(tmp) / "sample.pgn.zst"
        zst_path.write_bytes(zstd.compress(sample_pgn.encode("utf-8")))
        with zstd.open(zst_path, "rt", encoding="utf-8") as handle:
            games = list(iter_pgn_stream(handle, "lichess_sample"))
        assert len(games) == 1
        rec = extract_record(games[0][2], source_id=games[0][0], game_id=games[0][1], min_plies=12)
        assert rec is not None
        assert rec["timeControlPool"] == "blitz"
        assert rec["estimatedSeconds"] == 260
        assert rec["whiteBand"] == "1400_1699"
        assert rec["utcMonth"] == "2026-01"

    # Verify duplicate removal and strict player disjointness
    r1 = {**rec, "id": "g1", "whiteName": "A", "blackName": "B", "gameHash": "h1", "utcMonth": "2026-01"}
    r2 = {**rec, "id": "g2", "whiteName": "A", "blackName": "B", "gameHash": "h1", "utcMonth": "2026-01"}  # dup
    r3 = {**rec, "id": "g3", "whiteName": "C", "blackName": "D", "gameHash": "h3", "utcMonth": "2026-01"}
    r4 = {**rec, "id": "g4", "whiteName": "A", "blackName": "E", "gameHash": "h4", "utcMonth": "2026-03"}  # temporal test
    split_recs, stats = assign_splits([r1, r2, r3, r4], seed=7, test_after_month="2026-03")
    assert stats["duplicates_removed"] == 1
    by_split = {s: set() for s in ("train", "val", "frozen_test")}
    for r in split_recs:
        by_split[r["split"]].add(r["whiteName"].lower())
        by_split[r["split"]].add(r["blackName"].lower())
    assert not (by_split["train"] & by_split["val"])
    assert not (by_split["train"] & by_split["frozen_test"])
    assert not (by_split["val"] & by_split["frozen_test"])
    print("extract_lichess_games self-test passed:", stats)


def main() -> None:
    parser = argparse.ArgumentParser(description="Extract and split ChessLens EPR calibration games.")
    parser.add_argument("--fixture-json", action="append", type=Path, default=[])
    parser.add_argument("--pgn", action="append", type=Path, default=[])
    parser.add_argument("--zst", action="append", type=Path, default=[])
    parser.add_argument("--url", help="Optional .pgn.zst URL (requires --max-bytes safety cap).")
    parser.add_argument("--max-bytes", type=int, default=5_000_000, help="Safety byte cap for --url streaming.")
    parser.add_argument("--max-games", type=int, default=0, help="Optional cap on extracted games (0 = unlimited).")
    parser.add_argument("--min-plies", type=int, default=1)
    parser.add_argument("--include-unrated", action="store_true")
    parser.add_argument("--allow-custom-fen", action="store_true")
    parser.add_argument("--assign-splits", action="store_true")
    parser.add_argument("--test-after-month", default=None)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--out", type=Path, required=False)
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()

    if args.self_test:
        _self_test()
        return
    if not args.out:
        parser.error("--out is required unless --self-test is passed.")

    telemetry = BenchmarkTelemetry(
        benchmark="Phase 8A EPR dataset extraction",
        benchmark_type="epr_calibration",
        phase="Phase 8A",
        agent=os.environ.get("CHESSLENS_BENCHMARK_AGENT", "AGY"),
    )
    telemetry.run_start(config={
        "fixtures": [str(p) for p in args.fixture_json],
        "pgns": [str(p) for p in args.pgn],
        "zsts": [str(p) for p in args.zst],
        "url": args.url,
        "max_bytes": args.max_bytes if args.url else None,
        "include_unrated": args.include_unrated,
        "allow_custom_fen": args.allow_custom_fen,
    })

    records: list[dict[str, Any]] = []
    source_meta: list[dict[str, Any]] = []

    try:
        for path in args.fixture_json:
            sha = hashlib.sha256(path.read_bytes()).hexdigest()
            source_meta.append({"path": str(path), "sha256": sha})
            for src_id, game_id, game in iter_fixture_games(path):
                rec = extract_record(
                    game, source_id=src_id, game_id=game_id,
                    include_unrated=args.include_unrated,
                    allow_custom_fen=args.allow_custom_fen,
                    min_plies=args.min_plies,
                )
                if rec:
                    records.append(rec)
                if args.max_games and len(records) >= args.max_games:
                    break

        for path in args.pgn:
            sha = hashlib.sha256(path.read_bytes()).hexdigest()
            source_meta.append({"path": str(path), "sha256": sha})
            with path.open("rt", encoding="utf-8", errors="replace") as handle:
                for src_id, game_id, game in iter_pgn_stream(handle, path.stem):
                    rec = extract_record(
                        game, source_id=src_id, game_id=game_id,
                        include_unrated=args.include_unrated,
                        allow_custom_fen=args.allow_custom_fen,
                        min_plies=args.min_plies,
                    )
                    if rec:
                        records.append(rec)
                    if args.max_games and len(records) >= args.max_games:
                        break

        for path in args.zst:
            sha = hashlib.sha256(path.read_bytes()).hexdigest()
            source_meta.append({"path": str(path), "sha256": sha})
            with zstd.open(path, "rt", encoding="utf-8", errors="replace") as handle:
                for src_id, game_id, game in iter_pgn_stream(handle, path.stem):
                    rec = extract_record(
                        game, source_id=src_id, game_id=game_id,
                        include_unrated=args.include_unrated,
                        allow_custom_fen=args.allow_custom_fen,
                        min_plies=args.min_plies,
                    )
                    if rec:
                        records.append(rec)
                    if args.max_games and len(records) >= args.max_games:
                        break

        if args.url:
            import httpx
            read_bytes = 0
            buf = bytearray()
            with httpx.stream("GET", args.url, timeout=30, follow_redirects=True) as resp:
                resp.raise_for_status()
                source_meta.append({"url": args.url, "etag": resp.headers.get("etag"), "max_bytes": args.max_bytes})
                for chunk in resp.iter_bytes():
                    remaining = args.max_bytes - read_bytes
                    if remaining <= 0:
                        break
                    take = chunk[:remaining]
                    buf.extend(take)
                    read_bytes += len(take)
            decompressor = zstd.ZstdDecompressor()
            try:
                text = decompressor.decompress(bytes(buf)).decode("utf-8", errors="replace")
            except Exception:
                # Truncated prefix of a zst frame is expected under --max-bytes; emit warning if empty
                text = ""
            if text:
                for src_id, game_id, game in iter_pgn_stream(io.StringIO(text), "lichess_url_stream"):
                    rec = extract_record(
                        game, source_id=src_id, game_id=game_id,
                        include_unrated=args.include_unrated,
                        allow_custom_fen=args.allow_custom_fen,
                        min_plies=args.min_plies,
                    )
                    if rec:
                        records.append(rec)
                    if args.max_games and len(records) >= args.max_games:
                        break

        split_stats: dict[str, int] = {"input_records": len(records), "kept_records": len(records)}
        if args.assign_splits:
            records, split_stats = assign_splits(
                records, seed=args.seed, test_after_month=args.test_after_month
            )

        args.out.parent.mkdir(parents=True, exist_ok=True)
        extracted_at = datetime.now(timezone.utc).isoformat()
        with args.out.open("w", encoding="utf-8") as handle:
            for rec in records:
                row = {**rec, "extractedAt": extracted_at, "sources": source_meta}
                handle.write(json.dumps(row) + "\n")

        manifest = {
            "extractedAt": extracted_at,
            "sources": source_meta,
            "splitStats": split_stats,
            "bands": dict(Counter(r["whiteBand"] for r in records) + Counter(r["blackBand"] for r in records)),
            "pools": dict(Counter(r["timeControlPool"] for r in records)),
            "splits": dict(Counter(r.get("split", "unassigned") for r in records)),
        }
        manifest_path = args.out.with_suffix(".manifest.json")
        manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        telemetry.run_done(message=f"Extracted {len(records)} games to {args.out.name}")
        print(json.dumps(manifest, indent=2))
    except Exception as exc:
        telemetry.run_failed(message=str(exc))
        raise


if __name__ == "__main__":
    main()
