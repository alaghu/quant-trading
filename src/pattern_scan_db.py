from __future__ import annotations

import json
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import polars as pl

PT = ZoneInfo("America/Los_Angeles")
ET = ZoneInfo("America/New_York")
DEFAULT_DB_PATH = Path(__file__).resolve().parent.parent / "data" / "pattern_scan_runs.db"
DEFAULT_JSONL_PATH = Path(__file__).resolve().parent.parent / "data" / "pattern_scan_runs.jsonl"


def get_conn(db_path: Path = DEFAULT_DB_PATH) -> sqlite3.Connection:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_path, timeout=15)
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


def init_db(db_path: Path = DEFAULT_DB_PATH) -> None:
    conn = get_conn(db_path)
    try:
        with conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS scan_runs (
                    run_id TEXT PRIMARY KEY,
                    run_ts_utc TEXT NOT NULL,
                    run_date_pt TEXT NOT NULL,
                    run_date_et TEXT NOT NULL,
                    source_tag TEXT NOT NULL DEFAULT 'manual',
                    input_file TEXT NOT NULL,
                    lockbox_date TEXT NOT NULL,
                    target_symbol TEXT NOT NULL,
                    target_mode TEXT NOT NULL,
                    elapsed_sec REAL,
                    csv_path TEXT,
                    cli_args_json TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS scan_checks (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    run_id TEXT NOT NULL REFERENCES scan_runs(run_id),
                    pattern_code TEXT NOT NULL,
                    pattern_name TEXT NOT NULL,
                    gate_tier TEXT NOT NULL,
                    m INTEGER NOT NULL,
                    bh_method TEXT,
                    bh_pass_count INTEGER,
                    decision TEXT NOT NULL,
                    next_scope TEXT,
                    next_assets TEXT,
                    next_time_axis TEXT,
                    next_params TEXT,
                    next_spec_raw TEXT NOT NULL,
                    n_rows INTEGER,
                    n_cols INTEGER,
                    metrics_json TEXT NOT NULL,
                    UNIQUE(run_id, pattern_code)
                );

                CREATE TABLE IF NOT EXISTS scan_features (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    run_id TEXT NOT NULL REFERENCES scan_runs(run_id),
                    pattern_code TEXT NOT NULL,
                    target_symbol TEXT NOT NULL,
                    target_mode TEXT NOT NULL,
                    feature TEXT NOT NULL,
                    mi_nats REAL,
                    mi_ceil_blk95 REAL,
                    spearman_rho REAL,
                    p_raw REAL,
                    p_bh_adj REAL,
                    bh_pass INTEGER,
                    lasso_beta REAL,
                    kept INTEGER,
                    verdict TEXT,
                    closest_twin TEXT,
                    companion_check TEXT
                );

                CREATE INDEX IF NOT EXISTS idx_runs_date_target
                    ON scan_runs(run_date_pt, target_symbol, target_mode);
                CREATE INDEX IF NOT EXISTS idx_checks_code_decision
                    ON scan_checks(pattern_code, decision);
                CREATE INDEX IF NOT EXISTS idx_features_name_verdict
                    ON scan_features(feature, verdict, bh_pass);
                """
            )
    finally:
        conn.close()


def parse_next_spec(raw: str) -> dict[str, str | None]:
    out: dict[str, str | None] = {
        "next_scope": None,
        "next_assets": None,
        "next_time_axis": None,
        "next_params": None,
    }
    key_map = {
        "scope": "next_scope",
        "assets": "next_assets",
        "time_axis": "next_time_axis",
        "params": "next_params",
    }
    for part in (raw or "").split("|"):
        if "=" in part:
            k, v = part.split("=", 1)
            mapped = key_map.get(k.strip().lower())
            if mapped:
                out[mapped] = v.strip()
    return out


_CORE_CHECK_KEYS = {
    "pattern_code",
    "pattern_name",
    "gate_tier",
    "m",
    "bh_method",
    "bh_pass_count",
    "decision",
    "next_spec_raw",
    "n_rows",
    "n_cols",
}


def log_pattern_run(
    run_meta: dict[str, dict[str, Any]],
    summary_df: pl.DataFrame | None,
    input_file: str,
    lockbox_date: str,
    cli_args: dict[str, Any],
    csv_path: str | None = None,
    elapsed_sec: float | None = None,
    source_tag: str = "manual",
    db_path: Path = DEFAULT_DB_PATH,
    jsonl_path: Path = DEFAULT_JSONL_PATH,
) -> tuple[str, Path, Path]:
    init_db(db_path)

    now_utc = datetime.now(timezone.utc)
    now_pt = now_utc.astimezone(PT)
    now_et = now_utc.astimezone(ET)

    meta_02 = run_meta.get("02_01", {})
    target_symbol = str(meta_02.get("target_symbol", cli_args.get("target", "UNKNOWN")))
    target_mode = str(meta_02.get("target_mode", cli_args.get("mode", "UNKNOWN")))
    run_id = f"{now_utc:%Y%m%dT%H%M%SZ}_{target_symbol}_{target_mode}_{uuid.uuid4().hex[:6]}"

    checks_out: list[dict[str, Any]] = []
    for code in sorted(run_meta.keys()):
        item = run_meta[code]
        parsed = parse_next_spec(str(item.get("next_spec_raw", "")))
        metrics = {k: v for k, v in item.items() if k not in _CORE_CHECK_KEYS}
        checks_out.append(
            {
                "pattern_code": str(item.get("pattern_code", code)),
                "pattern_name": str(item.get("pattern_name", code)),
                "gate_tier": str(item.get("gate_tier", "UNKNOWN")),
                "m": int(item.get("m", 0)),
                "bh_method": item.get("bh_method"),
                "bh_pass_count": (
                    None if item.get("bh_pass_count") is None else int(item["bh_pass_count"])
                ),
                "decision": str(item.get("decision", "UNKNOWN")),
                **parsed,
                "next_spec_raw": str(item.get("next_spec_raw", "")),
                "n_rows": None if item.get("n_rows") is None else int(item["n_rows"]),
                "n_cols": None if item.get("n_cols") is None else int(item["n_cols"]),
                "metrics": metrics,
            }
        )

    features_out: list[dict[str, Any]] = summary_df.to_dicts() if summary_df is not None else []

    conn = get_conn(db_path)
    try:
        with conn:
            conn.execute(
                """
                INSERT INTO scan_runs (
                    run_id, run_ts_utc, run_date_pt, run_date_et, source_tag,
                    input_file, lockbox_date, target_symbol, target_mode,
                    elapsed_sec, csv_path, cli_args_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    run_id,
                    now_utc.isoformat(),
                    now_pt.strftime("%Y-%m-%d"),
                    now_et.strftime("%Y-%m-%d"),
                    source_tag,
                    input_file,
                    lockbox_date,
                    target_symbol,
                    target_mode,
                    None if elapsed_sec is None else round(float(elapsed_sec), 3),
                    csv_path,
                    json.dumps(cli_args, default=str),
                ),
            )

            for chk in checks_out:
                conn.execute(
                    """
                    INSERT INTO scan_checks (
                        run_id, pattern_code, pattern_name, gate_tier, m,
                        bh_method, bh_pass_count, decision,
                        next_scope, next_assets, next_time_axis, next_params, next_spec_raw,
                        n_rows, n_cols, metrics_json
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        run_id,
                        chk["pattern_code"],
                        chk["pattern_name"],
                        chk["gate_tier"],
                        chk["m"],
                        chk["bh_method"],
                        chk["bh_pass_count"],
                        chk["decision"],
                        chk["next_scope"],
                        chk["next_assets"],
                        chk["next_time_axis"],
                        chk["next_params"],
                        chk["next_spec_raw"],
                        chk["n_rows"],
                        chk["n_cols"],
                        json.dumps(chk["metrics"], default=str),
                    ),
                )

            for row in features_out:
                conn.execute(
                    """
                    INSERT INTO scan_features (
                        run_id, pattern_code, target_symbol, target_mode,
                        feature, mi_nats, mi_ceil_blk95, spearman_rho,
                        p_raw, p_bh_adj, bh_pass, lasso_beta, kept,
                        verdict, closest_twin, companion_check
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        run_id,
                        "02_01",
                        target_symbol,
                        target_mode,
                        row.get("feature"),
                        row.get("mi_nats"),
                        row.get("mi_ceil_blk95"),
                        row.get("spearman_rho"),
                        row.get("p_raw"),
                        row.get("p_bh_adj"),
                        None if row.get("bh_pass") is None else int(bool(row["bh_pass"])),
                        row.get("lasso_beta"),
                        None if row.get("kept") is None else int(bool(row["kept"])),
                        row.get("verdict"),
                        row.get("closest_twin"),
                        row.get("companion_check"),
                    ),
                )
    finally:
        conn.close()

    jsonl_record = {
        "run_id": run_id,
        "run_ts_utc": now_utc.isoformat(),
        "run_date_pt": now_pt.strftime("%Y-%m-%d"),
        "run_date_et": now_et.strftime("%Y-%m-%d"),
        "source_tag": source_tag,
        "input_file": input_file,
        "lockbox_date": lockbox_date,
        "target_symbol": target_symbol,
        "target_mode": target_mode,
        "elapsed_sec": None if elapsed_sec is None else round(float(elapsed_sec), 3),
        "csv_path": csv_path,
        "cli_args": cli_args,
        "checks": checks_out,
        "features": features_out,
    }
    jsonl_path.parent.mkdir(parents=True, exist_ok=True)
    with jsonl_path.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(jsonl_record, default=str) + "\n")

    return run_id, db_path, jsonl_path
