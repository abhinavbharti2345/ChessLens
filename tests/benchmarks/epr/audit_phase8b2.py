"""Offline Phase 8B.2 audit. Only committed development inputs are read."""
import hashlib
import io
import json
import math
import random
import statistics as stats
from collections import Counter, defaultdict
from pathlib import Path

import chess.pgn
import evaluate_phase8b2 as study
import evaluate_epr_estimators as ev

BASE = Path(__file__).resolve().parent


def load(name):
    return json.loads((BASE / (name + ".json")).read_text(encoding="utf-8"))


def records(name):
    return [json.loads(line) for line in (BASE / (name + ".jsonl")).read_text(encoding="utf-8").splitlines()]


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


def errors(rows, predict):
    return [predict(r) - r["evaluatedRating"] for r in rows]


def summary(err):
    return [round(v, 2) for v in (stats.fmean(map(abs, err)), math.sqrt(stats.fmean(x*x for x in err)),
                                  stats.median(map(abs, err)), stats.fmean(err))]



def check_inputs(rows, cfg):
    manifest = load("expanded_games.manifest")["files"]["expandedGamesJsonl"]
    raw = (BASE / "expanded_games.jsonl").read_bytes()
    if len(raw) != manifest["bytes"]:
        raw = raw.replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")
    assert len(raw) == manifest["bytes"] and hashlib.sha256(raw).hexdigest() == manifest["sha256"]
    games = records("expanded_games")
    assert len({g["id"] for g in games}) == len({g["gameHash"] for g in games}) == len(games) == 1000
    old = records("dev_games")
    legacy = [g for g in old if g["split"] == "val"]
    players = {}
    keys = {(r["gameId"], r["side"]): r for r in rows}
    assert len(keys) == len(rows) == 2000
    for split, group in [(s, [g for g in games if g["split"] == s]) for s in ("train", "cal", "val")] + [("legacy_8b1_val", legacy)]:
        lo, hi = cfg["splitPolicy"][split]["dateRange"]
        assert all(lo <= g["utcDate"] <= hi for g in group)
        players[split] = {g[c + "PlayerId"].casefold() for g in group for c in ("white", "black")}
        print(split, len(group), len(players[split]), Counter(g.get("provisionalKnown", False) for g in group))
    assert sum(map(len, players.values())) == len(set().union(*players.values()))
    assert not {g["id"] for g in legacy} & {g["id"] for g in games}
    assert not {g["gameHash"] for g in legacy} & {g["gameHash"] for g in games}
    for g in games:
        pgn = chess.pgn.read_game(io.StringIO(g["sanitizedPgn"]))
        assert not pgn.errors and pgn.headers["Result"] == g["result"]
        assert not set(pgn.headers) & {"WhiteElo", "BlackElo", "WhiteRatingDiff", "BlackRatingDiff"}
        moves = [m.uci() for m in pgn.mainline_moves()]
        assert moves == g["uciMoves"] and len(moves) == g["plyCount"]
        assert hashlib.sha256((pgn.board().fen() + "\n" + " ".join(moves)).encode()).hexdigest() == g["gameHash"]
        for side, color, other in [("w", "white", "black"), ("b", "black", "white")]:
            r = keys[g["id"], side]
            assert all(g[k] == r[k] for k in ("utcDate", "split", "result", "timeControlPool"))
            assert r["playerId"] == g[color + "PlayerId"] and r["evaluatedRating"] == g[color + "Elo"]
            assert r["opponentRating"] == r["featuresWithOpponent"]["opponentRating"] == g[other + "Elo"]
            assert r["ratingBand"] == g[color + "Band"]
            f = r["featuresNoOpponent"]
            assert f["isWhite"] == int(side == "w") and f["validPv2Rate"] == 1
            assert f["evaluatedMoveCount"] + f["bookPlies"] + f["forcedPlies"] == (len(moves) + int(side == "w")) // 2
            raw = r["opponentRating"] + 200 * (f["gameScore"] - .5) + 12 * (f["gameAccuracy"] - 75)
            assert r["currentProductionEpr"] == max(400, min(3000, math.floor(raw + .5)))
    return games


def clusters(rows):
    """Group games by connected components of the two-player graph."""
    parent = {}

    def root(pid):
        while parent[pid] != pid:
            pid = parent[pid]
        return pid

    by_game = defaultdict(list)
    for r in rows:
        pid = r["playerId"]
        parent.setdefault(pid, pid)
        by_game[r["gameId"]].append(pid)
    for a, b in by_game.values():
        parent[root(a)] = root(b)
    return [root(r["playerId"]) for r in rows]


def bootstrap(groups, differences, seed):
    grouped = defaultdict(list)
    for group, delta in zip(groups, differences, strict=True):
        grouped[group].append(delta)
    totals = [(sum(grouped[k]), len(grouped[k])) for k in sorted(grouped)]
    rng = random.Random(seed)
    samples = []
    for _ in range(2000):
        draws = [totals[rng.randrange(len(totals))] for _ in totals]
        samples.append(sum(x for x, _ in draws) / sum(n for _, n in draws))
    samples.sort()
    return [round(x, 2) for x in (stats.fmean(differences), samples[49], samples[1949])]


def main():
    cfg = load("phase8b2_config")
    seed = cfg["seed"]
    rows = load("expanded_features")["rows"]
    games = check_inputs(rows, cfg)
    data = {k: load(name)["rows"] for k, name in [
        ("native_d12", "dev_features"), ("native_d18", "dev_compat_native_d18"),
        ("wasm_lite_d18", "dev_compat_wasm_lite_d18")]}
    saved = load("expanded_study_results")["study"]
    # Compare JSON as serialized so numeric CV penalty keys have the same representation.
    actual = study.evaluate_phase8b2(rows, cfg, data, seed=seed)
    assert json.loads(json.dumps(actual)) == saved
    print("Full study matched, including all metrics, intervals, drift and gate flags.")
    train, cal, val = ([r for r in rows if r["split"] == split and r["featuresNoOpponent"]["evaluatedMoveCount"] >= 5]
                       for split in ("train", "cal", "val"))
    assert (len(train), len(cal), len(val)) == (1198, 400, 400)
    folds = study.make_group_kfold_indices(train, seed=seed)
    assert sorted(i for fold in folds for i in fold) == list(range(len(train)))
    for field in ("gameId", "playerId"):
        assert sum(len({train[i][field] for i in fold}) for fold in folds) == len({r[field] for r in train})
    print("CV fold sizes", list(map(len, folds)))
    for key in ("train", "cal", "val"):
        group = [r for r in rows if r["split"] == key]
        counts = Counter(clusters(group))
        print(key, "components", len(counts), "largest games", max(counts.values()) // 2)
    a = saved["trackA_noOpponentRating"]
    b = saved["trackB_withOpponentRating"]
    stable = cfg["stableContinuousFeatures"] + ev.NO_OPPONENT_CONTEXT
    full = ev.NO_OPPONENT_OWN_ENGINE + ev.NO_OPPONENT_COMPLEXITY + ev.NO_OPPONENT_CONTEXT
    blocks = {"ridge_context_only": ev.NO_OPPONENT_CONTEXT, "ridge_accuracy_only": ["gameAccuracy"],
              "ridge_stable_continuous": stable, "ridge_own_engine_complexity_context": full,
              "offset_stable_continuous": stable, "offset_full_40": full,
              "offset_result_color": ["gameScore", "isWhite"], "unresidualized_ridge_full": ev.OPPONENT_RATING + full}
    models = {"opponent_only": lambda r: r["opponentRating"], "production_heuristic_epr": lambda r: r["currentProductionEpr"]}
    median = stats.median(r["evaluatedRating"] for r in train)
    models["constant_train_median"] = lambda r: median
    for name, cols in blocks.items():
        entry = (a | b)[name]
        model = fit(train, cols, entry["selectedAlpha"], name.startswith("offset"))
        models[name] = model
        metrics = entry["metrics"]
        assert summary(errors(val, model)) == [metrics[k] for k in ("mae", "rmse", "median_abs_error", "mean_signed_bias")]
        ca_errors = sorted(map(abs, errors(cal, model)))
        for level in (80, 90):
            q = ca_errors[math.ceil(401 * level / 100) - 1]
            assert round(q, 1) == metrics["cal_quantiles"][f"q{level}_row"]
            hits = sum(abs(err) <= q for err in errors(val, model))
            assert hits / 400 == metrics[f"interval_coverage_{level}"]
    print("Independent Ridge fits, calibration ranks and coverage matched.")
    for name, left, right in [
        ("trackA_stable_vs_const_median", "ridge_stable_continuous", "constant_train_median"),
        ("trackA_stable_vs_context", "ridge_stable_continuous", "ridge_context_only"),
        ("trackA_stable_vs_full40", "ridge_stable_continuous", "ridge_own_engine_complexity_context"),
        ("trackA_stable_vs_accuracy_only", "ridge_stable_continuous", "ridge_accuracy_only"),
        ("trackB_offset_stable_vs_opp_only", "offset_stable_continuous", "opponent_only"),
        ("trackB_offset_stable_vs_offset_result", "offset_stable_continuous", "offset_result_color"),
        ("trackB_offset_full_vs_opp_only", "offset_full_40", "opponent_only"),
        ("trackB_offset_stable_vs_unresidualized", "offset_stable_continuous", "unresidualized_ridge_full"),
        ("trackB_offset_stable_vs_production", "offset_stable_continuous", "production_heuristic_epr"),
    ]:
        diffs = [abs(x) - abs(y) for x, y in zip(errors(val, models[left]), errors(val, models[right]))]
        ci = saved["pairedBootstrapCi95"][name]
        assert bootstrap([r["gameId"] for r in val], diffs, seed) == [ci[k] for k in ("mean_mae_diff_a_minus_b", "ci95_low", "ci95_high")]
        if name in saved["acceptanceGateScorecard"]:
            print(name, "player-component sensitivity", bootstrap(clusters(val), diffs, seed))
    indexes = {key: {(r["gameId"], r["side"]): r for r in values} for key, values in data.items()}
    paired = set(indexes["native_d18"])
    assert len(paired) == 40 and paired == set(indexes["wasm_lite_d18"]) and paired <= set(indexes["native_d12"])
    print("Paired games in expanded sample", len({g["id"] for g in games} & {gid for gid, _ in paired}))
    for key in paired:
        original = indexes["native_d12"][key]
        for table in indexes.values():
            assert all(table[key][k] == original[k] for k in ("playerId", "opponentRating", "evaluatedRating", "split"))
    for source, dest in [("native_d12", "native_d18"), ("native_d12", "wasm_lite_d18"), ("native_d18", "wasm_lite_d18")]:
        comparison = saved["crossEngineDrift"][source + "_to_" + dest]
        for name in set(comparison) & models.keys():
            model = models[name]
            drift = sorted(abs(model(indexes[dest][k]) - model(indexes[source][k])) for k in paired)
            expected = comparison[name]
            assert [round(x, 2) for x in (stats.fmean(drift), drift[37], drift[-1])] == [
                expected[k] for k in ("meanAbsDrift", "p95AbsDrift", "maxAbsDrift")]
            assert expected["passesGateMean20P95_50"] == (stats.fmean(drift) <= 20 and drift[37] <= 50)
    print("Independent paired drift checks matched.")
    for gate, model, baseline in [("trackA_stable_vs_context", "ridge_stable_continuous", "ridge_context_only"),
                                  ("trackB_offset_stable_vs_opp_only", "offset_stable_continuous", "opponent_only"),
                                  ("trackB_offset_stable_vs_offset_result", "offset_stable_continuous", "offset_result_color")]:
        m, base = [(a | b)[k]["metrics"] for k in (model, baseline)]
        gain = base["mae"] - m["mae"]
        checks = [gain / base["mae"] >= .05, gain >= 10,
                  saved["pairedBootstrapCi95"][gate]["ci95_high"] < 0, m["rmse"] <= base["rmse"],
                  abs(m["mean_signed_bias"]) <= 30, abs(m["interval_coverage_80"] - .8) <= .05,
                  abs(m["interval_coverage_90"] - .9) <= .05,
                  saved["crossEngineDrift"]["native_d12_to_wasm_lite_d18"][model]["passesGateMean20P95_50"]]
        result = saved["acceptanceGateScorecard"][gate]
        assert list(result["checks"].values()) == checks and result["allPass"] == all(checks)
        print(gate, sum(checks), "/ 8")
    for name in ("ridge_stable_continuous", "offset_stable_continuous"):
        model = models[name]
        for group in (cal, val):
            maxima = defaultdict(list)
            for r, err in zip(group, errors(group, model)):
                maxima[r["gameId"]].append(abs(err))
            if group is cal:
                ordered = sorted(map(max, maxima.values()))
                bounds = [ordered[160], ordered[180]]
            else:
                print(name, "joint coverage", [sum(max(v) <= q for v in maxima.values()) / 200 for q in bounds])
        print(name, "train vs validation", summary(errors(train, model)), summary(errors(val, model)))


if __name__ == "__main__":
    main()
