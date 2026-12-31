"""Phase 8B.2 temporally diverse, strictly byte-budgeted Lichess fetcher.

Two-stage strategy designed to eliminate the Phase 8B.1 first-hour selection flaw
while staying strictly inside the 64 MiB (67,108,864 B) cumulative NEW download ceiling:

Stage 1 (Seed Pool via streamed HTTP 206 Range prefixes):
  - Downloads bounded 2 MiB prefixes from 2026-06, 2026-07, and 2026-10
    (NEVER 2026-12+!). Uses streamed Range/identity/size enforcement from
    fetch_dev_sample.py.
  - Yields thousands of real active player accounts across all 8 rating bands
    and 4 time-control pools (bullet, blitz, rapid, classical) on Mon/Wed/Thu.

Stage 2 (Multi-day, weekday/weekend, full-24-UTC-hour API NDJSON sampling):
  - Queries Lichess /api/games/user/{username} across randomized multi-day windows
    strictly inside each chronological month bucket:
      train: 2026-06-01 .. 2026-09-30
      cal:   2026-10-01 .. 2026-10-31
      val:   2026-11-01 .. 2026-11-30T23:59:59.999Z
  - Uses disjoint seed-player pools per split (and excludes all Phase 8B.1 players
    from cal & val!).
  - Captures exact UTC timestamps (date, hour 0..23, dayOfWeek), game source
    (arena/lobby/pool/swiss/friend), and official provisional status flags!
  - Rejects provisional players, bots, unrated, non-standard, ultrabullet,
    correspondence, <12 plies, missing clocks, missing results, and any game
    with createdAt >= 2026-12-01T00:00:00Z.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import random
import sys
import time
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

import chess
import chess.pgn
import httpx

REPO_ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO_ROOT / "tools" / "benchmark-monitor" / "adapters"))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from telemetry import BenchmarkTelemetry  # noqa: E402
from extract_lichess_games import (  # noqa: E402
    classify_time_control,
    canonical_game_hash,
    extract_record_with_reason,
    iter_pgn_stream,
    rating_band,
)
from fetch_dev_sample import decompress_complete_prefix, read_prefix  # noqa: E402

NEW_CEILING_BYTES = 64 * 1024 * 1024  # 64 MiB strict cumulative NEW budget
PRIOR_8B2_PROBE_BYTES = 131_072 + 7_340_032  # 128 KiB probes + 7 MiB conservative reserve for cancelled task-4467
SEALED_CUTOFF_MS = int(datetime(2026, 12, 1, 0, 0, 0, tzinfo=timezone.utc).timestamp() * 1000)

SPEED_MAP = {
    "bullet": "bullet",
    "blitz": "blitz",
    "rapid": "rapid",
    "classical": "classical",
}


class ByteBudget:
    def __init__(self, ceiling: int, initial: int = 0) -> None:
        self.ceiling = ceiling
        self.spent = initial

    @property
    def remaining(self) -> int:
        return max(0, self.ceiling - self.spent)

    def stream_get_bytes(self, client: httpx.Client, url: str, headers: dict[str, str], timeout: float = 25.0) -> tuple[int, dict[str, str], bytes]:
        if self.remaining <= 0:
            raise RuntimeError(f"64 MiB budget exhausted ({self.spent:,} / {self.ceiling:,} B)")
        chunks: list[bytes] = []
        with client.stream("GET", url, headers={**headers, "Accept-Encoding": "identity"}, timeout=timeout) as resp:
            status = resp.status_code
            hdrs = {k.lower(): v for k, v in resp.headers.items()}
            for chunk in resp.iter_bytes(65536):
                self.spent += len(chunk)
                if self.spent > self.ceiling:
                    raise RuntimeError(f"Cumulative new-download budget exceeded ({self.spent:,} > {self.ceiling:,} B)")
                chunks.append(chunk)
        return status, hdrs, b"".join(chunks)


def ndjson_game_to_record(g: dict, source_label: str) -> tuple[dict | None, str | None]:
    """Convert and strictly validate one Lichess NDJSON game object."""
    if not isinstance(g, dict):
        return None, "invalid_json_object"
    if g.get("variant") != "standard":
        return None, "non_standard_variant"
    if g.get("initialFen") is not None:
        return None, "custom_fen"
    if g.get("rated") is not True:
        return None, "not_rated"
    speed = str(g.get("speed", "")).lower()
    if speed == "ultrabullet":
        return None, "ultrabullet"
    if speed == "correspondence":
        return None, "correspondence"
    pool = SPEED_MAP.get(speed)
    if not pool:
        return None, "unsupported_speed"
    perf = str(g.get("perf", "")).lower()
    if perf and perf != pool:
        return None, "speed_perf_mismatch"

    created_ms = g.get("createdAt")
    if not isinstance(created_ms, int):
        return None, "missing_timestamp"
    if created_ms >= SEALED_CUTOFF_MS:
        raise AssertionError(f"SEALED PERIOD VIOLATION: fetched game {g.get('id')} at {created_ms} >= 2026-12-01!")

    gid_raw = str(g.get("id", "")).strip()
    if len(gid_raw) != 8 or not gid_raw.isalnum():
        return None, "invalid_game_id"

    clock = g.get("clock")
    if not isinstance(clock, dict) or not isinstance(clock.get("initial"), int) or not isinstance(clock.get("increment"), int):
        return None, "missing_clock"
    tc_raw = f"{clock['initial']}+{clock['increment']}"
    tc_pool, est_sec = classify_time_control(tc_raw)
    if tc_pool != pool:
        return None, "time_control_event_mismatch"

    players = g.get("players") or {}
    w = players.get("white") or {}
    b = players.get("black") or {}
    wu = w.get("user") or {}
    bu = b.get("user") or {}
    if not wu.get("name") or not bu.get("name"):
        return None, "missing_player_name"
    if str(wu.get("title", "")).upper() == "BOT" or str(bu.get("title", "")).upper() == "BOT":
        return None, "bot_player"
    if w.get("aiLevel") is not None or b.get("aiLevel") is not None:
        return None, "bot_player"

    # Explicit provisional rejection! (Lichess sets provisional: true only when RD is provisional)
    w_prov = bool(w.get("provisional", False))
    b_prov = bool(b.get("provisional", False))
    if w_prov or b_prov:
        return None, "provisional_rating"

    w_elo = w.get("rating")
    b_elo = b.get("rating")
    if not isinstance(w_elo, int) or not isinstance(b_elo, int):
        return None, "missing_elo"
    if not (100 <= w_elo <= 3600 and 100 <= b_elo <= 3600):
        return None, "elo_out_of_range"

    status = str(g.get("status", "")).lower()
    if status in {"aborted", "noStart", "unknownfinish"}:
        return None, "aborted_game"
    winner = g.get("winner")
    if winner == "white":
        result = "1-0"
    elif winner == "black":
        result = "0-1"
    elif status in {"draw", "stalemate", "insufficient", "outoftime", "timeout", "repetition", "fifty"} and winner is None:
        result = "1/2-1/2"
    else:
        return None, "unrecognized_result"

    moves_str = str(g.get("moves", "")).strip()
    if not moves_str:
        return None, "empty_moves"
    san_tokens = moves_str.split()
    if len(san_tokens) < 12:
        return None, "too_few_plies"

    # Validate every SAN move legally and emit sanitized PGN
    board = chess.Board()
    uci_moves: list[str] = []
    game_pgn = chess.pgn.Game()
    node = game_pgn
    for tok in san_tokens:
        try:
            mv = board.parse_san(tok)
        except ValueError:
            return None, "illegal_san_move"
        uci_moves.append(mv.uci())
        board.push(mv)
        node = node.add_variation(mv)

    game_pgn.headers["Event"] = "ChessLens"
    game_pgn.headers["Site"] = "?"
    game_pgn.headers["Date"] = "????.??.??"
    game_pgn.headers["Round"] = "?"
    game_pgn.headers["White"] = "?"
    game_pgn.headers["Black"] = "?"
    game_pgn.headers["Result"] = result
    sanitized_pgn = str(game_pgn)

    dt = datetime.fromtimestamp(created_ms / 1000.0, tz=timezone.utc)
    api_source = str(g.get("source", "unknown")).lower()
    event_type = "tournament" if api_source in {"arena", "swiss"} else "standard"
    w_diff = w.get("ratingDiff")
    b_diff = b.get("ratingDiff")
    rec = {
        "id": f"lichess:{gid_raw}",
        "sourceId": source_label,
        "sourceRatingPool": "lichess",
        "gameHash": canonical_game_hash(chess.STARTING_FEN, uci_moves),
        "eventType": event_type,
        "apiSource": api_source,
        "provisionalKnown": True,
        "whiteProvisional": w_prov,
        "blackProvisional": b_prov,
        "whiteName": str(wu["name"]),
        "blackName": str(bu["name"]),
        "whitePlayerId": str(wu.get("id") or wu["name"]).strip().lower(),
        "blackPlayerId": str(bu.get("id") or bu["name"]).strip().lower(),
        "whiteElo": w_elo,
        "blackElo": b_elo,
        "whiteRatingDiff": int(w_diff) if isinstance(w_diff, int) else None,
        "blackRatingDiff": int(b_diff) if isinstance(b_diff, int) else None,
        "isRated": True,
        "whiteBand": rating_band(w_elo),
        "blackBand": rating_band(b_elo),
        "timeControlRaw": tc_raw,
        "timeControlPool": tc_pool,
        "estimatedSeconds": est_sec,
        "termination": status,
        "utcDate": dt.strftime("%Y-%m-%d"),
        "utcMonth": dt.strftime("%Y-%m"),
        "utcTime": dt.strftime("%H:%M:%S"),
        "utcHour": dt.hour,
        "dayOfWeek": dt.strftime("%a"),
        "result": result,
        "initialFen": chess.STARTING_FEN,
        "plyCount": len(uci_moves),
        "uciMoves": uci_moves,
        "sanitizedPgn": sanitized_pgn,
        "origin": "phase8b2_api_ndjson",
    }
    return rec, None


def game_mid_band(rec: dict) -> str:
    avg = (rec["whiteElo"] + rec["blackElo"]) / 2.0
    for name, hi in (("u800", 800), ("800_1099", 1100), ("1100_1399", 1400), ("1400_1699", 1700),
                     ("1700_1999", 2000), ("2000_2299", 2300), ("2300_2599", 2600)):
        if avg < hi:
            return name
    return "2600_plus"


def pick_seed_users(
    records: list[dict],
    *,
    exclude_players: set[str],
    per_stratum: int,
    seed: int,
) -> list[tuple[str, str, str]]:
    """Return balanced (username, band, pool) seed tuples across (pool, band)."""
    rng = random.Random(seed)
    by_stratum: dict[tuple[str, str], list[str]] = defaultdict(list)
    seen: set[str] = set()
    for r in records:
        pool = r["timeControlPool"]
        for pid, band in ((r["whitePlayerId"], r["whiteBand"]), (r["blackPlayerId"], r["blackBand"])):
            if not pid or pid in exclude_players or pid in seen:
                continue
            if not band:
                continue
            seen.add(pid)
            by_stratum[(pool, band)].append(pid)
    selected: list[tuple[str, str, str]] = []
    for (pool, band) in sorted(by_stratum.keys()):
        users = sorted(by_stratum[(pool, band)])
        rng.shuffle(users)
        # Prioritize rare pools (classical) and extreme bands (u800, 2600_plus)
        cap = per_stratum * 2 if (pool == "classical" or band in {"u800", "2600_plus"}) else per_stratum
        for u in users[:cap]:
            selected.append((u, band, pool))
    rng.shuffle(selected)
    return selected


def random_window_ms(start_date: str, end_date: str, window_days: int, rng: random.Random) -> tuple[int, int]:
    d0 = datetime.strptime(start_date, "%Y-%m-%d").replace(tzinfo=timezone.utc)
    d1 = datetime.strptime(end_date, "%Y-%m-%d").replace(tzinfo=timezone.utc)
    span_hours = max(24, int(((d1 - d0).total_seconds()) // 3600))
    win_hours = window_days * 24
    offset_h = rng.randrange(0, max(1, span_hours - win_hours + 1))
    s = d0 + timedelta(hours=offset_h)
    e = min(s + timedelta(hours=win_hours), d1 + timedelta(hours=23, minutes=59, seconds=59))
    # Never cross into sealed 2026-12-01!
    e_ms = min(int(e.timestamp() * 1000), SEALED_CUTOFF_MS - 1)
    s_ms = int(s.timestamp() * 1000)
    return s_ms, e_ms


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--reused-8b1", type=Path, default=Path("tests/benchmarks/epr/dev_games.jsonl"))
    parser.add_argument("--out-candidates", type=Path, default=Path("tests/benchmarks/epr/expanded_candidates.jsonl"))
    parser.add_argument("--out-manifest", type=Path, default=Path("tests/benchmarks/epr/expanded_download.manifest.json"))
    parser.add_argument("--prefix-bytes", type=int, default=2 * 1024 * 1024)
    parser.add_argument("--seed", type=int, default=20261231)
    parser.add_argument("--seeds-per-stratum-train", type=int, default=6)
    parser.add_argument("--seeds-per-stratum-cal", type=int, default=4)
    parser.add_argument("--seeds-per-stratum-val", type=int, default=4)
    parser.add_argument("--api-spacing-s", type=float, default=1.35)
    args = parser.parse_args()

    budget = ByteBudget(NEW_CEILING_BYTES, initial=PRIOR_8B2_PROBE_BYTES)
    telemetry = BenchmarkTelemetry(
        benchmark="Phase 8B.2 diverse Lichess fetch",
        benchmark_type="epr_calibration",
        phase="Phase 8B.2",
        agent=os.environ.get("CHESSLENS_BENCHMARK_AGENT", "AGY"),
    )
    telemetry.run_start(config={
        "new_ceiling_bytes": NEW_CEILING_BYTES,
        "prior_probe_reserve_bytes": PRIOR_8B2_PROBE_BYTES,
        "prefix_bytes": args.prefix_bytes,
        "sealed_cutoff_utc": "2026-12-01T00:00:00Z",
    })

    # Load Phase 8B.1 players so fresh val/cal cohorts stay strictly disjoint from legacy 8B.1!
    reused_8b1_players: set[str] = set()
    reused_8b1_ids: set[str] = set()
    reused_8b1_records: list[dict] = []
    for line in args.reused_8b1.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        r = json.loads(line)
        reused_8b1_records.append(r)
        reused_8b1_ids.add(r["id"])
        reused_8b1_players.add(r["whitePlayerId"])
        reused_8b1_players.add(r["blackPlayerId"])

    rng = random.Random(args.seed)
    shard_logs: list[dict] = []
    prefix_exclusions: Counter[str] = Counter()
    api_exclusions: Counter[str] = Counter()
    prefix_by_month: dict[str, list[dict]] = defaultdict(list)

    try:
        headers = {"User-Agent": "ChessLens-Phase8B2-Calibration/0.2 (bounded research study)"}
        with httpx.Client(follow_redirects=True, headers=headers) as client:
            # --- Stage 1: Three new modern 2026 prefix shards (6 MiB total) for disjoint seed players ---
            for ym in ("2026-06", "2026-07", "2026-10"):
                url = f"https://database.lichess.org/standard/lichess_db_standard_rated_{ym}.pgn.zst"
                with client.stream(
                    "GET",
                    url,
                    headers={"Range": f"bytes=0-{args.prefix_bytes - 1}", "Accept-Encoding": "identity"},
                    timeout=30.0,
                ) as resp:
                    raw = read_prefix(resp, args.prefix_bytes)
                    status = resp.status_code
                    hdrs = {k.lower(): v for k, v in resp.headers.items()}
                budget.spent += len(raw)
                if budget.spent > budget.ceiling:
                    raise RuntimeError(f"Budget exceeded after {ym}: {budget.spent} > {budget.ceiling}")

                text, frames, truncated = decompress_complete_prefix(raw)
                parsed = 0
                eligible = 0
                for src_id, fb_id, game, has_result in iter_pgn_stream(io.StringIO(text), f"lichess_{ym}"):
                    parsed += 1
                    if not has_result:
                        prefix_exclusions["truncated_movetext_missing_result"] += 1
                        continue
                    rec, reason = extract_record_with_reason(
                        game,
                        source_id=src_id,
                        fallback_id=fb_id,
                        require_lichess_source=True,
                        include_unrated=False,
                        allow_custom_fen=False,
                        require_valid_date=True,
                        min_plies=12,
                        exclude_ultrabullet=True,
                        require_pool_match=True,
                    )
                    if rec:
                        if rec["utcDate"] >= "2026-12-01":
                            raise AssertionError(f"Sealed period leak in {ym} prefix!")
                        rec["origin"] = f"phase8b2_prefix_{ym}"
                        rec["provisionalKnown"] = False
                        # Preserve UTCTime if present in PGN headers
                        ut = game.headers.get("UTCTime")
                        if ut and len(ut) == 8 and ut[2] == ":" and ut[5] == ":":
                            rec["utcTime"] = ut
                            rec["utcHour"] = int(ut[:2])
                            rec["dayOfWeek"] = datetime.strptime(rec["utcDate"], "%Y-%m-%d").strftime("%a")
                        prefix_by_month[ym].append(rec)
                        eligible += 1
                    elif reason:
                        prefix_exclusions[reason] += 1
                shard_logs.append({
                    "month": ym,
                    "url": url,
                    "status": status,
                    "contentRange": hdrs.get("content-range"),
                    "bytesDownloaded": len(raw),
                    "sha256": hashlib.sha256(raw).hexdigest(),
                    "zstdFrames": frames,
                    "truncatedTrailingFrame": truncated,
                    "rawParsed": parsed,
                    "eligible": eligible,
                })
                print(f"[Stage 1 {ym}] {len(raw):,} B | parsed={parsed} eligible={eligible} | budget_used={budget.spent/1048576:.2f} MiB", flush=True)

            # Build disjoint seed pools per target split window:
            # - train seeds: from 2026-06 + 2026-07 (exclude Phase 8B.1 val players!)
            # - cal seeds:   from 2026-10 (exclude train seeds & all Phase 8B.1 players!)
            # - val seeds:   from 2026-10 leftover + Phase 8B.1 Aug/Sep NON-VAL? No, keep val strictly disjoint
            #                by taking half of 2026-10 players for cal and half for val, excluding all train & 8B.1!
            reused_val_players = {
                p for r in reused_8b1_records if r.get("split") == "val"
                for p in (r["whitePlayerId"], r["blackPlayerId"])
            }
            reused_train_players = {
                p for r in reused_8b1_records if r.get("split") == "train"
                for p in (r["whitePlayerId"], r["blackPlayerId"])
            }

            train_seed_recs = prefix_by_month["2026-06"] + prefix_by_month["2026-07"]
            train_seeds = pick_seed_users(
                train_seed_recs,
                exclude_players=reused_val_players,
                per_stratum=args.seeds_per_stratum_train,
                seed=args.seed + 1,
            )
            train_seed_names = {u for u, _, _ in train_seeds}

            oct_users_all = sorted({
                p for r in prefix_by_month["2026-10"]
                for p in (r["whitePlayerId"], r["blackPlayerId"])
                if p not in train_seed_names and p not in reused_8b1_players
            })
            rng.shuffle(oct_users_all)
            oct_half = len(oct_users_all) // 2
            cal_allowed = set(oct_users_all[:oct_half])
            val_allowed = set(oct_users_all[oct_half:])

            cal_seeds = pick_seed_users(
                prefix_by_month["2026-10"],
                exclude_players=train_seed_names | reused_8b1_players | val_allowed,
                per_stratum=args.seeds_per_stratum_cal,
                seed=args.seed + 2,
            )
            val_seeds = pick_seed_users(
                prefix_by_month["2026-10"],
                exclude_players=train_seed_names | reused_8b1_players | cal_allowed,
                per_stratum=args.seeds_per_stratum_val,
                seed=args.seed + 3,
            )

            print(f"[Seeds] train={len(train_seeds)}, cal={len(cal_seeds)}, val={len(val_seeds)}", flush=True)

            # --- Stage 2: Multi-day, full-24-UTC-hour API NDJSON sampling ---
            stage2_plan = [
                ("train", "2026-06-01", "2026-09-30", 28, train_seeds),
                ("cal", "2026-10-01", "2026-10-31", 20, cal_seeds),
                ("val", "2026-11-01", "2026-11-30", 20, val_seeds),
            ]
            api_records: list[dict] = []
            seen_ids: set[str] = set(reused_8b1_ids)
            api_stats = {
                "requests": 0,
                "status200": 0,
                "status404": 0,
                "status429": 0,
                "otherErrors": 0,
                "emptyResponses": 0,
                "bytesDownloaded": 0,
                "byTargetBucket": {},
            }

            for bucket_name, d_start, d_end, win_days, seed_list in stage2_plan:
                bucket_kept = 0
                bucket_reqs = 0
                for idx, (uname, band, pool) in enumerate(seed_list):
                    if budget.remaining < 512_000:
                        print(f"[Budget guard] Stopping early with {budget.remaining:,} B left", flush=True)
                        break
                    s_ms, e_ms = random_window_ms(d_start, d_end, win_days, rng)
                    # Ask for up to 12-16 games per distinct active player in ONE request (avoids 429!)
                    max_n = 16 if (pool == "classical" or band in {"u800", "2600_plus"}) else 12
                    perf_param = "classical,rapid,blitz,bullet"
                    url = (
                        f"https://lichess.org/api/games/user/{uname}"
                        f"?since={s_ms}&until={e_ms}&rated=true&perfType={perf_param}"
                        f"&max={max_n}&clocks=false&evals=false&opening=false"
                    )
                    retries = 0
                    while True:
                        time.sleep(args.api_spacing_s)
                        status, hdrs, body = budget.stream_get_bytes(
                            client, url, {"Accept": "application/x-ndjson"}, timeout=25.0
                        )
                        api_stats["requests"] += 1
                        bucket_reqs += 1
                        api_stats["bytesDownloaded"] += len(body)
                        if status == 429 and retries < 2:
                            api_stats["status429"] += 1
                            wait_s = float(hdrs.get("retry-after", "62"))
                            wait_s = min(max(wait_s, 15.0), 75.0)
                            print(f"[429] backing off {wait_s:.0f}s (req {api_stats['requests']})", flush=True)
                            time.sleep(wait_s)
                            retries += 1
                            continue
                        break

                    if status == 404:
                        api_stats["status404"] += 1
                        continue
                    if status == 429:
                        api_stats["status429"] += 1
                        print(f"[429] persistent rate limit; stopping Stage 2 cleanly.", flush=True)
                        break
                    if status != 200:
                        api_stats["otherErrors"] += 1
                        continue
                    api_stats["status200"] += 1
                    raw_text = body.decode("utf-8", errors="strict")
                    lines = [ln for ln in raw_text.splitlines() if ln.strip()]
                    if not lines:
                        api_stats["emptyResponses"] += 1
                        continue
                    for ln in lines:
                        g_obj = json.loads(ln)
                        rec, reason = ndjson_game_to_record(g_obj, f"lichess_api_{bucket_name}")
                        if rec is None:
                            api_exclusions[reason or "unknown"] += 1
                            continue
                        if rec["id"] in seen_ids:
                            api_exclusions["duplicate_game_id"] += 1
                            continue
                        seen_ids.add(rec["id"])
                        rec["targetBucket"] = bucket_name
                        api_records.append(rec)
                        bucket_kept += 1

                    if (idx + 1) % 50 == 0 or idx == len(seed_list) - 1:
                        print(
                            f"[Stage 2 {bucket_name}] {idx+1}/{len(seed_list)} seeds | "
                            f"kept={bucket_kept} | total_api={len(api_records)} | "
                            f"budget={budget.spent/1048576:.2f}/64.00 MiB",
                            flush=True,
                        )
                api_stats["byTargetBucket"][bucket_name] = {"requests": bucket_reqs, "eligibleKept": bucket_kept}

        # Also save a bounded pool of prefix games from 2026-06/07/10 for rare-cell classical/u800/2600+ backfill if needed
        prefix_fallback: list[dict] = []
        for ym in ("2026-06", "2026-07", "2026-10"):
            for r in prefix_by_month[ym]:
                if r["id"] in seen_ids:
                    continue
                if r["timeControlPool"] == "classical" or r["whiteBand"] in {"u800", "2600_plus"} or r["blackBand"] in {"u800", "2600_plus"}:
                    r["targetBucket"] = "cal" if ym == "2026-10" else "train"
                    prefix_fallback.append(r)

        # Write API candidates + tagged rare-cell prefix candidates
        all_out = api_records + prefix_fallback
        args.out_candidates.parent.mkdir(parents=True, exist_ok=True)
        with args.out_candidates.open("w", encoding="utf-8") as handle:
            for r in all_out:
                handle.write(json.dumps(r) + "\n")

        manifest = {
            "schemaVersion": "8b.2",
            "fetchedAt": datetime.now(timezone.utc).isoformat(),
            "seed": args.seed,
            "downloadAccounting": {
                "prior8b2ProbeReserveBytes": PRIOR_8B2_PROBE_BYTES,
                "stage1PrefixBytes": sum(s["bytesDownloaded"] for s in shard_logs),
                "stage2ApiBytes": api_stats["bytesDownloaded"],
                "totalNewAccountedBytes": budget.spent,
                "strictNewCeilingBytes": NEW_CEILING_BYTES,
                "withinCeiling": budget.spent <= NEW_CEILING_BYTES,
                "remainingBytes": budget.remaining,
            },
            "sealedFuturePeriod": "2026-12-01 onward (ZERO rows fetched or included)",
            "stage1Shards": shard_logs,
            "stage1PrefixExclusions": dict(prefix_exclusions),
            "stage2ApiStats": api_stats,
            "stage2ApiExclusions": dict(api_exclusions),
            "apiRecordsEligible": len(api_records),
            "rareCellPrefixFallbackCount": len(prefix_fallback),
            "apiCoverage": {
                "pools": dict(sorted(Counter(r["timeControlPool"] for r in api_records).items())),
                "bandsBySide": dict(sorted((Counter(r["whiteBand"] for r in api_records) + Counter(r["blackBand"] for r in api_records)).items())),
                "months": dict(sorted(Counter(r["utcMonth"] for r in api_records).items())),
                "daysOfWeek": dict(sorted(Counter(r["dayOfWeek"] for r in api_records).items())),
                "uniqueDates": len({r["utcDate"] for r in api_records}),
                "uniqueHours": len({r["utcHour"] for r in api_records}),
                "apiSources": dict(sorted(Counter(r.get("apiSource", "unknown") for r in api_records).items())),
                "eventTypes": dict(sorted(Counter(r["eventType"] for r in api_records).items())),
            },
            "outCandidatesSha256": hashlib.sha256(args.out_candidates.read_bytes()).hexdigest(),
            "outCandidatesBytes": args.out_candidates.stat().st_size,
        }
        args.out_manifest.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        telemetry.run_done(message=f"Fetched {len(api_records)} API games + {len(prefix_fallback)} rare prefix fallbacks in {budget.spent:,} B")
        print(json.dumps({k: v for k, v in manifest.items() if k != "stage1Shards"}, indent=2))
    except Exception as exc:
        telemetry.run_failed(message=str(exc))
        raise


if __name__ == "__main__":
    main()
