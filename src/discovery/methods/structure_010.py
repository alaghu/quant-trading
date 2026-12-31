from __future__ import annotations

import numpy as np
import polars as pl
from scipy.cluster.hierarchy import fcluster, linkage
from scipy.spatial.distance import squareform
from sklearn.decomposition import FastICA
from sklearn.preprocessing import StandardScaler

from src.discovery.contracts import CheckResult, DiscoveryRequest
from src.discovery.pods import compute_breadth_is


def default_next_01(override: str | None = None) -> str:
    if override:
        return override
    return (
        "scope=same_universe | assets=macro_universe_1d (22 ETFs, ON vs ID, N=44) | "
        "time_axis=1d [2024-2025 IS] | params=split=overnight_vs_intraday, m=0"
    )


def run_structure_010(macro_is: pl.DataFrame, req: DiscoveryRequest) -> CheckResult:
    """Structure 010 (legacy 01_01): SVD + Marchenko-Pastur + Ward clusters + FastICA (m = 0)."""
    if {"symbol", "close"}.issubset(macro_is.columns):
        ret_panel = (
            macro_is.sort(["symbol", "date"])
            .with_columns(pl.col("close").log().diff().over("symbol").alias("log_ret"))
            .filter((pl.col("date") >= req.is_start) & (pl.col("date") < req.lockbox_date))
            .drop_nulls("log_ret")
            .pivot(on="symbol", index="date", values="log_ret")
            .drop_nulls()
            .sort("date")
        )
    else:
        ret_panel = (
            macro_is.filter((pl.col("date") >= req.is_start) & (pl.col("date") < req.lockbox_date))
            .drop_nulls()
            .sort("date")
        )

    breadth = compute_breadth_is(req.is_start, req.lockbox_date)
    panel = ret_panel.join(breadth, on="date", how="inner").sort("date") if breadth is not None else ret_panel
    features = [c for c in panel.columns if c != "date"]
    arr = panel.select(features).to_numpy().astype(float)
    if arr.shape[0] == 0 or arr.shape[1] == 0:
        raise ValueError(f"structure_010 empty panel for target={req.target} mode={req.mode}: shape={arr.shape}")
    X = StandardScaler().fit_transform(arr)
    T, N = X.shape

    _, S, _ = np.linalg.svd(X, full_matrices=False)
    eigvals = (S ** 2) / T
    lambda_plus = float((1.0 + np.sqrt(N / T)) ** 2)
    n_signal = int(np.sum(eigvals > lambda_plus))
    explained_var_pct = float(eigvals[:n_signal].sum() / eigvals.sum() * 100.0) if n_signal > 0 else 0.0

    pcs = [
        {
            "pc": k,
            "eig": round(float(ev), 3),
            "var_pct": round(float(ev / eigvals.sum() * 100.0), 1),
            "tag": "SIGNAL" if ev > lambda_plus else "NOISE",
        }
        for k, ev in enumerate(eigvals[: min(8, N)], 1)
    ]

    corr = np.corrcoef(X, rowvar=False)
    dist = np.sqrt(np.clip(0.5 * (1.0 - corr), 0.0, 1.0))
    Z = linkage(squareform(dist, checks=False), method="ward")
    k_clusters = max(4, min(7, n_signal + 2))
    clusters_arr = fcluster(Z, t=k_clusters, criterion="maxclust")
    clusters = {
        f"C{cid}": [f for f, c in zip(features, clusters_arr) if c == cid]
        for cid in sorted(set(clusters_arr))
    }

    ica_components: dict[str, dict[str, float]] = {}
    if n_signal >= 2:
        ica = FastICA(n_components=n_signal, whiten="unit-variance", max_iter=1000, random_state=42)
        ica.fit(X)
        for k in range(n_signal):
            top4 = sorted(zip(features, ica.mixing_[:, k]), key=lambda x: -abs(x[1]))[:4]
            ica_components[f"IC{k + 1}"] = {name: round(float(val), 3) for name, val in top4}

    decision = "Proceed to next step" if n_signal > 0 else "Rejected"

    return CheckResult(
        pattern_code="01_01",
        pattern_name="SVD + Marchenko-Pastur + FastICA + Ward",
        gate_tier="STRUCTURE",
        m=0,
        decision=decision,
        next_spec=default_next_01(req.next_01),
        n_rows=T,
        n_cols=N,
        metrics={
            "lambda_plus": round(lambda_plus, 3),
            "n_signal": n_signal,
            "explained_var_pct": round(explained_var_pct, 1),
            "pcs": pcs,
            "clusters": clusters,
            "ica_components": ica_components,
        },
    )
