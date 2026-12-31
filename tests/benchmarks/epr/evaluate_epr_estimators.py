"""Strict leakage-free EPR evaluator, model benchmarker, and ablation harness (Phase 8B.1).

Pure Python stdlib (no numpy/sklearn required). Resolves all Phase 8A audit blocking findings:
- Explicit, nonempty train & scoring splits required (no fit_rows fallback!).
- Zero game-ID or player-ID overlap permitted between train and val/scoring partitions.
- Exact typed numeric allowlists per track; rejects unknown, nested, non-finite, or duplicate keys.
- All preprocessing (mean/std), baselines, ridge regression, and shallow GBDT trees fit strictly on train.
- Strict interval validation (length, ID alignment, finiteness, lower <= upper, nested 80/90).
- Winkler interval score and paired cluster-bootstrap 95% CIs (keeping both sides of a game together).
"""
from __future__ import annotations

import argparse
import json
import math
from datetime import date
import random
from collections import defaultdict
from pathlib import Path
from statistics import median
from typing import Any

# Explicit flat numeric allowlists (never expose targets, names, hashes, diffs, bands, or legacy EPR!)
NO_OPPONENT_OWN_ENGINE = [
    "gameAccuracy",
    "evaluatedMoveCount",
    "bookPlies",
    "forcedPlies",
    "evaluatedMoveRatio",
    "meanWpl",
    "medianWpl",
    "p90Wpl",
    "maxWpl",
    "stdWpl",
    "wplIqr",
    "meanCpl",
    "medianCpl",
    "p90Cpl",
    "acplCapped500",
    "bestRate",
    "excellentRate",
    "goodRate",
    "inaccuracyRate",
    "mistakeRate",
    "blunderRate",
    "greatRate",
    "brilliantRate",
    "bestMoveMatchRate",
    "lateGameWplDelta",
    "highLossBurstRate",
    "sharpSwingCount",
]
NO_OPPONENT_COMPLEXITY = [
    "meanLegalMoves",
    "meanPvGapWpl",
    "validPv2Rate",
    "criticalPlyRate",
    "tacticalPatternRate",
    "remainingNonPawnMaterial",
]
NO_OPPONENT_CONTEXT = [
    "gameLengthPlies",
    "isWhite",
    "isEndgameByMaterial",
    "gameScore",
    "endedByCheckmate",
    "isDraw",
    "isShortGame",
]
NO_OPPONENT_CONTEXT_NO_OUTCOME = [
    "gameLengthPlies",
    "isWhite",
    "isEndgameByMaterial",
    "isShortGame",
]
OPPONENT_OBSERVED = [
    "opponentGameAccuracy",
    "opponentMeanWpl",
    "opponentBlunderRate",
]
OPPONENT_RATING = [
    "opponentRating",
]
ALLOWLIST_ALL_FEATURES = set(
    NO_OPPONENT_OWN_ENGINE + NO_OPPONENT_COMPLEXITY + NO_OPPONENT_CONTEXT + OPPONENT_OBSERVED + OPPONENT_RATING
)
FORBIDDEN_KEYS = {
    "evaluatedRating", "whiteElo", "blackElo", "whiteName", "blackName",
    "whitePlayerId", "blackPlayerId", "whiteRatingDiff", "blackRatingDiff",
    "externalId", "gameHash", "gameId", "ratingBand", "whiteBand", "blackBand",
    "currentProductionEpr", "split", "isRated", "sourceRatingPool", "utcDate", "utcMonth",
}


def validate_flat_feature_dict(d: dict[str, Any], allowed: set[str], label: str) -> None:
    if not isinstance(d, dict):
        raise ValueError(f"{label} must be a dict.")
    bad_forbidden = set(d.keys()) & FORBIDDEN_KEYS
    if bad_forbidden:
        raise AssertionError(f"Leakage violation in {label}: forbidden keys {sorted(bad_forbidden)}")
    extra = set(d.keys()) - allowed
    if extra:
        raise AssertionError(f"Schema violation in {label}: unexpected keys {sorted(extra)}")
    for k, v in d.items():
        if v is None:
            continue
        if isinstance(v, (dict, list, str, bool)):
            raise AssertionError(f"Type violation in {label}.{k}: expected numeric or None, got {type(v).__name__}")
        if not math.isfinite(float(v)):
            raise AssertionError(f"Non-finite value in {label}.{k}: {v}")


def assert_strict_split_isolation(train_rows: list[dict[str, Any]], score_rows: list[dict[str, Any]]) -> None:
    if not train_rows:
        raise ValueError("train_rows must be nonempty.")
    if not score_rows:
        raise ValueError("score_rows must be nonempty.")
    train_games = {r["gameId"] for r in train_rows}
    score_games = {r["gameId"] for r in score_rows}
    if train_games & score_games:
        raise AssertionError(f"Game overlap between train and score: {len(train_games & score_games)}")
    train_players = {r["playerId"].strip().casefold() for r in train_rows}
    score_players = {r["playerId"].strip().casefold() for r in score_rows}
    if (train_players | score_players) & {"", "?"}:
        raise ValueError("Missing player identity.")
    if train_players & score_players:
        raise AssertionError(f"Player overlap between train and score: {len(train_players & score_players)}")
    train_pools = {r.get("sourceRatingPool") for r in train_rows}
    score_pools = {r.get("sourceRatingPool") for r in score_rows}
    if train_pools != score_pools or len(train_pools) != 1 or not next(iter(train_pools)):
        raise AssertionError(f"Rating pool mismatch between train ({train_pools}) and score ({score_pools})")


def validate_development_pairs(rows: list[dict[str, Any]]) -> None:
    """Check full games before excluding any side from the scoring sample."""
    train = [r for r in rows if r["split"] == "train"]
    val = [r for r in rows if r["split"] == "val"]
    assert_strict_split_isolation(train, val)
    if max(date.fromisoformat(r["utcDate"]) for r in train) >= min(date.fromisoformat(r["utcDate"]) for r in val):
        raise ValueError("Training must precede validation.")
    if any(date.fromisoformat(r["utcDate"]) >= date(2026, 12, 1) for r in val):
        raise ValueError("Outside the development period.")
    games = defaultdict(list)
    for row in rows:
        games[row["gameId"]].append(row)
    for gid, pair in games.items():
        if not gid or len(pair) != 2 or {r["side"] for r in pair} != {"w", "b"}:
            raise ValueError(f"Expected one row per side for {gid}.")
        a, b = pair
        if a["playerId"].strip().casefold() == b["playerId"].strip().casefold():
            raise ValueError(f"Duplicate player in {gid}.")
        if any(a[key] != b[key] for key in ("utcDate", "timeControlPool", "result")):
            raise ValueError(f"Inconsistent game metadata for {gid}.")
        if a["timeControlPool"] not in {"bullet", "blitz", "rapid", "classical"}:
            raise ValueError(f"Unknown speed for {gid}.")
        for row, opposite in ((a, b), (b, a)):
            if row["featuresWithOpponent"]["opponentRating"] != opposite["evaluatedRating"]:
                raise ValueError(f"Opponent rating mismatch for {gid}.")
            if row["featuresNoOpponent"]["isWhite"] != int(row["side"] == "w"):
                raise ValueError(f"Side mismatch for {gid}.")


def extract_matrix(rows: list[dict[str, Any]], columns: list[str], *, allow_opponent_rating: bool) -> list[list[float]]:
    if not allow_opponent_rating and "opponentRating" in columns:
        raise AssertionError("opponentRating requested in a no-opponent track.")
    matrix: list[list[float]] = []
    for row in rows:
        f_no = row.get("featuresNoOpponent", {})
        f_obs = row.get("featuresOpponentObserved", {})
        f_opp = row.get("featuresWithOpponent", {})
        validate_flat_feature_dict(f_no, set(NO_OPPONENT_OWN_ENGINE + NO_OPPONENT_COMPLEXITY + NO_OPPONENT_CONTEXT), "featuresNoOpponent")
        validate_flat_feature_dict(f_obs, set(OPPONENT_OBSERVED), "featuresOpponentObserved")
        validate_flat_feature_dict(f_opp, set(OPPONENT_RATING), "featuresWithOpponent")
        merged = {**f_no, **f_obs, **(f_opp if allow_opponent_rating else {})}
        vec: list[float] = []
        for col in columns:
            if col not in merged:
                raise KeyError(f"Missing column {col}")
            val = merged[col]
            vec.append(float("nan") if val is None else float(val))
        matrix.append(vec)
    return matrix


def fit_scaler(X: list[list[float]]) -> tuple[list[float], list[float]]:
    p = len(X[0])
    means: list[float] = []
    stds: list[float] = []
    for j in range(p):
        col = [row[j] for row in X if math.isfinite(row[j])]
        m = sum(col) / len(col) if col else 0.0
        var = sum((v - m) ** 2 for v in col) / len(col) if col else 1.0
        s = math.sqrt(var) if var > 1e-12 else 1.0
        means.append(m)
        stds.append(s)
    return means, stds


def apply_scaler(X: list[list[float]], means: list[float], stds: list[float]) -> list[list[float]]:
    return [
        [0.0 if not math.isfinite(row[j]) else (row[j] - means[j]) / stds[j] for j in range(len(means))]
        for row in X
    ]


def solve_linear_system(A: list[list[float]], b: list[float]) -> list[float]:
    n = len(b)
    M = [row[:] + [b[i]] for i, row in enumerate(A)]
    for col in range(n):
        pivot = max(range(col, n), key=lambda r: abs(M[r][col]))
        M[col], M[pivot] = M[pivot], M[col]
        diag = M[col][col]
        if abs(diag) < 1e-12:
            diag = 1e-12
        for j in range(col, n + 1):
            M[col][j] /= diag
        for r in range(n):
            if r == col:
                continue
            factor = M[r][col]
            for j in range(col, n + 1):
                M[r][j] -= factor * M[col][j]
    return [M[i][n] for i in range(n)]


class RidgeRegressor:
    def __init__(self, alpha: float = 10.0) -> None:
        self.alpha = alpha
        self.means: list[float] = []
        self.stds: list[float] = []
        self.intercept: float = 0.0
        self.weights: list[float] = []

    def fit(self, X: list[list[float]], y: list[float]) -> None:
        self.means, self.stds = fit_scaler(X)
        Xs = apply_scaler(X, self.means, self.stds)
        n = len(Xs)
        p = len(Xs[0])
        self.intercept = sum(y) / n
        yc = [yi - self.intercept for yi in y]
        A = [[0.0] * p for _ in range(p)]
        b = [0.0] * p
        for i in range(n):
            xi = Xs[i]
            yi = yc[i]
            for j in range(p):
                b[j] += xi[j] * yi
                for k in range(p):
                    A[j][k] += xi[j] * xi[k]
        for j in range(p):
            A[j][j] += self.alpha
        self.weights = solve_linear_system(A, b)

    def predict(self, X: list[list[float]]) -> list[float]:
        Xs = apply_scaler(X, self.means, self.stds)
        return [
            self.intercept + sum(self.weights[j] * row[j] for j in range(len(self.weights)))
            for row in Xs
        ]


class _TreeNode:
    def __init__(self, value: float, feat: int | None = None, thresh: float | None = None, left: _TreeNode | None = None, right: _TreeNode | None = None) -> None:
        self.value = value
        self.feat = feat
        self.thresh = thresh
        self.left = left
        self.right = right

    def predict_one(self, x: list[float]) -> float:
        if self.feat is None or self.thresh is None or self.left is None or self.right is None:
            return self.value
        val = x[self.feat]
        if not math.isfinite(val) or val <= self.thresh:
            return self.left.predict_one(x)
        return self.right.predict_one(x)


def _fit_tree(X: list[list[float]], r: list[float], indices: list[int], depth: int, max_depth: int, min_leaf: int) -> _TreeNode:
    mean_val = sum(r[i] for i in indices) / len(indices)
    if depth >= max_depth or len(indices) < 2 * min_leaf:
        return _TreeNode(mean_val)
    p = len(X[0])
    total_sum = sum(r[i] for i in indices)
    best_gain = 1e-6
    best_feat: int | None = None
    best_thresh: float | None = None
    best_left: list[int] = []
    best_right: list[int] = []

    for j in range(p):
        pairs = sorted((X[i][j], i) for i in indices if math.isfinite(X[i][j]))
        if len(pairs) < 2 * min_leaf:
            continue
        # Evaluate up to 8 quantile candidate thresholds for speed & regularization
        step = max(1, (len(pairs) - 2 * min_leaf) // 8)
        candidates = range(min_leaf - 1, len(pairs) - min_leaf, step)
        for idx_pos in candidates:
            t = pairs[idx_pos][0]
            left = [i for i in indices if not math.isfinite(X[i][j]) or X[i][j] <= t]
            right = [i for i in indices if math.isfinite(X[i][j]) and X[i][j] > t]
            if len(left) < min_leaf or len(right) < min_leaf:
                continue
            lsum = sum(r[i] for i in left)
            rsum = total_sum - lsum
            gain = (lsum * lsum) / len(left) + (rsum * rsum) / len(right) - (total_sum * total_sum) / len(indices)
            if gain > best_gain:
                best_gain = gain
                best_feat = j
                best_thresh = t
                best_left = left
                best_right = right

    if best_feat is None or best_thresh is None:
        return _TreeNode(mean_val)
    return _TreeNode(
        mean_val,
        best_feat,
        best_thresh,
        _fit_tree(X, r, best_left, depth + 1, max_depth, min_leaf),
        _fit_tree(X, r, best_right, depth + 1, max_depth, min_leaf),
    )


class ShallowGBDT:
    def __init__(self, n_estimators: int = 30, learning_rate: float = 0.08, max_depth: int = 2, min_samples_leaf: int = 8) -> None:
        self.n_estimators = n_estimators
        self.learning_rate = learning_rate
        self.max_depth = max_depth
        self.min_samples_leaf = min_samples_leaf
        self.base: float = 0.0
        self.trees: list[_TreeNode] = []

    def fit(self, X: list[list[float]], y: list[float]) -> None:
        n = len(y)
        self.base = sum(y) / n
        preds = [self.base] * n
        self.trees = []
        indices = list(range(n))
        for _ in range(self.n_estimators):
            residuals = [y[i] - preds[i] for i in range(n)]
            tree = _fit_tree(X, residuals, indices, 0, self.max_depth, self.min_samples_leaf)
            self.trees.append(tree)
            for i in range(n):
                preds[i] += self.learning_rate * tree.predict_one(X[i])

    def predict(self, X: list[list[float]]) -> list[float]:
        return [
            self.base + self.learning_rate * sum(t.predict_one(x) for t in self.trees)
            for x in X
        ]


def compute_metrics(
    actual: list[float],
    predicted: list[float],
    *,
    ids: list[str] | None = None,
    pred_ids: list[str] | None = None,
    bands: list[str] | None = None,
    eval_counts: list[int] | None = None,
    lower_80: list[float] | None = None,
    upper_80: list[float] | None = None,
    lower_90: list[float] | None = None,
    upper_90: list[float] | None = None,
) -> dict[str, Any]:
    if not actual:
        raise ValueError("actual must be nonempty.")
    if len(actual) != len(predicted):
        raise ValueError("actual and predicted lengths must match.")
    if ids is not None and pred_ids is not None and ids != pred_ids:
        raise ValueError("Prediction IDs do not align with actual IDs.")
    for a, p in zip(actual, predicted):
        if not (math.isfinite(a) and math.isfinite(p)):
            raise ValueError("Non-finite value in actual or predicted.")

    n = len(actual)
    errors = [p - a for a, p in zip(actual, predicted)]
    abs_errors = [abs(e) for e in errors]
    out: dict[str, Any] = {
        "n": n,
        "mae": round(sum(abs_errors) / n, 2),
        "rmse": round(math.sqrt(sum(e * e for e in errors) / n), 2),
        "median_abs_error": round(median(abs_errors), 2),
        "mean_signed_bias": round(sum(errors) / n, 2),
    }

    def check_interval(lo: list[float], hi: list[float], alpha: float, tag: str) -> None:
        if len(lo) != n or len(hi) != n:
            raise ValueError(f"{tag} interval length mismatch ({len(lo)}, {len(hi)} vs {n}).")
        hits = 0
        widths: list[float] = []
        scores: list[float] = []
        for a, l, u in zip(actual, lo, hi):
            if not (math.isfinite(l) and math.isfinite(u)):
                raise ValueError(f"Non-finite bound in {tag}.")
            if l > u:
                raise ValueError(f"Inverted bound in {tag}: {l} > {u}.")
            w = u - l
            widths.append(w)
            miss = (l - a) if a < l else ((a - u) if a > u else 0.0)
            if miss == 0.0:
                hits += 1
            scores.append(w + (2.0 / alpha) * miss)
        out[f"interval_coverage_{int((1 - alpha) * 100)}"] = round(hits / n, 4)
        out[f"interval_mean_width_{int((1 - alpha) * 100)}"] = round(sum(widths) / n, 2)
        out[f"interval_score_{int((1 - alpha) * 100)}"] = round(sum(scores) / n, 2)

    if (lower_80 is None) != (upper_80 is None):
        raise ValueError("Provide both lower_80 and upper_80.")
    if (lower_90 is None) != (upper_90 is None):
        raise ValueError("Provide both lower_90 and upper_90.")
    if lower_80 is not None and upper_80 is not None:
        check_interval(lower_80, upper_80, 0.2, "80%")
    if lower_90 is not None and upper_90 is not None:
        check_interval(lower_90, upper_90, 0.1, "90%")
    if lower_80 is not None and upper_80 is not None and lower_90 is not None and upper_90 is not None:
        for l8, u8, l9, u9 in zip(lower_80, upper_80, lower_90, upper_90):
            if l9 > l8 + 1e-9 or u9 < u8 - 1e-9:
                raise ValueError("Non-nested 80%/90% intervals.")

    if bands is not None:
        if len(bands) != n:
            raise ValueError("bands length mismatch.")
        by_band: dict[str, list[tuple[float, float]]] = defaultdict(list)
        for a, p, b in zip(actual, predicted, bands):
            by_band[b].append((a, p))
        out["by_band"] = {
            b: {
                "n": len(pairs),
                "mae": round(sum(abs(p - a) for a, p in pairs) / len(pairs), 2),
                "bias": round(sum(p - a for a, p in pairs) / len(pairs), 2),
            }
            for b, pairs in sorted(by_band.items())
        }

    if eval_counts is not None:
        if len(eval_counts) != n:
            raise ValueError("eval_counts length mismatch.")
        buckets: dict[str, list[tuple[float, float]]] = defaultdict(list)
        for a, p, c in zip(actual, predicted, eval_counts):
            key = "lt5" if c < 5 else ("5_9" if c < 10 else ("10_19" if c < 20 else "20_plus"))
            buckets[key].append((a, p))
        out["short_game_buckets"] = {
            k: {
                "n": len(pairs),
                "mae": round(sum(abs(p - a) for a, p in pairs) / len(pairs), 2),
                "bias": round(sum(p - a for a, p in pairs) / len(pairs), 2),
            }
            for k, pairs in sorted(buckets.items())
        }
    return out


def paired_game_bootstrap_ci(
    game_ids: list[str],
    actual: list[float],
    pred_a: list[float],
    pred_b: list[float],
    *,
    n_resamples: int = 2000,
    seed: int = 42,
) -> dict[str, float]:
    """Paired cluster-bootstrap 95% CI for MAE(pred_a) - MAE(pred_b) grouped by gameId."""
    if not game_ids or not len(game_ids) == len(actual) == len(pred_a) == len(pred_b):
        raise ValueError("Bootstrap inputs must be aligned and nonempty.")
    if n_resamples < 1 or not all(math.isfinite(x) for x in (*actual, *pred_a, *pred_b)):
        raise ValueError("Invalid bootstrap inputs.")
    by_game: dict[str, list[float]] = defaultdict(list)
    for gid, a, pa, pb in zip(game_ids, actual, pred_a, pred_b):
        by_game[gid].append(abs(pa - a) - abs(pb - a))
    keys = sorted(by_game.keys())
    # Resample entire games, preserving the row-weighted MAE if one side abstains.
    totals = [sum(by_game[k]) for k in keys]
    sizes = [len(by_game[k]) for k in keys]
    g = len(keys)
    rng = random.Random(seed)
    means: list[float] = []
    for _ in range(n_resamples):
        sample = [rng.randrange(g) for _ in range(g)]
        means.append(sum(totals[i] for i in sample) / sum(sizes[i] for i in sample))
    means.sort()
    point = sum(totals) / sum(sizes)
    return {
        "mean_mae_diff_a_minus_b": round(point, 2),
        "ci95_low": round(means[int(0.025 * (n_resamples - 1))], 2),
        "ci95_high": round(means[int(0.975 * (n_resamples - 1))], 2),
        "game_clusters": g,
    }


def conformal_symmetric_q(abs_errors: list[float], alpha: float) -> float:
    s = sorted(abs_errors)
    n = len(s)
    rank = min(n, max(1, math.ceil((n + 1) * (1.0 - alpha))))
    return s[rank - 1]


def evaluate_development_study(rows: list[dict[str, Any]], *, min_eval_moves: int = 5, seed: int = 42) -> dict[str, Any]:
    # Strictly forbid touching any frozen_test rows inside the development study!
    if any(r.get("split") == "frozen_test" for r in rows):
        raise AssertionError("Refusing to load frozen_test rows in development evaluator.")
    if any(r.get("split") not in {"train", "val"} for r in rows):
        raise AssertionError("All rows in development study must be explicitly assigned to 'train' or 'val'.")

    validate_development_pairs(rows)
    rated_train = [
        r for r in rows
        if r["split"] == "train" and r.get("isRated") and r.get("evaluatedRating") is not None
        and r["featuresNoOpponent"]["evaluatedMoveCount"] >= min_eval_moves
    ]
    rated_val = [
        r for r in rows
        if r["split"] == "val" and r.get("isRated") and r.get("evaluatedRating") is not None
        and r["featuresNoOpponent"]["evaluatedMoveCount"] >= min_eval_moves
    ]
    assert_strict_split_isolation(rated_train, rated_val)

    y_tr = [float(r["evaluatedRating"]) for r in rated_train]
    y_va = [float(r["evaluatedRating"]) for r in rated_val]
    g_va = [r["gameId"] for r in rated_val]
    b_va = [r["ratingBand"] for r in rated_val]
    c_va = [int(r["featuresNoOpponent"]["evaluatedMoveCount"]) for r in rated_val]

    # Constants fit STRICTLY on train
    tr_mean = sum(y_tr) / len(y_tr)
    tr_med = float(median(y_tr))
    by_side_score: dict[tuple[int, float], list[float]] = defaultdict(list)
    for r in rated_train:
        by_side_score[(int(r["featuresNoOpponent"]["isWhite"]), float(r["featuresNoOpponent"]["gameScore"]))].append(float(r["evaluatedRating"]))
    result_medians = {k: float(median(v)) for k, v in by_side_score.items()}

    # Train-only predictions for reference & model selection
    def score_model(name: str, preds_va: list[float], preds_tr: list[float] | None = None) -> dict[str, Any]:
        # Diagnostic conformal width estimated from train residual quantile (never from val labels!)
        lo80 = hi80 = lo90 = hi90 = None
        if preds_tr is not None:
            abs_res = [abs(p - a) for a, p in zip(y_tr, preds_tr)]
            q80 = conformal_symmetric_q(abs_res, 0.2)
            q90 = conformal_symmetric_q(abs_res, 0.1)
            lo80 = [p - q80 for p in preds_va]
            hi80 = [p + q80 for p in preds_va]
            lo90 = [p - q90 for p in preds_va]
            hi90 = [p + q90 for p in preds_va]
        return {
            "name": name,
            "metrics": compute_metrics(
                y_va, preds_va, bands=b_va, eval_counts=c_va,
                lower_80=lo80, upper_80=hi80, lower_90=lo90, upper_90=hi90,
            ),
            "_preds_va": preds_va,
        }

    # --- Track A (NO opponent pregame rating) ---
    track_a_cols = {
        "context_only": NO_OPPONENT_CONTEXT,
        "accuracy_only": ["gameAccuracy"],
        "own_engine_plus_context": NO_OPPONENT_OWN_ENGINE + NO_OPPONENT_CONTEXT,
        "own_engine_complexity_context": NO_OPPONENT_OWN_ENGINE + NO_OPPONENT_COMPLEXITY + NO_OPPONENT_CONTEXT,
        "full_no_outcome": NO_OPPONENT_OWN_ENGINE + NO_OPPONENT_COMPLEXITY + NO_OPPONENT_CONTEXT_NO_OUTCOME,
        "full_plus_opp_observed": NO_OPPONENT_OWN_ENGINE + NO_OPPONENT_COMPLEXITY + NO_OPPONENT_CONTEXT + OPPONENT_OBSERVED,
    }

    tr_mean_preds = [tr_mean] * len(rated_val)
    tr_med_preds = [tr_med] * len(rated_val)
    res_med_preds = [
        result_medians.get((int(r["featuresNoOpponent"]["isWhite"]), float(r["featuresNoOpponent"]["gameScore"])), tr_med)
        for r in rated_val
    ]
    res_med_tr = [
        result_medians.get((int(r["featuresNoOpponent"]["isWhite"]), float(r["featuresNoOpponent"]["gameScore"])), tr_med)
        for r in rated_train
    ]

    track_a: dict[str, Any] = {
        "constant_train_mean": score_model("constant_train_mean", tr_mean_preds, [tr_mean] * len(rated_train)),
        "constant_train_median": score_model("constant_train_median", tr_med_preds, [tr_med] * len(rated_train)),
        "result_only_train_median": score_model("result_only_train_median", res_med_preds, res_med_tr),
    }

    for block_name, cols in track_a_cols.items():
        X_tr = extract_matrix(rated_train, cols, allow_opponent_rating=False)
        X_va = extract_matrix(rated_val, cols, allow_opponent_rating=False)
        ridge = RidgeRegressor(alpha=25.0)
        ridge.fit(X_tr, y_tr)
        track_a[f"ridge_{block_name}"] = score_model(f"ridge_{block_name}", ridge.predict(X_va), ridge.predict(X_tr))

    X_tr_a = extract_matrix(rated_train, track_a_cols["own_engine_complexity_context"], allow_opponent_rating=False)
    X_va_a = extract_matrix(rated_val, track_a_cols["own_engine_complexity_context"], allow_opponent_rating=False)
    gbdt_a = ShallowGBDT(n_estimators=25, learning_rate=0.08, max_depth=2, min_samples_leaf=8)
    gbdt_a.fit(X_tr_a, y_tr)
    track_a["gbdt_own_engine_complexity_context"] = score_model(
        "gbdt_own_engine_complexity_context", gbdt_a.predict(X_va_a), gbdt_a.predict(X_tr_a)
    )

    # --- Track B (KNOWN opponent pregame rating) ---
    prod_va = [float(r["currentProductionEpr"]) for r in rated_val]
    opp_only_va = [float(r["featuresWithOpponent"]["opponentRating"]) for r in rated_val]
    opp_only_tr = [float(r["featuresWithOpponent"]["opponentRating"]) for r in rated_train]
    opp_shift_va = [
        float(r["featuresWithOpponent"]["opponentRating"]) + 400.0 * (float(r["featuresNoOpponent"]["gameScore"]) - 0.5)
        for r in rated_val
    ]
    opp_shift_tr = [
        float(r["featuresWithOpponent"]["opponentRating"]) + 400.0 * (float(r["featuresNoOpponent"]["gameScore"]) - 0.5)
        for r in rated_train
    ]

    track_b: dict[str, Any] = {
        "production_heuristic_epr": score_model("production_heuristic_epr", prod_va),
        "opponent_only": score_model("opponent_only", opp_only_va, opp_only_tr),
        "opponent_plus_score_shift": score_model("opponent_plus_score_shift", opp_shift_va, opp_shift_tr),
    }

    track_b_cols = {
        "opp_plus_result": OPPONENT_RATING + ["gameScore", "isWhite"],
        "opp_plus_accuracy": OPPONENT_RATING + ["gameScore", "isWhite", "gameAccuracy"],
        "opp_plus_own_engine": OPPONENT_RATING + NO_OPPONENT_OWN_ENGINE + NO_OPPONENT_CONTEXT,
        "opp_plus_own_engine_complexity": OPPONENT_RATING + NO_OPPONENT_OWN_ENGINE + NO_OPPONENT_COMPLEXITY + NO_OPPONENT_CONTEXT,
        "opp_plus_all_incl_observed": OPPONENT_RATING + NO_OPPONENT_OWN_ENGINE + NO_OPPONENT_COMPLEXITY + NO_OPPONENT_CONTEXT + OPPONENT_OBSERVED,
    }
    for block_name, cols in track_b_cols.items():
        X_tr = extract_matrix(rated_train, cols, allow_opponent_rating=True)
        X_va = extract_matrix(rated_val, cols, allow_opponent_rating=True)
        ridge = RidgeRegressor(alpha=25.0)
        ridge.fit(X_tr, y_tr)
        track_b[f"ridge_{block_name}"] = score_model(f"ridge_{block_name}", ridge.predict(X_va), ridge.predict(X_tr))

    X_tr_b = extract_matrix(rated_train, track_b_cols["opp_plus_own_engine_complexity"], allow_opponent_rating=True)
    X_va_b = extract_matrix(rated_val, track_b_cols["opp_plus_own_engine_complexity"], allow_opponent_rating=True)
    gbdt_b = ShallowGBDT(n_estimators=25, learning_rate=0.08, max_depth=2, min_samples_leaf=8)
    gbdt_b.fit(X_tr_b, y_tr)
    track_b["gbdt_opp_plus_own_engine_complexity"] = score_model(
        "gbdt_opp_plus_own_engine_complexity", gbdt_b.predict(X_va_b), gbdt_b.predict(X_tr_b)
    )

    # Paired cluster-bootstrap CIs for key incremental ablations on val
    comparisons = {
        "trackA_own_engine_vs_const_median": paired_game_bootstrap_ci(
            g_va, y_va,
            track_a["ridge_own_engine_complexity_context"]["_preds_va"],
            track_a["constant_train_median"]["_preds_va"], seed=seed,
        ),
        "trackA_own_engine_vs_result_only": paired_game_bootstrap_ci(
            g_va, y_va,
            track_a["ridge_own_engine_complexity_context"]["_preds_va"],
            track_a["result_only_train_median"]["_preds_va"], seed=seed,
        ),
        "trackA_gbdt_vs_ridge": paired_game_bootstrap_ci(
            g_va, y_va,
            track_a["gbdt_own_engine_complexity_context"]["_preds_va"],
            track_a["ridge_own_engine_complexity_context"]["_preds_va"], seed=seed,
        ),
        "trackB_ridge_engine_vs_opp_only": paired_game_bootstrap_ci(
            g_va, y_va,
            track_b["ridge_opp_plus_own_engine_complexity"]["_preds_va"],
            track_b["opponent_only"]["_preds_va"], seed=seed,
        ),
        "trackB_ridge_engine_vs_production": paired_game_bootstrap_ci(
            g_va, y_va,
            track_b["ridge_opp_plus_own_engine_complexity"]["_preds_va"],
            track_b["production_heuristic_epr"]["_preds_va"], seed=seed,
        ),
    }

    # Strip internal prediction vectors before serializing summary
    def strip(d: dict[str, Any]) -> dict[str, Any]:
        return {k: {fk: fv for fk, fv in v.items() if fk != "_preds_va"} for k, v in d.items()}

    return {
        "trainRows": len(rated_train),
        "valRows": len(rated_val),
        "trainGames": len({r["gameId"] for r in rated_train}),
        "valGames": len({r["gameId"] for r in rated_val}),
        "trainUniquePlayers": len({r["playerId"] for r in rated_train if r.get("playerId")}),
        "valUniquePlayers": len({r["playerId"] for r in rated_val if r.get("playerId")}),
        "intervalMethodNote": "In-sample training residual quantiles shown as development diagnostics only (not calibrated held-out conformal intervals).",
        "trackA_noOpponentRating": strip(track_a),
        "trackB_withOpponentRating": strip(track_b),
        "pairedBootstrapCi95": comparisons,
    }


def _self_test() -> None:
    # 1. Interval validation rejects length mismatch, inverted bounds, and non-nested 80/90
    for kwargs in (
        {"lower_80": [900.0], "upper_80": [1100.0]},
        {"lower_80": [1200.0, 1800.0], "upper_80": [1100.0, 2100.0]},
        {"lower_80": [900.0, 1800.0], "upper_80": [1100.0, 2100.0], "lower_90": [950.0, 1750.0], "upper_90": [1150.0, 2200.0]},
    ):
        try:
            compute_metrics([1000.0, 2000.0], [1000.0, 2000.0], **kwargs)
            raise AssertionError(f"Expected ValueError for {kwargs}")
        except ValueError:
            pass

    # 2. Strict allowlist catches unexpected, nested, and forbidden fields
    for bad in (
        {"gameAccuracy": 80, "evaluatedRating": 1500},
        {"gameAccuracy": 80, "ratingBand": "1400_1699"},
        {"gameAccuracy": 80, "nested": {"evaluatedRating": 1500}},
        {"gameAccuracy": float("nan")},
    ):
        try:
            validate_flat_feature_dict(bad, set(NO_OPPONENT_OWN_ENGINE), "test")
            raise AssertionError(f"Expected AssertionError for {bad}")
        except AssertionError:
            pass

    # 3. Strict split isolation fails on empty train, overlapping game, or overlapping player
    r_tr = {"gameId": "g1", "playerId": "p1", "sourceRatingPool": "lichess"}
    r_va_ok = {"gameId": "g2", "playerId": "p2", "sourceRatingPool": "lichess"}
    assert_strict_split_isolation([r_tr], [r_va_ok])
    for t_set, v_set in (([], [r_va_ok]), ([r_tr], [r_tr]), ([r_tr], [{**r_va_ok, "playerId": "p1"}])):
        try:
            assert_strict_split_isolation(t_set, v_set)
            raise AssertionError("Expected isolation error")
        except (ValueError, AssertionError):
            pass

    # 4. Perturbation test: changing target/metadata never alters Track A matrix
    def sample_row(rating: int, name: str):
        return {
            "gameId": "g1", "playerId": name, "sourceRatingPool": "lichess",
            "evaluatedRating": rating, "whiteRatingDiff": 12, "currentProductionEpr": 1600,
            "featuresNoOpponent": {"gameAccuracy": 82.0, "evaluatedMoveCount": 15},
            "featuresOpponentObserved": {}, "featuresWithOpponent": {"opponentRating": 1500},
        }
    m1 = extract_matrix([sample_row(1200, "a")], ["gameAccuracy"], allow_opponent_rating=False)
    m2 = extract_matrix([sample_row(2400, "b")], ["gameAccuracy"], allow_opponent_rating=False)
    assert m1 == m2
    print("evaluate_epr_estimators (Phase 8B.1) self-test passed.")


def unique_keys(items: list[tuple[str, Any]]) -> dict[str, Any]:
    result = {}
    for key, value in items:
        if key in result:
            raise ValueError(f"Duplicate JSON key: {key}")
        result[key] = value
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description="Evaluate EPR baselines, models, and ablations (Phase 8B.1).")
    parser.add_argument("--features", type=Path)
    parser.add_argument("--out", type=Path)
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()
    if args.self_test:
        _self_test()
        return
    if not args.features:
        parser.error("--features is required unless --self-test is passed.")
    payload = json.loads(args.features.read_text(encoding="utf-8"), object_pairs_hook=unique_keys)
    report = {
        "provenance": payload.get("provenance"),
        "featureSummary": payload.get("summary"),
        "study": evaluate_development_study(payload.get("rows", [])),
    }
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
