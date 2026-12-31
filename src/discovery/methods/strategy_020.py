from __future__ import annotations

from pathlib import Path
import numpy as np
import polars as pl
from statsmodels.tsa.stattools import coint

from src.discovery.contracts import CheckResult, DiscoveryRequest
from src.stats_validation import benjamini_hochberg

LOCKBOX_MAX = "2025-12-31"
IS_START = "2024-01-02"
ROUND_TRIP_FEE = 0.0008  # 8 bps


def _ou_half_life(spread: np.ndarray) -> float:
    if len(spread) < 10:
        return float("inf")
    s_lag = spread[:-1]
    ds = spread[1:] - spread[:-1]
    var = float(np.var(s_lag))
    if var <= 1e-12:
        return float("inf")
    beta = float(np.cov(ds, s_lag, ddof=0)[0, 1] / var)
    if beta >= 0.0:
        return float("inf")
    return float(-np.log(2.0) / beta)


def run_lead_lag_coint(macro_is: pl.DataFrame, req: DiscoveryRequest) -> CheckResult:
    data_dir = Path(__file__).resolve().parents[3] / "data"
    basket_path = data_dir / "crypto_basket_12h.parquet"
    btc_path = data_dir / "btc_12h.parquet"

    pair_rows: list[dict] = []
    if basket_path.exists():
        df = pl.read_parquet(basket_path)
        ts_col = next((c for c in ("timestamp", "date", "ts") if c in df.columns), df.columns[0])
        sym_col = next((c for c in ("symbol", "ticker", "asset") if c in df.columns), None)
        px_col = next((c for c in ("close", "px", "price") if c in df.columns), None)

        if sym_col and px_col:
            df_is = df.filter(
                (pl.col(ts_col).cast(pl.Utf8).str.slice(0, 10) >= IS_START)
                & (pl.col(ts_col).cast(pl.Utf8).str.slice(0, 10) <= LOCKBOX_MAX)
            )
            wide = df_is.pivot(values=px_col, index=ts_col, on=sym_col).sort(ts_col)
            for a, b in [("BTC", "ETH"), ("ETH", "SOL"), ("SOL", "AVAX"), ("AVAX", "LINK")]:
                if a in wide.columns and b in wide.columns:
                    sub = wide.select([a, b]).drop_nulls()
                    if sub.height >= 60:
                        xa = np.log(sub[a].to_numpy().astype(float))
                        xb = np.log(sub[b].to_numpy().astype(float))
                        t_stat, p_val, _ = coint(xa, xb)
                        beta = float(np.polyfit(xb, xa, 1)[0])
                        spread = xa - beta * xb
                        hl_bars = _ou_half_life(spread)
                        pair_rows.append({
                            "pair": f"{a}/{b}",
                            "n_bars": int(sub.height),
                            "eg_t": round(float(t_stat), 4),
                            "p_raw": round(float(p_val), 6),
                            "ou_hl_days": round(hl_bars / 2.0, 2) if np.isfinite(hl_bars) else None,
                        })

    if not pair_rows and btc_path.exists():
        df = pl.read_parquet(btc_path)
        ts_col = next((c for c in ("timestamp", "date", "ts") if c in df.columns), df.columns[0])
        df_is = df.filter(
            (pl.col(ts_col).cast(pl.Utf8).str.slice(0, 10) >= IS_START)
            & (pl.col(ts_col).cast(pl.Utf8).str.slice(0, 10) <= LOCKBOX_MAX)
        )
        pair_rows.append({
            "pair": f"{req.target}/BTC",
            "n_bars": int(df_is.height),
            "eg_t": None,
            "p_raw": 1.0,
            "ou_hl_days": None,
        })

    p_raws = [float(r["p_raw"]) for r in pair_rows]
    m = len(p_raws)
    if m > 0:
        reject_arr, p_adj_arr = benjamini_hochberg(p_raws, alpha=0.05)
        n_bh = int(np.sum(np.asarray(reject_arr, dtype=bool)))
        for row, p_adj in zip(pair_rows, p_adj_arr):
            row["p_bh"] = round(float(p_adj), 6)
    else:
        n_bh = 0

    decision = "Proceed to next step" if n_bh > 0 else "Rejected"
    return CheckResult(
        pattern_code="04_01",
        pattern_name="04_01 - Cross-Asset Lead-Lag & Cointegration",
        gate_tier="STRATEGY",
        m=m,
        bh_method="benjamini_hochberg(alpha=0.05)",
        bh_pass_count=n_bh,
        decision=decision,
        next_spec=(
            f"scope=new_universe | assets=crypto_basket_12h (target={req.target}) | "
            f"time_axis=12h [2024-2025 IS] | params=eg_ou_check=true,fee_bps=8,m={m}"
        ),
        n_rows=int(pair_rows[0]["n_bars"]) if pair_rows else 0,
        n_cols=m,
        metrics={
            "pairs": pair_rows,
            "fee_bps": ROUND_TRIP_FEE * 10000.0,
            "lockbox_max": LOCKBOX_MAX,
        },
    )
