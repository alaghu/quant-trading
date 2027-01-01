#!/usr/bin/env python3
from __future__ import annotations

import json
import os
import smtplib
import sys
import time
from email.message import EmailMessage
from pathlib import Path

STATE_PATH = Path("/Users/alaghu/quant-trading/data/paper/alert_state.json")


def _load_state() -> dict[str, float]:
    if not STATE_PATH.exists():
        return {}
    try:
        return json.loads(STATE_PATH.read_text(encoding="utf-8"))
    except Exception:
        return {}


def _save_state(state: dict[str, float]) -> None:
    STATE_PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp = STATE_PATH.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, indent=2), encoding="utf-8")
    tmp.replace(STATE_PATH)


def send_alert(key: str, subject: str, body: str, force: bool = False) -> bool:
    to_addr = os.environ.get("ALERT_EMAIL_TO")
    user = os.environ.get("ALERT_SMTP_USER")
    password = os.environ.get("ALERT_SMTP_PASS")
    host = os.environ.get("ALERT_SMTP_HOST", "smtp.gmail.com")
    port = int(os.environ.get("ALERT_SMTP_PORT", "465"))
    cooldown = int(os.environ.get("ALERT_COOLDOWN_SEC", "3600"))

    if not (to_addr and user and password):
        print(f"[alert] SMTP env missing; skipped {key}", file=sys.stderr)
        return False

    state = _load_state()
    now = time.time()
    if not force and (now - state.get(key, 0.0)) < cooldown:
        print(f"[alert] Suppressed {key} (within {cooldown}s cooldown)")
        return False

    msg = EmailMessage()
    msg["Subject"] = f"[QUANT-OPS] {subject}"
    msg["From"] = user
    msg["To"] = to_addr
    msg.set_content(body)

    with smtplib.SMTP_SSL(host, port, timeout=15) as smtp:
        smtp.login(user, password)
        smtp.send_message(msg)

    state[key] = now
    _save_state(state)
    print(f"[alert] Sent {key} -> {to_addr}")
    return True


if __name__ == "__main__":
    key = sys.argv[1] if len(sys.argv) > 1 else "manual_test"
    subj = sys.argv[2] if len(sys.argv) > 2 else "Telemetry Alert Test"
    body = sys.argv[3] if len(sys.argv) > 3 else "Test email from quant-trading telemetry watcher."
    send_alert(key, subj, body, force=(key == "manual_test"))
