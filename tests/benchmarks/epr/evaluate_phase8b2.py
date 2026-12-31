"""Phase 8B.2 strict 3-way (train/cal/val) EPR evaluator, ablation harness, conformal calibrator,
cross-engine drift analyzer, OOD abstention evaluator, and acceptance gate scorer.

Pure Python stdlib. Reuses core primitives and allowlists from `evaluate_epr_estimators.py`.
- Zero `cal` or `val` leakage into model weights, scalers, or hyperparameter tuning.
- Hyperparameters (`alpha`) selected strictly via train-only player/game-disjoint 5-fold CV.
- Conformal 80% / 90% intervals calibrated strictly on disjoint `cal` partition.
- Never touches `frozen_test` (`2026-12-01` onward).
"""
from __future__ import annotations

import argparse
import json
import math
import random
import sys
from collections import defaultdict
from datetime import date
from pathlib import Path
from statistics import median
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
import evaluate_epr_estimators as ev  # noqa: E402

CONFIG_PATH = Path(__file__).resolve().parent / "phase8b2_config.json"


def load_json_strict(path: Path) -> Any:
    def reject_dups(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
        out: dict[str, Any] = {}
        for k, v in pairs:
            if k in out:
                raise ValueError(f"Duplicate JSON key '{k}' in {path}")
            out[k] = v
        return out
    return json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=reject_dups)


def validate_three_way_pairs(rows: list[dict[str, Any]]) -> dict[str, Any]:
    """Validate complete two-side game integrity, zero player overlap, and chronological order."""
    if not rows:
        raise ValueError("Empty rows.")
    allowed_splits = {"train", "cal", "val"}
    by_game: dict[str, dict[str, dict[str, Any]]] = defaultdict(dict)
    for r in rows:
        sp = r.get("split")
        if sp == "frozen_test":
            raise AssertionError("SEALED VIOLATION: frozen_test row present in Phase 8B.2 evaluator!")
        if sp not in allowed_splits:
            raise AssertionError(f"Unexpected split '{sp}' for {r.get('gameId')}")
        gid = r["gameId"]
        side = r["side"]
        if side not in {"w", "b"} or side in by_game[gid]:
            raise AssertionError(f"Invalid/duplicate side {side} for game {gid}")
        by_game[gid][side] = r

    split_players: dict[str, set[str]] = defaultdict(set)
    split_dates: dict[str, list[str]] = defaultdict(list)
    split_games: dict[str, set[str]] = defaultdict(set)
    pools: set[str] = set()
    for gid, sides in by_game.items():
        if set(sides.keys()) != {"w", "b"}:
            raise AssertionError(f"Incomplete game {gid}: has sides {set(sides.keys())}")
        w, b = sides["w"], sides["b"]
        if w["split"] != b["split"]:
            raise AssertionError(f"Game {gid} split mismatch")
        if w["sourceRatingPool"] != b["sourceRatingPool"]:
            raise AssertionError(f"Game {gid} sourceRatingPool mismatch")
        if w["timeControlPool"] != b["timeControlPool"] or w["utcDate"] != b["utcDate"] or w["result"] != b["result"]:
            raise AssertionError(f"Game {gid} metadata mismatch")
        if w["opponentRating"] != b["evaluatedRating"] or b["opponentRating"] != w["evaluatedRating"]:
            raise AssertionError(f"Game {gid} reciprocal rating mismatch")
        for row in (w, b):
            if row["featuresWithOpponent"]["opponentRating"] != row["opponentRating"]:
                raise AssertionError(f"Game {gid} opponent feature mismatch")
            if row["featuresNoOpponent"]["isWhite"] != int(row["side"] == "w"):
                raise AssertionError(f"Game {gid} color feature mismatch")
        if w["timeControlPool"] not in {"bullet", "blitz", "rapid", "classical"}:
            raise AssertionError(f"Unknown time control for {gid}")
        day = date.fromisoformat(w["utcDate"])
        if day.isoformat() != w["utcDate"] or day >= date(2026, 12, 1):
            raise AssertionError(f"Invalid development date for {gid}")
        wp = str(w["playerId"]).strip().lower()
        bp = str(b["playerId"]).strip().lower()
        if not gid or wp in {"", "?", "none"} or bp in {"", "?", "none"} or wp == bp:
            raise AssertionError(f"Invalid player IDs in game {gid}: {wp}, {bp}")
        sp = w["split"]
        split_players[sp].update((wp, bp))
        split_games[sp].add(gid)
        split_dates[sp].append(str(w["utcDate"]))
        pools.add(w["sourceRatingPool"])

    if len(pools) != 1:
        raise AssertionError(f"Multiple source rating pools mixed: {pools}")
    for sp in ("train", "cal", "val"):
        if not split_games[sp]:
            raise ValueError(f"Split '{sp}' is empty.")
    for a, b in (("train", "cal"), ("train", "val"), ("cal", "val")):
        overlap = split_players[a] & split_players[b]
        if overlap:
            raise AssertionError(f"Player overlap between {a} and {b}: {len(overlap)}")
        g_overlap = split_games[a] & split_games[b]
        if g_overlap:
            raise AssertionError(f"Game overlap between {a} and {b}: {len(g_overlap)}")

    if max(split_dates["train"]) >= min(split_dates["cal"]):
        raise AssertionError(f"train ({max(split_dates['train'])}) must strictly precede cal ({min(split_dates['cal'])})")
    if max(split_dates["cal"]) >= min(split_dates["val"]):
        raise AssertionError(f"cal ({max(split_dates['cal'])}) must strictly precede val ({min(split_dates['val'])})")

    return {
        "games": {sp: len(split_games[sp]) for sp in ("train", "cal", "val")},
        "uniquePlayers": {sp: len(split_players[sp]) for sp in ("train", "cal", "val")},
        "dateRanges": {sp: [min(split_dates[sp]), max(split_dates[sp])] for sp in ("train", "cal", "val")},
    }


def make_group_kfold_indices(rows: list[dict[str, Any]], k: int = 5, seed: int = 42) -> list[list[int]]:
    """Connected-component player-group K-fold on `train` only (no player spans folds)."""
    adj: dict[str, set[str]] = defaultdict(set)
    game_to_idxs: dict[str, list[int]] = defaultdict(list)
    for i, r in enumerate(rows):
        gid = r["gameId"]
        game_to_idxs[gid].append(i)
    for gid, idxs in game_to_idxs.items():
        if len(idxs) == 2:
            p1 = str(rows[idxs[0]]["playerId"]).strip().lower()
            p2 = str(rows[idxs[1]]["playerId"]).strip().lower()
            adj[p1].add(p2)
            adj[p2].add(p1)
    visited: set[str] = set()
    comp_id: dict[str, int] = {}
    cid = 0
    for p in sorted(adj.keys()):
        if p in visited:
            continue
        stack = [p]
        while stack:
            cur = stack.pop()
            if cur in visited:
                continue
            visited.add(cur)
            comp_id[cur] = cid
            stack.extend(adj[cur] - visited)
        cid += 1
    groups: dict[int, list[int]] = defaultdict(list)
    for i, r in enumerate(rows):
        p = str(r["playerId"]).strip().lower()
        groups[comp_id.get(p, cid + i)].append(i)
    group_keys = sorted(groups.keys())
    rng = random.Random(seed)
    rng.shuffle(group_keys)
    folds: list[list[int]] = [[] for _ in range(k)]
    # Greedy load-balance by fold size
    for gk in sorted(group_keys, key=lambda g: -len(groups[g])):
        target_f = min(range(k), key=lambda f: len(folds[f]))
        folds[target_f].extend(groups[gk])
    return folds


def fit_ridge_cv(
    rows: list[dict[str, Any]],
    cols: list[str],
    y: list[float],
    alphas: list[float],
    *,
    allow_opponent_rating: bool,
    folds: list[list[int]],
) -> tuple[ev.RidgeRegressor, float, dict[float, float]]:
    X = ev.extract_matrix(rows, cols, allow_opponent_rating=allow_opponent_rating)
    cv_mae: dict[float, float] = {}
    for alpha in alphas:
        errs: list[float] = []
        for f_idx, val_idxs in enumerate(folds):
            val_set = set(val_idxs)
            tr_X = [X[i] for i in range(len(X)) if i not in val_set]
            tr_y = [y[i] for i in range(len(y)) if i not in val_set]
            va_X = [X[i] for i in val_idxs]
            va_y = [y[i] for i in val_idxs]
            if not tr_X or not va_X:
                continue
            m = ev.RidgeRegressor(alpha=alpha)
            m.fit(tr_X, tr_y)
            preds = m.predict(va_X)
            errs.extend(abs(p - a) for p, a in zip(preds, va_y))
        cv_mae[alpha] = sum(errs) / max(1, len(errs))
    best_alpha = min(alphas, key=lambda a: cv_mae[a])
    final_model = ev.RidgeRegressor(alpha=best_alpha)
    final_model.fit(X, y)
    return final_model, best_alpha, {a: round(v, 2) for a, v in cv_mae.items()}


class PiecewiseLinearSpline:
    """Compact piecewise-linear hinge basis on a single feature (knots fit on train quantiles)."""

    def __init__(self, n_knots: int = 5, alpha: float = 10.0) -> None:
        self.n_knots = n_knots
        self.alpha = alpha
        self.knots: list[float] = []
        self.ridge = ev.RidgeRegressor(alpha=alpha)

    def _basis(self, xs: list[float]) -> list[list[float]]:
        out = []
        for x in xs:
            row = [x] + [max(0.0, x - k) for k in self.knots]
            out.append(row)
        return out

    def fit(self, X: list[list[float]], y: list[float]) -> None:
        xs = sorted(r[0] for r in X if math.isfinite(r[0]))
        n = len(xs)
        self.knots = [xs[int(p * (n - 1))] for p in [i / (self.n_knots + 1) for i in range(1, self.n_knots + 1)]]
        self.ridge.fit(self._basis([r[0] for r in X]), y)

    def predict(self, X: list[list[float]]) -> list[float]:
        return self.ridge.predict(self._basis([r[0] for r in X]))


class CompactMLP:
    """Deterministic single-hidden-layer tanh MLP (pure Python stdlib, small L2-regularized net)."""

    def __init__(self, hidden: int = 8, lr: float = 0.015, weight_decay: float = 0.02, epochs: int = 120, seed: int = 42) -> None:
        self.hidden = hidden
        self.lr = lr
        self.weight_decay = weight_decay
        self.epochs = epochs
        self.seed = seed
        self.means: list[float] = []
        self.stds: list[float] = []
        self.y_mean = 0.0
        self.y_std = 1.0
        self.W1: list[list[float]] = []
        self.b1: list[float] = []
        self.W2: list[float] = []
        self.b2 = 0.0

    def fit(self, X: list[list[float]], y: list[float]) -> None:
        self.means, self.stds = ev.fit_scaler(X)
        Xs = ev.apply_scaler(X, self.means, self.stds)
        n = len(Xs)
        p = len(Xs[0])
        self.y_mean = sum(y) / n
        yv = sum((v - self.y_mean) ** 2 for v in y) / n
        self.y_std = math.sqrt(yv) if yv > 1e-12 else 1.0
        ys = [(v - self.y_mean) / self.y_std for v in y]

        rng = random.Random(self.seed)
        scale = math.sqrt(1.0 / max(1, p))
        self.W1 = [[rng.gauss(0.0, scale) for _ in range(p)] for _ in range(self.hidden)]
        self.b1 = [0.0] * self.hidden
        self.W2 = [rng.gauss(0.0, math.sqrt(1.0 / self.hidden)) for _ in range(self.hidden)]
        self.b2 = 0.0

        idxs = list(range(n))
        for ep in range(self.epochs):
            rng.shuffle(idxs)
            cur_lr = self.lr / (1.0 + 0.015 * ep)
            for i in idxs:
                x = Xs[i]
                h = [math.tanh(sum(self.W1[j][k] * x[k] for k in range(p)) + self.b1[j]) for j in range(self.hidden)]
                yhat = sum(self.W2[j] * h[j] for j in range(self.hidden)) + self.b2
                err = yhat - ys[i]
                # Clip gradient to keep pure-Python SGD rock steady
                g = max(-3.0, min(3.0, err))
                for j in range(self.hidden):
                    dh = g * self.W2[j] * (1.0 - h[j] * h[j])
                    self.W2[j] -= cur_lr * (g * h[j] + self.weight_decay * self.W2[j])
                    self.b1[j] -= cur_lr * dh
                    wj = self.W1[j]
                    for k in range(p):
                        wj[k] -= cur_lr * (dh * x[k] + self.weight_decay * wj[k])
                self.b2 -= cur_lr * g

    def predict(self, X: list[list[float]]) -> list[float]:
        Xs = ev.apply_scaler(X, self.means, self.stds)
        p = len(Xs[0])
        out = []
        for x in Xs:
            h = [math.tanh(sum(self.W1[j][k] * x[k] for k in range(p)) + self.b1[j]) for j in range(self.hidden)]
            yhat = sum(self.W2[j] * h[j] for j in range(self.hidden)) + self.b2
            out.append(self.y_mean + self.y_std * yhat)
        return out


def conformal_q(abs_errs: list[float], alpha: float) -> float:
    s = sorted(abs_errs)
    n = len(s)
    rank = min(n, max(1, math.ceil((n + 1) * (1.0 - alpha))))
    return s[rank - 1]


def percentile(values: list[float], p: float) -> float:
    if not values:
        return 0.0
    s = sorted(values)
    idx = min(len(s) - 1, max(0, int(round(p * (len(s) - 1)))))
    return s[idx]


def compute_drift(preds_a: list[float], preds_b: list[float], val_mask: list[bool]) -> dict[str, float]:
    diffs = [b - a for a, b in zip(preds_a, preds_b)]
    abs_d = [abs(d) for d in diffs]
    val_abs = [abs(d) for d, m in zip(diffs, val_mask) if m]
    return {
        "n": len(diffs),
        "meanAbsDrift": round(sum(abs_d) / len(abs_d), 2),
        "p95AbsDrift": round(percentile(abs_d, 0.95), 2),
        "maxAbsDrift": round(max(abs_d), 2),
        "meanSignedDrift": round(sum(diffs) / len(diffs), 2),
        "valOnlyMeanAbsDrift": round(sum(val_abs) / len(val_abs), 2) if val_abs else None,
        "passesGateMean20P95_50": (sum(abs_d) / len(abs_d) <= 20.0) and (percentile(abs_d, 0.95) <= 50.0),
    }


def evaluate_phase8b2(
    rows: list[dict[str, Any]],
    cfg: dict[str, Any],
    compat_sets: dict[str, list[dict[str, Any]]] | None = None,
    min_eval_moves: int = 5,
    seed: int = 20261231,
) -> dict[str, Any]:
    split_check = validate_three_way_pairs(rows)
    rated = {
        sp: [
            r for r in rows
            if r["split"] == sp and r.get("isRated") and r.get("evaluatedRating") is not None
            and r["featuresNoOpponent"]["evaluatedMoveCount"] >= min_eval_moves
        ]
        for sp in ("train", "cal", "val")
    }
    tr, ca, va = rated["train"], rated["cal"], rated["val"]
    for split, eligible in rated.items():
        counts = defaultdict(int)
        for row in eligible:
            counts[row["gameId"]] += 1
        if any(n != 2 for n in counts.values()):
            raise ValueError(f"Partial eligible game in {split}. Use a paired eligibility mask.")
    ev.assert_strict_split_isolation(tr, ca)
    ev.assert_strict_split_isolation(tr, va)
    ev.assert_strict_split_isolation(ca, va)

    y_tr = [float(r["evaluatedRating"]) for r in tr]
    y_ca = [float(r["evaluatedRating"]) for r in ca]
    y_va = [float(r["evaluatedRating"]) for r in va]
    opp_tr = [float(r["featuresWithOpponent"]["opponentRating"]) for r in tr]
    opp_ca = [float(r["featuresWithOpponent"]["opponentRating"]) for r in ca]
    opp_va = [float(r["featuresWithOpponent"]["opponentRating"]) for r in va]
    dy_tr = [y - o for y, o in zip(y_tr, opp_tr)]

    g_va = [r["gameId"] for r in va]
    b_va = [r["ratingBand"] for r in va]
    p_va = [r["timeControlPool"] for r in va]
    c_va = [int(r["featuresNoOpponent"]["evaluatedMoveCount"]) for r in va]
    gap_va = [abs(y - o) for y, o in zip(y_va, opp_va)]

    # Preselect 1 focal side per game in cal (for game-independent calibration check!)
    rng_f = random.Random(seed + 77)
    ca_by_game: dict[str, list[int]] = defaultdict(list)
    for i, r in enumerate(ca):
        ca_by_game[r["gameId"]].append(i)
    focal_ca_idxs = [sorted(idxs)[rng_f.randrange(len(idxs))] for _, idxs in sorted(ca_by_game.items())]

    alphas = cfg["candidateModels"]["penaltiesSelectedViaTrainGroupKFold"]
    folds = make_group_kfold_indices(tr, k=5, seed=seed)

    # Feature blocks
    stable_feats = cfg["stableContinuousFeatures"]
    cols_stable_ctx = stable_feats + ev.NO_OPPONENT_CONTEXT
    cols_stable_no_out = stable_feats + ev.NO_OPPONENT_CONTEXT_NO_OUTCOME
    cols_full_40 = ev.NO_OPPONENT_OWN_ENGINE + ev.NO_OPPONENT_COMPLEXITY + ev.NO_OPPONENT_CONTEXT
    cols_full_no_out = ev.NO_OPPONENT_OWN_ENGINE + ev.NO_OPPONENT_COMPLEXITY + ev.NO_OPPONENT_CONTEXT_NO_OUTCOME
    cols_full_obs = cols_full_40 + ev.OPPONENT_OBSERVED

    def score(name: str, p_ca: list[float], p_va: list[float], extra: dict[str, Any] | None = None) -> dict[str, Any]:
        # Split-conformal quantiles fit STRICTLY on disjoint `cal` partition!
        abs_ca = [abs(p - a) for a, p in zip(y_ca, p_ca)]
        q80 = conformal_q(abs_ca, 0.2)
        q90 = conformal_q(abs_ca, 0.1)
        focal_abs_ca = [abs_ca[i] for i in focal_ca_idxs]
        q80_focal = conformal_q(focal_abs_ca, 0.2)
        q90_focal = conformal_q(focal_abs_ca, 0.1)
        game_max_abs = [max(abs_ca[i] for i in idxs) for _, idxs in sorted(ca_by_game.items())]
        q80_gmax = conformal_q(game_max_abs, 0.2)
        q90_gmax = conformal_q(game_max_abs, 0.1)

        m = ev.compute_metrics(
            y_va, p_va, bands=b_va, eval_counts=c_va,
            lower_80=[p - q80 for p in p_va], upper_80=[p + q80 for p in p_va],
            lower_90=[p - q90 for p in p_va], upper_90=[p + q90 for p in p_va],
        )
        # By time-control pool
        by_pool: dict[str, list[tuple[float, float]]] = defaultdict(list)
        for a, p, pool in zip(y_va, p_va, p_va_pool):
            by_pool[pool].append((a, p))
        m["by_pool"] = {
            pl: {
                "n": len(ps),
                "mae": round(sum(abs(p - a) for a, p in ps) / len(ps), 2),
                "bias": round(sum(p - a for a, p in ps) / len(ps), 2),
            }
            for pl, ps in sorted(by_pool.items())
        }
        # Band 80% / 90% coverage check (exposes extreme-band misses!)
        band_cov: dict[str, dict[str, Any]] = {}
        by_b_err: dict[str, list[float]] = defaultdict(list)
        for a, p, b in zip(y_va, p_va, b_va):
            by_b_err[b].append(abs(p - a))
        for b, errs in sorted(by_b_err.items()):
            band_cov[b] = {
                "n": len(errs),
                "cov80": round(sum(1 for e in errs if e <= q80) / len(errs), 3),
                "cov90": round(sum(1 for e in errs if e <= q90) / len(errs), 3),
            }
        m["coverage_by_band"] = band_cov
        m["cal_quantiles"] = {
            "q80_row": round(q80, 1), "q90_row": round(q90, 1),
            "q80_focal": round(q80_focal, 1), "q90_focal": round(q90_focal, 1),
            "q80_game_max": round(q80_gmax, 1), "q90_game_max": round(q90_gmax, 1),
        }
        res = {"name": name, "metrics": m, "_preds_va": p_va, "_preds_ca": p_ca}
        if extra:
            res.update(extra)
        return res

    p_va_pool = p_va  # clean alias for score closure

    # Constants
    tr_mean = sum(y_tr) / len(y_tr)
    tr_med = float(median(y_tr))
    by_sc: dict[tuple[int, float], list[float]] = defaultdict(list)
    for r in tr:
        by_sc[(int(r["featuresNoOpponent"]["isWhite"]), float(r["featuresNoOpponent"]["gameScore"]))].append(float(r["evaluatedRating"]))
    sc_med = {k: float(median(v)) for k, v in by_sc.items()}

    # --- TRACK A ---
    track_a: dict[str, Any] = {}
    fitted_predict_fn: dict[str, Any] = {}

    track_a["constant_train_mean"] = score("constant_train_mean", [tr_mean] * len(ca), [tr_mean] * len(va))
    track_a["constant_train_median"] = score("constant_train_median", [tr_med] * len(ca), [tr_med] * len(va))
    track_a["result_only_train_median"] = score(
        "result_only_train_median",
        [sc_med.get((int(r["featuresNoOpponent"]["isWhite"]), float(r["featuresNoOpponent"]["gameScore"])), tr_med) for r in ca],
        [sc_med.get((int(r["featuresNoOpponent"]["isWhite"]), float(r["featuresNoOpponent"]["gameScore"])), tr_med) for r in va],
    )

    ridge_blocks_a = {
        "ridge_context_only": ev.NO_OPPONENT_CONTEXT,
        "ridge_accuracy_only": ["gameAccuracy"],
        "ridge_stable_continuous": cols_stable_ctx,
        "ridge_stable_no_outcome": cols_stable_no_out,
        "ridge_own_engine_complexity_context": cols_full_40,
        "ridge_full_no_outcome": cols_full_no_out,
        "ridge_full_plus_opp_observed": cols_full_obs,
    }
    for name, cols in ridge_blocks_a.items():
        m, alpha, cv = fit_ridge_cv(tr, cols, y_tr, alphas, allow_opponent_rating=False, folds=folds)
        p_c = m.predict(ev.extract_matrix(ca, cols, allow_opponent_rating=False))
        p_v = m.predict(ev.extract_matrix(va, cols, allow_opponent_rating=False))
        track_a[name] = score(name, p_c, p_v, {"selectedAlpha": alpha, "trainCvMae": cv})
        fitted_predict_fn[name] = (cols, False, lambda X, mod=m: mod.predict(X), None)

    sp = PiecewiseLinearSpline(n_knots=5, alpha=10.0)
    sp.fit(ev.extract_matrix(tr, ["gameAccuracy"], allow_opponent_rating=False), y_tr)
    track_a["spline_accuracy_only"] = score(
        "spline_accuracy_only",
        sp.predict(ev.extract_matrix(ca, ["gameAccuracy"], allow_opponent_rating=False)),
        sp.predict(ev.extract_matrix(va, ["gameAccuracy"], allow_opponent_rating=False)),
    )
    fitted_predict_fn["spline_accuracy_only"] = (["gameAccuracy"], False, lambda X, mod=sp: mod.predict(X), None)

    mlp = CompactMLP(hidden=8, lr=0.015, weight_decay=0.05, epochs=120, seed=seed)
    mlp.fit(ev.extract_matrix(tr, cols_stable_ctx, allow_opponent_rating=False), y_tr)
    track_a["mlp_compact_stable"] = score(
        "mlp_compact_stable",
        mlp.predict(ev.extract_matrix(ca, cols_stable_ctx, allow_opponent_rating=False)),
        mlp.predict(ev.extract_matrix(va, cols_stable_ctx, allow_opponent_rating=False)),
    )
    fitted_predict_fn["mlp_compact_stable"] = (cols_stable_ctx, False, lambda X, mod=mlp: mod.predict(X), None)

    gbdt_a = ev.ShallowGBDT(n_estimators=30, learning_rate=0.06, max_depth=2, min_samples_leaf=12)
    gbdt_a.fit(ev.extract_matrix(tr, cols_stable_ctx, allow_opponent_rating=False), y_tr)
    track_a["gbdt_stable_continuous"] = score(
        "gbdt_stable_continuous",
        gbdt_a.predict(ev.extract_matrix(ca, cols_stable_ctx, allow_opponent_rating=False)),
        gbdt_a.predict(ev.extract_matrix(va, cols_stable_ctx, allow_opponent_rating=False)),
    )
    fitted_predict_fn["gbdt_stable_continuous"] = (cols_stable_ctx, False, lambda X, mod=gbdt_a: mod.predict(X), None)

    # --- TRACK B ---
    track_b: dict[str, Any] = {}
    track_b["production_heuristic_epr"] = score(
        "production_heuristic_epr",
        [float(r["currentProductionEpr"]) for r in ca],
        [float(r["currentProductionEpr"]) for r in va],
    )
    track_b["opponent_only"] = score("opponent_only", opp_ca, opp_va)
    track_b["opponent_plus_score_shift"] = score(
        "opponent_plus_score_shift",
        [o + 400.0 * (float(r["featuresNoOpponent"]["gameScore"]) - 0.5) for o, r in zip(opp_ca, ca)],
        [o + 400.0 * (float(r["featuresNoOpponent"]["gameScore"]) - 0.5) for o, r in zip(opp_va, va)],
    )

    offset_blocks_b = {
        "offset_result_color": ["gameScore", "isWhite"],
        "offset_context": ev.NO_OPPONENT_CONTEXT,
        "offset_accuracy": ["gameAccuracy", "gameScore", "isWhite"],
        "offset_stable_continuous": cols_stable_ctx,
        "offset_full_40": cols_full_40,
    }
    for name, cols in offset_blocks_b.items():
        m, alpha, cv = fit_ridge_cv(tr, cols, dy_tr, alphas, allow_opponent_rating=False, folds=folds)
        p_c = [o + d for o, d in zip(opp_ca, m.predict(ev.extract_matrix(ca, cols, allow_opponent_rating=False)))]
        p_v = [o + d for o, d in zip(opp_va, m.predict(ev.extract_matrix(va, cols, allow_opponent_rating=False)))]
        track_b[name] = score(name, p_c, p_v, {"selectedAlpha": alpha, "trainCvMae": cv})
        fitted_predict_fn[name] = (cols, False, lambda X, mod=m: mod.predict(X), "offset")

    gbdt_b = ev.ShallowGBDT(n_estimators=25, learning_rate=0.05, max_depth=2, min_samples_leaf=15)
    gbdt_b.fit(ev.extract_matrix(tr, cols_stable_ctx, allow_opponent_rating=False), dy_tr)
    track_b["offset_gbdt_stable"] = score(
        "offset_gbdt_stable",
        [o + d for o, d in zip(opp_ca, gbdt_b.predict(ev.extract_matrix(ca, cols_stable_ctx, allow_opponent_rating=False)))],
        [o + d for o, d in zip(opp_va, gbdt_b.predict(ev.extract_matrix(va, cols_stable_ctx, allow_opponent_rating=False)))],
    )
    fitted_predict_fn["offset_gbdt_stable"] = (cols_stable_ctx, False, lambda X, mod=gbdt_b: mod.predict(X), "offset")

    m_unres, alpha_u, cv_u = fit_ridge_cv(
        tr, ev.OPPONENT_RATING + cols_full_40, y_tr, alphas, allow_opponent_rating=True, folds=folds
    )
    track_b["unresidualized_ridge_full"] = score(
        "unresidualized_ridge_full",
        m_unres.predict(ev.extract_matrix(ca, ev.OPPONENT_RATING + cols_full_40, allow_opponent_rating=True)),
        m_unres.predict(ev.extract_matrix(va, ev.OPPONENT_RATING + cols_full_40, allow_opponent_rating=True)),
        {"selectedAlpha": alpha_u, "trainCvMae": cv_u},
    )
    fitted_predict_fn["unresidualized_ridge_full"] = (ev.OPPONENT_RATING + cols_full_40, True, lambda X, mod=m_unres: mod.predict(X), None)

    # Gap-stratified diagnostic for Track B (evaluation only!)
    gap_slices = {}
    for label, mask in (("tight_gap_lt150", [g < 150 for g in gap_va]), ("wide_gap_gte150", [g >= 150 for g in gap_va])):
        idxs = [i for i, m in enumerate(mask) if m]
        if not idxs:
            gap_slices[label] = {"n": 0}
            continue
        gap_slices[label] = {
            "n": len(idxs),
            "games": len({g_va[i] for i in idxs}),
            **{
                k: round(sum(abs(track_b[k]["_preds_va"][i] - y_va[i]) for i in idxs) / len(idxs), 2)
                for k in ("opponent_only", "offset_result_color", "offset_stable_continuous", "offset_full_40", "production_heuristic_epr")
            },
        }

    # Paired cluster-bootstrap 95% CIs (row-weighted, whole-game resampling!)
    def ci(pa: list[float], pb: list[float]) -> dict[str, Any]:
        return ev.paired_game_bootstrap_ci(g_va, y_va, pa, pb, seed=seed)

    comparisons = {
        "trackA_stable_vs_const_median": ci(track_a["ridge_stable_continuous"]["_preds_va"], track_a["constant_train_median"]["_preds_va"]),
        "trackA_stable_vs_context": ci(track_a["ridge_stable_continuous"]["_preds_va"], track_a["ridge_context_only"]["_preds_va"]),
        "trackA_stable_vs_full40": ci(track_a["ridge_stable_continuous"]["_preds_va"], track_a["ridge_own_engine_complexity_context"]["_preds_va"]),
        "trackA_stable_vs_accuracy_only": ci(track_a["ridge_stable_continuous"]["_preds_va"], track_a["ridge_accuracy_only"]["_preds_va"]),
        "trackA_mlp_vs_stable_ridge": ci(track_a["mlp_compact_stable"]["_preds_va"], track_a["ridge_stable_continuous"]["_preds_va"]),
        "trackA_gbdt_vs_stable_ridge": ci(track_a["gbdt_stable_continuous"]["_preds_va"], track_a["ridge_stable_continuous"]["_preds_va"]),
        "trackB_offset_stable_vs_opp_only": ci(track_b["offset_stable_continuous"]["_preds_va"], track_b["opponent_only"]["_preds_va"]),
        "trackB_offset_stable_vs_offset_result": ci(track_b["offset_stable_continuous"]["_preds_va"], track_b["offset_result_color"]["_preds_va"]),
        "trackB_offset_full_vs_opp_only": ci(track_b["offset_full_40"]["_preds_va"], track_b["opponent_only"]["_preds_va"]),
        "trackB_offset_stable_vs_unresidualized": ci(track_b["offset_stable_continuous"]["_preds_va"], track_b["unresidualized_ridge_full"]["_preds_va"]),
        "trackB_offset_stable_vs_production": ci(track_b["offset_stable_continuous"]["_preds_va"], track_b["production_heuristic_epr"]["_preds_va"]),
    }

    # --- OOD & Abstention diagnostic on `val` ---
    ood_cols = ["gameAccuracy", "meanWpl", "p90Wpl", "acplCapped500", "meanLegalMoves", "meanPvGapWpl"]
    X_ood_tr = ev.extract_matrix(tr, ood_cols, allow_opponent_rating=False)
    ood_means, ood_stds = ev.fit_scaler(X_ood_tr)
    X_ood_va = ev.apply_scaler(ev.extract_matrix(va, ood_cols, allow_opponent_rating=False), ood_means, ood_stds)
    z_thresh = cfg["abstentionPolicy"]["oodAbsZScoreThreshold"]
    ood_flags = [sum(1 for v in row if abs(v) > z_thresh) >= cfg["abstentionPolicy"]["lowConfidenceIfOodFeaturesCountGte"] for row in X_ood_va]
    short_flags = [int(r["featuresNoOpponent"]["evaluatedMoveCount"]) < cfg["abstentionPolicy"]["withholdNumericalIfEvaluatedMovesLt"] for r in va]
    abstain_flags = [o or s for o, s in zip(ood_flags, short_flags)]

    p_va_best_a = track_a["ridge_stable_continuous"]["_preds_va"]
    p_va_best_b = track_b["offset_stable_continuous"]["_preds_va"]
    abstention = {
        "totalValRows": len(va),
        "shortMoveRowsLt10": sum(short_flags),
        "oodFlaggedRows": sum(ood_flags),
        "combinedWithheldRows": sum(abstain_flags),
        "retainedRows": sum(not a for a in abstain_flags),
        "trackA_retainedMae": round(sum(abs(p_va_best_a[i] - y_va[i]) for i in range(len(va)) if not abstain_flags[i]) / max(1, sum(not a for a in abstain_flags)), 2),
        "trackA_withheldMae": round(sum(abs(p_va_best_a[i] - y_va[i]) for i in range(len(va)) if abstain_flags[i]) / max(1, sum(abstain_flags)), 2) if any(abstain_flags) else None,
        "trackB_retainedMae": round(sum(abs(p_va_best_b[i] - y_va[i]) for i in range(len(va)) if not abstain_flags[i]) / max(1, sum(not a for a in abstain_flags)), 2),
        "trackB_withheldMae": round(sum(abs(p_va_best_b[i] - y_va[i]) for i in range(len(va)) if abstain_flags[i]) / max(1, sum(abstain_flags)), 2) if any(abstain_flags) else None,
    }

    # --- Cross-Engine Prediction Drift (using expanded train weights on paired 20-game subset) ---
    drift_report: dict[str, Any] = {}
    if compat_sets and {"native_d12", "native_d18", "wasm_lite_d18"} <= set(compat_sets.keys()):
        idx_map = {k: {(r["gameId"], r["side"]): r for r in rs} for k, rs in compat_sets.items()}
        if any(len(idx_map[k]) != len(rs) for k, rs in compat_sets.items()):
            raise ValueError("Duplicate engine comparison row.")
        paired = set(idx_map["native_d18"])
        if not paired or paired != set(idx_map["wasm_lite_d18"]) or not paired <= set(idx_map["native_d12"]):
            raise ValueError("Incomplete engine comparison.")
        if any((gid, "w") not in paired or (gid, "b") not in paired for gid, _ in paired):
            raise ValueError("Missing color in engine comparison.")
        common_keys = sorted(paired)
        aligned = {k: [idx_map[k][ck] for ck in common_keys] for k in ("native_d12", "native_d18", "wasm_lite_d18")}
        for triplet in zip(*aligned.values(), strict=True):
            for field in ("playerId", "evaluatedRating", "opponentRating", "split", "utcDate", "timeControlPool", "result"):
                if len({r[field] for r in triplet}) != 1:
                    raise ValueError(f"Engine comparison metadata mismatch: {field}")
        val_mask = [r.get("split") == "val" for r in aligned["native_d12"]]
        drift_models = [
            "ridge_accuracy_only", "spline_accuracy_only", "ridge_stable_continuous",
            "ridge_own_engine_complexity_context", "mlp_compact_stable", "gbdt_stable_continuous",
            "offset_stable_continuous", "offset_full_40", "unresidualized_ridge_full",
        ]
        for pair_a, pair_b in (("native_d12", "native_d18"), ("native_d12", "wasm_lite_d18"), ("native_d18", "wasm_lite_d18")):
            pk = f"{pair_a}_to_{pair_b}"
            drift_report[pk] = {}
            for mname in drift_models:
                cols, allow_opp, fn, mode = fitted_predict_fn[mname]
                pa = fn(ev.extract_matrix(aligned[pair_a], cols, allow_opponent_rating=allow_opp))
                pb = fn(ev.extract_matrix(aligned[pair_b], cols, allow_opponent_rating=allow_opp))
                if mode == "offset":
                    opps = [float(r["featuresWithOpponent"]["opponentRating"]) for r in aligned[pair_a]]
                    pa = [o + d for o, d in zip(opps, pa)]
                    pb = [o + d for o, d in zip(opps, pb)]
                drift_report[pk][mname] = compute_drift(pa, pb, val_mask)
            # Legacy production EPR
            drift_report[pk]["production_heuristic_epr"] = compute_drift(
                [float(r["currentProductionEpr"]) for r in aligned[pair_a]],
                [float(r["currentProductionEpr"]) for r in aligned[pair_b]],
                val_mask,
            )

        # Provenance-aware feature affine calibration test on `native_d12` <-> `wasm_lite_d18`
        # Fit slope/intercept on the 10 legacy train games of compat20; test drift on the 10 legacy val games!
        tr_idx = [i for i, m in enumerate(val_mask) if not m]
        va_idx = [i for i, m in enumerate(val_mask) if m]
        cal_aligned_w18 = []
        for i, r in enumerate(aligned["wasm_lite_d18"]):
            rc = json.loads(json.dumps(r))
            cal_aligned_w18.append(rc)
        for col in cols_stable_ctx:
            xs = [float(aligned["wasm_lite_d18"][i]["featuresNoOpponent"][col]) for i in tr_idx if aligned["wasm_lite_d18"][i]["featuresNoOpponent"][col] is not None]
            ys = [float(aligned["native_d12"][i]["featuresNoOpponent"][col]) for i in tr_idx if aligned["native_d12"][i]["featuresNoOpponent"][col] is not None]
            if len(xs) < 4 or len(xs) != len(ys):
                continue
            mx = sum(xs) / len(xs)
            my = sum(ys) / len(ys)
            vx = sum((x - mx) ** 2 for x in xs)
            if vx < 1e-12:
                continue
            slope = sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / vx
            intercept = my - slope * mx
            for i in va_idx:
                v = cal_aligned_w18[i]["featuresNoOpponent"].get(col)
                if v is not None:
                    cal_aligned_w18[i]["featuresNoOpponent"][col] = slope * float(v) + intercept
        cols_s, allow_s, fn_s, _ = fitted_predict_fn["ridge_stable_continuous"]
        pa_raw = fn_s(ev.extract_matrix([aligned["native_d12"][i] for i in va_idx], cols_s, allow_opponent_rating=allow_s))
        pb_raw = fn_s(ev.extract_matrix([aligned["wasm_lite_d18"][i] for i in va_idx], cols_s, allow_opponent_rating=allow_s))
        pb_cal = fn_s(ev.extract_matrix([cal_aligned_w18[i] for i in va_idx], cols_s, allow_opponent_rating=allow_s))
        drift_report["provenance_affine_cal_test_val10"] = {
            "uncalibrated_stable_continuous": compute_drift(pa_raw, pb_raw, [True] * len(va_idx)),
            "affine_calibrated_stable_continuous": compute_drift(pa_raw, pb_cal, [True] * len(va_idx)),
        }

    # --- Acceptance gate scorecard ---
    crit = cfg["acceptanceCriteria"]
    def gate_check(label: str, model_m: dict[str, Any], base_m: dict[str, Any], ci_obj: dict[str, Any], drift_obj: dict[str, Any] | None) -> dict[str, Any]:
        gain = base_m["mae"] - model_m["mae"]
        pct = 100.0 * gain / max(1e-9, base_m["mae"])
        checks = {
            "maeGainPctGte5": pct >= crit["minMaeImprovementPctVsStrongestNonEngineBaseline"],
            "maeGainPtsGte10": gain >= crit["minMaeImprovementPointsVsStrongestNonEngineBaseline"],
            "positiveLowerCi95": ci_obj["ci95_high"] < 0.0,  # diff = model - base < 0 means improvement!
            "noRmseIncrease": model_m["rmse"] <= base_m["rmse"],
            "overallBiasWithin30": abs(model_m["mean_signed_bias"]) <= crit["maxAbsOverallBias"],
            "cov80Within5pp": abs(model_m["interval_coverage_80"] - 0.80) * 100.0 <= crit["coverageTolerancePp"],
            "cov90Within5pp": abs(model_m["interval_coverage_90"] - 0.90) * 100.0 <= crit["coverageTolerancePp"],
            "crossEngineDriftPasses": bool(drift_obj and drift_obj["passesGateMean20P95_50"]),
        }
        return {
            "label": label,
            "maeGainPts": round(gain, 2),
            "maeGainPct": round(pct, 2),
            "checks": checks,
            "allPass": all(checks.values()),
        }

    scorecard = {
        "trackA_stable_vs_context": gate_check(
            "Track A ridge_stable_continuous vs ridge_context_only",
            track_a["ridge_stable_continuous"]["metrics"],
            track_a["ridge_context_only"]["metrics"],
            comparisons["trackA_stable_vs_context"],
            drift_report.get("native_d12_to_wasm_lite_d18", {}).get("ridge_stable_continuous"),
        ),
        "trackB_offset_stable_vs_opp_only": gate_check(
            "Track B offset_stable_continuous vs opponent_only",
            track_b["offset_stable_continuous"]["metrics"],
            track_b["opponent_only"]["metrics"],
            comparisons["trackB_offset_stable_vs_opp_only"],
            drift_report.get("native_d12_to_wasm_lite_d18", {}).get("offset_stable_continuous"),
        ),
        "trackB_offset_stable_vs_offset_result": gate_check(
            "Track B offset_stable_continuous vs offset_result_color",
            track_b["offset_stable_continuous"]["metrics"],
            track_b["offset_result_color"]["metrics"],
            comparisons["trackB_offset_stable_vs_offset_result"],
            drift_report.get("native_d12_to_wasm_lite_d18", {}).get("offset_stable_continuous"),
        ),
    }

    def strip(d: dict[str, Any]) -> dict[str, Any]:
        return {k: {fk: fv for fk, fv in v.items() if not fk.startswith("_")} for k, v in d.items()}

    return {
        "splitValidation": split_check,
        "eligibleRows": {"train": len(tr), "cal": len(ca), "val": len(va)},
        "trackA_noOpponentRating": strip(track_a),
        "trackB_withOpponentRating": strip(track_b),
        "trackB_gapSlices_evalOnly": gap_slices,
        "pairedBootstrapCi95": comparisons,
        "abstentionAndOod": abstention,
        "crossEngineDrift": drift_report,
        "acceptanceGateScorecard": scorecard,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--features", type=Path, required=True)
    parser.add_argument("--config", type=Path, default=CONFIG_PATH)
    parser.add_argument("--compat-n12", type=Path, default=Path("tests/benchmarks/epr/dev_features.json"))
    parser.add_argument("--compat-n18", type=Path, default=Path("tests/benchmarks/epr/dev_compat_native_d18.json"))
    parser.add_argument("--compat-w18", type=Path, default=Path("tests/benchmarks/epr/dev_compat_wasm_lite_d18.json"))
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()

    cfg = load_json_strict(args.config)
    payload = load_json_strict(args.features)
    compat_sets = None
    if args.compat_n12.exists() and args.compat_n18.exists() and args.compat_w18.exists():
        compat_sets = {
            "native_d12": load_json_strict(args.compat_n12)["rows"],
            "native_d18": load_json_strict(args.compat_n18)["rows"],
            "wasm_lite_d18": load_json_strict(args.compat_w18)["rows"],
        }
    report = {
        "schemaVersion": "8b.2",
        "provenance": payload.get("provenance"),
        "extractionSummary": payload.get("summary"),
        "study": evaluate_phase8b2(payload["rows"], cfg, compat_sets=compat_sets, seed=cfg["seed"]),
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report["study"]["acceptanceGateScorecard"], indent=2))


if __name__ == "__main__":
    main()
