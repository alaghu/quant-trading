import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
import polars as pl

ALLOWED_PIT_RULES = {
    "close_aligned_eod",
    "realtime_vintage_release_lag",
    "sec_acceptance_datetime_cutoff",
}

def write_parquet_with_receipt(
    df: pl.DataFrame,
    parquet_path: Path,
    receipt_path: Path,
    *,
    pod_id: str,
    pit_rule: str,
    lockbox_date: str = "2026-01-01",
    date_col: str = "date",
    enforce_lockbox: bool = True,
    extra_meta: dict | None = None,
) -> dict:
    if pit_rule not in ALLOWED_PIT_RULES:
        raise ValueError(f"Unsupported pit_rule: {pit_rule}")

    parquet_path.parent.mkdir(parents=True, exist_ok=True)
    receipt_path.parent.mkdir(parents=True, exist_ok=True)

    df.write_parquet(parquet_path, compression="zstd")
    sha256 = hashlib.sha256(parquet_path.read_bytes()).hexdigest()

    date_expr = pl.col(date_col).cast(pl.String).str.slice(0, 10)
    dates = df.select(date_expr).to_series()
    min_date = dates.min()
    max_date = dates.max()

    is_df = df.filter(date_expr < lockbox_date)
    max_date_is = (
        is_df.select(date_expr.max()).item()
        if is_df.height
        else None
    )

    if enforce_lockbox and (max_date_is is None or max_date_is >= lockbox_date):
        raise RuntimeError(f"Lockbox check failed for {pod_id}: max_date_is={max_date_is}")

    receipt = {
        "pod_id": pod_id,
        "source_path": str(parquet_path),
        "sha256": sha256,
        "pit_rule": pit_rule,
        "lockbox_date": lockbox_date,
        "row_count": df.height,
        "row_count_is": is_df.height,
        "min_date": min_date,
        "max_date": max_date,
        "max_date_is": max_date_is,
        "verified_ts_utc": datetime.now(timezone.utc).isoformat(),
        "status": "PASS",
    }
    if extra_meta:
        receipt.update(extra_meta)

    receipt_path.write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
    return receipt
