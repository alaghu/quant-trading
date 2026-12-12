import numpy as np
from statsmodels.regression.linear_model import OLS
from statsmodels.tools.tools import add_constant
from statsmodels.tsa.stattools import coint


def fit_engle_granger_pair(log_y: np.ndarray, log_x: np.ndarray) -> dict:
    """
    Estimate Engle-Granger hedge ratio (log_y = alpha + beta * log_x + spread)
    and test residual spread stationarity.
    """
    X = add_constant(log_x)
    model = OLS(log_y, X).fit()
    alpha, beta = float(model.params[0]), float(model.params[1])
    spread = log_y - (alpha + beta * log_x)
    coint_t, p_value, crit_vals = coint(log_y, log_x)
    return {
        "alpha": alpha,
        "beta": beta,
        "spread": spread,
        "coint_t": float(coint_t),
        "p_value": float(p_value),
        "crit_5pct": float(crit_vals[1]),
    }


def compute_ou_halflife(spread: np.ndarray) -> float:
    """
    Estimate Ornstein-Uhlenbeck mean-reversion half-life (in bars) via OLS:
    delta_s_t = a + b * s_{t-1}  =>  half_life = -ln(2) / b
    """
    delta_s = np.diff(spread)
    lagged_s = spread[:-1]
    X = np.column_stack([np.ones_like(lagged_s), lagged_s])
    beta = float(np.linalg.lstsq(X, delta_s, rcond=None)[0][1])
    return float(-np.log(2.0) / beta) if beta < 0 else np.inf


def fractional_kelly(mean_ret: float, var_ret: float, fraction: float = 0.25) -> float:
    """Compute fractional Kelly leverage."""
    return float(fraction * (mean_ret / var_ret)) if var_ret > 0 else 0.0
