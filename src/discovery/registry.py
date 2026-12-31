from __future__ import annotations

from dataclasses import dataclass
from typing import Callable

import polars as pl

from src.discovery.contracts import CheckResult, DiscoveryRequest
from src.discovery.methods.screen_010 import run_screen_010
from src.discovery.methods.structure_010 import run_structure_010
from src.discovery.methods.structure_012 import run_structure_012
from src.discovery.methods.structure_020 import run_structure_020
from src.discovery.methods.strategy_020 import run_lead_lag_coint

RunnerFn = Callable[[pl.DataFrame, DiscoveryRequest], CheckResult]


@dataclass(frozen=True)
class MethodSpec:
    mode: str
    pattern_code: str
    stage_code: str
    gate_tier: str  # "STRUCTURE" | "SCREEN" | "STRATEGY"
    runner: RunnerFn | None
    implemented: bool = True
    description: str = ""


REGISTRY: dict[str, MethodSpec] = {
    "next_day_abs_ret": MethodSpec(
        mode="next_day_abs_ret",
        pattern_code="02_01",
        stage_code="screen_010",
        gate_tier="SCREEN",
        runner=run_screen_010,
        implemented=True,
        description="Next-day absolute return (log1p) attribution",
    ),
    "next_day_ret": MethodSpec(
        mode="next_day_ret",
        pattern_code="02_01",
        stage_code="screen_010",
        gate_tier="SCREEN",
        runner=run_screen_010,
        implemented=True,
        description="Next-day signed return attribution",
    ),
    "same_day_hedge": MethodSpec(
        mode="same_day_hedge",
        pattern_code="02_01",
        stage_code="screen_010",
        gate_tier="SCREEN",
        runner=run_screen_010,
        implemented=True,
        description="Same-day contemporaneous hedge control (non-causal)",
    ),
    "staircase": MethodSpec(
        mode="staircase",
        pattern_code="03_01",
        stage_code="strategy_010",
        gate_tier="STRATEGY",
        runner=None,
        implemented=True,
        description="5-bucket quantile staircase (m=4 BH-FDR + 10d block bootstrap)",
    ),
    "overnight_vs_intraday": MethodSpec(
        mode="overnight_vs_intraday",
        pattern_code="01_02",
        stage_code="structure_012",
        gate_tier="STRUCTURE",
        runner=run_structure_012,
        implemented=True,
        description="Overnight vs. Intraday split SVD (N=44, m=0)",
    ),
    "hmm_entropy_regime": MethodSpec(
        mode="hmm_entropy_regime",
        pattern_code="06_01",
        stage_code="structure_020",
        gate_tier="STRUCTURE",
        runner=run_structure_020,
        implemented=True,
        description="Causal forward-filtered 2-state HMM + ordinal permutation entropy",
    ),
    "lead_lag_coint": MethodSpec(
        mode="lead_lag_coint",
        pattern_code="04_01",
        stage_code="strategy_020",
        gate_tier="STRATEGY",
        runner=run_lead_lag_coint,
        implemented=True,
        description="Cross-asset lead-lag & Engle-Granger/OU cointegration (fee_bps=8, <2026-01-01 IS)",
    ),
}

STRUCTURE_RUNNER: RunnerFn = run_structure_010


def list_modes_manifest() -> list[dict[str, object]]:
    return [
        {
            "mode": s.mode,
            "pattern_code": s.pattern_code,
            "stage_code": s.stage_code,
            "gate_tier": s.gate_tier,
            "implemented": s.implemented,
            "description": s.description,
        }
        for s in REGISTRY.values()
    ]
