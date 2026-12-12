import json
from datetime import datetime
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

ET = ZoneInfo("America/New_York")
ROOT_DIR = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT_DIR / "data"


class StrategyJsonlLogger:
    """Namespaced, append-only JSONL logger isolated by (env, strategy)."""

    def __init__(self, env: str, strategy: str, base_dir: Path = DATA_DIR) -> None:
        env_clean = env.strip().lower()
        if env_clean not in {"paper", "live"}:
            raise ValueError(f"env must be 'paper' or 'live', got {env!r}")

        self.env = env_clean
        self.strategy = strategy.strip().lower()
        self.dir = base_dir / self.env / self.strategy
        self.dir.mkdir(parents=True, exist_ok=True)

        self.state_path = self.dir / "state.json"
        self.sessions_path = self.dir / "sessions.jsonl"
        self.events_path = self.dir / "events.jsonl"
        self.candidates_path = self.dir / "candidates.jsonl"

    def _append(self, path: Path, stream: str, payload: dict[str, Any]) -> None:
        now_et = datetime.now(ET)
        record = {
            "ts_et": now_et.isoformat(),
            "session_date": now_et.strftime("%Y-%m-%d"),
            "env": self.env,
            "strategy": self.strategy,
            "stream": stream,
            **payload,
        }
        with path.open("a", encoding="utf-8") as f:
            f.write(json.dumps(record, default=str) + "\n")

    def log_session(self, payload: dict[str, Any]) -> None:
        self._append(self.sessions_path, "session", payload)

    def log_event(self, payload: dict[str, Any]) -> None:
        self._append(self.events_path, "event", payload)

    def log_candidate(self, payload: dict[str, Any]) -> None:
        self._append(self.candidates_path, "candidate", payload)

    def save_state(self, state: dict[str, Any]) -> None:
        tmp = self.state_path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(state, indent=2, default=str), encoding="utf-8")
        tmp.replace(self.state_path)

    def load_state(self) -> dict[str, Any]:
        if not self.state_path.exists():
            return {}
        return json.loads(self.state_path.read_text(encoding="utf-8"))
