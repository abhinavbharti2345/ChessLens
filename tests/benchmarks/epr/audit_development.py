"""Offline Phase 8B.1 verification. Read only the committed development artifacts."""
import hashlib
import io
import json
import math
import random
import statistics as stats
from collections import Counter, defaultdict
from pathlib import Path

import chess.pgn
import evaluate_epr_estimators as ev

BASE = Path(__file__).resolve().parent


def load(name):
    return json.loads((BASE / name).read_text(encoding="utf-8"))


def check_sources():
    manifest = load("dev_games.manifest.json")
    download = load("dev_download.manifest.json")
    shards = download["shards"]
    for shard in shards:
        assert shard["status"] == 206
        assert shard["contentRange"].startswith(f"bytes 0-{shard['bytesDownloaded'] - 1}/")
    fresh = sum(s["bytesDownloaded"] for s in shards)
    assert fresh == download["freshBytesDownloaded"]
    assert fresh + 63777 + 127 + 2**21 + 2**22 == download["totalAccountedBytes"] < 2**24
    assert sum(s["rawGamesParsed"] for s in shards) == download["rawGamesScanned"]
    assert sum(s["eligibleGamesRetained"] for s in shards) == download["eligibleGamesTotal"]
    assert download["rawGamesScanned"] - sum(download["exclusions"].values()) == download["eligibleGamesTotal"]
    assert download["eligibleGamesTotal"] - 833 == manifest["attrition"]["postDedupCandidates"]
    for info in manifest["files"].values():
        data = (BASE / Path(info["path"]).name).read_bytes()
        # The original Windows manifest hashes CRLF bytes.
        if len(data) != info["bytes"]:
            data = data.replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")
        assert len(data) == info["bytes"] and hashlib.sha256(data).hexdigest() == info["sha256"]
    games = [json.loads(line) for line in (BASE / "dev_games.jsonl").read_text().splitlines()]
    subset = [json.loads(line) for line in (BASE / "dev_compat_20.jsonl").read_text().splitlines()]
    assert len({g["id"] for g in games}) == len({g["gameHash"] for g in games}) == len(games) == 200
    assert len(subset) == 20 and all(g in games for g in subset)
    for g in games:
        assert g["pgn"] == g["sanitizedPgn"]
        game = chess.pgn.read_game(io.StringIO(g["sanitizedPgn"]))
        assert not game.errors and game.headers["Result"] == g["result"]
        assert game.headers["White"] == game.headers["Black"] == "?"
        assert not set(game.headers) & {"WhiteElo", "BlackElo", "WhiteRatingDiff", "BlackRatingDiff"}
        moves = [m.uci() for m in game.mainline_moves()]
        assert moves == g["uciMoves"] and len(moves) == g["plyCount"] >= 12
        key = game.board().fen() + "\n" + " ".join(moves)
        assert hashlib.sha256(key.encode()).hexdigest() == g["gameHash"]
    for tag, group in [("allSelected", games), ("compatSubset20", subset)] + [
        (s, [g for g in games if g["split"] == s]) for s in ("train", "val")
    ]:
        coverage = manifest["coverage"][tag]
        assert len(group) == coverage["games"]
        assert Counter(g["timeControlPool"] for g in group) == coverage["pools"]
        assert Counter(g[c + "Band"] for g in group for c in ("white", "black")) == coverage["bandsBySide"]
        assert len({g[c + "PlayerId"] for g in group for c in ("white", "black")}) == coverage["uniquePlayers"]
    return games, subset


def paired_rows(name, games):
    rows = load(name)["rows"]
    index = {(r["gameId"], r["side"]): r for r in rows}
    assert len(index) == len(rows) == 2 * len(games)
    for g in games:
        for side, color, other in [("w", "white", "black"), ("b", "black", "white")]:
            r = index[g["id"], side]
            assert r["playerId"] == g[color + "PlayerId"]
            assert r["evaluatedRating"] == g[color + "Elo"]
            assert r["opponentRating"] == r["featuresWithOpponent"]["opponentRating"] == g[other + "Elo"]
            assert r["ratingBand"] == g[color + "Band"]
            assert all(r[k] == g[k] for k in ("split", "utcDate", "timeControlPool", "result"))
            f = r["featuresNoOpponent"]
            assert f["evaluatedMoveCount"] >= 5 and f["validPv2Rate"] == 1
            assert r["currentProductionEpr"] == max(400, min(3000, math.floor(
                g[other + "Elo"] + 200 * (f["gameScore"] - .5) + 12 * (f["gameAccuracy"] - 75) + .5)))
    return index


def fit(train, columns, penalty, residual=False):
    """Independent ridge solution using a Cholesky factor of the normal matrix."""
    def vector(row):
        fields = row["featuresNoOpponent"] | row["featuresOpponentObserved"] | row["featuresWithOpponent"]
        return [fields[col] for col in columns]

    data = [vector(r) for r in train]
    means = list(map(stats.fmean, zip(*data)))
    scales = [stats.pstdev(c) or 1 for c in zip(*data)]

    def standardize(row):
        return [(x - m) / s for x, m, s in zip(row, means, scales)]

    x = list(zip(*(standardize(row) for row in data)))
    y = [r["evaluatedRating"] - (r["opponentRating"] if residual else 0) for r in train]
    center = stats.fmean(y)
    rhs = [math.sumprod(col, y) for col in x]
    n = len(x)
    lower = [[0.] * n for _ in x]
    for i in range(n):
        for j in range(i + 1):
            value = math.sumprod(x[i], x[j]) - math.sumprod(lower[i], lower[j])
            lower[i][j] = math.sqrt(value + penalty) if i == j else value / lower[j][j]
    z = []
    for i in range(n):
        z.append((rhs[i] - math.sumprod(lower[i][:i], z)) / lower[i][i])
    weights = [0.] * n
    for i in reversed(range(n)):
        weights[i] = (z[i] - math.sumprod([col[i] for col in lower], weights)) / lower[i][i]

    def predict(row):
        return center + math.sumprod(standardize(vector(row)), weights) + (row["opponentRating"] if residual else 0)

    return predict


def independent_boost(train, columns):
    """Rebuild the saved shallow trees as leaf functions."""
    def vector(row):
        values = row["featuresNoOpponent"] | row["featuresWithOpponent"]
        return [values[k] for k in columns]

    x = list(map(vector, train))
    y = [r["evaluatedRating"] for r in train]
    initial = sum(y) / len(y)
    fitted = [initial] * len(y)
    trees = []

    def split(indices, depth):
        total = sum(residual[i] for i in indices)
        n = len(indices)
        best = None
        gain = 1e-6
        if depth < 2 and n >= 16:
            for j in range(len(columns)):
                ordered = sorted(indices, key=lambda i: x[i][j])
                step = max(1, (n - 16) // 8)
                for count, i in enumerate(ordered, 1):
                    if count < 8 or count > n - 8 or (count - 8) % step:
                        continue
                    cut = x[i][j]
                    left = [idx for idx in indices if x[idx][j] <= cut]
                    count = len(left)
                    if n - count < 8:
                        continue
                    left_sum = sum(residual[idx] for idx in left)
                    right_sum = total - left_sum
                    score = left_sum * left_sum / count + right_sum * right_sum / (n-count) - total * total / n
                    if score > gain:
                        gain = score
                        best = j, cut, left, [idx for idx in indices if x[idx][j] > cut]
        if best is None:
            return lambda row: total / n
        j, cut, left, right = best
        a, b = split(left, depth + 1), split(right, depth + 1)
        return lambda row: a(row) if row[j] <= cut else b(row)

    for _ in range(25):
        residual = [v - pred for v, pred in zip(y, fitted)]
        tree = split(list(range(len(x))), 0)
        trees.append(tree)
        fitted = [v + .08 * tree(row) for v, row in zip(fitted, x)]

    def predict(row):
        features = vector(row)
        return initial + .08 * sum(tree(features) for tree in trees)

    return predict


def errors(rows, predict):
    return [predict(r) - r["evaluatedRating"] for r in rows]


def summary(err):
    return [round(v, 2) for v in (stats.fmean(map(abs, err)), math.sqrt(stats.fmean(x*x for x in err)),
                                  stats.median(map(abs, err)), stats.fmean(err))]


def compare(val, a, b):
    groups = defaultdict(list)
    for row, x, y in zip(val, errors(val, a), errors(val, b), strict=True):
        groups[row["gameId"]].append(abs(x) - abs(y))
    deltas = [stats.fmean(groups[k]) for k in sorted(groups)]
    assert all(len(pair) == 2 for pair in groups.values())
    rng = random.Random(42)
    draws = sorted(stats.fmean(deltas[rng.randrange(len(deltas))] for _ in deltas) for _ in range(2000))
    return [round(v, 2) for v in (stats.fmean(deltas), draws[49], draws[1949])]


def main():
    games, subset = check_sources()
    index = paired_rows("dev_features.json", games)
    rows = list(index.values())
    train = [r for r in rows if r["split"] == "train"]
    val = [r for r in rows if r["split"] == "val"]
    assert len(train) == 280 and len(val) == 120
    assert max(r["utcDate"] for r in train) < min(r["utcDate"] for r in val) == "2026-11-01"
    assert not {r["playerId"] for r in train} & {r["playerId"] for r in val}
    study = load("dev_study_results.json")["study"]
    assert ev.evaluate_development_study(rows) == study
    for pool, saved in load("dev_pool_slices.json").items():
        result = ev.evaluate_development_study([r for r in rows if r["timeControlPool"] == pool])
        a, b = result["trackA_noOpponentRating"], result["trackB_withOpponentRating"]
        for key, model in [("trackA_const_median", a["constant_train_median"]),
                           ("trackA_ridge_engine", a["ridge_own_engine_complexity_context"]),
                           ("trackB_production", b["production_heuristic_epr"]),
                           ("trackB_opp_only", b["opponent_only"]),
                           ("trackB_ridge_engine", b["ridge_opp_plus_own_engine_complexity"])]:
            assert model["metrics"]["mae"] == saved[key + "_mae"]
        assert result["pairedBootstrapCi95"]["trackB_ridge_engine_vs_opp_only"] == saved["trackB_ridge_engine_vs_opp_only_ci95"]
    print("Matched full saved study and four pool slices")
    own = ev.NO_OPPONENT_OWN_ENGINE
    context = ev.NO_OPPONENT_CONTEXT
    full = own + ev.NO_OPPONENT_COMPLEXITY + context
    obs = ev.OPPONENT_OBSERVED
    opp = ev.OPPONENT_RATING
    models = {"context_only": context, "accuracy_only": ["gameAccuracy"],
              "own_engine_plus_context": own + context, "own_engine_complexity_context": full,
              "full_no_outcome": own + ev.NO_OPPONENT_COMPLEXITY + ev.NO_OPPONENT_CONTEXT_NO_OUTCOME,
              "full_plus_opp_observed": full + obs, "opp_plus_result": opp + ["gameScore", "isWhite"],
              "opp_plus_accuracy": opp + ["gameScore", "isWhite", "gameAccuracy"],
              "opp_plus_own_engine": opp + own + context, "opp_plus_own_engine_complexity": opp + full,
              "opp_plus_all_incl_observed": opp + full + obs}
    predictors = {}
    for key, cols in models.items():
        predictor = fit(train, cols, 25)
        predictors[key] = predictor
        track = "trackB_withOpponentRating" if "opponentRating" in cols else "trackA_noOpponentRating"
        saved = study[track]["ridge_" + key]["metrics"]
        assert summary(errors(val, predictor)) == [saved[k] for k in ("mae", "rmse", "median_abs_error", "mean_signed_bias")]
    print("Matched 11 independent Ridge fits")
    own_model = predictors["own_engine_complexity_context"]
    known = predictors["opp_plus_own_engine_complexity"]
    opponent = lambda r: r["opponentRating"]
    production = lambda r: r["currentProductionEpr"]
    median = stats.median(r["evaluatedRating"] for r in train)
    def result_key(r):
        return r["side"], r["featuresNoOpponent"]["gameScore"]

    result = lambda r: stats.median([x["evaluatedRating"] for x in train if result_key(x) == result_key(r)] or [median])
    for key, a, b in [("trackA_own_engine_vs_const_median", own_model, lambda r: median),
                      ("trackA_own_engine_vs_result_only", own_model, result),
                      ("trackB_ridge_engine_vs_opp_only", known, opponent),
                      ("trackB_ridge_engine_vs_production", known, production)]:
        saved = study["pairedBootstrapCi95"][key]
        assert compare(val, a, b) == [saved[k] for k in ("mean_mae_diff_a_minus_b", "ci95_low", "ci95_high")]
    for track, key, cols in [
        ("trackA_noOpponentRating", "gbdt_own_engine_complexity_context", full),
        ("trackB_withOpponentRating", "gbdt_opp_plus_own_engine_complexity", opp + full),
    ]:
        tree = independent_boost(train, cols)
        metrics = study[track][key]["metrics"]
        assert summary(errors(val, tree)) == [metrics[k] for k in ("mae", "rmse", "median_abs_error", "mean_signed_bias")]
        if track.startswith("trackA"):
            saved = study["pairedBootstrapCi95"]["trackA_gbdt_vs_ridge"]
            assert compare(val, tree, own_model) == [saved[k] for k in ("mean_mae_diff_a_minus_b", "ci95_low", "ci95_high")]
    print("Matched both tree models and five independent paired intervals")
    print("Own vs context", compare(val, own_model, predictors["context_only"]))
    for alpha in (10, 50, 200, 1000):
        residual = fit(train, full, alpha, True)
        print("Residual", alpha, summary(errors(val, residual)), compare(val, residual, opponent))
    residual = fit(train, full, 200, True)
    print("Residual vs offset + result", compare(val, residual, fit(train, ["gameScore", "isWhite"], 200, True)))
    print("Residual vs offset + context", compare(val, residual, fit(train, context, 200, True)))
    print("Residual vs offset + accuracy", compare(val, residual, fit(train, ["gameScore", "isWhite", "gameAccuracy"], 200, True)))
    gaps = [abs(r["evaluatedRating"] - opponent(r)) for r in val]
    print("Gap median", stats.median(gaps), "correlation", stats.correlation(list(map(opponent, val)), [r["evaluatedRating"] for r in val]))
    for label, group in [("gap <150", [r for r, gap in zip(val, gaps) if gap < 150]),
                         ("gap >=150", [r for r, gap in zip(val, gaps) if gap >= 150]),
                         ("short", [r for r in val if r["featuresNoOpponent"]["evaluatedMoveCount"] < 10]),
                         ("u800", [r for r in val if r["ratingBand"] == "u800"]),
                         ("2600+", [r for r in val if r["ratingBand"] == "2600_plus"])]:
        print(label, len(group), [summary(errors(group, p)) for p in (own_model, known, residual, opponent)])
    for tag, model in [("own", own_model), ("known", known), ("residual", residual), ("opponent", opponent)]:
        e = sorted(map(abs, errors(train, model)))
        for level in (.8, .9):
            q = e[math.ceil((len(e)+1)*level)-1]
            misses = Counter(r["ratingBand"] for r in val if abs(model(r)-r["evaluatedRating"]) > q)
            print(tag, level, round(2*q, 2), sum(misses.values()), dict(misses))
    d12 = {(g["id"], s): index[g["id"], s] for g in subset for s in ("w", "b")}
    d18 = paired_rows("dev_compat_native_d18.json", subset)
    lite = paired_rows("dev_compat_wasm_lite_d18.json", subset)
    for name, left, right in [("D12 to D18", d12, d18), ("D12 to Lite", d12, lite), ("D18 to Lite", d18, lite)]:
        for label, model in [("own", own_model), ("known", known), ("residual", residual), ("production", production)]:
            drift = [model(right[k]) - model(left[k]) for k in d12]
            held = [model(right[k]) - model(left[k]) for k in d12 if d12[k]["split"] == "val"]
            print(name, label, "meanAbs/maxAbs/bias/valMeanAbs", [round(x, 2) for x in (
                stats.fmean(map(abs, drift)), max(map(abs, drift)), stats.fmean(drift), stats.fmean(map(abs, held)))])


if __name__ == "__main__":
    main()
