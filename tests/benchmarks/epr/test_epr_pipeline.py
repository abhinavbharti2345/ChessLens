"""Regression tests for Phase 8B.1 EPR extraction, split isolation, leakage, and evaluation."""
from __future__ import annotations

import io
import math
import json
import sys
from compression import zstd
from pathlib import Path

import chess.pgn
import pytest

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import evaluate_epr_estimators as ev  # noqa: E402
import extract_lichess_games as ex  # noqa: E402
import fetch_dev_sample as fetch  # noqa: E402
import httpx  # noqa: E402


def _pgn(
    site: str,
    date: str,
    w: str,
    b: str,
    tc: str = "180+2",
    event: str = "Rated Blitz game",
    result: str = "1-0",
    w_elo: str = "1500",
    b_elo: str = "1520",
    moves: str = "1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5",
    extra: str = "",
) -> str:
    return (
        f'[Event "{event}"]\n[Site "{site}"]\n[UTCDate "{date}"]\n'
        f'[White "{w}"]\n[Black "{b}"]\n[WhiteElo "{w_elo}"]\n[BlackElo "{b_elo}"]\n'
        f'[WhiteRatingDiff "+6"]\n[BlackRatingDiff "-6"]\n[TimeControl "{tc}"]\n'
        f"{extra}[Result \"{result}\"]\n\n{moves} {result}\n\n"
    )


def test_multiframe_zstd_and_truncation_failure() -> None:
    p1 = _pgn("https://lichess.org/Frame001", "2026.08.01", "A", "B")
    p2 = _pgn("https://lichess.org/Frame002", "2026.08.02", "C", "D")
    combined = zstd.compress(p1.encode()) + zstd.compress(p2.encode())
    text, frames, truncated = ex.decompress_zst_multiframe(combined)
    assert frames == 2
    assert not truncated
    assert "Frame001" in text and "Frame002" in text

    with pytest.raises(ValueError):
        ex.decompress_zst_multiframe(zstd.compress(p1.encode())[:-2])


def test_parser_rejects_casual_bot_ultrabullet_invalid_date_and_placeholder() -> None:
    cases = [
        (_pgn("https://lichess.org/Casual01", "2026.08.01", "A", "B", event="Casual Blitz game"), "not_rated_event"),
        (_pgn("https://lichess.org/BotGm001", "2026.08.01", "A", "B", extra='[WhiteTitle "BOT"]\n'), "bot_player"),
        (_pgn("https://lichess.org/Ultra001", "2026.08.01", "A", "B", tc="15+0", event="Rated UltraBullet game"), "ultrabullet"),
        (_pgn("https://lichess.org/BadCal01", "2026.13.12", "A", "B"), "invalid_or_missing_date"),
        (_pgn("https://lichess.org/NoName01", "2026.08.01", "?", "B"), "missing_player_name"),
        (_pgn("https://lichess.org/BadElo01", "2026.08.01", "A", "B", w_elo="9999"), "elo_out_of_range"),
        (_pgn("https://lichess.org/MisPool1", "2026.08.01", "A", "B", tc="60+0", event="Rated Blitz game"), "time_control_event_mismatch"),
    ]
    for raw, expected in cases:
        g = chess.pgn.read_game(io.StringIO(raw))
        assert g is not None
        rec, reason = ex.extract_record_with_reason(g, source_id="t", fallback_id="fb", require_lichess_source=True)
        assert rec is None and reason == expected


def test_source_id_conflict_quarantine_and_chronological_split_isolation() -> None:
    def mk(site_id: str, date: str, w: str, b: str, extra_move: str = "") -> dict:
        moves = "1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5"
        if extra_move:
            moves += f" {extra_move}"
        raw = _pgn(f"https://lichess.org/{site_id}", date, w, b, moves=moves)
        g = chess.pgn.read_game(io.StringIO(raw))
        rec, err = ex.extract_record_with_reason(g, source_id="t", fallback_id=site_id, require_lichess_source=True)
        assert err is None and rec is not None
        return rec

    r_tr_ok = mk("TrainOk1", "2026-08-01".replace("-", "."), "w1", "b1", "7. Bb3 d6")
    r_tr_overlap = mk("TrainOv1", "2026-08-05".replace("-", "."), "valp", "b2", "7. Bb3 Bb7")
    r_va_ok = mk("ValOk001", "2026-10-10".replace("-", "."), "valp", "b3", "7. Bb3 O-O")
    r_te_ok = mk("TestOk01", "2026-12-05".replace("-", "."), "te_w", "te_b", "7. Bb3 h6")
    r_conf_a = mk("ConfId01", "2026-08-10".replace("-", "."), "cw1", "cb1", "7. Bb3 a5")
    r_conf_b = mk("ConfId01", "2026-08-10".replace("-", "."), "cw1", "cb1", "7. Bb3 g6")
    r_undated = {**mk("NoDate01", "2026-08-12".replace("-", "."), "nw1", "nb1", "7. Bb3 Rb8"), "utcDate": None}

    kept, stats = ex.assign_splits_chronological(
        [r_tr_ok, r_tr_overlap, r_va_ok, r_te_ok, r_conf_a, r_conf_b, r_undated],
        val_after_date="2026-10-01",
        test_after_date="2026-12-01",
    )
    ids = {r["id"] for r in kept}
    assert "lichess:ConfId01" not in ids
    assert "lichess:NoDate01" not in ids
    assert "lichess:TrainOv1" not in ids
    assert {"lichess:TrainOk1", "lichess:ValOk001", "lichess:TestOk01"} == ids
    assert stats["conflicting_source_id_quarantined"] == 1
    assert stats["quarantined_invalid_or_missing_date"] == 1


def test_evaluator_blocks_frozen_test_overlap_leakage_and_bad_intervals() -> None:
    def row(gid: str, pid: str, split: str, y: int, opp: int, acc: float) -> dict:
        return {
            "gameId": gid, "playerId": pid, "split": split, "sourceRatingPool": "lichess",
            "isRated": True, "evaluatedRating": y, "opponentRating": opp, "ratingBand": "1400_1699",
            "currentProductionEpr": opp,
            "featuresNoOpponent": {
                k: (acc if k == "gameAccuracy" else 15 if k == "evaluatedMoveCount" else 1.0 if k == "isWhite" else 0.0)
                for k in (ev.NO_OPPONENT_OWN_ENGINE + ev.NO_OPPONENT_COMPLEXITY + ev.NO_OPPONENT_CONTEXT)
            },
            "featuresOpponentObserved": {"opponentGameAccuracy": acc, "opponentMeanWpl": 2.0, "opponentBlunderRate": 0.05},
            "featuresWithOpponent": {"opponentRating": opp},
        }

    # Frozen test rows refused in development evaluator
    with pytest.raises(AssertionError):
        ev.evaluate_development_study([row("g1", "p1", "train", 1500, 1500, 80), row("g2", "p2", "frozen_test", 1500, 1500, 80)])

    # Player overlap refused
    with pytest.raises(AssertionError):
        ev.assert_strict_split_isolation(
            [row("g1", "shared", "train", 1500, 1500, 80)],
            [row("g2", "shared", "val", 1500, 1500, 80)],
        )

    # Empty training set refused
    with pytest.raises(ValueError):
        ev.assert_strict_split_isolation([], [row("g2", "p2", "val", 1500, 1500, 80)])

    # Allowlist blocks forbidden/nested/non-finite keys
    for bad in (
        {"gameAccuracy": 80, "evaluatedRating": 1500},
        {"gameAccuracy": 80, "ratingBand": "1400_1699"},
        {"gameAccuracy": 80, "whiteRatingDiff": 5},
        {"gameAccuracy": 80, "nested": {"x": 1}},
        {"gameAccuracy": math.inf},
    ):
        with pytest.raises(AssertionError):
            ev.validate_flat_feature_dict(bad, set(ev.NO_OPPONENT_OWN_ENGINE), "featuresNoOpponent")

    # Malformed intervals refused
    with pytest.raises(ValueError):
        ev.compute_metrics([1000.0, 2000.0], [1000.0, 2000.0], lower_80=[900.0], upper_80=[1100.0])
    with pytest.raises(ValueError):
        ev.compute_metrics([1000.0, 2000.0], [1000.0, 2000.0], lower_80=[1200.0, 1800.0], upper_80=[1100.0, 2100.0])
    with pytest.raises(ValueError):
        ev.compute_metrics(
            [1000.0, 2000.0], [1000.0, 2000.0],
            lower_80=[900.0, 1800.0], upper_80=[1100.0, 2100.0],
            lower_90=[950.0, 1750.0], upper_90=[1150.0, 2200.0],
        )


def test_paired_bootstrap_and_model_fit_use_train_only() -> None:
    def mk_rows(n_games: int, split: str, start_idx: int) -> list[dict]:
        out = []
        for i in range(n_games):
            idx = start_idx + i
            rating = 900 + (i % 8) * 250
            acc = 45.0 + (i % 8) * 6.5
            for side, is_w in (("w", 1), ("b", 0)):
                out.append({
                    "gameId": f"g{idx}", "playerId": f"{split}_{side}_{idx}", "split": split,
                    "sourceRatingPool": "lichess", "isRated": True, "side": side,
                    "utcDate": "2026-08-01" if split == "train" else "2026-11-01",
                    "timeControlPool": "blitz", "result": "1/2-1/2",
                    "evaluatedRating": rating, "opponentRating": rating,
                    "ratingBand": ex.rating_band(rating) or "u800",
                    "currentProductionEpr": rating + 100,
                    "featuresNoOpponent": {
                        k: (acc if k == "gameAccuracy" else 20 if k == "evaluatedMoveCount" else float(is_w) if k == "isWhite" else 0.5 if k == "gameScore" else 0.0)
                        for k in (ev.NO_OPPONENT_OWN_ENGINE + ev.NO_OPPONENT_COMPLEXITY + ev.NO_OPPONENT_CONTEXT)
                    },
                    "featuresOpponentObserved": {"opponentGameAccuracy": acc, "opponentMeanWpl": 2.0, "opponentBlunderRate": 0.05},
                    "featuresWithOpponent": {"opponentRating": rating},
                })
        return out

    rows = mk_rows(20, "train", 0) + mk_rows(8, "val", 100)
    study = ev.evaluate_development_study(rows, seed=7)
    assert study["trainGames"] == 20 and study["valGames"] == 8
    assert study["trackA_noOpponentRating"]["ridge_accuracy_only"]["metrics"]["mae"] < study["trackA_noOpponentRating"]["constant_train_median"]["metrics"]["mae"]
    # Verify val labels NEVER alter constant_train_mean (bias shifts by exactly -500.0)
    base_bias = study["trackA_noOpponentRating"]["constant_train_mean"]["metrics"]["mean_signed_bias"]
    rows_shifted = mk_rows(20, "train", 0) + mk_rows(8, "val", 100)
    for r in rows_shifted[40:]:
        r["evaluatedRating"] += 500
        r["opponentRating"] += 500
        r["featuresWithOpponent"]["opponentRating"] += 500
    study_shifted = ev.evaluate_development_study(rows_shifted, seed=7)
    assert study_shifted["trackA_noOpponentRating"]["constant_train_mean"]["metrics"]["mean_signed_bias"] == base_bias - 500.0


def test_development_rejects_bad_pairs_before_short_game_filter() -> None:
    rows = json.loads((HERE / "dev_features.json").read_text())["rows"]
    train = [r for r in rows if r["split"] == "train"][:2]
    val = [r for r in rows if r["split"] == "val"][:2]
    ev.validate_development_pairs(train + val)
    with pytest.raises(ValueError, match="one row per side"):
        ev.evaluate_development_study(train + val[:1])
    with pytest.raises(ValueError, match="precede"):
        ev.evaluate_development_study(train + [dict(r, utcDate=train[0]["utcDate"]) for r in val])
    with pytest.raises(ValueError, match="Opponent rating"):
        ev.evaluate_development_study(train + [dict(val[0], featuresWithOpponent={"opponentRating": 1}), val[1]])
    val[0]["featuresNoOpponent"]["evaluatedMoveCount"] = 4
    val[0]["playerId"] = train[0]["playerId"].upper()
    with pytest.raises(AssertionError, match="Player overlap"):
        ev.evaluate_development_study(train + val)


def test_bootstrap_weights_eligible_rows_and_rejects_truncated_inputs() -> None:
    args = (["a", "a", "b"], [0, 0, 0], [0, 0, 90], [0, 0, 0])
    assert ev.paired_game_bootstrap_ci(*args)["mean_mae_diff_a_minus_b"] == 30
    with pytest.raises(ValueError, match="aligned"):
        ev.paired_game_bootstrap_ci(*args[:3], [0])


def test_conflicting_metadata_and_untrusted_source() -> None:
    raw = _pgn("https://lichess.org/Example1", "2026.08.01", "A", "B")
    def parse(text):
        return ex.extract_record_with_reason(chess.pgn.read_game(io.StringIO(text)),
                                             source_id="t", fallback_id="t", require_lichess_source=True)
    rec, error = parse(raw)
    assert error is None
    for change in ({"whitePlayerId": "other"}, {"utcDate": "2026-08-02"}, {"timeControlPool": "rapid"}):
        assert not ex.deduplicate_by_source_id([rec, {**rec, **change}])[0]
    assert parse(raw.replace("lichess.org", "notlichess.org"))[1] == "invalid_source_game_id"
    assert parse(raw.replace("Rated", "Unrated"))[1] == "not_rated_event"
    assert parse(raw.replace("180+2", "?"))[1] == "unknown_time_control"


def test_range_response_and_utf8_guards() -> None:
    def response(status, body):
        return httpx.Response(status, headers={"Content-Range": "bytes 0-2/100"},
                              stream=httpx.ByteStream(body), request=httpx.Request("GET", "https://example.invalid"))
    assert fetch.read_prefix(response(206, b"abc"), 3) == b"abc"
    for status, body in [(200, b"abc"), (206, b"ab"), (206, b"abcd")]:
        with pytest.raises(ValueError):
            fetch.read_prefix(response(status, body), 3)
    with pytest.raises(UnicodeDecodeError):
        fetch.decompress_complete_prefix(zstd.compress(b"bad\xff\n\n") + zstd.compress(b"tail")[:-1])


def test_duplicate_json_feature_rejected() -> None:
    with pytest.raises(ValueError, match="Duplicate JSON key"):
        json.loads('{"gameAccuracy": 1, "gameAccuracy": 2}', object_pairs_hook=ev.unique_keys)
