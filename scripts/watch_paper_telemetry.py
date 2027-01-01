#!/usr/bin/env python3
from __future__ import annotations

import json
import os
import re
import socket
import sqlite3
import subprocess
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path("/Users/alaghu/quant-trading")
import sys as _sys
if str(ROOT) not in _sys.path:
    _sys.path.insert(0, str(ROOT))
from scripts.alert_on_failure import send_alert

DB_PATH = ROOT / "data/paper/ops_telemetry.db"

SCHEMA = """
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS poll_samples (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts_utc TEXT NOT NULL,
    dns_ok INTEGER NOT NULL,
    alpaca_v2_ok INTEGER NOT NULL,
    alpaca_v3_ok INTEGER NOT NULL,
    v2_equity REAL,
    v3_equity REAL,
    v2_err_bytes INTEGER,
    v3_err_bytes INTEGER,
    ui_cdx_code INTEGER,
    ui_paper_code INTEGER,
    launchd_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS log_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts_utc TEXT NOT NULL,
    source_file TEXT NOT NULL,
    level TEXT NOT NULL,
    line TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_poll_ts ON poll_samples(ts_utc);
"""


def http_code(url: str, timeout: float = 3.0) -> int:
    try:
        with urllib.request.urlopen(url, timeout=timeout) as resp:
            return int(resp.status)
    except urllib.error.HTTPError as e:
        return int(e.code)
    except Exception:
        return 0


def launchd_agents() -> dict:
    out = {}
    try:
        raw = subprocess.check_output(["launchctl", "list"], text=True, stderr=subprocess.DEVNULL)
        for ln in raw.splitlines():
            if "qullamaggie" in ln or "telemetry" in ln:
                parts = ln.split("\t")
                if len(parts) >= 3:
                    out[parts[2].strip()] = {"pid": parts[0].strip(), "status": parts[1].strip()}
    except Exception:
        pass
    return out


def check_alpaca(key_env: str, sec_env: str) -> tuple[int, float | None]:
    k, s = os.environ.get(key_env), os.environ.get(sec_env)
    if not k or not s:
        return 0, None
    try:
        from alpaca.trading.client import TradingClient

        acct = TradingClient(k, s, paper=True).get_account()
        return 1, float(acct.equity)
    except Exception:
        return 0, None


def tail_new_errors(conn: sqlite3.Connection, ts_utc: str, rel_path: str) -> int:
    p = ROOT / rel_path
    if not p.exists():
        return 0
    size = p.stat().st_size
    cur = conn.execute(
        "SELECT line FROM log_events WHERE source_file = ? AND level = 'OFFSET' ORDER BY id DESC LIMIT 1",
        (rel_path,),
    ).fetchone()
    prev_offset = int(cur[0]) if cur and cur[0].isdigit() else 0
    if size < prev_offset:
        prev_offset = 0  # rotated/truncated

    if size > prev_offset:
        with p.open("rb") as f:
            f.seek(prev_offset)
            chunk = f.read(size - prev_offset).decode("utf-8", errors="replace")
        err_pat = re.compile(r"Traceback|Error|Exception|STOP_FAIL|REM_STOP_FAIL|CLOSE_FAIL", re.I)
        for ln in chunk.splitlines():
            if err_pat.search(ln):
                conn.execute(
                    "INSERT INTO log_events(ts_utc, source_file, level, line) VALUES (?, ?, 'ERR', ?)",
                    (ts_utc, rel_path, ln[:500]),
                )
        conn.execute(
            "INSERT INTO log_events(ts_utc, source_file, level, line) VALUES (?, ?, 'OFFSET', ?)",
            (ts_utc, rel_path, str(size)),
        )
    return size


def run_once(conn: sqlite3.Connection) -> None:
    ts_utc = datetime.now(timezone.utc).isoformat()
    try:
        socket.gethostbyname("paper-api.alpaca.markets")
        dns_ok = 1
    except Exception:
        dns_ok = 0

    v2_ok, v2_eq = check_alpaca("ALPACA_API_KEY", "ALPACA_SECRET_KEY")
    v3_ok, v3_eq = check_alpaca("ALPACA_V3_API_KEY", "ALPACA_V3_SECRET_KEY")

    v2_err = tail_new_errors(conn, ts_utc, "data/paper/paper_orb_v2.err.log")
    v3_err = tail_new_errors(conn, ts_utc, "data/paper/paper_orb_v3.err.log")

    cdx_code = http_code("http://127.0.0.1:3010/cdx")
    paper_code = http_code("http://127.0.0.1:3010/paper")
    agents = launchd_agents()

    conn.execute(
        """
        INSERT INTO poll_samples(
            ts_utc, dns_ok, alpaca_v2_ok, alpaca_v3_ok, v2_equity, v3_equity,
            v2_err_bytes, v3_err_bytes, ui_cdx_code, ui_paper_code, launchd_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            ts_utc,
            dns_ok,
            v2_ok,
            v3_ok,
            v2_eq,
            v3_eq,
            v2_err,
            v3_err,
            cdx_code,
            paper_code,
            json.dumps(agents),
        ),
    )
    prev = conn.execute(
        "SELECT dns_ok, alpaca_v2_ok, alpaca_v3_ok, v2_err_bytes, v3_err_bytes "
        "FROM poll_samples ORDER BY id DESC LIMIT 1 OFFSET 1"
    ).fetchone()
    if prev:
        p_dns, p_v2, p_v3, p_v2e, p_v3e = prev
        if dns_ok == 0 and p_dns == 0:
            send_alert("dns_down", "DNS Failed (2 consecutive polls)", f"ts={ts_utc}")
        if v2_ok == 0 and p_v2 == 0:
            send_alert("alpaca_v2_down", "ORB v2 Alpaca Check Failed (2x)", f"ts={ts_utc}")
        if v3_ok == 0 and p_v3 == 0:
            send_alert("alpaca_v3_down", "ORB v3 Alpaca Check Failed (2x)", f"ts={ts_utc}")
        if v2_err > (p_v2e or 0):
            send_alert("v2_err_growth", "ORB v2 err.log Grew", f"ts={ts_utc} bytes={p_v2e}->{v2_err}")
        if v3_err > (p_v3e or 0):
            send_alert("v3_err_growth", "ORB v3 err.log Grew", f"ts={ts_utc} bytes={p_v3e}->{v3_err}")
    conn.commit()
    print(
        f"[{ts_utc}] dns={dns_ok} v2={v2_ok}({v2_eq}) v3={v3_ok}({v3_eq}) "
        f"err_bytes=({v2_err},{v3_err}) ui=({cdx_code},{paper_code}) agents={len(agents)}",
        flush=True,
    )


def main() -> None:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    interval = int(os.environ.get("TELEMETRY_INTERVAL_SEC", "60"))
    once = "--once" in os.sys.argv
    conn = sqlite3.connect(DB_PATH)
    conn.executescript(SCHEMA)
    try:
        while True:
            try:
                run_once(conn)
            except Exception as exc:
                send_alert("watcher_crash", "Telemetry Watcher Exception", repr(exc))
                raise
            if once:
                break
            time.sleep(interval)
    finally:
        conn.close()


if __name__ == "__main__":
    main()
