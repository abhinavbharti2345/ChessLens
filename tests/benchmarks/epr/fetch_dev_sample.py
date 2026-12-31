"""Bounded multi-month Lichess Range-prefix fetcher for Phase 8B.1 development study.

Strictly enforces the cumulative 16 MiB (16,777,216 bytes) HTTP download ceiling across
the entire Phase 8B.1 session, conservatively accounting for prior discovery probes and
the aborted /api/games/user attempt.

Never requests 2026-12+ archives so the future independent frozen test period stays sealed.
Uses Python 3.14 stdlib compression.zstd multi-frame streaming (keeping complete frames/games only).
"""
from __future__ import annotations

import argparse
import codecs
import hashlib
import io
import json
import os
import sys
from collections import Counter
from compression import zstd
from datetime import datetime, timezone
from pathlib import Path

import httpx

REPO_ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO_ROOT / "tools" / "benchmark-monitor" / "adapters"))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from telemetry import BenchmarkTelemetry  # noqa: E402
from extract_lichess_games import (  # noqa: E402
    assign_splits_chronological,
    decompress_zst_multiframe,
    extract_record_with_reason,
    iter_pgn_stream,
)

# Conservative accounting of all prior Phase 8B.1 HTTP bytes before this fetch:
# - 63,777 B: /api/tournament + /api/player/top/5/{rapid,blitz}
# - 127 B: single /api/games/user probe (429)
# - 2,097,152 B: two 1 MiB Range probes (2026-09, 2026-11)
# - 4,194,304 B: conservative reserve for aborted task-4312 API calls
PRIOR_SESSION_BYTES = 63_777 + 127 + 2_097_152 + 4_194_304
CEILING_BYTES = 16 * 1024 * 1024  # 16 MiB strict cumulative ceiling

# Three distinct modern 2026 months (2026-08 & 2026-09 -> train; 2026-11 -> val; 2026-12+ SEALED)
SHARDS = [
    ("2026-08", 2 * 1024 * 1024),
    ("2026-09", 2 * 1024 * 1024),
    ("2026-11", 2 * 1024 * 1024),
]


def read_prefix(resp: httpx.Response, limit: int) -> bytes:
    """Reject ignored ranges before consuming an archive response body."""
    resp.raise_for_status()
    if resp.status_code != 206 or not resp.headers.get("content-range", "").startswith(f"bytes 0-{limit - 1}/"):
        raise ValueError("Expected the requested HTTP partial content range.")
    if resp.headers.get("content-encoding", "identity") != "identity":
        raise ValueError("Unexpected HTTP content encoding.")
    raw = bytearray()
    for chunk in resp.iter_raw():
        if len(raw) + len(chunk) > limit:
            raise ValueError("Oversized range response.")
        raw.extend(chunk)
    if len(raw) != limit:
        raise ValueError("Incomplete range response.")
    return bytes(raw)


def decompress_complete_prefix(raw_bytes: bytes) -> tuple[str, int, bool]:
    """Decode all complete zstd frames, or a clean UTF-8 partial prefix of the first PGN frame."""
    chunks: list[bytes] = []
    data = raw_bytes
    frames = 0
    truncated = False
    while data:
        dec = zstd.ZstdDecompressor()
        try:
            out = dec.decompress(data)
        except zstd.ZstdError as exc:
            raise ValueError("Corrupt zstd prefix.") from exc
        chunks.append(out)
        frames += 1
        if not dec.eof:
            truncated = True
            break
        data = dec.unused_data
    raw_text = b"".join(chunks)
    if not raw_text:
        raise ValueError("No decompressed bytes obtained from zstd shard.")
    # Trim any trailing incomplete UTF-8 multibyte sequence if truncated inside a frame
    text = codecs.getincrementaldecoder("utf-8")().decode(raw_text, final=not truncated)
    if truncated:
        # Cut cleanly at the last double-newline separating complete PGN games
        cut = text.rfind("\n\n")
        if cut == -1:
            raise ValueError("Truncated frame did not contain any complete PGN game boundary.")
        # Also verify the last chunk before cut does not leave headers without moves
        text = text[:cut].strip() + "\n\n"
    return text, frames, truncated


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out-all-jsonl", type=Path, default=Path("tests/benchmarks/epr/dev_pool_candidates.jsonl"))
    parser.add_argument("--out-manifest", type=Path, default=Path("tests/benchmarks/epr/dev_download.manifest.json"))
    parser.add_argument("--max-bytes-per-shard", type=int, default=2 * 1024 * 1024)
    parser.add_argument("--max-total-bytes", type=int, default=CEILING_BYTES)
    args = parser.parse_args()
    if not 0 < args.max_bytes_per_shard <= args.max_total_bytes <= CEILING_BYTES:
        parser.error("Invalid cumulative download budget.")

    telemetry = BenchmarkTelemetry(
        benchmark="Phase 8B.1 Lichess Range-prefix fetch",
        benchmark_type="epr_calibration",
        phase="Phase 8B.1",
        agent=os.environ.get("CHESSLENS_BENCHMARK_AGENT", "AGY"),
    )
    telemetry.run_start(config={"prior_bytes": PRIOR_SESSION_BYTES, "ceiling_bytes": args.max_total_bytes})

    spent_fresh = 0
    shard_logs: list[dict] = []
    all_records: list[dict] = []
    exclusions: Counter[str] = Counter()
    raw_seen = 0

    try:
        with httpx.Client(follow_redirects=True) as client:
            for ym, _ in SHARDS:
                n_req = args.max_bytes_per_shard
                if PRIOR_SESSION_BYTES + spent_fresh + n_req > args.max_total_bytes:
                    raise RuntimeError(f"Cumulative ceiling ({args.max_total_bytes}) would be exceeded by {ym}.")
                url = f"https://database.lichess.org/standard/lichess_db_standard_rated_{ym}.pgn.zst"
                with client.stream(
                    "GET",
                    url,
                    headers={"Range": f"bytes=0-{n_req - 1}", "Accept-Encoding": "identity", "User-Agent": "ChessLens-Phase8B-DevStudy/0.1"},
                    timeout=30,
                ) as resp:
                    raw = read_prefix(resp, n_req)
                spent_fresh += len(raw)

                text, frames, truncated = decompress_complete_prefix(raw)
                shard_records = 0
                shard_raw = 0
                for src_id, fb_id, game, has_result in iter_pgn_stream(io.StringIO(text), f"lichess_{ym}"):
                    shard_raw += 1
                    raw_seen += 1
                    if not has_result:
                        exclusions["truncated_movetext_missing_result"] += 1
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
                        all_records.append(rec)
                        shard_records += 1
                    elif reason:
                        exclusions[reason] += 1

                if not shard_records:
                    raise ValueError(f"No eligible games in {ym}.")
                shard_logs.append({
                    "month": ym,
                    "url": url,
                    "status": resp.status_code,
                    "contentRange": resp.headers.get("content-range"),
                    "etag": resp.headers.get("etag"),
                    "bytesDownloaded": len(raw),
                    "sha256": hashlib.sha256(raw).hexdigest(),
                    "zstdFramesSeen": frames,
                    "truncatedTrailingFrame": truncated,
                    "rawGamesParsed": shard_raw,
                    "eligibleGamesRetained": shard_records,
                })
                print(f"[{ym}] {len(raw):,} B, frames={frames}, truncated={truncated}, parsed={shard_raw}, eligible={shard_records}")

        # Save all eligible parsed candidates first (NOT frozen_test — all <= 2026-11!)
        args.out_all_jsonl.parent.mkdir(parents=True, exist_ok=True)
        with args.out_all_jsonl.open("w", encoding="utf-8") as handle:
            for rec in all_records:
                handle.write(json.dumps(rec) + "\n")

        manifest = {
            "fetchedAt": datetime.now(timezone.utc).isoformat(),
            "priorSessionBytesConservative": PRIOR_SESSION_BYTES,
            "freshBytesDownloaded": spent_fresh,
            "totalAccountedBytes": PRIOR_SESSION_BYTES + spent_fresh,
            "ceilingBytes": args.max_total_bytes,
            "withinCeiling": (PRIOR_SESSION_BYTES + spent_fresh) <= args.max_total_bytes,
            "sealedFuturePeriod": "2026-12-01 onward (NEVER requested)",
            "samplingCaveat": "Monthly byte-0 prefix spans the first UTC hour of day 1 of each month (2026-08-01, 2026-09-01, 2026-11-01). Valid for Phase 8B.1 development study and pipeline/engine validation; NOT a uniform full-month probability sample.",
            "rawGamesScanned": raw_seen,
            "eligibleGamesTotal": len(all_records),
            "exclusions": dict(exclusions),
            "bandsBySideCount": dict(Counter(r["whiteBand"] for r in all_records) + Counter(r["blackBand"] for r in all_records)),
            "poolsByGameCount": dict(Counter(r["timeControlPool"] for r in all_records)),
            "eventTypesByGameCount": dict(Counter(r["eventType"] for r in all_records)),
            "monthsByGameCount": dict(Counter(r["utcMonth"] for r in all_records)),
            "shards": shard_logs,
        }
        args.out_manifest.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        telemetry.runDone if hasattr(telemetry, "runDone") else telemetry.run_done(
            message=f"Fetched {len(all_records)} eligible games in {spent_fresh:,} fresh bytes"
        )
        print(json.dumps({k: v for k, v in manifest.items() if k != "shards"}, indent=2))
    except Exception as exc:
        telemetry.run_failed(message=str(exc))
        raise


if __name__ == "__main__":
    main()
