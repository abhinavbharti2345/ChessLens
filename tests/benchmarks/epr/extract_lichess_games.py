"""Reproducible game extractor and leakage-free chronological splitter for ChessLens Phase 8B.1.

Resolves Phase 8A methodology audit blocking findings:
- Source-ID primary deduplication (validates Lichess 8-char IDs and quarantines conflicting dupes).
- Secondary canonical move-line hash grouping (never drops distinct games with identical openings).
- Strict calendar date validation (quarantines missing or invalid dates; never routes to test).
- Strict rated / BOT / UltraBullet / parser-error / movetext-result / placeholder-name filtering.
- Streaming SHA-256 and incremental multi-frame compression.zstd reading with strict UTF-8.
- Chronological split assignment first (train < val < frozen_test) with all-participant disjointness
  and explicit exclusion/retention manifests.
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
from collections import Counter, defaultdict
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
LICHESS_ID_RE = re.compile(r"^[A-Za-z0-9]{8}$")
SIGNED_INT_RE = re.compile(r"^[+-]?\d+$")
EVENT_SPEED_TOKENS = {
    "ultrabullet": "ultrabullet",
    "bullet": "bullet",
    "blitz": "blitz",
    "rapid": "rapid",
    "classical": "classical",
    "correspondence": "correspondence",
}
VALID_RESULTS = {"1-0", "0-1", "1/2-1/2"}
MIN_VALID_ELO = 100
MAX_VALID_ELO = 3600


def classify_time_control(raw: str | None) -> tuple[str, int | None]:
    if not raw or raw.strip() in {"-", "?"}:
        return "unknown", None
    s = raw.strip()
    match = TIME_CONTROL_RE.match(s)
    if match:
        base, inc = int(match.group(1)), int(match.group(2))
        est = base + 40 * inc
    elif s.isdigit():
        est = int(s)
    else:
        return "unknown", None

    if est < 30:
        return "ultrabullet", est
    if est < 180:
        return "bullet", est
    if est < 480:
        return "blitz", est
    if est < 1500:
        return "rapid", est
    return "classical", est


def event_speed_tag(event: str) -> str | None:
    low = event.lower()
    for token, pool in EVENT_SPEED_TOKENS.items():
        if token in low:
            return pool
    return None


def rating_band(elo: int) -> str | None:
    if not (MIN_VALID_ELO <= elo <= MAX_VALID_ELO):
        return None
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


def parse_strict_utc_date(headers: chess.pgn.Headers) -> tuple[str | None, str | None]:
    """Return (YYYY-MM-DD, YYYY-MM) only for valid calendar dates; otherwise (None, None)."""
    raw = (headers.get("UTCDate") or headers.get("Date") or "").strip()
    if not raw or "?" in raw:
        return None, None
    try:
        dt = datetime.strptime(raw, "%Y.%m.%d")
    except ValueError:
        return None, None
    return dt.strftime("%Y-%m-%d"), dt.strftime("%Y-%m")


def parse_signed_int_header(headers: chess.pgn.Headers, key: str) -> int | None:
    raw = headers.get(key)
    if raw is None:
        return None
    text = str(raw).strip()
    if not SIGNED_INT_RE.match(text):
        return None
    return int(text)


def parse_source_game_id(headers: chess.pgn.Headers, fallback_id: str, require_lichess_id: bool) -> str | None:
    site = headers.get("Site", "").strip()
    if site.startswith(("https://lichess.org/", "http://lichess.org/")):
        tail = site.rstrip("/").split("/")[-1].split("?")[0]
        if LICHESS_ID_RE.match(tail):
            return f"lichess:{tail}"
        if require_lichess_id:
            return None
    if require_lichess_id:
        return None
    return fallback_id


def canonical_game_hash(initial_fen: str, uci_moves: list[str]) -> str:
    digest = hashlib.sha256()
    digest.update(initial_fen.encode("utf-8"))
    digest.update(b"\n")
    digest.update(" ".join(uci_moves).encode("utf-8"))
    return digest.hexdigest()


def extract_record_with_reason(
    game: chess.pgn.Game,
    *,
    source_id: str,
    fallback_id: str,
    require_lichess_source: bool = False,
    include_unrated: bool = False,
    allow_custom_fen: bool = False,
    require_valid_date: bool = True,
    min_plies: int = 12,
    exclude_ultrabullet: bool = True,
    require_pool_match: bool = True,
) -> tuple[dict[str, Any] | None, str | None]:
    headers = game.headers
    if game.errors:
        return None, "pgn_parser_error"

    variant = headers.get("Variant", "Standard").strip()
    if variant and variant.lower() != "standard":
        return None, "non_standard_variant"

    if headers.get("WhiteTitle", "").upper() == "BOT" or headers.get("BlackTitle", "").upper() == "BOT":
        return None, "bot_player"

    white_name = headers.get("White", "").strip()
    black_name = headers.get("Black", "").strip()
    if not white_name or not black_name or white_name == "?" or black_name == "?":
        return None, "missing_player_name"

    event = headers.get("Event", "").strip()
    result = headers.get("Result", "*").strip()
    if result not in VALID_RESULTS:
        return None, "invalid_or_unfinished_result"

    if require_lichess_source and not re.match(r"^rated\b", event, re.I):
        return None, "not_rated_event"
    if "casual" in event.lower() and not include_unrated:
        return None, "casual_event"

    game_id = parse_source_game_id(headers, fallback_id, require_lichess_id=require_lichess_source)
    if not game_id:
        return None, "invalid_source_game_id"

    white_elo = parse_signed_int_header(headers, "WhiteElo")
    black_elo = parse_signed_int_header(headers, "BlackElo")
    is_rated = white_elo is not None and black_elo is not None
    if not is_rated and not include_unrated:
        return None, "unrated"

    white_band = rating_band(white_elo) if white_elo is not None else "unrated"
    black_band = rating_band(black_elo) if black_elo is not None else "unrated"
    if is_rated and (white_band is None or black_band is None):
        return None, "elo_out_of_range"

    utc_date, utc_month = parse_strict_utc_date(headers)
    if require_valid_date and utc_date is None:
        return None, "invalid_or_missing_date"

    tc_raw = headers.get("TimeControl")
    pool, est_seconds = classify_time_control(tc_raw)
    if exclude_ultrabullet and pool == "ultrabullet":
        return None, "ultrabullet"
    if require_pool_match:
        if pool == "unknown":
            return None, "unknown_time_control"
        evt_pool = event_speed_tag(event)
        if evt_pool == "ultrabullet" and exclude_ultrabullet:
            return None, "ultrabullet"
        if evt_pool == "correspondence":
            return None, "correspondence"
        if evt_pool and pool != "unknown" and evt_pool != pool:
            return None, "time_control_event_mismatch"

    initial_fen = headers.get("FEN", chess.STARTING_FEN).strip()
    if not allow_custom_fen and initial_fen != chess.STARTING_FEN:
        return None, "custom_start_fen"

    try:
        board = chess.Board(initial_fen)
    except ValueError:
        return None, "invalid_start_fen"

    uci_moves: list[str] = []
    try:
        for move in game.mainline_moves():
            if move not in board.legal_moves:
                return None, "illegal_move"
            uci_moves.append(move.uci())
            board.push(move)
    except Exception:
        return None, "move_replay_error"

    if len(uci_moves) < min_plies:
        return None, "too_few_plies"

    game_hash = canonical_game_hash(initial_fen, uci_moves)
    # Build minimal sanitized movetext PGN (no raw comments/annotations/player names leaked into analysis)
    sanitized_game = chess.pgn.Game()
    sanitized_game.headers["Event"] = "ChessLens"
    sanitized_game.headers["Result"] = result
    if initial_fen != chess.STARTING_FEN:
        sanitized_game.headers["SetUp"] = "1"
        sanitized_game.headers["FEN"] = initial_fen
    node = sanitized_game
    replay_board = chess.Board(initial_fen)
    for uci in uci_moves:
        move = chess.Move.from_uci(uci)
        node = node.add_variation(move)
        replay_board.push(move)
    sanitized_pgn = sanitized_game.accept(chess.pgn.StringExporter(headers=True, variations=False, comments=False))

    return {
        "id": game_id,
        "sourceId": source_id,
        "sourceRatingPool": "lichess" if game_id.startswith("lichess:") else "fixture",
        "gameHash": game_hash,
        "eventType": "tournament" if ("arena" in event.lower() or "swiss" in event.lower() or "tournament" in event.lower()) else "standard",
        "whiteName": white_name,
        "blackName": black_name,
        "whitePlayerId": white_name.lower(),
        "blackPlayerId": black_name.lower(),
        "whiteElo": white_elo,
        "blackElo": black_elo,
        "whiteRatingDiff": parse_signed_int_header(headers, "WhiteRatingDiff"),
        "blackRatingDiff": parse_signed_int_header(headers, "BlackRatingDiff"),
        "isRated": is_rated,
        "whiteBand": white_band,
        "blackBand": black_band,
        "timeControlRaw": tc_raw,
        "timeControlPool": pool,
        "estimatedSeconds": est_seconds,
        "termination": headers.get("Termination", "").strip(),
        "utcDate": utc_date,
        "utcMonth": utc_month,
        "result": result,
        "initialFen": initial_fen,
        "plyCount": len(uci_moves),
        "uciMoves": uci_moves,
        "sanitizedPgn": sanitized_pgn,
        "pgn": sanitized_pgn,
    }, None


def sha256_file_stream(path: Path, chunk_size: int = 1024 * 1024) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        while True:
            chunk = handle.read(chunk_size)
            if not chunk:
                break
            digest.update(chunk)
    return digest.hexdigest()


def decompress_zst_multiframe(raw_bytes: bytes, *, allow_partial: bool = False) -> tuple[str, int, bool]:
    """Decompress one or more concatenated zstd frames using Python 3.14 stdlib compression.zstd."""
    if not raw_bytes:
        raise ValueError("Empty zstd input.")
    data = raw_bytes
    chunks: list[bytes] = []
    frames = 0
    truncated = False
    while data:
        dec = zstd.ZstdDecompressor()
        try:
            out = dec.decompress(data)
        except Exception as exc:
            if allow_partial and frames > 0:
                truncated = True
                break
            raise ValueError(f"Corrupt or truncated zstd frame after {frames} complete frame(s): {exc}") from exc
        if not dec.eof:
            if allow_partial:
                truncated = True
                break
            raise ValueError("Incomplete trailing zstd frame detected.")
        chunks.append(out)
        frames += 1
        data = dec.unused_data
    text = b"".join(chunks).decode("utf-8", errors="strict")
    return text, frames, truncated


def iter_fixture_games(path: Path) -> Iterator[tuple[str, str, chess.pgn.Game]]:
    entries = json.loads(path.read_text(encoding="utf-8"))
    for entry in entries:
        game = chess.pgn.read_game(io.StringIO(entry["pgn"]))
        if game is not None:
            yield path.stem, entry.get("id", "fixture"), game


def iter_pgn_stream(handle: io.TextIOBase, source_id: str) -> Iterator[tuple[str, str, chess.pgn.Game, bool]]:
    """Yield (source_id, fallback_id, game, has_explicit_result_token)."""
    index = 0
    while True:
        # Read raw game text to confirm movetext explicitly terminates with result token
        raw_lines: list[str] = []
        in_moves = False
        saw_any = False
        while True:
            pos = handle.tell() if handle.seekable() else None
            line = handle.readline()
            if not line:
                break
            saw_any = True
            stripped = line.strip()
            if not stripped:
                if in_moves:
                    break
                raw_lines.append(line)
                continue
            if stripped.startswith("[") and not in_moves:
                raw_lines.append(line)
            else:
                in_moves = True
                raw_lines.append(line)
        if not saw_any:
            break
        block = "".join(raw_lines).strip()
        if not block:
            continue
        index += 1
        game = chess.pgn.read_game(io.StringIO(block))
        if game is None:
            continue
        # Verify movetext ends with the exact declared result token (not truncated mid-game)
        tokens = block.split()
        declared = game.headers.get("Result", "*")
        has_result = bool(tokens and tokens[-1] == declared and declared in VALID_RESULTS)
        yield source_id, f"{source_id}:{index}", game, has_result


def deduplicate_by_source_id(records: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], dict[str, int]]:
    by_id: dict[str, dict[str, Any]] = {}
    conflicting_ids: set[str] = set()
    exact_dupes = 0
    for rec in records:
        gid = rec["id"]
        if gid in conflicting_ids:
            continue
        if gid not in by_id:
            by_id[gid] = rec
            continue
        prev = by_id[gid]
        if (
            prev["gameHash"] == rec["gameHash"]
            and prev["result"] == rec["result"]
            and prev["whiteElo"] == rec["whiteElo"]
            and prev["blackElo"] == rec["blackElo"]
            and prev["whitePlayerId"] == rec["whitePlayerId"]
            and prev["blackPlayerId"] == rec["blackPlayerId"]
            and prev["utcDate"] == rec["utcDate"]
            and prev["timeControlPool"] == rec["timeControlPool"]
        ):
            exact_dupes += 1
        else:
            conflicting_ids.add(gid)
            del by_id[gid]
    return list(by_id.values()), {
        "exact_source_id_duplicates": exact_dupes,
        "conflicting_source_id_quarantined": len(conflicting_ids),
    }


def assign_splits_chronological(
    records: list[dict[str, Any]],
    *,
    val_after_date: str | None,
    test_after_date: str | None = None,
    seed: int = 42,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Assign strict chronological, player-disjoint, repeat-line-safe splits.

    Quarantines undated or invalid-date records instead of sending them to val/test.
    Later splits reserve players first; earlier games sharing any participant with a later
    split are dropped to guarantee zero player-identity leakage across splits.
    """
    deduped, dedup_stats = deduplicate_by_source_id(records)
    quarantined_dates = 0
    dated: list[dict[str, Any]] = []
    for rec in deduped:
        d = rec.get("utcDate")
        if not d:
            quarantined_dates += 1
            continue
        try:
            if datetime.strptime(d, "%Y-%m-%d").date().isoformat() != d:
                raise ValueError("Noncanonical date")
        except ValueError:
            quarantined_dates += 1
            continue
        dated.append(rec)

    if test_after_date:
        datetime.strptime(test_after_date, "%Y-%m-%d")
    if val_after_date:
        datetime.strptime(val_after_date, "%Y-%m-%d")
    if val_after_date and test_after_date and val_after_date >= test_after_date:
        raise ValueError("val_after_date must be strictly earlier than test_after_date.")

    # Reserve test games first, then val, then train
    buckets: dict[str, list[dict[str, Any]]] = {"frozen_test": [], "val": [], "train": []}
    for rec in sorted(dated, key=lambda r: (r["utcDate"], r["id"])):
        d = rec["utcDate"]
        if test_after_date and d >= test_after_date:
            buckets["frozen_test"].append(rec)
        elif val_after_date and d >= val_after_date:
            buckets["val"].append(rec)
        else:
            buckets["train"].append(rec)

    # Keep track of reserved players & repeat move hashes from later splits
    reserved_players: set[str] = set()
    reserved_hashes: set[str] = set()
    dropped_reasons: Counter[str] = Counter()
    kept: list[dict[str, Any]] = []

    for split_name in ("frozen_test", "val", "train"):
        split_kept: list[dict[str, Any]] = []
        # Deterministic ordering within split
        split_items = list(buckets[split_name])
        rng = random.Random(f"{seed}:{split_name}")
        rng.shuffle(split_items)
        split_items.sort(key=lambda r: r["id"])
        for rec in split_items:
            wp = rec["whitePlayerId"]
            bp = rec["blackPlayerId"]
            gh = rec["gameHash"]
            if wp in reserved_players or bp in reserved_players:
                dropped_reasons[f"{split_name}_player_overlap_with_later_split"] += 1
                continue
            if gh in reserved_hashes:
                dropped_reasons[f"{split_name}_repeat_line_overlap_with_later_split"] += 1
                continue
            split_kept.append({**rec, "split": split_name})
        for rec in split_kept:
            reserved_players.add(rec["whitePlayerId"])
            reserved_players.add(rec["blackPlayerId"])
            reserved_hashes.add(rec["gameHash"])
        kept.extend(split_kept)

    # Verify strict invariants post-assignment
    split_players: dict[str, set[str]] = defaultdict(set)
    split_hashes: dict[str, set[str]] = defaultdict(set)
    for rec in kept:
        sp = rec["split"]
        split_players[sp].update((rec["whitePlayerId"], rec["blackPlayerId"]))
        split_hashes[sp].add(rec["gameHash"])
    for a, b in (("train", "val"), ("train", "frozen_test"), ("val", "frozen_test")):
        assert not (split_players[a] & split_players[b]), f"Player overlap between {a} and {b}"
        assert not (split_hashes[a] & split_hashes[b]), f"Repeat-line overlap between {a} and {b}"

    # Verify chronological separation
    train_dates = [r["utcDate"] for r in kept if r["split"] == "train"]
    val_dates = [r["utcDate"] for r in kept if r["split"] == "val"]
    test_dates = [r["utcDate"] for r in kept if r["split"] == "frozen_test"]
    if train_dates and val_dates:
        assert max(train_dates) < min(val_dates), "Chronological violation: train overlaps val"
    if val_dates and test_dates:
        assert max(val_dates) < min(test_dates), "Chronological violation: val overlaps frozen_test"
    if train_dates and test_dates:
        assert max(train_dates) < min(test_dates), "Chronological violation: train overlaps frozen_test"

    stats = {
        "input_records": len(records),
        **dedup_stats,
        "quarantined_invalid_or_missing_date": quarantined_dates,
        "dropped_reasons": dict(dropped_reasons),
        "kept_records": len(kept),
        "unique_players_by_split": {k: len(v) for k, v in split_players.items()},
        "date_ranges_by_split": {
            k: [min(ds), max(ds)] if ds else None
            for k, ds in (("train", train_dates), ("val", val_dates), ("frozen_test", test_dates))
        },
    }
    return kept, stats


def _self_test() -> None:
    def mk_pgn(site: str, date: str, w: str, b: str, tc: str, event: str, result: str, moves: str) -> str:
        return (
            f'[Event "{event}"]\n[Site "{site}"]\n[UTCDate "{date}"]\n'
            f'[White "{w}"]\n[Black "{b}"]\n[WhiteElo "1500"]\n[BlackElo "1520"]\n'
            f'[WhiteRatingDiff "+6"]\n[BlackRatingDiff "-6"]\n[TimeControl "{tc}"]\n'
            f'[Result "{result}"]\n\n{moves} {result}\n\n'
        )

    moves12 = "1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5"
    p1 = mk_pgn("https://lichess.org/AbCdEf01", "2026.08.10", "Alice", "Bob", "180+2", "Rated Blitz game", "1-0", moves12)
    p2 = mk_pgn("https://lichess.org/AbCdEf02", "2026.10.10", "Carol", "Dave", "180+2", "Rated Blitz game", "1-0", moves12)
    multi = zstd.compress(p1.encode()) + zstd.compress(p2.encode())
    text, frames, truncated = decompress_zst_multiframe(multi)
    assert frames == 2 and not truncated and "AbCdEf01" in text and "AbCdEf02" in text

    # Truncated frame must fail loudly
    try:
        decompress_zst_multiframe(zstd.compress(p1.encode())[:-2])
        raise AssertionError("Expected ValueError on truncated zstd frame")
    except ValueError:
        pass

    # Invalid calendar date rejected
    bad_date = mk_pgn("https://lichess.org/BadDate1", "2026.13.12", "A", "B", "180+2", "Rated Blitz game", "1-0", moves12)
    g_bad = chess.pgn.read_game(io.StringIO(bad_date))
    rec_bad, reason_bad = extract_record_with_reason(g_bad, source_id="test", fallback_id="x", require_lichess_source=True)
    assert rec_bad is None and reason_bad == "invalid_or_missing_date"

    # Casual event rejected even with numeric ratings
    casual = mk_pgn("https://lichess.org/Casual01", "2026.08.10", "A", "B", "180+2", "Casual Blitz game", "1-0", moves12)
    g_cas = chess.pgn.read_game(io.StringIO(casual))
    rec_cas, reason_cas = extract_record_with_reason(g_cas, source_id="test", fallback_id="x", require_lichess_source=True)
    assert rec_cas is None and reason_cas == "not_rated_event"

    # UltraBullet rejected
    ultra = mk_pgn("https://lichess.org/Ultra001", "2026.08.10", "A", "B", "15+0", "Rated UltraBullet game", "1-0", moves12)
    g_u = chess.pgn.read_game(io.StringIO(ultra))
    rec_u, reason_u = extract_record_with_reason(g_u, source_id="test", fallback_id="x", require_lichess_source=True)
    assert rec_u is None and reason_u == "ultrabullet"

    # Conflicting source IDs quarantined; chronological split quarantines missing dates
    g1 = chess.pgn.read_game(io.StringIO(p1))
    r1, _ = extract_record_with_reason(g1, source_id="t", fallback_id="x", require_lichess_source=True)
    assert r1 is not None and r1["whiteRatingDiff"] == 6 and r1["blackRatingDiff"] == -6
    r1_conflict = {**r1, "gameHash": "different_hash"}
    r_undated = {**r1, "id": "lichess:NoDate01", "utcDate": None, "utcMonth": None, "gameHash": "h_nd"}
    r_train = {**r1, "id": "lichess:TrGame01", "whitePlayerId": "w1", "blackPlayerId": "b1", "utcDate": "2026-08-01", "gameHash": "h_tr"}
    r_val = {**r1, "id": "lichess:VaGame01", "whitePlayerId": "w2", "blackPlayerId": "b2", "utcDate": "2026-10-05", "gameHash": "h_va"}
    r_test = {**r1, "id": "lichess:TeGame01", "whitePlayerId": "w3", "blackPlayerId": "b3", "utcDate": "2026-12-02", "gameHash": "h_te"}
    kept, stats = assign_splits_chronological(
        [r1, r1_conflict, r_undated, r_train, r_val, r_test],
        val_after_date="2026-10-01",
        test_after_date="2026-12-01",
    )
    assert stats["conflicting_source_id_quarantined"] == 1
    assert stats["quarantined_invalid_or_missing_date"] == 1
    assert {r["split"] for r in kept} == {"train", "val", "frozen_test"}
    print("extract_lichess_games (Phase 8B.1) self-test passed:", stats)


def main() -> None:
    parser = argparse.ArgumentParser(description="Extract and chronologically split ChessLens EPR games.")
    parser.add_argument("--pgn", action="append", type=Path, default=[])
    parser.add_argument("--zst", action="append", type=Path, default=[])
    parser.add_argument("--fixture-json", action="append", type=Path, default=[])
    parser.add_argument("--require-lichess-source", action="store_true")
    parser.add_argument("--include-unrated", action="store_true")
    parser.add_argument("--allow-custom-fen", action="store_true")
    parser.add_argument("--allow-missing-date", action="store_true")
    parser.add_argument("--min-plies", type=int, default=12)
    parser.add_argument("--assign-splits", action="store_true")
    parser.add_argument("--val-after-date", default=None)
    parser.add_argument("--test-after-date", default=None)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--max-games", type=int, default=0)
    parser.add_argument("--out", type=Path)
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()

    if args.self_test:
        _self_test()
        return
    if not args.out:
        parser.error("--out is required unless --self-test is passed.")

    telemetry = BenchmarkTelemetry(
        benchmark="Phase 8B.1 EPR dataset extraction",
        benchmark_type="epr_calibration",
        phase="Phase 8B.1",
        agent=os.environ.get("CHESSLENS_BENCHMARK_AGENT", "AGY"),
    )
    telemetry.run_start(config={"seed": args.seed, "min_plies": args.min_plies, "val_after_date": args.val_after_date})

    records: list[dict[str, Any]] = []
    exclusions: Counter[str] = Counter()
    source_meta: list[dict[str, Any]] = []
    raw_seen = 0

    try:
        for path in args.pgn:
            source_meta.append({"path": str(path), "sha256": sha256_file_stream(path)})
            with path.open("rt", encoding="utf-8", errors="strict") as handle:
                for src_id, fb_id, game, has_result in iter_pgn_stream(handle, path.stem):
                    if args.max_games and len(records) >= args.max_games:
                        break
                    raw_seen += 1
                    if not has_result:
                        exclusions["truncated_movetext_missing_result"] += 1
                        continue
                    rec, reason = extract_record_with_reason(
                        game, source_id=src_id, fallback_id=fb_id,
                        require_lichess_source=args.require_lichess_source,
                        include_unrated=args.include_unrated,
                        allow_custom_fen=args.allow_custom_fen,
                        require_valid_date=not args.allow_missing_date,
                        min_plies=args.min_plies,
                    )
                    if rec:
                        records.append(rec)
                    elif reason:
                        exclusions[reason] += 1

        for path in args.zst:
            source_meta.append({"path": str(path), "sha256": sha256_file_stream(path)})
            text, frames, _ = decompress_zst_multiframe(path.read_bytes(), allow_partial=False)
            source_meta[-1]["frames"] = frames
            for src_id, fb_id, game, has_result in iter_pgn_stream(io.StringIO(text), path.stem):
                if args.max_games and len(records) >= args.max_games:
                    break
                raw_seen += 1
                if not has_result:
                    exclusions["truncated_movetext_missing_result"] += 1
                    continue
                rec, reason = extract_record_with_reason(
                    game, source_id=src_id, fallback_id=fb_id,
                    require_lichess_source=args.require_lichess_source,
                    include_unrated=args.include_unrated,
                    allow_custom_fen=args.allow_custom_fen,
                    require_valid_date=not args.allow_missing_date,
                    min_plies=args.min_plies,
                )
                if rec:
                    records.append(rec)
                elif reason:
                    exclusions[reason] += 1

        for path in args.fixture_json:
            source_meta.append({"path": str(path), "sha256": sha256_file_stream(path)})
            for src_id, fb_id, game in iter_fixture_games(path):
                if args.max_games and len(records) >= args.max_games:
                    break
                raw_seen += 1
                rec, reason = extract_record_with_reason(
                    game, source_id=src_id, fallback_id=fb_id,
                    require_lichess_source=False,
                    include_unrated=args.include_unrated,
                    allow_custom_fen=args.allow_custom_fen,
                    require_valid_date=not args.allow_missing_date,
                    min_plies=args.min_plies,
                )
                if rec:
                    records.append(rec)
                elif reason:
                    exclusions[reason] += 1

        split_stats: dict[str, Any] = {"input_records": len(records), "kept_records": len(records)}
        if args.assign_splits:
            records, split_stats = assign_splits_chronological(
                records,
                val_after_date=args.val_after_date,
                test_after_date=args.test_after_date,
                seed=args.seed,
            )

        args.out.parent.mkdir(parents=True, exist_ok=True)
        extracted_at = datetime.now(timezone.utc).isoformat()
        with args.out.open("w", encoding="utf-8") as handle:
            for rec in records:
                handle.write(json.dumps({**rec, "extractedAt": extracted_at}) + "\n")

        manifest = {
            "version": 2,
            "extractedAt": extracted_at,
            "seed": args.seed,
            "rawGamesScanned": raw_seen,
            "exclusions": dict(exclusions),
            "sources": source_meta,
            "splitStats": split_stats,
            "bandsBySideCount": dict(Counter(r["whiteBand"] for r in records) + Counter(r["blackBand"] for r in records)),
            "poolsByGameCount": dict(Counter(r["timeControlPool"] for r in records)),
            "eventTypesByGameCount": dict(Counter(r["eventType"] for r in records)),
            "splitsByGameCount": dict(Counter(r.get("split", "unassigned") for r in records)),
            "uniquePlayersTotal": len({p for r in records for p in (r["whitePlayerId"], r["blackPlayerId"])}),
            "outputSha256": sha256_file_stream(args.out),
        }
        args.out.with_suffix(".manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        telemetry.run_done(message=f"Retained {len(records)}/{raw_seen} games")
        print(json.dumps(manifest, indent=2))
    except Exception as exc:
        telemetry.run_failed(message=str(exc))
        raise


if __name__ == "__main__":
    main()
