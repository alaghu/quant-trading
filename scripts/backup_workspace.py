#!/usr/bin/env python3
from __future__ import annotations

import os
import shutil
import subprocess
import tarfile
from datetime import datetime
import sqlite3
from pathlib import Path
from zoneinfo import ZoneInfo

from dotenv import load_dotenv

PROJECT_ROOT = Path.home() / "nautilus-alpaca"
BACKUP_ROOT = Path.home() / "nautilus-alpaca_backups"
LAUNCH_AGENTS_DIR = Path.home() / "Library" / "LaunchAgents"
PT = ZoneInfo("America/Los_Angeles")
MAX_SNAPSHOTS = 20

load_dotenv(PROJECT_ROOT / ".env", override=True)


def run_cmd(args: list[str], cwd: Path = PROJECT_ROOT) -> subprocess.CompletedProcess:
    return subprocess.run(args, cwd=cwd, text=True, capture_output=True)


def git_checkpoint(ts_label: str) -> None:
    """Auto-commit tracked & new code/notebooks (nbstripout strips .ipynb outputs)."""
    if not (PROJECT_ROOT / ".git").exists():
        print("[GIT] No .git repo found; skipping git checkpoint.")
        return

    for target in (".gitignore", "pyproject.toml", "uv.lock", "src", "strategies", "runs", "models", "notebooks", "scripts"):
        if (PROJECT_ROOT / target).exists():
            run_cmd(["git", "add", target])

    if run_cmd(["git", "diff", "--cached", "--quiet"]).returncode == 0:
        print("[GIT] Working tree clean; no new checkpoint commit needed.")
        return

    res = run_cmd(["git", "commit", "-m", f"auto-backup: {ts_label}"])
    if res.returncode == 0:
        print(f"[GIT] Created commit -> auto-backup: {ts_label}")
    else:
        print(f"[GIT] Commit warning: {res.stderr.strip()}")

    remotes = run_cmd(["git", "remote"]).stdout.splitlines()
    if "origin" in remotes:
        branch = run_cmd(["git", "rev-parse", "--abbrev-ref", "HEAD"]).stdout.strip() or "main"
        push_res = run_cmd(["git", "push", "origin", branch])
        if push_res.returncode == 0:
            print(f"[GIT] Pushed checkpoint to origin/{branch}")
        else:
            print(f"[GIT] Push warning: {push_res.stderr.strip()}")


def create_tar_snapshot(ts_file: str) -> Path:
    """Create a rolling .tar.gz snapshot including .env, paper/live logs, and launchd plists."""
    BACKUP_ROOT.mkdir(parents=True, exist_ok=True)
    archive_path = BACKUP_ROOT / f"nautilus-alpaca_{ts_file}.tar.gz"

    include_rel = [
        ".env",
        ".gitignore",
        "pyproject.toml",
        "uv.lock",
        "notebooks",
        "src",
        "strategies",
        "runs",
        "models",
        "scripts",
        "data/paper",
        "data/live",
        "data/chart_drawings",
        "data/gemini_notebook_xref_index.md",
        "data/backups/pattern_scan_runs_snapshot.db",
        "data/pattern_scan_runs.jsonl",
        "data/research_trial_ledger.jsonl",
        "data/stage2_queue",
    ]

    def _filter(tarinfo: tarfile.TarInfo) -> tarfile.TarInfo | None:
        parts = Path(tarinfo.name).parts
        if any(p in {".venv", "__pycache__", ".ipynb_checkpoints", ".pytest_cache", ".ruff_cache"} for p in parts):
            return None
        return tarinfo

    src_db = PROJECT_ROOT / "data" / "pattern_scan_runs.db"
    snap_db = PROJECT_ROOT / "data" / "backups" / "pattern_scan_runs_snapshot.db"
    if src_db.exists():
        snap_db.parent.mkdir(parents=True, exist_ok=True)
        _src = sqlite3.connect(src_db)
        _dst = sqlite3.connect(snap_db)
        try:
            _src.backup(_dst)
        finally:
            _dst.close()
            _src.close()

    with tarfile.open(archive_path, "w:gz") as tar:
        for rel in include_rel:
            full_path = PROJECT_ROOT / rel
            if full_path.exists():
                tar.add(full_path, arcname=f"nautilus-alpaca/{rel}", filter=_filter)

        if LAUNCH_AGENTS_DIR.exists():
            for plist in sorted(LAUNCH_AGENTS_DIR.glob("com.alaghu.*.plist")):
                tar.add(plist, arcname=f"LaunchAgents/{plist.name}")

    size_mb = archive_path.stat().st_size / (1024 * 1024)
    print(f"[TAR] Created snapshot -> {archive_path} ({size_mb:.2f} MB)")

    gdrive_dir = os.environ.get("GDRIVE_SYNC_DIR")
    if gdrive_dir:
        g_dest_dir = Path(gdrive_dir).expanduser() / "workspace_backups"
        g_dest_dir.mkdir(parents=True, exist_ok=True)
        g_dest = g_dest_dir / archive_path.name
        shutil.copy2(archive_path, g_dest)
        old_g = sorted(g_dest_dir.glob("nautilus-alpaca_*.tar.gz"))[:-5]
        for f in old_g:
            f.unlink(missing_ok=True)
        print(f"[GDRIVE] Mirrored snapshot -> {g_dest}")

    existing = sorted(BACKUP_ROOT.glob("nautilus-alpaca_*.tar.gz"))
    for old_file in existing[:-MAX_SNAPSHOTS]:
        old_file.unlink(missing_ok=True)
        print(f"[PRUNE] Removed old snapshot {old_file.name}")

    return archive_path


def main() -> None:
    now = datetime.now(PT)
    ts_label = now.strftime("%Y-%m-%d %H:%M %Z")
    ts_file = now.strftime("%Y%m%d_%H%M%S")
    git_checkpoint(ts_label)
    create_tar_snapshot(ts_file)


if __name__ == "__main__":
    main()
