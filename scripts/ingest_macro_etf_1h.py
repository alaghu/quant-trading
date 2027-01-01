from __future__ import annotations

import argparse
import json
import os
import time as pytime
from datetime import datetime, timezone
from pathlib import Path

import polars as pl
from alpaca.data.enums import Adjustment, DataFeed
from alpaca.data.historical import StockHistoricalDataClient
from alpaca.data.requests import StockBarsRequest
from alpaca.data.timeframe import TimeFrame, TimeFrameUnit
from dotenv import load_dotenv

from scripts.ingest_receipt import write_parquet_with_receipt

DEFAULT_ETFS = [
    "SPY", "QQQ", "IWM",
    "XLK", "SMH", "XLF", "KRE", "XLE", "XLU", "XLV",
    "TLT", "IEF", "HYG", "LQD",
    "GLD", "SLV", "GDX", "USO",
    "UUP", "FXE", "FXY", "FXA",
    "EEM", "EWJ", "VGK", "TIP", "SHY", "DBC", "COPX", "DBA",
]


def _get_client() -> StockHistoricalDataClient:
    load_dotenv(Path(".env"))
    api_key = os.environ.get("ALPACA_API_KEY") or os.environ.get("APCA_API_KEY_ID")
    secret_key = os.environ.get("ALPACA_SECRET_KEY") or os.environ.get("APCA_API_SECRET_KEY")
    if not api_key or not secret_key:
        raise RuntimeError("Missing ALPACA_API_KEY / ALPACA_SECRET_KEY in environment or .env")
    return StockHistoricalDataClient(api_key=api_key, secret_key=secret_key)


def main() -> None:
    parser = argparse.ArgumentParser(description="Ingest < 2026-01-01 macro ETF 1h bars strictly from Alpaca SIP.")
    parser.add_argument("--symbols", nargs="+", default=DEFAULT_ETFS)
    parser.add_argument("--start", default="2024-01-02")
    parser.add_argument("--end", default="2025-12-31")
    parser.add_argument("--lockbox-date", default="2026-01-01")
    parser.add_argument("--chunk-size", type=int, default=6)
    parser.add_argument("--out-parquet", type=Path, default=Path("data/macro_etf_1h.parquet"))
    parser.add_argument("--out-receipt", type=Path, default=Path("data/ingest_receipts/macro_etf_1h.receipt.json"))
    args = parser.parse_args()

    start_dt = datetime.fromisoformat(f"{args.start}T00:00:00+00:00")
    end_dt = datetime.fromisoformat(f"{args.end}T23:59:59+00:00")

    client = _get_client()
    frames: list[pl.DataFrame] = []

    for i in range(0, len(args.symbols), args.chunk_size):
        batch = args.symbols[i : i + args.chunk_size]
        req = StockBarsRequest(
            symbol_or_symbols=batch,
            timeframe=TimeFrame(1, TimeFrameUnit.Hour),
            start=start_dt,
            end=end_dt,
            adjustment=Adjustment.ALL,
            feed=DataFeed.SIP,
        )
        bars_pd = client.get_stock_bars(req).df
        if bars_pd.empty:
            continue
        pdf = (
            pl.from_pandas(bars_pd.reset_index())
            .with_columns(
                pl.col("timestamp")
                .cast(pl.Datetime(time_zone="UTC"), strict=False)
                .alias("ts_utc")
            )
            .with_columns(pl.col("ts_utc").dt.strftime("%Y-%m-%d").alias("date"))
            .filter(pl.col("date") < args.lockbox_date)
        )
        frames.append(pdf)
        pytime.sleep(0.25)

    if not frames:
        raise RuntimeError("No SIP 1h bars returned; verify Alpaca SIP entitlement.")

    df = (
        pl.concat(frames, how="diagonal_relaxed")
        .sort(["symbol", "ts_utc"])
        .unique(subset=["symbol", "ts_utc"], keep="last")
    )

    receipt = write_parquet_with_receipt(
        df,
        args.out_parquet,
        args.out_receipt,
        pod_id="macro_etf_1h",
        pit_rule="close_aligned_eod",
        lockbox_date=args.lockbox_date,
        date_col="date",
        enforce_lockbox=True,
        extra_meta={
            "feed": "SIP",
            "adjustment": "ALL",
            "symbols_requested": args.symbols,
            "symbols_returned": sorted(df["symbol"].unique().to_list()) if "symbol" in df.columns else [],
            "ingested_ts_utc": datetime.now(timezone.utc).isoformat(),
        },
    )
    print(json.dumps(receipt, indent=2))


if __name__ == "__main__":
    main()
