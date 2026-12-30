"""
Qullamaggie 5-Minute Opening Range Breakout (ORB) v3
----------------------------------------------------
Upgrades ORB v2 with a frozen LightGBM binary meta-labeling gate (pred_prob >= 0.42)
validated on 2024-2025 purged walk-forward CV and the sealed 2026 lockbox
(+0.5861R mean, 0.300 per-trade Sharpe, 16.07R Boot95 MDD, DSR = 1.0000).
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import lightgbm as lgb
import numpy as np

DEFAULT_MODEL_PATH = Path(__file__).resolve().parents[1] / "models" / "qullamaggie_orb_v3_meta_lgbm.txt"
DEFAULT_META_PATH = Path(__file__).resolve().parents[1] / "models" / "qullamaggie_orb_v3_meta_lgbm_meta.json"

EXPECTED_FEATURES: tuple[str, ...] = (
    "prev_adr_20",
    "prev_ret_3m",
    "box_to_adr",
    "stop_to_adr",
    "k_star",
    "rvol_open",
    "qqq_dist_sma20",
    "qqq_ret_10d",
)


@dataclass(frozen=True)
class QullamaggieOrbV3Config:
    max_budget_usd: float = 5000.0
    risk_pct_per_r: float = 0.005  # 0.50% of budget = $25 per 1R
    max_concurrent_positions: int = 5
    max_stock_price: float = 400.0
    max_box_adr_mult: float = 2.2
    max_stop_adr_mult: float = 0.75
    partial_take_profit_r: float = 3.0
    entry_cutoff_hour_et: int = 10
    entry_cutoff_minute_et: int = 30
    prob_threshold: float = 0.42
    model_path: Path = DEFAULT_MODEL_PATH
    meta_path: Path = DEFAULT_META_PATH

    @property
    def risk_usd_per_r(self) -> float:
        return self.max_budget_usd * self.risk_pct_per_r


@dataclass(frozen=True)
class MetaScoreResult:
    symbol: str
    pred_prob: float
    threshold: float
    accepted: bool
    features: dict[str, float]


class QullamaggieMetaScorer:
    """Loads frozen LightGBM booster and enforces strict 8-feature causal ordering."""

    def __init__(
        self,
        model_path: Path = DEFAULT_MODEL_PATH,
        meta_path: Path = DEFAULT_META_PATH,
        prob_threshold: float | None = None,
    ) -> None:
        self.model_path = Path(model_path)
        self.meta_path = Path(meta_path)

        if not self.model_path.exists():
            raise FileNotFoundError(
                f"Frozen LightGBM model not found at {self.model_path}."
            )

        self.meta: dict[str, Any] = {}
        if self.meta_path.exists():
            self.meta = json.loads(self.meta_path.read_text())

        self.feature_names: list[str] = self.meta.get("features", list(EXPECTED_FEATURES))
        if tuple(self.feature_names) != EXPECTED_FEATURES:
            raise ValueError(
                f"Feature contract mismatch. Expected {EXPECTED_FEATURES}, got {tuple(self.feature_names)}"
            )

        self.threshold: float = (
            float(prob_threshold)
            if prob_threshold is not None
            else float(self.meta.get("prob_threshold", 0.42))
        )
        self.booster = lgb.Booster(model_file=str(self.model_path))

    @staticmethod
    def build_causal_features(
        *,
        prev_adr_20: float,
        prev_ret_3m: float,
        prev_5d_box_pct: float,
        stop_pct: float,
        k_star: int,
        open_bar_volume: float,
        prev_open_vol_med20: float | None,
        qqq_dist_sma20: float,
        qqq_ret_10d: float,
    ) -> dict[str, float]:
        """Constructs the exact 8 causal features matching 03_qullamaggie_orb_v3_meta_lgbm_VALIDATED.ipynb."""
        if prev_adr_20 <= 0:
            raise ValueError(f"prev_adr_20 must be positive, got {prev_adr_20}")

        box_to_adr = float(prev_5d_box_pct) / float(prev_adr_20)
        stop_to_adr = float(stop_pct) / float(prev_adr_20)

        if (
            prev_open_vol_med20 is not None
            and np.isfinite(prev_open_vol_med20)
            and prev_open_vol_med20 > 0
            and open_bar_volume > 0
        ):
            rvol_open = float(np.clip(open_bar_volume / prev_open_vol_med20, 0.1, 20.0))
        else:
            rvol_open = 1.0

        return {
            "prev_adr_20": float(prev_adr_20),
            "prev_ret_3m": float(prev_ret_3m),
            "box_to_adr": float(box_to_adr),
            "stop_to_adr": float(stop_to_adr),
            "k_star": float(int(k_star)),
            "rvol_open": float(rvol_open),
            "qqq_dist_sma20": float(qqq_dist_sma20),
            "qqq_ret_10d": float(qqq_ret_10d),
        }

    def score(self, symbol: str, feature_map: dict[str, float]) -> MetaScoreResult:
        vec = np.array([[float(feature_map[col]) for col in self.feature_names]], dtype=np.float64)
        pred_prob = float(self.booster.predict(vec)[0])
        return MetaScoreResult(
            symbol=symbol,
            pred_prob=pred_prob,
            threshold=self.threshold,
            accepted=bool(pred_prob >= self.threshold),
            features={col: float(feature_map[col]) for col in self.feature_names},
        )
