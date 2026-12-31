from __future__ import annotations

import math
from itertools import permutations

import numpy as np
import polars as pl

from src.discovery.contracts import CheckResult, DiscoveryRequest


def default_next_020(override: str | None = None) -> str:
    if override:
        return override
    return (
        "scope=same_universe | assets=macro_universe_1d (target=QQQ) | "
        "time_axis=1d [2024-2025 IS] | params=causal_2state_hmm+perm_entropy(d=3,W=20), m=0"
    )


def _permutation_entropy(series: np.ndarray, order: int = 3) -> float:
    """Normalized ordinal permutation entropy in [0, 1] (Bandt & Pompe, 2002)."""
    n = len(series)
    if n < order:
        return float("nan")
    counts: dict[tuple[int, ...], int] = {}
    for i in range(n - order + 1):
        pat = tuple(np.argsort(series[i : i + order], kind="mergesort"))
        counts[pat] = counts.get(pat, 0) + 1
    total = float(sum(counts.values()))
    probs = np.array([c / total for c in counts.values()], dtype=float)
    ent = -float(np.sum(probs * np.log(probs + 1e-15)))
    return ent / math.log(math.factorial(order))


def _fit_causal_2state_hmm(obs: np.ndarray, n_iter: int = 25) -> dict[str, object]:
    """Lightweight 2-state diagonal Gaussian HMM with strictly causal forward filtering."""
    T, D = obs.shape
    # Initialize states by low-vol (0) vs high-vol (1) median split on feature 1 (rv20)
    vol_med = np.median(obs[:, 1]) if D > 1 else np.median(np.abs(obs[:, 0]))
    mask_hi = (obs[:, 1] > vol_med) if D > 1 else (np.abs(obs[:, 0]) > vol_med)
    if mask_hi.sum() < 5 or (~mask_hi).sum() < 5:
        mask_hi = np.arange(T) % 2 == 1

    means = np.vstack([obs[~mask_hi].mean(axis=0), obs[mask_hi].mean(axis=0)])
    vars_ = np.vstack([obs[~mask_hi].var(axis=0) + 1e-6, obs[mask_hi].var(axis=0) + 1e-6])
    pi = np.array([0.5, 0.5], dtype=float)
    A = np.array([[0.90, 0.10], [0.10, 0.90]], dtype=float)

    def _emission(X: np.ndarray) -> np.ndarray:
        log_b = np.zeros((len(X), 2), dtype=float)
        for k in range(2):
            diff = X - means[k]
            log_det = float(np.sum(np.log(vars_[k])))
            quad = np.sum((diff ** 2) / vars_[k], axis=1)
            log_b[:, k] = -0.5 * (D * math.log(2.0 * math.pi) + log_det + quad)
        max_lb = log_b.max(axis=1, keepdims=True)
        b = np.exp(np.clip(log_b - max_lb, -50.0, 0.0))
        return np.clip(b, 1e-15, None)

    for _ in range(n_iter):
        B = _emission(obs)
        # Forward-backward strictly for IS parameter estimation
        alpha = np.zeros((T, 2), dtype=float)
        scale = np.zeros(T, dtype=float)
        alpha[0] = pi * B[0]
        scale[0] = alpha[0].sum() + 1e-15
        alpha[0] /= scale[0]
        for t in range(1, T):
            alpha[t] = (alpha[t - 1] @ A) * B[t]
            scale[t] = alpha[t].sum() + 1e-15
            alpha[t] /= scale[t]

        beta = np.ones((T, 2), dtype=float)
        for t in range(T - 2, -1, -1):
            beta[t] = (A @ (B[t + 1] * beta[t + 1])) / scale[t + 1]

        gamma = alpha * beta
        gamma /= gamma.sum(axis=1, keepdims=True) + 1e-15

        xi_sum = np.zeros((2, 2), dtype=float)
        for t in range(T - 1):
            xi_t = (alpha[t][:, None] * A) * (B[t + 1] * beta[t + 1])[None, :]
            xi_sum += xi_t / (xi_t.sum() + 1e-15)

        pi = gamma[0]
        A = xi_sum / (xi_sum.sum(axis=1, keepdims=True) + 1e-15)
        for k in range(2):
            w = gamma[:, k]
            ws = w.sum() + 1e-15
            means[k] = (w[:, None] * obs).sum(axis=0) / ws
            vars_[k] = (w[:, None] * ((obs - means[k]) ** 2)).sum(axis=0) / ws + 1e-6

    # Order states deterministically: State 0 = Calm (lower vol), State 1 = Stress (higher vol)
    vol_score = means[:, 1] if D > 1 else np.sqrt(vars_[:, 0])
    if vol_score[0] > vol_score[1]:
        perm = [1, 0]
        pi = pi[perm]
        A = A[np.ix_(perm, perm)]
        means = means[perm]
        vars_ = vars_[perm]

    # Strictly causal forward-filtered posterior P(S_t | x_{1:t})
    B = _emission(obs)
    p_filt = np.zeros((T, 2), dtype=float)
    p_filt[0] = pi * B[0]
    p_filt[0] /= p_filt[0].sum() + 1e-15
    for t in range(1, T):
        p_filt[t] = (p_filt[t - 1] @ A) * B[t]
        p_filt[t] /= p_filt[t].sum() + 1e-15

    states = np.argmax(p_filt, axis=1)
    return {
        "p_filt": p_filt,
        "states": states,
        "A": A,
        "means": means,
        "vars": vars_,
    }


def run_structure_020(macro_is: pl.DataFrame, req: DiscoveryRequest) -> CheckResult:
    """Structure 020 (legacy 06_01): Causal forward-filtered 2-state HMM + ordinal permutation entropy (m=0)."""
    target = req.target.upper()
    if {"symbol", "close"}.issubset(macro_is.columns):
        df = (
            macro_is.filter(pl.col("symbol") == target)
            .sort("date")
            .with_columns([
                (pl.col("close") / pl.col("close").shift(1)).log().alias("log_ret"),
            ])
        )
    else:
        wide_map = {"VIXCLS": "vix_close", "VXVCLS": "vxv_close", "T10Y2Y": "curve_10y_2y", "BAMLH0A0HYM2": "hy_oas", "DFF": "fed_funds"}
        col_name = wide_map.get(target, target.lower())
        if col_name not in macro_is.columns:
            col_name = next(c for c in macro_is.columns if c != "date")
        df = (
            macro_is.sort("date")
            .with_columns([
                (pl.col(col_name) / pl.col(col_name).shift(1)).log().alias("log_ret"),
            ])
        )
    df = (
        df.with_columns([
            pl.col("log_ret").rolling_std(window_size=20).alias("rv20"),
        ])
        .filter((pl.col("date") >= req.is_start) & (pl.col("date") < req.lockbox_date))
        .drop_nulls(["log_ret", "rv20"])
    )
    assert df.filter(pl.col("date") >= req.lockbox_date).height == 0, "Lockbox breach in structure_020!"

    rets = df["log_ret"].to_numpy().astype(float)
    rv20 = df["rv20"].to_numpy().astype(float)
    obs = np.column_stack([
        (rets - rets.mean()) / (rets.std() + 1e-12),
        (rv20 - rv20.mean()) / (rv20.std() + 1e-12),
    ])

    hmm = _fit_causal_2state_hmm(obs, n_iter=25)
    states = hmm["states"]
    A = hmm["A"]
    p_stay_0 = float(A[0, 0])
    p_stay_1 = float(A[1, 1])
    occ_0 = float(np.mean(states == 0))
    occ_1 = float(np.mean(states == 1))

    # Rolling 20d permutation entropy (order=3)
    win = 20
    ent_vals = np.array([
        _permutation_entropy(rets[i - win : i], order=3)
        for i in range(win, len(rets) + 1)
    ])
    ent_mean = float(np.nanmean(ent_vals))
    ent_min = float(np.nanmin(ent_vals))

    # Regime hit heuristic: persistent states (>0.85) + meaningful occupancy (>=15%)
    persistent = (p_stay_0 > 0.85) and (p_stay_1 > 0.85)
    balanced = (occ_0 >= 0.15) and (occ_1 >= 0.15)
    decision = "Proceed to next step" if (persistent and balanced) else "Rejected"

    return CheckResult(
        pattern_code="06_01",
        pattern_name="Causal 2-State Gaussian HMM + Ordinal Permutation Entropy",
        gate_tier="STRUCTURE",
        m=0,
        decision=decision,
        next_spec=default_next_020(req.next_01),
        n_rows=len(df),
        n_cols=2,
        metrics={
            "target": target,
            "p_stay_calm": round(p_stay_0, 3),
            "p_stay_stress": round(p_stay_1, 3),
            "occ_calm_pct": round(occ_0 * 100.0, 1),
            "occ_stress_pct": round(occ_1 * 100.0, 1),
            "perm_entropy_mean": round(ent_mean, 3),
            "perm_entropy_min": round(ent_min, 3),
            "rv20_calm_mean": round(float(rv20[states == 0].mean()) * 100.0, 3) if (states == 0).any() else 0.0,
            "rv20_stress_mean": round(float(rv20[states == 1].mean()) * 100.0, 3) if (states == 1).any() else 0.0,
        },
    )
