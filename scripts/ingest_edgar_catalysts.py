from __future__ import annotations

import argparse
import json
import os
from datetime import datetime, timezone
from pathlib import Path

import polars as pl
from scripts.ingest_receipt import write_parquet_with_receipt


def normalize_acceptance_utc(df: pl.DataFrame) -> pl.DataFrame:
    col = "acceptance_datetime_utc" if "acceptance_datetime_utc" in df.columns else "acceptance_datetime"
    if col not in df.columns:
        raise ValueError("Missing SEC acceptance timestamp column (acceptance_datetime_utc / acceptance_datetime).")

    dtype = df.schema[col]
    if dtype == pl.String:
        dt_expr = pl.col(col).str.to_datetime(strict=False, time_zone="UTC")
    else:
        dt_expr = pl.col(col).cast(pl.Datetime("us", "UTC"), strict=False)

    return df.with_columns(
        dt_expr.dt.strftime("%Y-%m-%dT%H:%M:%SZ").alias("acceptance_datetime_utc")
    ).with_columns(
        pl.col("acceptance_datetime_utc").str.slice(0, 10).alias("date")
    )

def main() -> None:
    parser = argparse.ArgumentParser(description="Cache < 2026-01-01 EDGAR 8-K (2.02) & Form 4 by acceptance timestamp.")
    parser.add_argument("--identity", default=os.environ.get("EDGAR_IDENTITY", ""))
    parser.add_argument("--input-cache", type=Path, default=Path("data/_snapshots/edgar_8k_form4_raw.parquet"))
    parser.add_argument("--out-parquet", type=Path, default=Path("data/sec_edgar_8k_form4_is.parquet"))
    parser.add_argument("--out-receipt", type=Path, default=Path("data/ingest_receipts/sec_edgar_8k_form4.receipt.json"))
    parser.add_argument("--lockbox-date", default="2026-01-01")
    args = parser.parse_args()

    if not args.identity:
        raise RuntimeError("Set EDGAR_IDENTITY='Name email@example.com' or pass --identity before querying SEC EDGAR.")

    if not args.input_cache.exists():
        raise FileNotFoundError(
            f"Raw EDGAR snapshot not found at {args.input_cache}. "
            "Populate via edgartools (set_identity) for 8-K Item 2.02 & Form 4 before generating the receipt."
        )

    raw_df = pl.read_parquet(args.input_cache)
    norm_df = normalize_acceptance_utc(raw_df)
    is_df = norm_df.filter(pl.col("date") < args.lockbox_date).sort(["acceptance_datetime_utc"])

    receipt = write_parquet_with_receipt(
        is_df,
        args.out_parquet,
        args.out_receipt,
        pod_id="sec_edgar_8k_form4",
        pit_rule="sec_acceptance_datetime_cutoff",
        lockbox_date=args.lockbox_date,
        date_col="date",
        enforce_lockbox=True,
        extra_meta={
            "forms": ["8-K:2.02", "4"],
            "identity_configured": True,
            "manifest_remains_disabled_until_audit": True,
            "ingested_ts_utc": datetime.now(timezone.utc).isoformat(),
        },
    )
    print(json.dumps(receipt, indent=2))


if __name__ == "__main__":
    main()
