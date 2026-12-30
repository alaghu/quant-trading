#!/usr/bin/env python3
"""Query data/pattern_scan_runs.db with mirrored 4-column prefix and zero hidden columns."""
from __future__ import annotations

import argparse
import json
import sqlite3
import sys
from pathlib import Path

import polars as pl

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))
DB_PATH = PROJECT_ROOT / "data" / "pattern_scan_runs.db"


def main() -> None:
    parser = argparse.ArgumentParser(description="Inspect pattern scan runs, features, SVD PCs, and ICA shocks.")
    parser.add_argument("--limit", type=int, default=20, help="Max rows per query")
    parser.add_argument("--decision", default=None, help="Filter scan_checks.decision (e.g. 'Proceed to next step')")
    parser.add_argument("--run-id", default=None, help="Filter to a single run_id")
    args = parser.parse_args()

    if not DB_PATH.exists():
        print(f"No DB found at {DB_PATH}")
        return

    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row

    where_runs, params_runs = [], []
    if args.decision:
        where_runs.append("c.decision = ?")
        params_runs.append(args.decision)
    if args.run_id:
        where_runs.append("r.run_id = ?")
        params_runs.append(args.run_id)
    w_sql = f"WHERE {' AND '.join(where_runs)}" if where_runs else ""

    runs = [dict(r) for r in conn.execute(
        f"""
        SELECT r.run_date_pt, r.target_symbol, r.target_mode, c.pattern_code,
               r.source_tag, c.gate_tier, c.m, c.bh_pass_count, c.decision,
               c.next_scope, c.next_params, r.elapsed_sec
        FROM scan_runs r
        JOIN scan_checks c ON r.run_id = c.run_id
        {w_sql}
        ORDER BY r.run_ts_utc DESC, c.pattern_code ASC
        LIMIT ?
        """,
        (*params_runs, args.limit),
    )]

    cum_m = conn.execute("SELECT COALESCE(SUM(m), 0) FROM scan_checks WHERE m >= 1").fetchone()[0]
    n_runs = conn.execute("SELECT COUNT(*) FROM scan_runs").fetchone()[0]

    feat_where = ["f.verdict != 'NOISE_OR_TWIN'"]
    feat_params: list = []
    if args.run_id:
        feat_where.append("f.run_id = ?")
        feat_params.append(args.run_id)
    feats = [dict(r) for r in conn.execute(
        f"""
        SELECT r.run_date_pt, f.target_symbol, f.target_mode, f.pattern_code,
               f.feature, f.mi_nats, f.mi_ceil_blk95, f.spearman_rho,
               f.p_raw, f.p_bh_adj, f.bh_pass, f.lasso_beta, f.kept,
               f.verdict, f.closest_twin
        FROM scan_features f
        JOIN scan_runs r ON r.run_id = f.run_id
        WHERE {' AND '.join(feat_where)}
        ORDER BY r.run_ts_utc DESC, f.mi_nats DESC
        LIMIT ?
        """,
        (*feat_params, args.limit),
    )]

    svd_where = ["c.pattern_code = '01_01'"]
    svd_params: list = []
    if args.run_id:
        svd_where.append("r.run_id = ?")
        svd_params.append(args.run_id)
    svd_checks = conn.execute(
        f"""
        SELECT r.run_date_pt, r.target_symbol, r.target_mode, c.pattern_code,
               c.metrics_json
        FROM scan_runs r
        JOIN scan_checks c ON r.run_id = c.run_id
        WHERE {' AND '.join(svd_where)}
        ORDER BY r.run_ts_utc DESC
        LIMIT ?
        """,
        (*svd_params, args.limit),
    ).fetchall()
    conn.close()

    svd_rows, ica_rows = [], []
    for row in svd_checks:
        metrics = json.loads(row["metrics_json"] or "{}")
        lam = metrics.get("lambda_plus")
        sig_var = metrics.get("explained_var_pct")
        prefix = {
            "run_date_pt": row["run_date_pt"],
            "target_symbol": row["target_symbol"],
            "target_mode": row["target_mode"],
            "pattern_code": row["pattern_code"],
        }
        for pc in metrics.get("pcs", []):
            if pc.get("tag") != "SIGNAL":
                continue
            eig = pc.get("eig")
            svd_rows.append({
                **prefix,
                "pc": f"PC{pc.get('pc')}",
                "eig": eig,
                "var_pct": pc.get("var_pct"),
                "lambda_plus": round(float(lam), 3) if lam is not None else None,
                "mp_ratio": round(float(eig) / float(lam), 3) if (eig is not None and lam) else None,
                "sig_total_var_pct": sig_var,
                "tag": pc.get("tag"),
            })
        for ic_name, weights in metrics.get("ica_components", {}).items():
            if not isinstance(weights, dict) or not weights:
                continue
            ranked = sorted(weights.items(), key=lambda kv: -abs(kv[1]))
            top_sym, top_val = ranked[0]
            ica_rows.append({
                **prefix,
                "ic": ic_name,
                "top_driver": f"{top_sym} ({top_val:+.3f})",
                "top_4_loadings": ", ".join(f"{k}:{v:+.3f}" for k, v in ranked[:4]),
            })

    print(f"DB Summary: total_runs={n_runs} | cumulative_supervised_m (N_total)={cum_m}")
    with pl.Config(
        tbl_cols=-1,
        tbl_rows=60,
        tbl_width_chars=320,
        fmt_str_lengths=140,
        tbl_hide_column_data_types=True,
    ):
        print("\n=== 1. RUNS & DECISIONS BY DAY (ALL COLUMNS) ===")
        print(pl.DataFrame(runs) if runs else "No matching rows.")
        print("\n=== 2. TOP MI / NONLINEAR CANDIDATES ACROSS RUNS (ALL COLUMNS) ===")
        print(pl.DataFrame(feats) if feats else "No non-noise features found.")
        print("\n=== 3. TOP SVD [SIGNAL] PCs ACROSS RUNS (ABOVE MP lambda_+) ===")
        print(pl.DataFrame(svd_rows) if svd_rows else "No 01_01 [SIGNAL] PCs found.")
        print("\n=== 4. FASTICA INDEPENDENT SHOCKS ACROSS RUNS ===")
        print(pl.DataFrame(ica_rows) if ica_rows else "No 01_01 FastICA shocks found.")


if __name__ == "__main__":
    main()
