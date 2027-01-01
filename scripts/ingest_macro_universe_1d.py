from __future__ import annotations

import argparse
import json
import os
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

import polars as pl
from dotenv import load_dotenv

from scripts.ingest_receipt import write_parquet_with_receipt

FRED_SERIES = ["VIXCLS", "T10Y2Y", "BAMLH0A0HYM2", "DFF", "WALCL"]
EXPANDED_ETFS = ["EEM", "EWJ", "VGK", "TIP", "SHY", "DBC", "COPX", "DBA"]


def fetch_fred_series_api(series_id: str, api_key: str, start: str, end: str) -> pl.DataFrame:
    url = (
        "https://api.stlouisfed.org/fred/series/observations"
        f"?series_id={series_id}&api_key={api_key}&file_type=json"
        f"&observation_start={start}&observation_end={end}"
    )
    req = urllib.request.Request(url, headers={"User-Agent": "quant-trading-ingest/1.0"})
    with urllib.request.urlopen(req, timeout=20) as resp:
        payload = json.loads(resp.read().decode("utf-8"))

    rows = []
    for obs in payload.get("observations", []):
        val_raw = obs.get("value", ".")
        if val_raw in (".", "", None):
            continue
        try:
            val = float(val_raw)
        except ValueError:
            continue
        rows.append({"date": obs["date"], "series_id": series_id, "value": val})
    return pl.DataFrame(rows) if rows else pl.DataFrame(schema={"date": pl.String, "series_id": pl.String, "value": pl.Float64})


def load_fred_pit(
    fred_api_key: str | None,
    fred_snapshot: Path | None,
    lockbox_date: str,
) -> tuple[pl.DataFrame, str]:
    if fred_snapshot and fred_snapshot.exists():
        df = pl.read_parquet(fred_snapshot) if fred_snapshot.suffix == ".parquet" else pl.read_csv(fred_snapshot)
        date_col = "date" if "date" in df.columns else "trade_date"
        df = df.with_columns(pl.col(date_col).cast(pl.String).str.slice(0, 10).alias("date"))
        df = df.filter(pl.col("date") < lockbox_date)
        return df, f"snapshot:{fred_snapshot}"

    if fred_api_key:
        frames = []
        for sid in FRED_SERIES:
            part = fetch_fred_series_api(sid, fred_api_key, "2024-01-02", "2025-12-31")
            if part.height > 0:
                frames.append(part)
        if frames:
            long_df = pl.concat(frames, how="vertical_relaxed")
            wide_df = (
                long_df.pivot(on="series_id", index="date", values="value")
                .sort("date")
                .filter(pl.col("date") < lockbox_date)
            )
            return wide_df, "fred_api_observations"

    raise RuntimeError(
        "No FRED_API_KEY and no --fred-snapshot provided; skipping unauthenticated fredgraph.csv."
    )


def load_etfs_is(
    existing_macro_path: Path,
    lockbox_date: str,
    fetch_alpaca_missing: bool,
) -> tuple[pl.DataFrame, list[str]]:
    frames: list[pl.DataFrame] = []
    present_syms: set[str] = set()

    if existing_macro_path.exists():
        base = pl.read_parquet(existing_macro_path)
        date_col = "date" if "date" in base.columns else ("trade_date" if "trade_date" in base.columns else "timestamp")
        base = base.with_columns(pl.col(date_col).cast(pl.String).str.slice(0, 10).alias("date"))
        base = base.filter(pl.col("date") < lockbox_date)
        if "symbol" in base.columns:
            present_syms.update(base["symbol"].unique().to_list())
            frames.append(base)

    missing_etfs = [s for s in EXPANDED_ETFS if s not in present_syms]
    if fetch_alpaca_missing and missing_etfs:
        from alpaca.data.enums import Adjustment, DataFeed
        from alpaca.data.historical import StockHistoricalDataClient
        from alpaca.data.requests import StockBarsRequest
        from alpaca.data.timeframe import TimeFrame

        api_key = os.environ.get("ALPACA_API_KEY") or os.environ.get("APCA_API_KEY_ID")
        secret_key = os.environ.get("ALPACA_SECRET_KEY") or os.environ.get("APCA_API_SECRET_KEY")
        if api_key and secret_key:
            client = StockHistoricalDataClient(api_key=api_key, secret_key=secret_key)
            req = StockBarsRequest(
                symbol_or_symbols=missing_etfs,
                timeframe=TimeFrame.Day,
                start=datetime(2024, 1, 2, tzinfo=timezone.utc),
                end=datetime(2025, 12, 31, 23, 59, 59, tzinfo=timezone.utc),
                adjustment=Adjustment.ALL,
                feed=DataFeed.SIP,
            )
            bars = client.get_stock_bars(req).df
            if not bars.empty:
                alp_df = (
                    pl.from_pandas(bars.reset_index())
                    .with_columns(pl.col("timestamp").dt.date().cast(pl.String).alias("date"))
                    .filter(pl.col("date") < lockbox_date)
                )
                frames.append(alp_df)

    if not frames:
        raise RuntimeError("No ETF data available from existing macro parquet or Alpaca.")

    combined = pl.concat(frames, how="diagonal_relaxed")
    if "symbol" in combined.columns:
        combined = combined.sort(["symbol", "date"]).unique(subset=["symbol", "date"], keep="last")
    return combined, missing_etfs


def main() -> None:
    parser = argparse.ArgumentParser(description="Ingest Queue 1 macro_universe_1d.parquet + receipt.")
    parser.add_argument("--lockbox-date", default="2026-01-01")
    parser.add_argument("--existing-macro", type=Path, default=Path("data/macro_universe_1d.parquet"))
    parser.add_argument("--fred-snapshot", type=Path, default=None)
    parser.add_argument("--out-parquet", type=Path, default=Path("data/macro_universe_1d.parquet"))
    parser.add_argument("--out-receipt", type=Path, default=Path("data/ingest_receipts/macro_universe_1d.receipt.json"))
    parser.add_argument("--fred-out-parquet", type=Path, default=Path("data/fred_pit_macro_1d.parquet"))
    parser.add_argument("--fred-out-receipt", type=Path, default=Path("data/ingest_receipts/fred_pit_macro_1d.receipt.json"))
    parser.add_argument("--fetch-alpaca-missing", action="store_true")
    parser.add_argument("--skip-fred", action="store_true")
    args = parser.parse_args()

    load_dotenv(Path(".env"))
    fred_key = os.environ.get("FRED_API_KEY")

    etf_df, missing_etfs = load_etfs_is(
        existing_macro_path=args.existing_macro,
        lockbox_date=args.lockbox_date,
        fetch_alpaca_missing=args.fetch_alpaca_missing,
    )

    extra_meta: dict[str, object] = {
        "etf_expanded_targets": EXPANDED_ETFS,
        "etf_missing_at_start": missing_etfs,
        "etf_feed": "SIP",
    }

    if not args.skip_fred:
        fred_df, fred_source = load_fred_pit(fred_key, args.fred_snapshot, args.lockbox_date)
        fred_receipt = write_parquet_with_receipt(
            fred_df,
            args.fred_out_parquet,
            args.fred_out_receipt,
            pod_id="fred_pit_macro_1d",
            pit_rule="realtime_vintage_release_lag",
            lockbox_date=args.lockbox_date,
            date_col="date",
            enforce_lockbox=True,
            extra_meta={"fred_series": FRED_SERIES, "fred_source": fred_source},
        )
        extra_meta["fred_source"] = fred_source
        extra_meta["fred_receipt_sha256"] = fred_receipt["sha256"]

    receipt = write_parquet_with_receipt(
        etf_df,
        args.out_parquet,
        args.out_receipt,
        pod_id="macro_etf_1d",
        pit_rule="close_aligned_eod",
        lockbox_date=args.lockbox_date,
        date_col="date",
        enforce_lockbox=True,
        extra_meta=extra_meta,
    )
    print(json.dumps(receipt, indent=2))


if __name__ == "__main__":
    main()
