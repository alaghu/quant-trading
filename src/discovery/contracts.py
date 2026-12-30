from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date
from typing import Any


@dataclass(frozen=True)
class DiscoveryRequest:
    target: str = "QQQ"
    mode: str = "next_day_abs_ret"
    k_neighbors: int = 15
    n_perm: int = 100
    block_len: int = 10
    use_log1p: bool = True
    target_ret_mode: str = "signed_ret"
    next_01: str | None = None
    next_02: str | None = None
    next_03: str | None = None
    source: str = "manual"
    is_start: date = date(2024, 1, 2)
    lockbox_date: date = date(2026, 1, 1)


@dataclass
class CheckResult:
    pattern_code: str
    pattern_name: str
    gate_tier: str  # "STRUCTURE" | "SCREEN" | "STRATEGY"
    m: int
    decision: str
    next_spec: str = ""
    bh_method: str | None = None
    bh_pass_count: int | None = None
    n_rows: int | None = None
    n_cols: int | None = None
    metrics: dict[str, Any] = field(default_factory=dict)
    features_df: Any | None = None
