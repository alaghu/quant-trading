#!/usr/bin/env python3
"""Unified lean manual pattern scan: 01_01 (Structure, m=0) + 02_01 (Attribution).

Strictly In-Sample (2024-01-02 -> 2025-12-31; 2026+ sealed).
No scheduler, no LLM calls, no TrialLedger automation.

Usage:
    /opt/homebrew/bin/uv run --project /Users/alaghu/quant-trading python scripts/pattern_scan.py
    /opt/homebrew/bin/uv run --project /Users/alaghu/quant-trading python scripts/pattern_scan.py --target QQQ --mode next_day_ret
    /opt/homebrew/bin/uv run --project /Users/alaghu/quant-trading python scripts/pattern_scan.py --target GLD --mode same_day_hedge
"""

from __future__ import annotations
import os

import json
import sys
from pathlib import Path
_REPO_ROOT = str(Path(__file__).resolve().parent.parent)
if _REPO_ROOT not in sys.path:
    sys.path.insert(0, _REPO_ROOT)
from src.discovery.contracts import DiscoveryRequest
from src.discovery.pods import load_macro_is
from src.discovery.registry import REGISTRY, STRUCTURE_RUNNER, list_modes_manifest

import argparse
from datetime import date
import sys
import ast
import io
import re
import time
from contextlib import redirect_stdout
from pathlib import Path

import numpy as np
import polars as pl
from scipy import stats
from scipy.cluster.hierarchy import fcluster, linkage
from scipy.spatial.distance import squareform
from sklearn.decomposition import FastICA
from sklearn.feature_selection import mutual_info_regression
from sklearn.linear_model import LassoCV
from sklearn.model_selection import TimeSeriesSplit, cross_val_score
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))
import sys
ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
from src.stats_validation import benjamini_hochberg
from src.pattern_scan_db import log_pattern_run
DATA_DIR = PROJECT_ROOT / "data"
MACRO_PATH = DATA_DIR / "macro_universe_1d.parquet"
US_EQUITIES_PATH = DATA_DIR / "us_equities_1d.parquet"

# Next experiment overrides: scope=<same_universe|new_universe> | assets=... | time_axis=... | params=...
NEXT_CFG: dict[str, str | None] = {"override_01": None, "override_02": None}
RUN_META: dict[str, dict] = {}

class _TeeStdout:
    def __init__(self, primary, buf):
        self._primary = primary
        self._buf = buf
    def write(self, s):
        self._buf.write(s)
        return self._primary.write(s)
    def flush(self):
        self._buf.flush()
        return self._primary.flush()
    def __getattr__(self, name):
        return getattr(self._primary, name)

def _tee_call(fn, *args, **kwargs):
    buf = io.StringIO()
    tee = _TeeStdout(sys.stdout, buf)
    with redirect_stdout(tee):
        result = fn(*args, **kwargs)
    return result, buf.getvalue()

def _parse_01_details(text: str) -> dict:
    details: dict = {}
    m_var = re.search(r"explaining\s+([0-9.]+)%\s*var", text)
    if m_var:
        details["explained_var_pct"] = float(m_var.group(1))
    pcs = []
    for m in re.finditer(r"^\s*PC\s+(\d+):\s*eig=\s*([0-9.]+)\s*\(\s*([0-9.]+)%\)\s*\[(\w+)\]", text, re.M):
        pcs.append({
            "pc": int(m.group(1)),
            "eig": float(m.group(2)),
            "var_pct": float(m.group(3)),
            "tag": m.group(4),
        })
    if pcs:
        details["pcs"] = pcs
    clusters = {}
    for m in re.finditer(r"^\s*(C\d+):\s*(\[[^\]]+\])", text, re.M):
        try:
            clusters[m.group(1)] = ast.literal_eval(m.group(2))
        except (ValueError, SyntaxError):
            clusters[m.group(1)] = m.group(2)
    if clusters:
        details["clusters"] = clusters
    ica = {}
    for m in re.finditer(r"^\s*(IC\d+):\s*(.+)$", text, re.M):
        weights = {}
        for part in m.group(2).split(","):
            if ":" in part:
                sym, val = part.split(":", 1)
                try:
                    weights[sym.strip()] = float(val.strip())
                except ValueError:
                    pass
        ica[m.group(1)] = weights
    if ica:
        details["ica_components"] = ica
    return details


def default_next_01() -> str:
    if NEXT_CFG["override_01"]:
        return NEXT_CFG["override_01"]
    return (
        "scope=same_universe | assets=macro_universe_1d (22 ETFs, ON vs ID, N=44) | "
        "time_axis=1d [2024-2025 IS] | params=split=overnight_vs_intraday, m=0"
    )

def default_next_02(
    target_symbol: str,
    target_mode: str,
    k_neighbors: int,
    block_len: int,
    apply_log1p: bool,
) -> str:
    if NEXT_CFG["override_02"]:
        return NEXT_CFG["override_02"]
    if target_mode == "next_day_ret":
        assets = f"macro_universe_1d (target={target_symbol})"
        params = f"mode=next_day_abs_ret, log1p=True, k={k_neighbors}, block_len={block_len}"
    else:
        alt_target = "TLT" if target_symbol != "TLT" else "GLD"
        assets = f"macro_universe_1d (target={alt_target}, cluster_rep)"
        params = f"mode={target_mode}, log1p={apply_log1p}, k={k_neighbors}, block_len={block_len}"
    return (
        f"scope=same_universe | assets={assets} | "
        f"time_axis=1d [2024-2025 IS] | params={params}"
    )

IS_START = date(2024, 1, 2)
LOCKBOX_DATE = date(2026, 1, 1)  # Strictly excluded: date < LOCKBOX_DATE
DEFAULT_PEERS = ["TLT", "HYG", "UUP", "GLD", "USO", "IWM", "SMH"]


def load_macro_is() -> pl.DataFrame:
    """Load macro panel strictly before 2026-01-01, honoring CDX_SOURCE_PATH."""
    env_path = os.environ.get("CDX_SOURCE_PATH", "").strip()
    target = Path(env_path) if env_path and Path(env_path).exists() else MACRO_PATH
    cols = pl.scan_parquet(target).collect_schema().names()
    df = pl.read_parquet(target)
    if "date" not in cols and "timestamp" in cols:
        df = df.with_columns(pl.col("timestamp").dt.date().alias("date"))
    elif "date" in cols:
        if df.schema.get("date") == pl.String:
            df = df.with_columns(pl.col("date").str.to_date(strict=False))
        else:
            df = df.with_columns(pl.col("date").cast(pl.Date, strict=False))
    sort_cols = ["symbol", "date"] if "symbol" in df.columns else ["date"]
    df = (
        df.with_columns(pl.col("date").cast(pl.Date))
        .filter(pl.col("date") < LOCKBOX_DATE)
        .sort(sort_cols)
        .unique(subset=sort_cols, keep="last")
    )
    assert df.filter(pl.col("date") >= LOCKBOX_DATE).height == 0, "Lockbox breach in macro_universe_1d!"
    return df


def compute_breadth_is() -> pl.DataFrame | None:
    """Compute Stockbee 10-day breadth log-diff strictly before 2026-01-01."""
    if not US_EQUITIES_PATH.exists():
        return None
    cols = pl.scan_parquet(US_EQUITIES_PATH).collect_schema().names()
    date_expr = (
        pl.col("date").cast(pl.Date)
        if "date" in cols
        else pl.col("timestamp").dt.date()
    )
    return (
        pl.scan_parquet(US_EQUITIES_PATH)
        .with_columns(date_expr.alias("date"))
        .filter((pl.col("date") >= date(2023, 12, 1)) & (pl.col("date") < LOCKBOX_DATE))
        .sort(["symbol", "date"])
        .with_columns(pl.col("close").pct_change().over("symbol").alias("pct_ret"))
        .group_by("date")
        .agg([
            (pl.col("pct_ret") >= 0.04).sum().cast(pl.Float64).alias("up_4pct"),
            (pl.col("pct_ret") <= -0.04).sum().cast(pl.Float64).alias("dn_4pct"),
        ])
        .sort("date")
        .with_columns(
            (pl.col("up_4pct").rolling_sum(10) / (pl.col("dn_4pct").rolling_sum(10) + 1.0))
            .log()
            .diff()
            .alias("BREADTH_10D")
        )
        .filter((pl.col("date") >= IS_START) & (pl.col("date") < LOCKBOX_DATE))
        .select(["date", "BREADTH_10D"])
        .drop_nulls()
        .collect()
    )


def run_structure_01(macro_is: pl.DataFrame) -> None:
    """01_01: SVD + Marchenko-Pastur + Ward clusters + FastICA (m = 0)."""
    ret_panel = (
        macro_is.sort(["symbol", "date"])
        .with_columns(pl.col("close").log().diff().over("symbol").alias("log_ret"))
        .filter((pl.col("date") >= IS_START) & (pl.col("date") < LOCKBOX_DATE))
        .drop_nulls("log_ret")
        .pivot(on="symbol", index="date", values="log_ret")
        .drop_nulls()
        .sort("date")
    )

    breadth = compute_breadth_is()
    panel = ret_panel.join(breadth, on="date", how="inner").sort("date") if breadth is not None else ret_panel
    features = [c for c in panel.columns if c != "date"]
    X = StandardScaler().fit_transform(panel.select(features).to_numpy().astype(float))
    T, N = X.shape

    _, S, _ = np.linalg.svd(X, full_matrices=False)
    eigvals = (S ** 2) / T
    lambda_plus = (1.0 + np.sqrt(N / T)) ** 2
    n_signal = int(np.sum(eigvals > lambda_plus))

    print(f"\n=== 01_01 - SVD-Fast ICA | STRUCTURE | T={T}, N={N}, lambda_+={lambda_plus:.3f} ===")
    decision_01 = "Proceed to next step" if int(n_signal) > 0 else "Rejected"
    next_pat_01 = default_next_01()
    RUN_META["01_01"] = {
        "pattern_code": "01_01",
        "pattern_name": "01_01 - SVD-Fast ICA",
        "gate_tier": "STRUCTURE",
        "m": 0,
        "bh_method": "N/A",
        "bh_pass_count": None,
        "decision": decision_01,
        "next_spec_raw": next_pat_01,
        "n_rows": int(T),
        "n_cols": int(N),
        "lambda_plus": round(float(lambda_plus), 6),
        "n_signal": int(n_signal),
    }
    print(f"Gate: gate_tier=STRUCTURE | m=0 | BH-FDR=N/A (MP lambda_+={lambda_plus:.3f}) | bh_pass=N/A")
    print(f"DECISION: >>> {decision_01.upper()} <<<")
    print(f"Next: {next_pat_01}")
    print(f"Signal PCs above MP ceiling: {n_signal} (explaining {eigvals[:n_signal].sum() / eigvals.sum() * 100:.1f}% var)")
    for k, ev in enumerate(eigvals[: min(8, N)], 1):
        tag = "SIGNAL" if ev > lambda_plus else "NOISE"
        print(f"  PC{k:2d}: eig={ev:6.3f} ({ev / eigvals.sum() * 100:5.1f}%) [{tag}]")

    corr = np.corrcoef(X, rowvar=False)
    dist = np.sqrt(np.clip(0.5 * (1.0 - corr), 0.0, 1.0))
    Z = linkage(squareform(dist, checks=False), method="ward")
    k_clusters = max(4, min(7, n_signal + 2))
    clusters = fcluster(Z, t=k_clusters, criterion="maxclust")
    print(f"\nWard Clusters (k={k_clusters}):")
    for cid in sorted(set(clusters)):
        print(f"  C{cid}: {[f for f, c in zip(features, clusters) if c == cid]}")

    if n_signal >= 2:
        ica = FastICA(n_components=n_signal, whiten="unit-variance", max_iter=1000, random_state=42)
        ica.fit(X)
        print(f"\nFastICA ({n_signal} independent shocks, top 4 loadings):")
        for k in range(n_signal):
            top4 = sorted(zip(features, ica.mixing_[:, k]), key=lambda x: -abs(x[1]))[:4]
            print(f"  IC{k + 1}: " + ", ".join(f"{name}:{val:+.3f}" for name, val in top4))


def circular_block_permute(arr: np.ndarray, rng: np.random.Generator, block_len: int) -> np.ndarray:
    n = len(arr)
    shifted = np.roll(arr, int(rng.integers(0, n)))
    n_blk = int(np.ceil(n / block_len))
    order = rng.permutation(n_blk)
    return np.concatenate([shifted[i * block_len : min((i + 1) * block_len, n)] for i in order])[:n]


def run_attribution_02(
    macro_is: pl.DataFrame,
    target_symbol: str,
    target_mode: str,
    k_neighbors: int,
    n_perm: int,
    block_len: int,
    use_log1p: bool,
) -> pl.DataFrame:
    """02_01: MI (matching-k block-perm ceiling) + Spearman BH-FDR + TimeSeriesSplit LassoCV."""
    all_syms = sorted(macro_is["symbol"].unique().to_list())
    if target_symbol not in all_syms:
        raise ValueError(f"{target_symbol} not found in macro_universe_1d. Available: {all_syms}")

    rets_long = macro_is.sort(["symbol", "date"]).with_columns(
        (pl.col("close").log().diff().over("symbol") * 100.0).alias("log_ret_pct")
    )

    if target_mode in ("next_day_abs_ret", "next_day_ret"):
        tgt = (
            rets_long.filter(pl.col("symbol") == target_symbol)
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
                (pl.col("log_ret_pct").abs() if target_mode == "next_day_abs_ret" else pl.col("log_ret_pct")).alias("y"),
            ])
            .select(["date", "y", "ret_1d", "ret_5d", "ret_20d", "dist_sma20", "range_pct", "rv_5", "rv_20", "ibs", "rvol_20"])
        )
        peers_use = [s for s in DEFAULT_PEERS if s in all_syms and s != target_symbol]
        peers_wide = (
            rets_long.filter(pl.col("symbol").is_in(peers_use))
            .pivot(on="symbol", index="date", values="log_ret_pct")
            .sort("date")
            .with_columns([pl.col(s).shift(1).alias(f"{s}_r1") for s in peers_use])
            .select(["date"] + [f"{s}_r1" for s in peers_use])
        )
        panel = tgt.join(peers_wide, on="date", how="inner")
    elif target_mode == "same_day_hedge":
        wide = rets_long.pivot(on="symbol", index="date", values="log_ret_pct").sort("date").rename({target_symbol: "y"})
        panel = wide.select(["date", "y"] + [s for s in all_syms if s != target_symbol])
    else:
        raise ValueError(f"Unsupported mode: {target_mode}")

    panel = panel.filter((pl.col("date") >= IS_START) & (pl.col("date") < LOCKBOX_DATE)).drop_nulls().sort("date")
    assert panel.filter(pl.col("date") >= LOCKBOX_DATE).height == 0, "Lockbox breach in 02_01 panel!"

    feature_cols = [c for c in panel.columns if c not in ("date", "y")]
    X_raw = panel.select(feature_cols).to_numpy().astype(float)
    y_raw = panel["y"].to_numpy().astype(float)
    apply_log1p = use_log1p and target_mode == "next_day_abs_ret"
    y_fit = np.log1p(y_raw) if apply_log1p else y_raw
    X_std = StandardScaler().fit_transform(X_raw)

    # 1. Mutual Information + matching-k block-permutation ceiling
    mi_scores = mutual_info_regression(X_std, y_fit, n_neighbors=k_neighbors, random_state=42)
    rng = np.random.default_rng(42)
    null_max_blk = [
        float(
            np.max(
                mutual_info_regression(
                    X_std,
                    circular_block_permute(y_fit, rng, block_len),
                    n_neighbors=k_neighbors,
                    random_state=1000 + i,
                )
            )
        )
        for i in range(n_perm)
    ]
    mi_ceil_blk = float(np.percentile(null_max_blk, 95))

    # 2. Spearman + BH-FDR across P features
    rhos, p_raws = [], []
    for j in range(X_std.shape[1]):
        r, p = stats.spearmanr(X_std[:, j], y_raw)  # log1p is monotone, same rank order
        rhos.append(0.0 if np.isnan(r) else float(r))
        p_raws.append(1.0 if np.isnan(p) else float(p))
    bh_pass, p_bh_adj = benjamini_hochberg(p_raws, alpha=0.05)

    # 3. Causal TimeSeriesSplit(5) LassoCV inside Pipeline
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

    # 4. Collinearity kappa & strongest twin per feature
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
            "m": [len(feature_cols)] * len(feature_cols),
            "gate_tier": ["SCREEN"] * len(feature_cols),
            "raw_test": ["Spearman rho=0"] * len(feature_cols),
            "p_raw": np.round(p_raws, 5),
            "p_bh_adj": np.round(p_bh_adj, 5),
            "bh_pass": bh_pass.astype(bool),
            "companion_check": [
                f"MI={mv:.4f}{'>' if mv > mi_ceil_blk else '<='}{mi_ceil_blk:.4f} | beta={bv:+.4f} | twin={tw}"
                for mv, bv, tw in zip(mi_scores, betas, twins)
            ],
            "lasso_beta": np.round(betas, 4),
            "kept": np.abs(betas) > 1e-8,
            "verdict": verdicts,
            "closest_twin": twins,
        })
        .sort("mi_nats", descending=True)
    )

    print(
        f"\n=== 02_01 - Mutual Information-LassoCV | SCREEN | {target_symbol} · {target_mode} "
        f"(T={panel.height}, P={len(feature_cols)}, k={k_neighbors}, log1p={apply_log1p}) ==="
    )
    print(f"MI 95th-pct {block_len}d block-perm bar (N_PERM={n_perm}, k={k_neighbors}): {mi_ceil_blk:.4f} nats")
    print(f"LassoCV alpha*={alpha_star:.5f} | Kept={int((np.abs(betas) > 1e-8).sum())}/{len(feature_cols)} | CV R^2={oof_r2.mean():+.4f} {np.round(oof_r2, 3).tolist()}")
    print(f"Global SVD kappa(X_std): {kappa:.2f}")
    n_bh = int(bh_pass.sum())
    decision_02 = "Proceed to next step" if n_bh > 0 else "Rejected"
    next_pat_02 = default_next_02(target_symbol, target_mode, k_neighbors, block_len, apply_log1p)
    RUN_META["02_01"] = {
        "pattern_code": "02_01",
        "pattern_name": "02_01 - Mutual Information-LassoCV",
        "gate_tier": "SCREEN",
        "m": int(len(feature_cols)),
        "bh_method": "src.stats_validation.benjamini_hochberg(alpha=0.05)",
        "bh_pass_count": n_bh,
        "decision": decision_02,
        "next_spec_raw": next_pat_02,
        "n_rows": int(panel.height),
        "n_cols": int(len(feature_cols)),
        "target_symbol": str(target_symbol),
        "target_mode": str(target_mode),
        "k_neighbors": int(k_neighbors),
        "block_len": int(block_len),
        "n_perm": int(n_perm),
        "log1p": bool(apply_log1p),
        "mi_ceil_blk95": round(float(mi_ceil_blk), 6),
        "alpha_star": round(float(alpha_star), 8),
        "kept_count": int((np.abs(betas) > 1e-8).sum()),
        "cv_r2_mean": round(float(oof_r2.mean()), 6),
        "cv_r2_folds": [round(float(x), 6) for x in oof_r2.tolist()],
        "kappa": round(float(kappa), 6),
        "n_mi_candidates": int(sum(v == "NONLINEAR_CANDIDATE" for v in verdicts)),
        "n_signal_linear": int(sum(v == "SIGNAL_LINEAR" for v in verdicts)),
    }
    print(f"Gate: gate_tier=SCREEN | m={len(feature_cols)} | BH-FDR=src.stats_validation.benjamini_hochberg(alpha=0.05) | bh_pass={n_bh}/{len(feature_cols)}")
    print(f"DECISION: >>> {decision_02.upper()} <<<")
    print(f"Next: {next_pat_02}")
    with pl.Config(tbl_rows=40, tbl_cols=-1, tbl_width_chars=240):
        print(summary)
    return summary


from datetime import date
import numpy as np
import polars as pl
from scipy import stats
from src.stats_validation import benjamini_hochberg

LOCKBOX_DATE = date(2026, 1, 1)
STAIRCASE_FACTORS = ["TLT", "GLD", "UUP", "BREADTH_10D"]

def _unpack_bh_result(bh_res, raw_pvals):
    if isinstance(bh_res, dict):
        p_adj = bh_res.get("p_adj", bh_res.get("adjusted_p_values", raw_pvals))
        rej = bh_res.get("reject", [float(p) < 0.05 for p in p_adj])
    elif isinstance(bh_res, tuple):
        a, b = bh_res[0], bh_res[1]
        rej, p_adj = (a, b) if np.asarray(a).dtype == bool else (b, a)
    else:
        p_adj = bh_res
        rej = [float(p) < 0.05 for p in p_adj]
    return np.asarray(p_adj, dtype=float), np.asarray(rej, dtype=bool)

def run_quantile_staircase(
    panel_df: pl.DataFrame,
    target_col: str = "target_ret",
    factors: list[str] = STAIRCASE_FACTORS,
    n_bins: int = 5,
    n_boot: int = 2000,
    block_len: int = 10,
    seed: int = 42,
    alpha: float = 0.05,
) -> tuple[pl.DataFrame, dict]:
    """Run m=len(factors) 5-bucket quantile staircase, BH-FDR, and 10d circular block bootstrap."""
    sub = panel_df.filter(pl.col("date") < LOCKBOX_DATE).sort("date")
    y = sub[target_col].to_numpy().astype(float)
    q_labels = [f"Q{i+1}" for i in range(n_bins)]

    rows = []
    for f in factors:
        x = sub[f].to_numpy().astype(float)
        rho, p_raw = stats.spearmanr(x, y)
        ranks = np.minimum(
            np.floor(stats.rankdata(x, method="average") * n_bins / (len(x) + 1)).astype(int),
            n_bins - 1,
        )
        q_means = np.array([float(y[ranks == k].mean()) for k in range(n_bins)])
        is_mono = bool(np.all(np.diff(q_means) >= 0) or np.all(np.diff(q_means) <= 0))
        rows.append({
            "factor": f,
            "T": int(len(y)),
            "spearman_rho": float(rho),
            "p_raw_2sided": float(p_raw),
            "q1_mean": float(q_means[0]),
            "q5_mean": float(q_means[-1]),
            "q5_minus_q1": float(q_means[-1] - q_means[0]),
            "strict_monotonic": is_mono,
            "q_labels": ",".join(q_labels),
        })

    out = pl.DataFrame(rows).sort("p_raw_2sided")
    raw_p = out["p_raw_2sided"].to_list()
    p_adj, rej = _unpack_bh_result(benjamini_hochberg(raw_p, alpha=alpha), raw_p)
    out = out.with_columns([
        pl.Series("p_bh_adj", p_adj),
        pl.Series("bh_pass", rej),
    ])

    boot_summary = {}
    if "BREADTH_10D" in factors:
        b = sub["BREADTH_10D"].to_numpy().astype(float)
        med_cut = float(np.median(b))
        is_cool = b <= med_cut
        T_cal = len(y)
        rng = np.random.default_rng(seed)
        n_blocks = int(np.ceil(T_cal / block_len))
        starts = rng.integers(0, T_cal, size=(n_boot, n_blocks))
        idx = ((starts[:, :, None] + np.arange(block_len)[None, None, :]) % T_cal).reshape(n_boot, -1)[:, :T_cal]

        y_c = np.where(is_cool, y, 0.0)
        n_c = is_cool.astype(float)
        y_h = np.where(~is_cool, y, 0.0)
        n_h = (~is_cool).astype(float)

        boot_diff = (
            np.sum(y_c[idx], axis=1) / np.maximum(np.sum(n_c[idx], axis=1), 1.0)
            - np.sum(y_h[idx], axis=1) / np.maximum(np.sum(n_h[idx], axis=1), 1.0)
        )
        ci_lo, ci_hi = np.percentile(boot_diff, [2.5, 97.5])
        boot_summary = {
            "med_cut": med_cut,
            "obs_diff": float(y[is_cool].mean() - y[~is_cool].mean()),
            "ci95_lo": float(ci_lo),
            "ci95_hi": float(ci_hi),
            "p_boot_gt0": float(np.mean(boot_diff > 0)),
        }
    return out, boot_summary


def _build_staircase_panel(macro_is: pl.DataFrame, target_symbol: str, target_ret_mode: str) -> pl.DataFrame:
    """Build IS (< 2026-01-01) panel for Method 03 quantile staircase."""
    rets = (
        macro_is.sort(["symbol", "date"])
        .with_columns(pl.col("close").log().diff().over("symbol").alias("log_ret"))
        .filter(pl.col("date") < LOCKBOX_DATE)
    )
    macro_wide = rets.pivot(on="symbol", index="date", values="log_ret").sort("date")
    tgt_ret = (
        rets.filter((pl.col("symbol") == target_symbol) & (pl.col("date") >= IS_START))
        .sort("date")
        .with_columns(pl.col("log_ret").shift(-1).alias("next_log_ret"))
    )
    if target_ret_mode == "abs_ret_log1p":
        tgt_expr = pl.col("next_log_ret").abs().log1p().alias("target_ret")
    elif target_ret_mode == "realized_vol_chg":
        tgt_expr = (
            pl.col("log_ret").rolling_std(5).shift(-1) - pl.col("log_ret").rolling_std(5)
        ).alias("target_ret")
    else:
        tgt_expr = pl.col("next_log_ret").alias("target_ret")

    panel = (
        tgt_ret.with_columns(tgt_expr)
        .select(["date", "target_ret"])
        .join(
            macro_wide.select([c for c in ["date", "TLT", "GLD", "UUP"] if c in macro_wide.columns]),
            on="date",
            how="left",
        )
    )
    if "compute_breadth_is" in globals() or "def compute_breadth_is(" in src:
        breadth = compute_breadth_is()
        if breadth is not None:
            panel = panel.join(
                breadth.with_columns(pl.col("BREADTH_10D").shift(1)),
                on="date",
                how="left",
            )
    return panel.filter(pl.col("date") < LOCKBOX_DATE).drop_nulls().sort("date")


def main() -> None:
    parser = argparse.ArgumentParser(description="Unified lean manual pattern scan (01_01 + 02_01, IS only).")
    parser.add_argument("--target", default="QQQ", help="Target ETF symbol in macro_universe_1d.parquet")
    parser.add_argument(
        "--mode",
        default="next_day_abs_ret",
        choices=list(REGISTRY.keys()),
    )
    parser.add_argument("--k-neighbors", type=int, default=15, help="k for mutual_info_regression & matching null bar")
    parser.add_argument("--n-perm", type=int, default=100, help="Block-permutation draws for MI noise ceiling")
    parser.add_argument("--block-len", type=int, default=10, help="Block length (days) for circular block permutation")
    parser.add_argument("--target-ret-mode", default="signed_ret", choices=["signed_ret", "abs_ret_log1p", "realized_vol_chg"])
    parser.add_argument("--next-03", default="scope=same_universe | assets=macro_universe_1d | time_axis=1d [2024-2025 IS] | params=qcut=5, m=4, block_boot=2000")
    parser.add_argument("--no-log1p", action="store_true", help="Disable log1p(y) compression on next_day_abs_ret")
    parser.add_argument("--next-01", default=None, help="Override 01_01 next experiment spec")
    parser.add_argument("--next-02", default=None, help="Override 02_01 next experiment spec")
    parser.add_argument("--source", default="manual", choices=["manual", "cron"], help="Tag run origin for DB/JSONL queries")
    parser.add_argument("--no-db", action="store_true", help="Skip writing SQLite/JSONL history for this run")
    parser.add_argument("--lockbox-date", default="2026-01-01", help="IS/OOS firewall cutoff (must remain <= 2026-01-01)")
    parser.add_argument("--list-modes", action="store_true", help="Print JSON manifest of registered discovery modes and exit")
    args = parser.parse_args()
    if args.lockbox_date > "2026-01-01":
        raise SystemExit(f"Lockbox breach: --lockbox-date {args.lockbox_date} exceeds 2026-01-01")
    if args.list_modes:
        print(json.dumps(list_modes_manifest(), indent=2))
        return
    NEXT_CFG["override_01"] = args.next_01
    NEXT_CFG["override_02"] = args.next_02

    macro_is = load_macro_is()

    if args.mode == "staircase":
        panel_sc = _build_staircase_panel(macro_is, args.target.upper(), args.target_ret_mode)
        factors_avail = [f for f in STAIRCASE_FACTORS if f in panel_sc.columns]
        sc_df, boot_info = run_quantile_staircase(panel_sc, target_col="target_ret", factors=factors_avail)
        bh_cnt = int(sc_df["bh_pass"].sum()) if sc_df.height else 0
        decision = "Proceed to next step" if bh_cnt > 0 else "Rejected"
        sc_dir = DATA_DIR / "pattern_staircase_runs"
        sc_dir.mkdir(parents=True, exist_ok=True)
        out_path = sc_dir / f"staircase_{args.target.lower()}_{args.target_ret_mode}_2024_2025_IS.csv"
        sc_df.write_csv(out_path)
        print(f"Gate: gate_tier=STRATEGY | m={sc_df.height} | BH-FDR=benjamini_hochberg(alpha=0.05) | bh_pass={bh_cnt}/{sc_df.height}")
        print(f"DECISION: >>> {decision.upper()} <<<")
        print(f"Next: {args.next_03}")
        if boot_info:
            print(f"Bootstrap 10d: diff={boot_info['obs_diff']:+.5f} | 95% CI=[{boot_info['ci95_lo']:+.5f}, {boot_info['ci95_hi']:+.5f}] | P(>0)={boot_info['p_boot_gt0']:.3%}")
        print(f"Saved staircase summary -> {out_path}")
        return
    _src_name = Path(os.environ.get("CDX_SOURCE_PATH", "") or str(MACRO_PATH)).name
    print(f"Input: {_src_name} | IS cutoff < {LOCKBOX_DATE} (2026+ SEALED)")
    RUN_META.clear()
    t0_run = time.perf_counter()
    req = DiscoveryRequest(
        target=args.target.upper(),
        mode=args.mode,
        k_neighbors=args.k_neighbors,
        n_perm=args.n_perm,
        block_len=args.block_len,
        use_log1p=not args.no_log1p,
        target_ret_mode=args.target_ret_mode,
        next_01=args.next_01,
        next_02=args.next_02,
        next_03=args.next_03,
        source=args.source,
    )
    res_01 = STRUCTURE_RUNNER(macro_is, req)
    RUN_META["01_01"] = {
        "pattern_code": res_01.pattern_code,
        "pattern_name": res_01.pattern_name,
        "gate_tier": res_01.gate_tier,
        "m": res_01.m,
        "decision": res_01.decision,
        "next_spec_raw": res_01.next_spec,
        "n_rows": res_01.n_rows,
        "n_cols": res_01.n_cols,
        **res_01.metrics,
    }
    print(f"Gate: gate_tier={res_01.gate_tier} | m={res_01.m} | BH-FDR=N/A (MP lambda_+={res_01.metrics['lambda_plus']:.3f}) | bh_pass=N/A | decision={res_01.decision}")
    print(f"  Next: {res_01.next_spec}")

    spec = REGISTRY[args.mode]
    if spec.runner is None:
        raise ValueError(f"Mode '{args.mode}' is not wired to a src.discovery runner.")
    res_02 = spec.runner(macro_is, req)
    RUN_META["02_01"] = {
        "pattern_code": res_02.pattern_code,
        "pattern_name": res_02.pattern_name,
        "gate_tier": res_02.gate_tier,
        "m": res_02.m,
        "bh_method": res_02.bh_method,
        "bh_pass_count": res_02.bh_pass_count,
        "decision": res_02.decision,
        "next_spec_raw": res_02.next_spec,
        "n_rows": res_02.n_rows,
        "n_cols": res_02.n_cols,
        **res_02.metrics,
    }
    print(f"Gate: gate_tier={res_02.gate_tier} | m={res_02.m} | BH-FDR={res_02.bh_method} | bh_pass={res_02.bh_pass_count}/{res_02.m} | decision={res_02.decision}")
    print(f"  Next: {res_02.next_spec}")
    summary = res_02.features_df
    out_path = DATA_DIR / f"pattern_scan_{args.target.lower()}_{args.mode}.csv"
    if summary is not None:
        summary.write_csv(out_path)
        print(f"\nSaved compact summary -> {out_path}")
    else:
        print(f"\n[INFO] Skipping CSV export for mode={args.mode} (no feature summary table)")
    if not args.no_db:
        run_id, db_path, jsonl_path = log_pattern_run(
            run_meta=RUN_META,
            summary_df=summary,
            input_file=MACRO_PATH.name,
            lockbox_date=str(LOCKBOX_DATE),
            cli_args=vars(args),
            csv_path=str(out_path),
            elapsed_sec=time.perf_counter() - t0_run,
            source_tag=args.source,
        )
        print(f"Saved run history -> {db_path} & {jsonl_path} (run_id={run_id})")


if __name__ == "__main__":
    main()
