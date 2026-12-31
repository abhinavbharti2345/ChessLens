"""Regression tests for Phase 8B.2 expanded calibration pipeline."""
from __future__ import annotations

import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import evaluate_epr_estimators as ev  # noqa: E402
import evaluate_phase8b2 as e2  # noqa: E402
import fetch_expanded_sample as fx  # noqa: E402


def _mk_ndjson_game(
    gid: str = "AbCd1234",
    created_ms: int | None = None,
    provisional: bool = False,
    rated: bool = True,
    speed: str = "blitz",
    winner: str | None = "white",
    status: str = "resign",
) -> dict:
    if created_ms is None:
        created_ms = int(datetime(2026, 10, 14, 17, 30, 0, tzinfo=timezone.utc).timestamp() * 1000)
    return {
        "id": gid,
        "variant": "standard",
        "rated": rated,
        "speed": speed,
        "perf": speed,
        "createdAt": created_ms,
        "clock": {"initial": 180, "increment": 2, "totalTime": 260},
        "players": {
            "white": {"user": {"name": "Alice", "id": "alice"}, "rating": 1500, "ratingDiff": 6, **({"provisional": True} if provisional else {})},
            "black": {"user": {"name": "Bob", "id": "bob"}, "rating": 1510, "ratingDiff": -6},
        },
        "winner": winner,
        "status": status,
        "source": "lobby",
        "moves": "e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6",
    }


def test_ndjson_parser_enforces_sealed_cutoff_provisional_and_sanitizes() -> None:
    rec, err = fx.ndjson_game_to_record(_mk_ndjson_game(), "test")
    assert err is None and rec is not None
    assert rec["utcDate"] == "2026-10-14"
    assert rec["utcHour"] == 17
    assert rec["dayOfWeek"] == "Wed"
    assert rec["provisionalKnown"] is True
    assert "Alice" not in rec["sanitizedPgn"] and "1500" not in rec["sanitizedPgn"]

    # Provisional rejected
    rec_p, err_p = fx.ndjson_game_to_record(_mk_ndjson_game(provisional=True), "test")
    assert rec_p is None and err_p == "provisional_rating"

    # Unrated rejected
    rec_u, err_u = fx.ndjson_game_to_record(_mk_ndjson_game(rated=False), "test")
    assert rec_u is None and err_u == "not_rated"

    # Sealed 2026-12+ period raises AssertionError immediately
    dec_ms = int(datetime(2026, 12, 1, 0, 0, 0, tzinfo=timezone.utc).timestamp() * 1000)
    with pytest.raises(AssertionError, match="SEALED PERIOD VIOLATION"):
        fx.ndjson_game_to_record(_mk_ndjson_game(created_ms=dec_ms), "test")


def _mk_pair(gid: str, sp: str, date: str, wp: str, bp: str, we: int, be: int, acc_w: float = 80.0, acc_b: float = 75.0) -> list[dict]:
    def row(side: str, pid: str, y: int, o: int, acc: float, opp_acc: float) -> dict:
        return {
            "gameId": gid, "playerId": pid, "split": sp, "sourceRatingPool": "lichess",
            "timeControlPool": "blitz", "utcDate": date, "isRated": True,
            "side": side, "evaluatedRating": y, "opponentRating": o,
            "ratingBand": "1400_1699" if y < 1700 else "1700_1999",
            "result": "1-0", "currentProductionEpr": o + (100 if side == "w" else -100),
            "featuresNoOpponent": {
                k: (acc if k == "gameAccuracy" else 20 if k == "evaluatedMoveCount" else (1.0 if side == "w" else 0.0) if k in ("isWhite", "gameScore") else 1.0 if k == "validPv2Rate" else 0.0)
                for k in (ev.NO_OPPONENT_OWN_ENGINE + ev.NO_OPPONENT_COMPLEXITY + ev.NO_OPPONENT_CONTEXT)
            },
            "featuresOpponentObserved": {"opponentGameAccuracy": opp_acc, "opponentMeanWpl": 3.0, "opponentBlunderRate": 0.05},
            "featuresWithOpponent": {"opponentRating": o},
        }
    return [row("w", wp, we, be, acc_w, acc_b), row("b", bp, be, we, acc_b, acc_w)]


def test_three_way_split_validator_rejects_overlap_and_bad_dates() -> None:
    rows = (
        _mk_pair("g1", "train", "2026-08-10", "t1", "t2", 1500, 1520)
        + _mk_pair("g2", "cal", "2026-10-05", "c1", "c2", 1550, 1560)
        + _mk_pair("g3", "val", "2026-11-12", "v1", "v2", 1600, 1610)
    )
    info = e2.validate_three_way_pairs(rows)
    assert info["games"] == {"train": 1, "cal": 1, "val": 1}
    altered = [dict(r, utcDate="2026-11-31") if r["split"] == "val" else r for r in rows]
    with pytest.raises(ValueError):
        e2.validate_three_way_pairs(altered)
    altered = [dict(r, utcDate="2027-01-01") if r["split"] == "val" else r for r in rows]
    with pytest.raises(AssertionError, match="development date"):
        e2.validate_three_way_pairs(altered)
    altered = [dict(rows[0], featuresWithOpponent={"opponentRating": 1500}), *rows[1:]]
    with pytest.raises(AssertionError, match="opponent feature"):
        e2.validate_three_way_pairs(altered)
    short = [dict(rows[0], featuresNoOpponent={**rows[0]["featuresNoOpponent"], "evaluatedMoveCount": 3}), *rows[1:]]
    with pytest.raises(ValueError, match="Partial eligible game"):
        e2.evaluate_phase8b2(short, {})

    # Case-insensitive overlap between cal and val rejected
    bad_overlap = (
        _mk_pair("g1", "train", "2026-08-10", "t1", "t2", 1500, 1520)
        + _mk_pair("g2", "cal", "2026-10-05", "SharedP", "c2", 1550, 1560)
        + _mk_pair("g3", "val", "2026-11-12", "sharedp", "v2", 1600, 1610)
    )
    with pytest.raises(AssertionError, match="Player overlap"):
        e2.validate_three_way_pairs(bad_overlap)

    # Reversed chronological date rejected
    bad_date = (
        _mk_pair("g1", "train", "2026-10-10", "t1", "t2", 1500, 1520)
        + _mk_pair("g2", "cal", "2026-10-05", "c1", "c2", 1550, 1560)
        + _mk_pair("g3", "val", "2026-11-12", "v1", "v2", 1600, 1610)
    )
    with pytest.raises(AssertionError, match="strictly precede"):
        e2.validate_three_way_pairs(bad_date)

    # frozen_test refused
    with pytest.raises(AssertionError, match="frozen_test"):
        e2.validate_three_way_pairs(rows + _mk_pair("g4", "frozen_test", "2026-12-01", "f1", "f2", 1500, 1500))


def test_phase8b2_evaluator_cal_only_quantiles_and_no_val_fitting() -> None:
    cfg = json.loads((HERE / "phase8b2_config.json").read_text(encoding="utf-8"))
    rows = []
    for i in range(18):
        elo = 1000 + (i % 6) * 200
        rows += _mk_pair(f"tr_{i}", "train", "2026-08-15", f"tw{i}", f"tb{i}", elo, elo + 20, 50 + (i % 6) * 7, 48 + (i % 6) * 7)
    for i in range(6):
        elo = 1050 + i * 180
        rows += _mk_pair(f"ca_{i}", "cal", "2026-10-10", f"cw{i}", f"cb{i}", elo, elo + 15, 52 + i * 6, 50 + i * 6)
    for i in range(6):
        elo = 1080 + i * 170
        rows += _mk_pair(f"va_{i}", "val", "2026-11-15", f"vw{i}", f"vb{i}", elo, elo + 10, 54 + i * 6, 52 + i * 6)

    res = e2.evaluate_phase8b2(rows, cfg, seed=42)
    assert res["eligibleRows"] == {"train": 36, "cal": 12, "val": 12}
    # Shift val labels +500 and matching opponent ratings +500; cal quantiles & train constant mean must NOT change!
    rows_shift = [
        ({**r, "evaluatedRating": r["evaluatedRating"] + 500, "opponentRating": r["opponentRating"] + 500,
          "featuresWithOpponent": {"opponentRating": r["opponentRating"] + 500}} if r["split"] == "val" else r)
        for r in rows
    ]
    res_shift = e2.evaluate_phase8b2(rows_shift, cfg, seed=42)
    assert (
        res["trackA_noOpponentRating"]["constant_train_mean"]["metrics"]["cal_quantiles"]
        == res_shift["trackA_noOpponentRating"]["constant_train_mean"]["metrics"]["cal_quantiles"]
    )
    assert (
        res_shift["trackA_noOpponentRating"]["constant_train_mean"]["metrics"]["mean_signed_bias"]
        == res["trackA_noOpponentRating"]["constant_train_mean"]["metrics"]["mean_signed_bias"] - 500.0
    )
