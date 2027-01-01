from __future__ import annotations

import argparse
import os
import time as pytime
from pathlib import Path

import polars as pl
from edgar import Company, set_identity


def extract_acceptance_and_source(filing) -> tuple[str | None, str]:
    acc = getattr(filing, "acceptance_datetime", None)
    if acc is not None:
        return str(acc), "acceptance_datetime"
    for attr in ("filing_date", "report_date"):
        val = getattr(filing, attr, None)
        if val is not None:
            return f"{val}T00:00:00Z", f"fallback_{attr}"
    return None, "missing"


def load_cohort_tickers(cohort_file: Path | None, fallback: list[str]) -> list[str]:
    if cohort_file is None:
        return fallback
    if cohort_file.suffix == ".parquet":
        df = pl.read_parquet(cohort_file)
        col = "symbol" if "symbol" in df.columns else "ticker"
        return sorted(df[col].drop_nulls().unique().to_list())
    return [line.strip().upper() for line in cohort_file.read_text(encoding="utf-8").splitlines() if line.strip()]


def main() -> None:
    parser = argparse.ArgumentParser(description="Resumable sharded EDGAR 8-K (2.02) & Form 4 pull (< 2026-01-01).")
    parser.add_argument("--identity", default=os.environ.get("EDGAR_IDENTITY", "Alaghu alaghu@gmail.com"))
    parser.add_argument("--cohort-file", type=Path, default=None)
    parser.add_argument("--shard-size", type=int, default=25)
    parser.add_argument("--limit-per-form", type=int, default=75)
    parser.add_argument("--end-date", default="2025-12-31")
    parser.add_argument("--sleep-sec", type=float, default=0.25)
    parser.add_argument("--shard-dir", type=Path, default=Path("data/_snapshots/edgar_shards"))
    parser.add_argument("--merged-out", type=Path, default=Path("data/_snapshots/edgar_8k_form4_raw.parquet"))
    args = parser.parse_args()

    set_identity(args.identity)
    tickers = load_cohort_tickers(
        args.cohort_file,
        ["AAPL", "MSFT", "NVDA", "AMZN", "META", "GOOGL", "TSLA", "AMD", "AVGO", "CRM", "NFLX", "ORCL"],
    )
    shards = [tickers[i : i + args.shard_size] for i in range(0, len(tickers), args.shard_size)]

    for idx, batch in enumerate(shards):
        shard_path = args.shard_dir / f"shard_{idx:04d}.parquet"
        if shard_path.exists():
            continue
        rows: list[dict[str, object]] = []
        for ticker in batch:
            try:
                comp = Company(ticker)
                for form in ("8-K", "4"):
                    filings = comp.get_filings(form=form)
                    if filings is None:
                        continue
                    for f in filings.latest(args.limit_per_form):
                        acc, src = extract_acceptance_and_source(f)
                        if not acc or acc[:10] > args.end_date:
                            continue
                        items = getattr(f, "items", None)
                        if form == "8-K" and items is not None and "2.02" not in str(items):
                            continue
                        rows.append({
                            "ticker": ticker,
                            "form": form,
                            "items": str(items) if items is not None else "",
                            "accession_number": str(getattr(f, "accession_number", "")),
                            "acceptance_datetime_utc": acc,
                            "ts_source": src,
                        })
            except Exception as exc:
                rows.append({
                    "ticker": ticker,
                    "form": "ERROR",
                    "items": str(exc),
                    "accession_number": "",
                    "acceptance_datetime_utc": "",
                    "ts_source": "error",
                })
            pytime.sleep(args.sleep_sec)
        if rows:
            pl.DataFrame(rows).write_parquet(shard_path, compression="zstd")
        print(f"Shard {idx + 1}/{len(shards)} -> {shard_path} ({len(rows)} rows)")

    shard_files = sorted(args.shard_dir.glob("shard_*.parquet"))
    if shard_files:
        merged = (
            pl.concat([pl.read_parquet(p) for p in shard_files], how="diagonal_relaxed")
            .filter(pl.col("form") != "ERROR")
            .unique(subset=["accession_number", "form"], keep="first")
        )
        merged.write_parquet(args.merged_out, compression="zstd")
        print(f"Merged {merged.height} rows -> {args.merged_out}")


if __name__ == "__main__":
    main()
