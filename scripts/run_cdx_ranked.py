from __future__ import annotations

import argparse
import json
import subprocess
import sys
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[1]


@dataclass(frozen=True)
class Candidate:
    set_name: str
    pod_id: str
    clock: str
    pit_rule: str
    target: str
    mode: str
    gate_tier: str
    is_single_axis_pivot: bool = False
    freshness_bonus: float = 0.0


SEED_CANDIDATES: list[Candidate] = [
    Candidate("Set 6 - Intraday Microstructure", "qullamaggie_5m", "5m", "session_bar_close", "EQ_5M", "overnight_vs_intraday", "STRUCTURE", True, 2.5),
    Candidate("Set 10 - Breadth & Internal Structure", "breadth_10d", "1d", "close_aligned_eod", "BREADTH_10D", "next_day_abs_ret", "STRUCTURE", True, 2.5),
    Candidate("Set 8 - Cross-Asset Carry & Curve Roll", "carry_curve_1d", "1d", "close_aligned_eod", "IEF", "next_day_abs_ret", "SCREEN", True, 2.5),
    Candidate("Set 2 - Session Geometry", "macro_etf_1d", "1d", "close_aligned_eod", "IWM", "overnight_vs_intraday", "STRUCTURE", True),
    Candidate("Set 3 - Macro Vol, Credit & Curve", "macro_etf_1d", "1d", "close_aligned_eod", "TLT", "hmm_entropy_regime", "STRUCTURE", True),
    Candidate("Set 1 - Rates / Duration Control", "macro_etf_1d", "1d", "close_aligned_eod", "GLD", "next_day_abs_ret", "SCREEN", True),
    Candidate("Set 5 - Cross-Venue / Microstructure", "macro_etf_1d", "1d", "close_aligned_eod", "QQQ", "next_day_abs_ret", "SCREEN", True),
    Candidate("Set 1 - Rates / Duration Control", "macro_etf_1d", "1d", "close_aligned_eod", "TLT", "next_day_abs_ret", "SCREEN", False),
    Candidate("FRED PIT Macro", "fred_pit_macro_1d", "1d_lagged", "realtime_vintage_release_lag", "VIXCLS", "hmm_entropy_regime", "STRUCTURE", False, 2.5),
    Candidate("SEC EDGAR Catalysts", "sec_edgar_8k_form4", "event_ts", "sec_acceptance_datetime_cutoff", "EQ_COHORT", "event_catalyst_screen", "STRATEGY_GATE", False, 2.5),
]


def _load_json(path: Path, default: Any) -> Any:
    if not path.exists():
        return default
    return json.loads(path.read_text(encoding="utf-8"))


def _load_jsonl(path: Path) -> list[dict[str, Any]]:
    if not path.exists():
        return []
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def _tuple_key(pod_id: str, clock: str, target: str, mode: str, pit_rule: str) -> tuple[str, str, str, str, str]:
    return (pod_id.lower(), clock.lower(), target.lower(), mode.lower(), pit_rule.lower())


def _extract_locked_tuples(registry: Any) -> set[tuple[str, str, str, str, str]]:
    entries = registry.get("entries", registry) if isinstance(registry, dict) else registry
    locked: set[tuple[str, str, str, str, str]] = set()
    if not isinstance(entries, list):
        return locked
    for item in entries:
        if not isinstance(item, dict):
            continue
        status = str(item.get("outcome") or item.get("status") or "").upper()
        if any(tag in status for tag in ("REJECTED", "CONTROL_ANCHOR", "020_FAIL")):
            tup = item.get("latest_tuple") or item.get("tuple")
            if isinstance(tup, list) and len(tup) == 5:
                locked.add(_tuple_key(*[str(x) for x in tup]))
            else:
                locked.add(
                    _tuple_key(
                        str(item.get("pod", "")),
                        str(item.get("clock", "")),
                        str(item.get("target", "")),
                        str(item.get("mode", "")),
                        str(item.get("pit_rule", "")),
                    )
                )
    return locked


def _check_pod_gates(pod: dict[str, Any], default_lockbox: str) -> tuple[bool, str]:
    if not pod.get("enabled", False):
        return False, "disabled_in_manifest"
    gates = pod.get("gates", {})
    lockbox = str((pod.get("window") or {}).get("lockbox_date") or default_lockbox)
    if gates.get("receipt_required", False):
        receipt_rel = gates.get("receipt_path")
        if not receipt_rel:
            return False, "missing_receipt_path"
        receipt_path = REPO_ROOT / str(receipt_rel)
        if not receipt_path.exists():
            return False, f"missing_receipt:{receipt_rel}"
        receipt = _load_json(receipt_path, {})
        max_date = str(receipt.get("max_date", ""))
        if not max_date or max_date >= lockbox:
            return False, f"lockbox_gate_failed:{max_date}>={lockbox}"
        if not receipt.get("sha256"):
            return False, "missing_receipt_sha256"
        min_rows = int(gates.get("min_rows", 1))
        if int(receipt.get("row_count", 0)) < min_rows:
            return False, "insufficient_receipt_rows"
    return True, "ok"


def _parse_ts(val: Any) -> datetime | None:
    if not val:
        return None
    try:
        dt = datetime.fromisoformat(str(val).replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def rank_candidates(
    manifest: dict[str, Any],
    lineage_rows: list[dict[str, Any]],
    registry: Any,
    tracker: dict[str, Any],
    allow_locked: bool = False,
) -> list[dict[str, Any]]:
    defaults = manifest.get("defaults", {})
    default_lockbox = str(defaults.get("lockbox_date", "2026-01-01"))
    pods_by_id = {p["pod_id"]: p for p in manifest.get("pods", []) if isinstance(p, dict) and "pod_id" in p}
    locked_tuples = _extract_locked_tuples(registry)

    set_counts: dict[str, int] = {}
    for s in tracker.get("sets", []):
        if isinstance(s, dict) and "set" in s:
            set_counts[str(s["set"])] = int(s.get("iterations_total", 0))

    run_count_by_tuple: dict[tuple[str, str, str, str, str], int] = {}
    err_count_by_tuple: dict[tuple[str, str, str, str, str], int] = {}
    last_ts_by_tuple: dict[tuple[str, str, str, str, str], datetime] = {}

    for row in lineage_rows:
        key = _tuple_key(
            str(row.get("pod", "macro_etf_1d")),
            str(row.get("clock", "1d")),
            str(row.get("target", "")),
            str(row.get("mode", "")),
            str(row.get("pit_rule", "close_aligned_eod")),
        )
        run_count_by_tuple[key] = run_count_by_tuple.get(key, 0) + 1
        if str(row.get("status", "")).upper() == "ERROR_ENV":
            err_count_by_tuple[key] = err_count_by_tuple.get(key, 0) + 1
        ts = _parse_ts(row.get("run_ts") or row.get("ts"))
        if ts and (key not in last_ts_by_tuple or ts > last_ts_by_tuple[key]):
            last_ts_by_tuple[key] = ts

    now = datetime.now(timezone.utc)
    ranked: list[dict[str, Any]] = []

    for cand in SEED_CANDIDATES:
        pod = pods_by_id.get(cand.pod_id)
        if not pod:
            ranked.append({"candidate": cand, "eligible": False, "reason": "pod_not_in_manifest", "score": -999.0})
            continue
        ok, reason = _check_pod_gates(pod, default_lockbox)
        if not ok:
            ranked.append({"candidate": cand, "eligible": False, "reason": reason, "score": -999.0})
            continue

        key = _tuple_key(cand.pod_id, cand.clock, cand.target, cand.mode, cand.pit_rule)
        if key in locked_tuples and not allow_locked:
            ranked.append({"candidate": cand, "eligible": False, "reason": "locked_in_rejected_registry", "score": -999.0})
            continue

        policy = pod.get("frontier_policy", {})
        cooldown_days = float(policy.get("cooldown_days", 3))
        repeats = run_count_by_tuple.get(key, 0)
        env_errs = err_count_by_tuple.get(key, 0)
        set_iters = set_counts.get(cand.set_name, 0)

        orth_bonus = 2.0 if cand.gate_tier == "STRUCTURE" else (1.0 if cand.gate_tier == "SCREEN" else 0.5)
        pivot_bonus = 1.25 if cand.is_single_axis_pivot else 0.0
        fresh_bonus = cand.freshness_bonus + float(policy.get("freshness_bonus", 0.0)) * (0.25 if repeats == 0 else 0.0)
        set_balance_bonus = max(0.0, 1.5 - 0.5 * set_iters)

        cooldown_penalty = 0.0
        last_ts = last_ts_by_tuple.get(key)
        if last_ts is not None:
            age_days = max(0.0, (now - last_ts).total_seconds() / 86400.0)
            if age_days < cooldown_days:
                cooldown_penalty = (cooldown_days - age_days) * 0.5

        exhaustion_penalty = repeats * 1.5 + env_errs * 0.5
        score = round(orth_bonus + pivot_bonus + fresh_bonus + set_balance_bonus - exhaustion_penalty - cooldown_penalty, 4)

        ranked.append({
            "candidate": cand,
            "eligible": True,
            "reason": "ok",
            "score": score,
            "repeats": repeats,
            "env_errs": env_errs,
        })

    for row in ranked:
        c = row['candidate']
        if row['eligible'] and (c.target in {'EQ_5M', 'BREADTH_10D'} or c.pod_id in {'qullamaggie_5m', 'breadth_10d'}):
            row['eligible'] = False
            row['reason'] = 'synthetic_target_unwired'
            row['score'] = -999.0
    ranked.sort(key=lambda r: (r["eligible"], r["score"]), reverse=True)
    return ranked


def _v1_expand_all_set_candidates(
    seed_candidates: list,
    tracker_path: str = "data/discovery_set_tracker.json",
    manifest_path: str = "configs/pod_manifests.json",
    receipts_dir: str = "data/ingest_receipts",
    lockbox_date: str = "2026-01-01",
) -> list:
    import json
    from pathlib import Path

    expanded = list(seed_candidates or [])
    seen = set()
    for c in expanded:
        pod = getattr(c, "pod", None) or getattr(c, "pod_id", None) or (c.get("pod") if isinstance(c, dict) else "")
        tgt = getattr(c, "target", None) or (c.get("target") if isinstance(c, dict) else "")
        mode = getattr(c, "mode", None) or (c.get("mode") if isinstance(c, dict) else "")
        clk = getattr(c, "clock", None) or (c.get("clock") if isinstance(c, dict) else "")
        seen.add((str(pod), str(clk), str(tgt), str(mode)))

    t_doc = json.loads(Path(tracker_path).read_text(encoding="utf-8")) if Path(tracker_path).exists() else {}
    m_doc = json.loads(Path(manifest_path).read_text(encoding="utf-8")) if Path(manifest_path).exists() else {}
    sets = t_doc.get("sets", []) if isinstance(t_doc, dict) else []
    pods_raw = m_doc.get("pods", m_doc) if isinstance(m_doc, dict) else {}
    pods = (
        {x.get("pod_id"): x for x in pods_raw if isinstance(x, dict) and x.get("pod_id")}
        if isinstance(pods_raw, list)
        else (pods_raw if isinstance(pods_raw, dict) else {})
    )
    r_dir = Path(receipts_dir)
    present_receipts = {f.stem.replace(".receipt", "") for f in r_dir.glob("*.json")} if r_dir.exists() else set()

    pod_defaults = {
        "macro_etf_1d": ("GLD", "next_day_abs_ret", "close_aligned_eod"),
        "carry_curve_1d": ("IEF", "next_day_abs_ret", "close_aligned_eod"),
        "fred_pit_macro_1d": ("VIXCLS", "hmm_entropy_regime", "pit_release_lag"),
        "vol_surface_1d": ("SPY", "hmm_entropy_regime", "close_aligned_eod"),
        "pairs_coint_1d": ("QQQ", "next_day_abs_ret", "close_aligned_eod"),
        "breadth_10d": ("BREADTH_10D", "next_day_abs_ret", "close_aligned_eod"),
        "qullamaggie_5m": ("EQ_5M", "overnight_vs_intraday", "session_bar_close"),
        "sec_edgar_8k_form4": ("EQ_COHORT", "event_catalyst_screen", "acceptance_ts"),
    }

    cand_cls = type(expanded[0]) if expanded else None
    for s in sets:
        if not isinstance(s, dict):
            continue
        set_label = s.get("set") or s.get("set_label") or ""
        set_to_pod = {
            "Set 1 - Rates / Duration Control": "macro_etf_1d",
            "Set 2 - Session Geometry": "macro_etf_1d",
            "Set 3 - Macro Vol, Credit & Curve": "macro_etf_1d",
            "Set 4 - Event & Filing Catalysts": "sec_edgar_8k_form4",
            "Set 5 - Cross-Venue / Microstructure": "macro_etf_1d",
            "Set 6 - Intraday Microstructure": "qullamaggie_5m",
            "Set 7 - FRED PIT Macro": "fred_pit_macro_1d",
            "Set 8 - Cross-Asset Carry & Curve Roll": "carry_curve_1d",
            "Set 9 - Pairs / Cointegration": "pairs_coint_1d",
            "Set 10 - Breadth & Internal Structure": "breadth_10d",
        }
        pod_id = s.get("pod") or s.get("pod_id") or set_to_pod.get(set_label, "")
        if not pod_id:
            continue
        cfg = pods.get(pod_id, {})
        enabled = bool(cfg.get("enabled", False))
        gates = cfg.get("gates", {}) if isinstance(cfg.get("gates"), dict) else {}
        receipt_required = bool(gates.get("receipt_required", True))
        has_receipt = (pod_id in present_receipts) or bool(gates.get("receipt_path"))
        clock = str(cfg.get("clock") or s.get("clock") or "1d")
        pit_rule = str(cfg.get("pit_rule") or pod_defaults.get(pod_id, ("", "", "close_aligned_eod"))[2])
        target, mode, _ = pod_defaults.get(pod_id, (s.get("target") or "", s.get("mode") or "next_day_abs_ret", pit_rule))
        key = (pod_id, clock, str(target), str(mode))
        if key in seen:
            continue
        seen.add(key)

        reason = "ok"
        eligible = True
        if not enabled:
            eligible, reason = False, "disabled_in_manifest"
        elif receipt_required and not has_receipt:
            eligible, reason = False, "pending_receipt"
        elif target in {"EQ_5M", "BREADTH_10D"}:
            eligible, reason = False, "synthetic_target_unwired"

        row = {
            "set_name": set_label,
            "pod": pod_id,
            "pod_id": pod_id,
            "clock": clock,
            "pit_rule": pit_rule,
            "target": target,
            "mode": mode,
            "lockbox_date": lockbox_date,
            "eligible": eligible,
            "reason": reason,
        }
        if cand_cls is not None and not isinstance(expanded[0], dict):
            try:
                expanded.append(cand_cls(**{k: v for k, v in row.items() if k in getattr(cand_cls, "__dataclass_fields__", {})}))
                continue
            except Exception:
                pass
        expanded.append(row)
    return expanded


def _v1_load_rejected_tuples(path_str: str = "data/rejected_registry.json") -> set:
    import json
    from pathlib import Path

    rp = Path(path_str)
    if not rp.exists():
        return set()
    try:
        raw = json.loads(rp.read_text(encoding="utf-8"))
    except Exception:
        return set()
    entries = raw.get("entries", raw) if isinstance(raw, dict) else (raw if isinstance(raw, list) else [])
    locked = set()
    for e in entries:
        if not isinstance(e, dict):
            continue
        key = (
            str(e.get("pod") or e.get("pod_id") or ""),
            str(e.get("clock") or ""),
            str(e.get("target") or ""),
            str(e.get("mode") or ""),
            str(e.get("pit_rule") or ""),
        )
        if any(key):
            locked.add(key)
    return locked


def _v1_active_cooldown_pods(runs_path: str = "data/cdx_no_db_runs.jsonl", cooldown_seconds: int = 3600) -> set:
    import json
    from datetime import datetime, timezone
    from pathlib import Path

    lp = Path(runs_path)
    if not lp.exists():
        return set()
    now = datetime.now(timezone.utc)
    cooled = set()
    for line in lp.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        try:
            row = json.loads(line)
        except Exception:
            continue
        if row.get("status") != "ERROR_ENV":
            continue
        ts = row.get("ts_utc") or row.get("timestamp_utc") or ""
        pod = row.get("pod") or row.get("pod_id") or ""
        if not pod or not ts:
            continue
        try:
            dt = datetime.fromisoformat(str(ts).replace("Z", "+00:00"))
            if (now - dt).total_seconds() < cooldown_seconds:
                cooled.add(pod)
        except Exception:
            cooled.add(pod)
    return cooled


def main() -> int:
    parser = argparse.ArgumentParser(description="Feedback-ranked --no-db CDX discovery runner.")
    parser.add_argument("--manifest", default="configs/pod_manifests.json")
    parser.add_argument("--lineage", default="data/cdx_no_db_runs.jsonl")
    parser.add_argument("--registry", default="data/rejected_registry.json")
    parser.add_argument("--tracker", default="data/discovery_set_tracker.json")
    parser.add_argument("--lockbox-date", default="2026-01-01")
    parser.add_argument("--top-k", type=int, default=3)
    parser.add_argument("--allow-locked", action="store_true")
    parser.add_argument("--execute", action="store_true", help="Dispatch top eligible candidate via scripts/run_cdx_nodb.py")
    parser.add_argument("--auto-exhaust", action="store_true", help="Run capped single-axis pivots until exhaustion (no bandit, no LLM)")
    parser.add_argument("--max-ticks", type=int, default=5, help="Hard per-invocation tick cap for --auto-exhaust")
    parser.add_argument("--max-per-pod", type=int, default=2, help="Hard per-pod run cap for --auto-exhaust")
    parser.add_argument("--cooldown-seconds", type=int, default=3600, help="Cooldown window for ERROR_ENV pods")
    args = parser.parse_args()

    manifest = _load_json(REPO_ROOT / args.manifest, {})
    lineage_rows = _load_jsonl(REPO_ROOT / args.lineage)
    registry = _load_json(REPO_ROOT / args.registry, {"entries": []})
    tracker = _load_json(REPO_ROOT / args.tracker, {"sets": []})

    ranked = rank_candidates(manifest, lineage_rows, registry, tracker, allow_locked=args.allow_locked)
    print(f"Ranked {len(ranked)} candidates (lockbox < {args.lockbox_date}, --no-db default):")
    for idx, item in enumerate(ranked[: max(args.top_k, len(ranked))], 1):
        c: Candidate = item["candidate"]
        print(
            f"  {idx}. score={item['score']:7.3f} | eligible={str(item['eligible']):5} | "
            f"{c.pod_id}/{c.clock} {c.target} {c.mode} | reason={item['reason']}"
        )

    if args.execute:
        eligible = [r for r in ranked if r["eligible"]]
        if not eligible:
            print("[QUIET_CYCLE] No eligible unblocked candidates cleared gating.")
            return 0
        # V1_AUTO_EXHAUST_LOOP
        if getattr(args, "auto_exhaust", False):
            from collections import Counter
            import subprocess, sys

            locked_tuples = _v1_load_rejected_tuples(args.registry)
            cooled_pods = _v1_active_cooldown_pods(args.lineage, getattr(args, "cooldown_seconds", 3600))
            per_pod = Counter()
            tried_keys = set()
            ticks = 0
            max_ticks = max(1, int(getattr(args, "max_ticks", 5)))
            max_per_pod = max(1, int(getattr(args, "max_per_pod", 2)))

            while ticks < max_ticks:
                pool = [
    c for c in _v1_expand_all_set_candidates([r["candidate"] for r in ranked if r.get("eligible")], lockbox_date=str(args.lockbox_date))
    if (c.get("eligible", True) if isinstance(c, dict) else getattr(c, "eligible", True))
    and (c.get("mode", "") if isinstance(c, dict) else getattr(c, "mode", "")) not in {"event_catalyst_screen"}
    and (c.get("target", "") if isinstance(c, dict) else getattr(c, "target", "")) not in {"EQ_5M", "BREADTH_10D"}
]
                picked = None
                for cand in pool:
                    pod = getattr(cand, "pod", None) or getattr(cand, "pod_id", None) or ((cand.get("pod") if isinstance(cand, dict) else getattr(cand, "pod", None)) if isinstance(cand, dict) else "") or ""
                    key = (
                        pod,
                        str((cand.get("clock") if isinstance(cand, dict) else getattr(cand, "clock", None)) or ""),
                        str((cand.get("target") if isinstance(cand, dict) else getattr(cand, "target", None)) or ""),
                        str((cand.get("mode") if isinstance(cand, dict) else getattr(cand, "mode", None)) or ""),
                        str((cand.get("pit_rule") if isinstance(cand, dict) else getattr(cand, "pit_rule", None)) or ""),
                    )
                    if key in tried_keys or key in locked_tuples or pod in cooled_pods or per_pod[pod] >= max_per_pod:
                        continue
                    picked = (cand, pod, key)
                    break

                if picked is None:
                    print("[EXHAUSTED] Zero eligible, non-locked, non-cooled single-axis tuples remain.")
                    return 0

                cand, pod, key = picked
                tried_keys.add(key)
                per_pod[pod] += 1
                ticks += 1

                target = str((cand.get("target") if isinstance(cand, dict) else getattr(cand, "target", None)) or "")
                mode = str((cand.get("mode") if isinstance(cand, dict) else getattr(cand, "mode", None)) or "")
                set_label = (
                    (cand.get("set_name") if isinstance(cand, dict) else getattr(cand, "set_name", None))
                    or (cand.get("set") if isinstance(cand, dict) else getattr(cand, "set", None))
                    or f"v1_exhaust_{pod or 'unknown'}"
                )
                clock = (cand.get("clock") if isinstance(cand, dict) else getattr(cand, "clock", None)) or ""
                pit_rule = (cand.get("pit_rule") if isinstance(cand, dict) else getattr(cand, "pit_rule", None)) or ""
                cmd = [
                    sys.executable, "scripts/run_cdx_nodb.py",
                    "--set", str(set_label),
                    "--pod", pod,
                    "--target", target,
                    "--mode", mode,
                    "--lockbox-date", str(args.lockbox_date),
                ]
                if clock:
                    cmd.extend(["--clock", str(clock)])
                if pit_rule:
                    cmd.extend(["--pit-rule", str(pit_rule)])
                print(f"[AUTO-EXHAUST {ticks}/{max_ticks}] pod={pod} target={target} mode={mode}")
                if args.execute:
                    rc = subprocess.call(cmd)
                    if rc != 0:
                        cooled_pods.add(pod)

            print(f"[CAP_REACHED] Completed {ticks} bounded V1 auto-exhaust ticks.")
            return 0
        top = eligible[0]["candidate"]
        cmd = [
            sys.executable,
            str(REPO_ROOT / "scripts/run_cdx_nodb.py"),
            "--set", top.set_name,
            "--pod", top.pod_id,
            "--clock", top.clock,
            "--pit-rule", top.pit_rule,
            "--target", top.target,
            "--mode", top.mode,
            "--lockbox-date", args.lockbox_date,
        ]
        print("[DISPATCH]", " ".join(cmd))
        proc = subprocess.run(cmd, cwd=str(REPO_ROOT), check=False)
        return proc.returncode

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
