from __future__ import annotations

import argparse
import os
from pathlib import Path

import polars as pl
from edgar import Company, set_identity


def extract_acceptance_utc(filing) -> str | None:
    for attr in ("acceptance_datetime", "filing_date", "report_date"):
        val = getattr(filing, attr, None)
        if val is not None:
            return str(val)
    return None


def main() -> None:
    parser = argparse.ArgumentParser(description="Fetch 2024-2025 EDGAR 8-K & Form 4 snapshot via edgartools.")
    parser.add_argument("--identity", default=os.environ.get("EDGAR_IDENTITY", "Alaghu alaghu@gmail.com"))
    parser.add_argument("--tickers", nargs="+", default=["AAPL", "MSFT", "NVDA", "AMZN", "META", "GOOGL", "TSLA"])
    parser.add_argument("--start-date", default="2024-01-02")
    parser.add_argument("--end-date", default="2025-12-31")
    parser.add_argument("--limit-per-form", type=int, default=50)
    parser.add_argument("--out", type=Path, default=Path("data/_snapshots/edgar_8k_form4_raw.parquet"))
    args = parser.parse_args()

    set_identity(args.identity)
    rows: list[dict[str, object]] = []

    for ticker in args.tickers:
        comp = Company(ticker)
        for form in ("8-K", "4"):
            filings = comp.get_filings(form=form)
            if filings is None:
                continue
            batch = list(filings.latest(args.limit_per_form))
            for f in batch:
                acc = extract_acceptance_utc(f)
                if not acc:
                    continue
                acc_day = acc[:10]
                if not (args.start_date <= acc_day <= args.end_date):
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
                })

    if not rows:
        raise RuntimeError("No 2024-2025 EDGAR 8-K (2.02) / Form 4 rows matched; adjust tickers or limit.")

    df = pl.DataFrame(rows).unique(subset=["accession_number", "form"], keep="first")
    args.out.parent.mkdir(parents=True, exist_ok=True)
    df.write_parquet(args.out, compression="zstd")
    print(f"Wrote {df.height} rows -> {args.out}")


if __name__ == "__main__":
    main()
