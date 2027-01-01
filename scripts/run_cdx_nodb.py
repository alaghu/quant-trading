#!/usr/bin/env python3
import os
import argparse
import json
import re
import subprocess
import sys
from pathlib import Path
from datetime import datetime, timezone

REPO_ROOT = Path(__file__).resolve().parents[1]
LINEAGE_PATH = REPO_ROOT / "data" / "cdx_no_db_runs.jsonl"
REJECTED_PATH = REPO_ROOT / "data" / "rejected_registry.json"


def parse_scan_output(text: str) -> dict:
    gates = []
    for line in text.splitlines():
        if line.startswith("Gate:"):
            tier = re.search(r"gate_tier=([A-Z_]+)", line)
            m_val = re.search(r"\bm=(\d+)", line)
            bh = re.search(r"bh_pass=([0-9]+(?:/[0-9]+)?|None|N/A)", line)
            dec = re.search(r"decision=([^|]+)", line)
            gates.append(
                {
                    "gate_tier": tier.group(1) if tier else None,
                    "m": int(m_val.group(1)) if m_val else None,
                    "bh_pass": bh.group(1) if bh else None,
                    "decision": dec.group(1).strip() if dec else None,
                }
            )
    return {"gates": gates, "final_gate": gates[-1] if gates else None}


def should_auto_reject(exit_code: int, final_gate: dict | None, role: str | None) -> tuple[bool, str]:
    if exit_code != 0:
        return False, "ERROR_ENV"
    if role == "control_anchor":
        return True, "CONTROL_ANCHOR"
    if not final_gate:
        return False, "UNKNOWN_NO_GATE"

    decision = (final_gate.get("decision") or "").lower()
    bh_pass = final_gate.get("bh_pass") or ""
    if "reject" in decision:
        return True, "REJECTED"
    if bh_pass == "0" or bh_pass.startswith("0/"):
        return True, "REJECTED"
    return False, "PROCEED_OR_STRUCTURE"


def upsert_rejected(entry: dict) -> bool:
    if REJECTED_PATH.exists():
        raw = json.loads(REJECTED_PATH.read_text(encoding="utf-8"))
    else:
        raw = {"entries": []}

    entries = raw["entries"] if isinstance(raw, dict) and isinstance(raw.get("entries"), list) else None
    if entries is None:
        return False

    key = (entry["pod"], entry["clock"], entry["target"], entry["mode"], entry["pit_rule"])
    for existing in entries:
        if not isinstance(existing, dict):
            continue
        ekey = (
            existing.get("pod"),
            existing.get("clock"),
            existing.get("target"),
            existing.get("mode"),
            existing.get("pit_rule"),
        )
        if ekey == key:
            return False

    entries.append(entry)
    REJECTED_PATH.write_text(json.dumps(raw, indent=2) + "\n", encoding="utf-8")
    return True




def _load_v1_manifest_and_receipts(lockbox_date: str):
    import json
    from pathlib import Path

    manifests_p = Path("configs/pod_manifests.json")
    receipts_dir = Path("data/ingest_receipts")

    manifests = json.loads(manifests_p.read_text(encoding="utf-8")) if manifests_p.exists() else {}
    pods_raw = manifests.get("pods", manifests) if isinstance(manifests, dict) else {}
    pods_cfg = (
        {pod["pod_id"]: pod for pod in pods_raw if isinstance(pod, dict) and pod.get("pod_id")}
        if isinstance(pods_raw, list)
        else (pods_raw if isinstance(pods_raw, dict) else {})
    )

    receipts = {}
    if receipts_dir.exists():
        for rp in receipts_dir.glob("*.receipt.json"):
            try:
                doc = json.loads(rp.read_text(encoding="utf-8"))
                pod_key = doc.get("pod_id") or rp.name.split(".")[0]
                receipts[pod_key] = doc
            except Exception:
                pass
    return pods_cfg, receipts


def build_v1_tags(
    *,
    pod: str,
    target: str,
    mode: str,
    status: str,
    lockbox_date: str,
    exit_code: int,
    source_path: str = "",
) -> dict:
    pods_cfg, receipts = _load_v1_manifest_and_receipts(str(lockbox_date or "2026-01-01"))
    cfg = pods_cfg.get(pod, {})
    enabled = bool(cfg.get("enabled", False))
    src_path = str(cfg.get("source_path") or cfg.get("path") or source_path or "")
    gates = cfg.get("gates") if isinstance(cfg.get("gates"), dict) else {}
    receipt_required = bool(gates.get("receipt_required", True))

    receipt = receipts.get(pod)
    receipt_sha_ok = bool(receipt and receipt.get("sha256"))
    receipt_date_ok = bool(
        receipt
        and str(receipt.get("max_date_is") or receipt.get("max_date") or "9999-12-31")
        < str(lockbox_date or "2026-01-01")
    )

    if receipt is None:
        receipt_status = "NOT_REQUIRED" if (enabled and not receipt_required) else "MISSING_RECEIPT"
    elif receipt_sha_ok and receipt_date_ok:
        receipt_status = "RECEIPT_VERIFIED"
    else:
        receipt_status = "PENDING_RECEIPT"

    if target in {"EQ_5M", "BREADTH_10D"} or mode == "staircase_and_notebook_audit":
        data_fidelity = "UNWIRED_TARGET"
    elif pod in {"event_audit_readonly"} or ("macro_universe_1d.parquet" in src_path and pod != "macro_etf_1d"):
        data_fidelity = "PROXY_DATA"
    elif enabled and receipt_status in {"RECEIPT_VERIFIED", "NOT_REQUIRED"}:
        data_fidelity = "DEDICATED_POD"
    elif enabled and src_path:
        data_fidelity = "UNVERIFIED_POD_SOURCE"
    else:
        data_fidelity = "UNWIRED_OR_DISABLED"

    if status == "CONTROL_ANCHOR":
        outcome_tag = "CONTROL_ANCHOR"
    elif status == "REJECTED":
        outcome_tag = "NULL_FDR"
    elif status == "ERROR_ENV":
        outcome_tag = "ROUTE_OR_SCHEMA_ERR" if "audit" in mode else "ERROR_ENV"
    elif mode in {"overnight_vs_intraday", "hmm_entropy_regime"}:
        outcome_tag = "STRUCTURE_ONLY_M0"
    else:
        outcome_tag = status

    if status in {"CONTROL_ANCHOR", "REJECTED"}:
        exhaustion_state = "LOCKED_TUPLE"
    elif not enabled or receipt_status in {"MISSING_RECEIPT", "PENDING_RECEIPT"}:
        exhaustion_state = "WAKE_ON_NEW_RECEIPT"
    elif status == "ERROR_ENV":
        exhaustion_state = "COOLDOWN_ACTIVE"
    else:
        exhaustion_state = "PIVOT_AVAILABLE"

    return {
        "data_fidelity": data_fidelity,
        "receipt_status": receipt_status,
        "lockbox_ok": str(lockbox_date or "2026-01-01") <= "2026-01-01",
        "outcome_tag": outcome_tag,
        "exhaustion_state": exhaustion_state,
        "exit_code": exit_code,
    }

def rebuild_discovery_tracker(lockbox_date: str = "2026-01-01") -> Path:
    from collections import Counter, defaultdict

    out_path = REPO_ROOT / "data" / "discovery_set_tracker.json"
    rows = (
        [json.loads(line) for line in LINEAGE_PATH.read_text(encoding="utf-8").splitlines() if line.strip()]
        if LINEAGE_PATH.exists()
        else []
    )
    by_set = defaultdict(list)
    for row in rows:
        by_set[row.get("set", "UNKNOWN")].append(row)

    tracker = {
        "lockbox_date": lockbox_date,
        "total_sets": len(by_set),
        "total_iterations": len(rows),
        "sets": [],
    }
    for set_name in sorted(by_set):
        runs = by_set[set_name]
        counts = Counter(r.get("status", "UNKNOWN") for r in runs)
        last = runs[-1]
        tracker["sets"].append(
            {
                "set": set_name,
                "iterations_total": len(runs),
                "outcome_counts": dict(counts),
                "latest_status": last.get("status"),
                "latest_target": last.get("target"),
                "latest_mode": last.get("mode"),
                "latest_exit_code": last.get("exit_code"),
            }
        )

    out_path.write_text(json.dumps(tracker, indent=2) + "\n", encoding="utf-8")
    return out_path


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--set", required=True, dest="set_label")
    ap.add_argument("--pod", default="macro_etf_1d")
    ap.add_argument("--clock", default="1d")
    ap.add_argument("--pit-rule", default="close_aligned_eod")
    ap.add_argument("--target", required=True)
    ap.add_argument("--mode", required=True)
    ap.add_argument("--lockbox-date", default="2026-01-01")
    ap.add_argument("--role", choices=["control_anchor"], default=None)
    ap.add_argument("--revisit-condition", default="Only revisit under a distinct pod, clock, or PIT data source.")
    args = ap.parse_args()

    cmd = [
        sys.executable,
        str(REPO_ROOT / "scripts" / "pattern_scan.py"),
        "--target",
        args.target,
        "--mode",
        args.mode,
        "--lockbox-date",
        args.lockbox_date,
        "--no-db",
    ]
    AUDIT_ONLY_MODES = {"staircase_and_notebook_audit", "read_only_audit"}
    if args.mode in AUDIT_ONLY_MODES:
        now_utc = datetime.now(timezone.utc).isoformat()
        record = {
            "run_id": f"{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')}_{args.target}_{args.mode}_audit",
            "ts_utc": now_utc,
            "set": args.set_label,
            "pod": args.pod,
            "clock": args.clock,
            "pit_rule": args.pit_rule,
            "target": args.target,
            "mode": args.mode,
            "lockbox_date": args.lockbox_date,
            "exit_code": 0,
            "status": "AUDIT_ONLY",
            "final_gate": "AUDIT_ONLY",
        }
        LINEAGE_PATH.parent.mkdir(parents=True, exist_ok=True)
        with LINEAGE_PATH.open("a", encoding="utf-8") as f:
            f.write(json.dumps(record) + "\n")
        print(f"[AUTO-REGISTRY] status=AUDIT_ONLY | skipped rejected_registry.json (lineage logged to {LINEAGE_PATH.name})")
        tracker_path = rebuild_discovery_tracker(args.lockbox_date)
        print(f"[TRACKER] updated {tracker_path.name}")
        return 0
    
    manifest_path = REPO_ROOT / "configs/pod_manifests.json"
    manifest_doc = json.loads(manifest_path.read_text(encoding="utf-8")) if manifest_path.exists() else {}
    pod_cfg = next((x for x in manifest_doc.get("pods", []) if x.get("pod_id") == args.pod), {})
    child_env = dict(os.environ)
    child_env["CDX_POD_ID"] = args.pod
    if pod_cfg.get("source_path"):
        child_env["CDX_SOURCE_PATH"] = str(REPO_ROOT / pod_cfg["source_path"])

    proc = subprocess.run(cmd, cwd=REPO_ROOT, env=child_env, capture_output=True, text=True)
    sys.stdout.write(proc.stdout)
    if proc.stderr:
        sys.stderr.write(proc.stderr)

    parsed = parse_scan_output(proc.stdout)
    auto_log, status = should_auto_reject(proc.returncode, parsed["final_gate"], args.role)
    now_utc = datetime.now(timezone.utc).isoformat()

    record = {
        "run_ts_utc": now_utc,
        "set": args.set_label,
        "pod": args.pod,
        "clock": args.clock,
        "pit_rule": args.pit_rule,
        "target": args.target,
        "mode": args.mode,
        "lockbox_date": args.lockbox_date,
        "exit_code": proc.returncode,
        "status": status,
        "final_gate": parsed["final_gate"],
    }
    LINEAGE_PATH.parent.mkdir(parents=True, exist_ok=True)
    record.setdefault("v1_tags", build_v1_tags(
        pod=args.pod, target=args.target, mode=args.mode, status=status,
        lockbox_date=args.lockbox_date, exit_code=proc.returncode,
    ))
    with LINEAGE_PATH.open("a", encoding="utf-8") as f:
        f.write(json.dumps(record) + "\n")

    if auto_log:
        tuple_id = f"{args.pod}_{args.clock}_{args.target}_{args.mode}".lower()
        rej = {
            "tuple_id": tuple_id,
            "set": args.set_label,
            "pod": args.pod,
            "clock": args.clock,
            "target": args.target,
            "mode": args.mode,
            "pit_rule": args.pit_rule,
            "is_window": f"2024-01-02..2025-12-31",
            "lockbox_date": args.lockbox_date,
            "role": "control_anchor" if status == "CONTROL_ANCHOR" else "rejected_run",
            "outcome": status,
            "failure_axis": "CONTROL_ANCHOR" if status == "CONTROL_ANCHOR" else "BH_OR_GATE_REJECTED",
            "final_gate": parsed["final_gate"],
            "revisit_condition": args.revisit_condition,
            "recorded_ts_utc": now_utc,
        }
        wrote = upsert_rejected(rej)
        print(f"[AUTO-REGISTRY] status={status} | rejected_registry_updated={wrote} | tuple_id={tuple_id}")
    else:
        print(f"[AUTO-REGISTRY] status={status} | skipped rejected_registry.json (lineage logged to {LINEAGE_PATH.name})")

    tracker_path = rebuild_discovery_tracker(args.lockbox_date)
    print(f"[TRACKER] updated {tracker_path.name}")
    return proc.returncode


if __name__ == "__main__":
    raise SystemExit(main())
