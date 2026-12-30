from __future__ import annotations

import numpy as np
import polars as pl
from scipy.cluster.hierarchy import fcluster, linkage
from scipy.spatial.distance import squareform
from sklearn.decomposition import FastICA
from sklearn.preprocessing import StandardScaler

from src.discovery.contracts import CheckResult, DiscoveryRequest


def default_next_012(override: str | None = None) -> str:
    if override:
        return override
    return (
        "scope=same_universe | assets=macro_universe_1d (22 ETFs, ON vs ID, N=44) | "
        "time_axis=1d [2024-2025 IS] | params=compare ON vs ID factor loadings, m=0"
    )


def run_structure_012(macro_is: pl.DataFrame, req: DiscoveryRequest) -> CheckResult:
    """Structure 012 (legacy 01_02): Overnight (C_{t-1}->O_t) vs Intraday (O_t->C_t) split SVD (N=44, m=0)."""
    split_long = (
        macro_is.sort(["symbol", "date"])
        .with_columns([
            pl.col("close").shift(1).over("symbol").alias("prev_close"),
        ])
        .with_columns([
            (pl.col("open") / pl.col("prev_close")).log().alias("on_ret"),
            (pl.col("close") / pl.col("open")).log().alias("id_ret"),
        ])
        .filter((pl.col("date") >= req.is_start) & (pl.col("date") < req.lockbox_date))
        .drop_nulls(["on_ret", "id_ret"])
    )

    on_wide = (
        split_long.pivot(on="symbol", index="date", values="on_ret")
        .rename({c: f"{c}_ON" for c in split_long["symbol"].unique().to_list()})
    )
    id_wide = (
        split_long.pivot(on="symbol", index="date", values="id_ret")
        .rename({c: f"{c}_ID" for c in split_long["symbol"].unique().to_list()})
    )

    panel = on_wide.join(id_wide, on="date", how="inner").drop_nulls().sort("date")
    assert panel.filter(pl.col("date") >= req.lockbox_date).height == 0, "Lockbox breach in structure_012!"

    features = [c for c in panel.columns if c != "date"]
    X = StandardScaler().fit_transform(panel.select(features).to_numpy().astype(float))
    T, N = X.shape

    _, S, Vt = np.linalg.svd(X, full_matrices=False)
    eigvals = (S ** 2) / T
    lambda_plus = float((1.0 + np.sqrt(N / T)) ** 2)
    n_signal = int(np.sum(eigvals > lambda_plus))
    explained_var_pct = float(eigvals[:n_signal].sum() / eigvals.sum() * 100.0) if n_signal > 0 else 0.0

    pcs = []
    for k, ev in enumerate(eigvals[: min(10, N)], 1):
        loadings = Vt[k - 1]
        on_share = float(np.sum(loadings[[i for i, f in enumerate(features) if f.endswith("_ON")]] ** 2))
        pcs.append({
            "pc": k,
            "eig": round(float(ev), 3),
            "var_pct": round(float(ev / eigvals.sum() * 100.0), 1),
            "on_var_share_pct": round(on_share * 100.0, 1),
            "tag": "SIGNAL" if ev > lambda_plus else "NOISE",
        })

    corr = np.corrcoef(X, rowvar=False)
    dist = np.sqrt(np.clip(0.5 * (1.0 - corr), 0.0, 1.0))
    Z = linkage(squareform(dist, checks=False), method="ward")
    k_clusters = max(4, min(8, n_signal + 2))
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
        pattern_code="01_02",
        pattern_name="Overnight vs. Intraday Split SVD + MP + FastICA + Ward",
        gate_tier="STRUCTURE",
        m=0,
        decision=decision,
        next_spec=default_next_012(req.next_01),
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
