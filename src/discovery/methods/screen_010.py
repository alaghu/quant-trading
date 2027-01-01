from __future__ import annotations

import numpy as np
import polars as pl
from scipy import stats
from sklearn.feature_selection import mutual_info_regression
from sklearn.linear_model import LassoCV
from sklearn.model_selection import TimeSeriesSplit, cross_val_score
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler
from statsmodels.stats.multitest import multipletests

from src.discovery.contracts import CheckResult, DiscoveryRequest

DEFAULT_PEERS = ["TLT", "HYG", "UUP", "GLD", "USO", "IWM", "SMH"]


def circular_block_permute(arr: np.ndarray, rng: np.random.Generator, block_len: int) -> np.ndarray:
    n = len(arr)
    shifted = np.roll(arr, int(rng.integers(0, n)))
    n_blk = int(np.ceil(n / block_len))
    order = rng.permutation(n_blk)
    return np.concatenate([shifted[i * block_len : min((i + 1) * block_len, n)] for i in order])[:n]


def default_next_02(req: DiscoveryRequest) -> str:
    if req.next_02:
        return req.next_02
    if req.mode == "next_day_ret":
        assets = f"macro_universe_1d (target={req.target})"
        params = f"mode=next_day_abs_ret, log1p=True, k={req.k_neighbors}, block_len={req.block_len}"
    else:
        alt_target = "TLT" if req.target != "TLT" else "GLD"
        assets = f"macro_universe_1d (target={alt_target}, cluster_rep)"
        params = f"mode={req.mode}, log1p={req.use_log1p}, k={req.k_neighbors}, block_len={req.block_len}"
    return f"scope=same_universe | assets={assets} | time_axis=1d [2024-2025 IS] | params={params}"


def run_screen_010(macro_is: pl.DataFrame, req: DiscoveryRequest) -> CheckResult:
    """Screen 010 (legacy 02_01): MI (matching-k block-perm ceiling) + Spearman BH-FDR + TimeSeriesSplit LassoCV."""
    all_syms = sorted(macro_is["symbol"].unique().to_list())
    if req.target in {"EQ_5M", "BREADTH_10D"}:
        raise ValueError(f"Synthetic target {req.target} is not wired in screen_010 (mode={req.mode})")
    if req.target not in all_syms:
        raise ValueError(f"{req.target} not found in macro_universe_1d. Available: {all_syms}")

    rets_long = macro_is.sort(["symbol", "date"]).with_columns(
        (pl.col("close").log().diff().over("symbol") * 100.0).alias("log_ret_pct")
    )

    if req.mode in ("next_day_abs_ret", "next_day_ret"):
        tgt = (
            rets_long.filter(pl.col("symbol") == req.target)
            .sort("date")
            .with_columns([
                (pl.col("close").log().diff(1) * 100.0).alias("r1"),
                (pl.col("close").log().diff(5) * 100.0).alias("r5"),
                (pl.col("close").log().diff(20) * 100.0).alias("r20"),
                ((pl.col("close") - pl.col("close").rolling_mean(20)) / pl.col("close").rolling_mean(20) * 100.0).alias("d_sma20"),
                ((pl.col("high") - pl.col("low")) / pl.col("close") * 100.0).alias("rng_pct"),
                (pl.col("log_ret_pct").rolling_std(5) * np.sqrt(252.0)).alias("vol5"),
                (pl.col("log_ret_pct").rolling_std(20) * np.sqrt(252.0)).alias("vol20"),
                pl.when((pl.col("high") - pl.col("low")) > 0)
                  .then((pl.col("close") - pl.col("low")) / (pl.col("high") - pl.col("low")))
                  .otherwise(0.5)
                  .alias("ibs_raw"),
                pl.when(pl.col("volume").rolling_mean(20) > 0)
                  .then(pl.col("volume") / pl.col("volume").rolling_mean(20))
                  .otherwise(1.0)
                  .alias("rvol_raw"),
            ])
            .with_columns([
                pl.col("r1").shift(1).alias("ret_1d"),
                pl.col("r5").shift(1).alias("ret_5d"),
                pl.col("r20").shift(1).alias("ret_20d"),
                pl.col("d_sma20").shift(1).alias("dist_sma20"),
                pl.col("rng_pct").shift(1).alias("range_pct"),
                pl.col("vol5").shift(1).alias("rv_5"),
                pl.col("vol20").shift(1).alias("rv_20"),
                pl.col("ibs_raw").shift(1).alias("ibs"),
                pl.col("rvol_raw").shift(1).alias("rvol_20"),
                (pl.col("log_ret_pct").abs() if req.mode == "next_day_abs_ret" else pl.col("log_ret_pct")).alias("y"),
            ])
            .select(["date", "y", "ret_1d", "ret_5d", "ret_20d", "dist_sma20", "range_pct", "rv_5", "rv_20", "ibs", "rvol_20"])
        )
        peers_use = [s for s in DEFAULT_PEERS if s in all_syms and s != req.target]
        peers_wide = (
            rets_long.filter(pl.col("symbol").is_in(peers_use))
            .pivot(on="symbol", index="date", values="log_ret_pct")
            .sort("date")
            .with_columns([pl.col(s).shift(1).alias(f"{s}_r1") for s in peers_use])
            .select(["date"] + [f"{s}_r1" for s in peers_use])
        )
        panel = tgt.join(peers_wide, on="date", how="inner")
    elif req.mode == "same_day_hedge":
        wide = rets_long.pivot(on="symbol", index="date", values="log_ret_pct").sort("date").rename({req.target: "y"})
        panel = wide.select(["date", "y"] + [s for s in all_syms if s != req.target])
    else:
        raise ValueError(f"Unsupported mode: {req.mode}")

    panel = panel.filter((pl.col("date") >= req.is_start) & (pl.col("date") < req.lockbox_date)).drop_nulls().sort("date")
    assert panel.filter(pl.col("date") >= req.lockbox_date).height == 0, "Lockbox breach in 02_01 panel!"

    feature_cols = [c for c in panel.columns if c not in ("date", "y")]
    X_raw = panel.select(feature_cols).to_numpy().astype(float)
    y_raw = panel["y"].to_numpy().astype(float)
    apply_log1p = req.use_log1p and req.mode == "next_day_abs_ret"
    y_fit = np.log1p(y_raw) if apply_log1p else y_raw
    X_std = StandardScaler().fit_transform(X_raw)

    mi_scores = mutual_info_regression(X_std, y_fit, n_neighbors=req.k_neighbors, random_state=42)
    rng = np.random.default_rng(42)
    null_max_blk = [
        float(
            np.max(
                mutual_info_regression(
                    X_std,
                    circular_block_permute(y_fit, rng, req.block_len),
                    n_neighbors=req.k_neighbors,
                    random_state=1000 + i,
                )
            )
        )
        for i in range(req.n_perm)
    ]
    mi_ceil_blk = float(np.percentile(null_max_blk, 95))

    rhos, p_raws = [], []
    for j in range(X_std.shape[1]):
        r, p = stats.spearmanr(X_std[:, j], y_raw)
        rhos.append(0.0 if np.isnan(r) else float(r))
        p_raws.append(1.0 if np.isnan(p) else float(p))
    _, p_bh_adj, _, _ = multipletests(p_raws, alpha=0.05, method="fdr_bh")

    tscv = TimeSeriesSplit(n_splits=5)
    pipe = Pipeline([
        ("scaler", StandardScaler()),
        ("lasso", LassoCV(cv=tscv, alphas=100, max_iter=10000, random_state=42)),
    ])
    pipe.fit(X_raw, y_fit)
    alpha_star = float(pipe.named_steps["lasso"].alpha_)
    betas = pipe.named_steps["lasso"].coef_

    oof_r2 = cross_val_score(
        Pipeline([("scaler", StandardScaler()), ("lasso", LassoCV(cv=3, alphas=100, max_iter=10000, random_state=42))]),
        X_raw, y_fit, cv=tscv, scoring="r2",
    )

    s_vals = np.linalg.svd(X_std, compute_uv=False)
    kappa = float(s_vals[0] / s_vals[-1])
    corr_mat = np.corrcoef(X_std, rowvar=False)
    twins = []
    for j in range(len(feature_cols)):
        c_abs = np.abs(corr_mat[j].copy())
        c_abs[j] = -1.0
        k = int(np.argmax(c_abs))
        twins.append(f"{feature_cols[k]} ({corr_mat[j, k]:+.2f})")

    verdicts = []
    for mi_v, b_v, pbh in zip(mi_scores, betas, p_bh_adj):
        above_mi = mi_v > mi_ceil_blk
        kept = abs(b_v) > 1e-8
        if above_mi and kept:
            verdicts.append("SIGNAL_LINEAR")
        elif above_mi and not kept:
            verdicts.append("NONLINEAR_CANDIDATE")
        elif kept and pbh < 0.05:
            verdicts.append("LINEAR_KEEP_BH_PASS")
        elif kept:
            verdicts.append("LINEAR_KEEP_BH_FAIL")
        else:
            verdicts.append("NOISE_OR_TWIN")

    summary = (
        pl.DataFrame({
            "feature": feature_cols,
            "mi_nats": np.round(mi_scores, 4),
            "mi_ceil_blk95": round(mi_ceil_blk, 4),
            "spearman_rho": np.round(rhos, 4),
            "p_bh_adj": np.round(p_bh_adj, 5),
            "lasso_beta": np.round(betas, 4),
            "kept": np.abs(betas) > 1e-8,
            "verdict": verdicts,
            "closest_twin": twins,
        })
        .sort("mi_nats", descending=True)
    )

    n_bh = int(np.sum(p_bh_adj < 0.05))
    decision = "Proceed to next step" if n_bh > 0 else "Rejected"

    return CheckResult(
        pattern_code="02_01",
        pattern_name="MI + Spearman BH-FDR + LassoCV",
        gate_tier="SCREEN",
        m=len(feature_cols),
        bh_method="src.stats_validation.benjamini_hochberg(alpha=0.05)",
        bh_pass_count=n_bh,
        decision=decision,
        next_spec=default_next_02(req),
        n_rows=panel.height,
        n_cols=len(feature_cols),
        metrics={
            "k_neighbors": req.k_neighbors,
            "n_perm": req.n_perm,
            "block_len": req.block_len,
            "apply_log1p": apply_log1p,
            "mi_ceil_blk95": round(mi_ceil_blk, 4),
            "lasso_alpha": round(alpha_star, 5),
            "kept_count": int((np.abs(betas) > 1e-8).sum()),
            "cv_r2_mean": round(float(oof_r2.mean()), 4),
            "cv_r2_folds": [round(float(x), 3) for x in oof_r2],
            "kappa": round(kappa, 2),
        },
        features_df=summary,
    )
