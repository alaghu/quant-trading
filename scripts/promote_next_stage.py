from __future__ import annotations

import argparse
import json
import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DB_PATH = ROOT / "data" / "pattern_scan_runs.db"
REJECT_PATH = ROOT / "data" / "rejected_registry.json"


def _ro_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(f"file:{DB_PATH.resolve()}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    return conn


def _fetch_run(conn: sqlite3.Connection, run_id: str | None) -> sqlite3.Row:
    if run_id:
        row = conn.execute("SELECT * FROM scan_runs WHERE run_id = ?", (run_id,)).fetchone()
    else:
        row = conn.execute("SELECT * FROM scan_runs ORDER BY rowid DESC LIMIT 1").fetchone()
    if row is None:
        raise SystemExit(f"Run not found: {run_id or '<latest>'}")
    return row


def _fetch_checks(conn: sqlite3.Connection, run_id: str) -> list[dict]:
    rows = conn.execute(
        "SELECT * FROM scan_checks WHERE run_id = ? ORDER BY rowid ASC", (run_id,)
    ).fetchall()
    return [dict(r) for r in rows]


def _classify(run: dict, checks: list[dict]) -> dict:
    symbol = run["target_symbol"]
    mode = run["target_mode"]
    lockbox = run["lockbox_date"]

    # Separate structure vs screen/strategy checks
    struct = [c for c in checks if c.get("gate_tier") == "STRUCTURE"]
    screen = [c for c in checks if c.get("gate_tier") in ("SCREEN", "STRATEGY", "STRATEGY_GATE")]

    struct_ok = all(str(c.get("decision", "")).lower().startswith("proceed") for c in struct) if struct else False
    screen_ok = any(str(c.get("decision", "")).lower().startswith("proceed") for c in screen) if screen else False

    if not struct_ok:
        return {
            "verdict": "STRUCTURE_FAILED",
            "failure_axis": "STRUCTURE_NO_SIGNAL_PC",
            "revisit_condition": "Revisit only with a different clock/split (e.g. overnight_vs_intraday) or broader asset pod under < 2026-01-01.",
            "next_cmd": (
                f"PYTHONPATH=. .venv/bin/python scripts/pattern_scan.py "
                f"--target {symbol} --mode overnight_vs_intraday --lockbox-date {lockbox} --source manual"
            ),
        }

    if struct_ok and not screen:
        # Pure m=0 structure run passed -> promote to Screen
        next_mode = "next_day_abs_ret" if mode != "next_day_abs_ret" else "next_day_ret"
        return {
            "verdict": "STRUCTURE_PASSED_PROMOTE_TO_SCREEN",
            "failure_axis": None,
            "revisit_condition": None,
            "next_cmd": (
                f"PYTHONPATH=. .venv/bin/python scripts/pattern_scan.py "
                f"--target {symbol} --mode {next_mode} --lockbox-date {lockbox} --source manual"
            ),
        }

    if struct_ok and screen_ok:
        # Screen passed -> promote to Stage Gate (03_01 staircase)
        ret_mode = "abs_ret_log1p" if "abs" in mode else "signed_ret"
        return {
            "verdict": "SCREEN_PASSED_PROMOTE_TO_STAGE",
            "failure_axis": None,
            "revisit_condition": None,
            "next_cmd": (
                f"PYTHONPATH=. .venv/bin/python scripts/pattern_scan.py "
                f"--target {symbol} --mode staircase --target-ret-mode {ret_mode} --lockbox-date {lockbox} --source manual"
            ),
        }

    # Structure passed, Screen/Strategy failed -> Lens Pivot
    pivot_mode = "next_day_abs_ret" if mode == "next_day_ret" else "hmm_entropy_regime"
    axis = "TARGET_NOISE" if mode == "next_day_ret" else "FEATURE_OR_UNIVERSE_MISMATCH"
    return {
        "verdict": "SCREEN_FAILED_LENS_PIVOT",
        "failure_axis": axis,
        "revisit_condition": f"Revisit {symbol}/{mode} only after single-axis pivot to {pivot_mode} clears BH-FDR under < {lockbox}.",
        "next_cmd": (
            f"PYTHONPATH=. .venv/bin/python scripts/pattern_scan.py "
            f"--target {symbol} --mode {pivot_mode} --lockbox-date {lockbox} --source manual"
        ),
    }


def _append_reject(run: dict, rec: dict) -> None:
    if not rec.get("failure_axis"):
        return
    if REJECT_PATH.exists():
        data = json.loads(REJECT_PATH.read_text(encoding="utf-8"))
    else:
        data = {"entries": []}
    entries = data.setdefault("entries", []) if isinstance(data, dict) else data
    tuple_id = f"{run['run_id']}_{rec['failure_axis'].lower()}"
    if not any(isinstance(e, dict) and e.get("tuple_id") == tuple_id for e in entries):
        entries.append(
            {
                "tuple_id": tuple_id,
                "run_id": run["run_id"],
                "target": run["target_symbol"],
                "mode": run["target_mode"],
                "lockbox_date": run["lockbox_date"],
                "outcome": rec["verdict"],
                "failure_axis": rec["failure_axis"],
                "revisit_condition": rec["revisit_condition"],
            }
        )
        REJECT_PATH.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
        print(f"[OK] Logged dead-end tuple -> {REJECT_PATH} ({tuple_id})")


def main() -> None:
    ap = argparse.ArgumentParser(description="Read-only Structure/Screen progression & Lens Pivot helper")
    ap.add_argument("--run-id", default=None, help="Specific run_id (defaults to latest in scan_runs)")
    ap.add_argument("--record-reject", action="store_true", help="Append failed tuple to data/rejected_registry.json")
    args = ap.parse_args()

    with _ro_conn() as conn:
        run = dict(_fetch_run(conn, args.run_id))
        checks = _fetch_checks(conn, run["run_id"])

    rec = _classify(run, checks)
    header = f"Run ID   : {run['run_id']} ({run['target_symbol']} / {run['target_mode']}, lockbox < {run['lockbox_date']})"
    print(header)
    print("=" * min(len(header), 110))
    print(f"Verdict  : {rec['verdict']}")
    if rec["failure_axis"]:
        print(f"Axis     : {rec['failure_axis']}")
        print(f"Revisit  : {rec['revisit_condition']}")
    print(f"Checks   : " + ", ".join(f"{c.get('pattern_code')}:{c.get('gate_tier')}={c.get('decision')}" for c in checks))
    print(f"Next CLI : {rec['next_cmd']}\n\n")
    if args.record_reject:
        _append_reject(run, rec)


if __name__ == "__main__":
    main()
