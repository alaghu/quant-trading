import numpy as np
from statsmodels.stats.multitest import multipletests


def benjamini_hochberg(p_values: list[float], alpha: float = 0.05) -> tuple[np.ndarray, np.ndarray]:
    """Apply Benjamini-Hochberg FDR multiple-testing correction."""
    reject, p_adj, _, _ = multipletests(p_values, alpha=alpha, method="fdr_bh")
    return reject, p_adj
