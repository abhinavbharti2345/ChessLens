"""Validate and summarize the paired Chrome Play Bot runs without launching an engine."""
import argparse
import gzip
import json
from collections import Counter, defaultdict
from pathlib import Path
from statistics import median, quantiles

import chess


def read(path):
    data = path.read_bytes()
    return [json.loads(s) for s in (gzip.decompress(data) if path.suffix == ".gz" else data).splitlines()]


def distribution(values):
    return {"median": median(values), "p95": quantiles(values, n=100, method="inclusive")[94],
            "max": max(values), "n": len(values)}


def check(game):
    board = chess.Board()
    side = "b" if game["player"] == "w" else "w"
    events = game["events"]
    searches = [e for e in events if e["type"] == "search"]
    moves = [e for e in events if e["type"] == "move"]
    native = [e["start"] for e in events if e["type"] == "native"]
    assert game["moves"] and len(searches) == len(moves)
    assert not any(e["type"] == "fallback" for e in events)
    assert len(native) == (len(moves) if game["backend"] == "native" else 0)
    assert len({ack["pid"] for ack in native}) <= 1
    i = 0
    increment = 1000 if game["clock"] == "bullet_2_1" else 0
    time = 120000 if increment else 60000
    for ply, uci in enumerate(game["moves"]):
        if ("w" if board.turn else "b") == side:
            search, event = searches[i], moves[i]
            options = search["options"]
            assert search["backend"] == game["backend"]
            assert options["history"] == {"initialFen": chess.STARTING_FEN, "moves": game["moves"][:ply]}
            assert search["fen"] == event["fen"] == event["result"]["fen"] == board.fen()
            assert (options["threads"], options["hashMb"]) == (1, 32)
            elo = game["elo"]
            assert options["limitStrength"] == (1320 <= elo < 3190)
            assert options["skillLevel"] == (0 if elo < 1320 else 20)
            assert options.get("uciElo") == (elo if options["limitStrength"] else None)
            assert options["depth"] == {400: 1, 800: 1, 1400: 10, 2400: 17, 3200: 18}[elo]
            assert options["multipv"] == (1 if time < 8000 else {400: 10, 800: 6}.get(elo, 3))
            assert event["uci"] == uci and event["remainingMs"] > 0
            assert event["beforeMs"] == time
            time = event["remainingMs"] + increment
            assert event["elapsedMs"] >= event["searchMs"] >= 0
            assert event["delayMs"] >= 0
            if game["speed"] == "instant":
                assert event["targetMs"] == 0
            result = event["result"]
            assert (result["source"] == "native") == (game["backend"] == "native")
            assert board.parse_uci(result["bestMoveUci"]) in board.legal_moves
            if options["limitStrength"] and result["bestMoveUci"] != result["lines"][0]["pvUci"][0]:
                assert event["uci"] == result["bestMoveUci"]
            for line in result["lines"]:
                assert board.parse_uci(line["pvUci"][0]) in board.legal_moves
            if native:
                config = native[i]["config"]
                assert config["skill_level"] == options["skillLevel"]
                assert config["limit_strength"] == options["limitStrength"]
                assert config["uci_elo"] == options.get("uciElo")
                assert config["multipv"] == options["multipv"]
            i += 1
        board.push_uci(uci)
    assert i == len(moves)
    if game["capped"]:
        assert len(game["moves"]) == game["cap"] + (game["player"] == "b") and not game["result"]
    elif game["reason"].endswith("ran out of time"):
        assert min(game["white"], game["black"]) == 0
    else:
        assert board.is_game_over() or board.is_repetition(3)
        assert board.result(claim_draw=True) == game["result"]
    if game["reason"] != ("White" if side == "w" else "Black") + " ran out of time":
        credit = increment if board.is_game_over() and board.turn != (side == "w") else 0
        assert abs(time - credit - game["white" if side == "w" else "black"]) < 1
    return moves


def metrics(games):
    moves = [e for r in games for e in r["events"] if e["type"] == "move"]
    outcomes = Counter()
    for game in games:
        if game["capped"]:
            outcomes["capped"] += 1
        elif game["result"] == "1/2-1/2":
            outcomes["draw"] += 1
        else:
            winner = "w" if game["result"] == "1-0" else "b"
            outcomes["loss" if winner == game["player"] else "win"] += 1
    return {
        "games": len(games), "plies": sum(len(r["moves"]) for r in games), "bot_moves": len(moves),
        "outcomes": outcomes, "timeouts": sum("ran out of time" in (r["reason"] or "") for r in games),
        "search_ms": distribution([e["searchMs"] for e in moves]),
        "first_ms": distribution([next(e["searchMs"] for e in r["events"] if e["type"] == "move") for r in games]),
        "warm_ms": distribution([e["searchMs"] for r in games
                                 for e in [x for x in r["events"] if x["type"] == "move"][1:]]),
        "turn_ms": distribution([e["elapsedMs"] for e in moves]),
        "delay_ms": distribution([e["delayMs"] for e in moves]),
        "clock_error_ms": distribution([abs(e["beforeMs"] - e["remainingMs"] - e["elapsedMs"]) for e in moves]),
        "bestmove_matches": sum(e["result"]["bestMoveUci"] == e["uci"] for e in moves),
        "handicapped": sum(e["result"]["bestMoveUci"] != e["result"]["lines"][0]["pvUci"][0] for e in moves),
        "duration_ms": sum(r["duration"] for r in games),
    }


def summarize(rows, partial=False):
    by_pair = defaultdict(list)
    groups = defaultdict(list)
    rejected = []
    seen = set()
    for game in rows:
        if not game["moves"] or not (game["result"] or game["capped"]):
            rejected.append(game["caseId"])
            continue
        assert game["caseId"] not in seen
        seen.add(game["caseId"])
        try:
            check(game)
        except AssertionError as error:
            raise AssertionError(f"Invalid game {game['caseId']}") from error
        by_pair[game["pair"]].append(game)
        groups[(game["backend"], game["speed"], game["elo"])].append(game)
    for pair in by_pair.values():
        if partial and len(pair) < 2:
            continue
        assert {g["backend"] for g in pair} == {"native", "wasm"} and len(pair) == 2
        for k in ("elo", "seed", "player", "clock", "speed", "cap"):
            assert pair[0][k] == pair[1][k]
    if not partial:
        assert seen == set(range(1, 97)) and len(by_pair) == 48
    totals = {b: metrics([r for r in rows if r["backend"] == b and r["moves"]]) for b in ("native", "wasm")}
    comparisons = defaultdict(Counter)
    for pair in by_pair.values():
        if len(pair) < 2 or pair[0]["speed"] != "instant":
            continue
        native, wasm = sorted(pair, key=lambda r: r["backend"])
        counts = comparisons[native["elo"]]
        if native["capped"] or wasm["capped"]:
            counts["unfinished"] += 1
        else:
            rank = {"1-0": 1, "0-1": -1, "1/2-1/2": 0}
            delta = (rank[native["result"]] - rank[wasm["result"]]) * (1 if native["player"] == "b" else -1)
            counts["native_better" if delta > 0 else "wasm_better" if delta < 0 else "same_score"] += 1
    return {"pairs": len(by_pair), "rejected": rejected, "paired_outcomes": comparisons,
            "totals": totals, "groups": {"-".join(map(str, k)): metrics(v) for k, v in groups.items()}}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("games", type=Path)
    parser.add_argument("--partial", action="store_true")
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    summary = summarize(read(args.games), args.partial)
    if args.out:
        args.out.write_bytes((json.dumps(summary, indent=2) + "\n").encode())
    print(summary["pairs"], "pairs, rejected", summary["rejected"])
    for key, row in summary["groups"].items():
        print(key, row["games"], row["outcomes"], "timeouts", row["timeouts"],
              "median/p95", round(row["search_ms"]["median"], 1), round(row["search_ms"]["p95"], 1),
              "max clock error", round(row["clock_error_ms"]["max"], 3))


if __name__ == "__main__":
    main()
