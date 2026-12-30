from __future__ import annotations

from datetime import date
from pathlib import Path

import polars as pl

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
DATA_DIR = REPO_ROOT / "data"
MACRO_PATH = DATA_DIR / "macro_universe_1d.parquet"
US_EQUITIES_PATH = DATA_DIR / "us_equities_1d.parquet"

IS_START = date(2024, 1, 2)
LOCKBOX_DATE = date(2026, 1, 1)  # Strictly excluded: date < LOCKBOX_DATE


def load_macro_is(lockbox_date: date = LOCKBOX_DATE) -> pl.DataFrame:
    cols = pl.scan_parquet(MACRO_PATH).collect_schema().names()
    df = pl.read_parquet(MACRO_PATH)
    if "date" not in cols:
        df = df.with_columns(pl.col("timestamp").dt.date().alias("date"))
    df = (
        df.with_columns(pl.col("date").cast(pl.Date))
        .filter(pl.col("date") < lockbox_date)
        .sort(["symbol", "date"])
        .unique(subset=["symbol", "date"], keep="last")
    )
    assert df.filter(pl.col("date") >= lockbox_date).height == 0, "Lockbox breach in macro_universe_1d!"
    return df


def compute_breadth_is(
    is_start: date = IS_START,
    lockbox_date: date = LOCKBOX_DATE,
) -> pl.DataFrame | None:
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
        .filter((pl.col("date") >= date(2023, 12, 1)) & (pl.col("date") < lockbox_date))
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
        .filter((pl.col("date") >= is_start) & (pl.col("date") < lockbox_date))
        .select(["date", "BREADTH_10D"])
        .drop_nulls()
        .collect()
    )
