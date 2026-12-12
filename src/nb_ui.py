from __future__ import annotations

import json
from pathlib import Path
from typing import Iterable, Optional

import itables
import pandas as pd
import plotly.graph_objects as go
import polars as pl
from IPython.display import HTML, display
from itables import show
from lightweight_charts import JupyterChart

GEMINI_NOTEBOOK_URL = "https://notebook.google.com/notebook/91932fde-8762-4f97-981b-d5c2012306f9"

# Configure interactive DataTables globally
itables.options.maxBytes = 0
itables.options.lengthMenu = [10, 25, 50, 100]
itables.options.classes = ["display", "compact", "hover"]

# Plain-English dictionary mapping snake_case schema fields to readable headers
PLAIN_ENGLISH_COLUMNS: dict[str, str] = {
    # Identifiers & Timestamps
    "symbol": "Ticker",
    "strategy": "Strategy",
    "trade_date": "Trade Date",
    "date": "Date",
    "ts_et": "Time (ET)",
    "entry_ts": "Entry Time (ET)",
    "exit_date": "Exit Date",
    "final_exit_date": "Final Exit Date",
    "submitted_at": "Submitted (ET)",
    "Submitted_ET": "Submitted (ET)",
    # Prices & Position Sizing
    "prev_close": "Prior Close ($)",
    "open": "Open ($)",
    "high": "High ($)",
    "low": "Low ($)",
    "close": "Close ($)",
    "entry_price": "Entry Price ($)",
    "Avg_Entry": "Avg Entry ($)",
    "Current_Px": "Current Price ($)",
    "Filled_Px": "Filled Price ($)",
    "stop_price": "Initial Stop ($)",
    "exit_px": "Exit Price ($)",
    "final_px": "Final Exit Price ($)",
    "qty": "Shares",
    "Qty": "Shares",
    "Market_Val": "Market Value ($)",
    # Risk, Volatility & Setup Metrics
    "stop_pct": "Stop Distance (%)",
    "stop_to_adr": "Stop / 20d Range",
    "prev_adr_20": "20d Avg Daily Range (%)",
    "adr20_pct": "20d Avg Daily Range (%)",
    "prev_ret_3m": "3-Month Return (%)",
    "prev_5d_high": "Prior 5d High ($)",
    "prev_5d_box_pct": "5d Box Width (%)",
    "box_to_adr": "Box Width / 20d Range",
    "overnight_gap_pct": "Overnight Gap (%)",
    "gap_pct": "Overnight Gap (%)",
    "intraday_ret_pct": "Open-to-Close (%)",
    "rvol_open": "Opening 5m Rel. Volume",
    "k_star": "Breakout Bar # (5m)",
    # Market Regime & Model Scores
    "qqq_bull": "QQQ Uptrend Active",
    "qqq_dist_sma20": "QQQ vs. 20-SMA (%)",
    "qqq_ret_10d": "QQQ 10-Day Return (%)",
    "pred_prob": "Win Probability (LGBM)",
    "accepted": "Passed Filter",
    # Outcomes & Statistics
    "scaled_3r_prev": "Hit +3R Partial",
    "stopped_day1": "Stopped on Day 1",
    "exit_reason": "Exit Trigger",
    "final_reason": "Exit Trigger",
    "final_exit_reason": "Exit Trigger",
    "runner_r": "Unscaled Return (R)",
    "blended_r": "Net Strategy Return (R)",
    "r_multiple": "Return (R)",
    "Unrealized_PnL": "Unrealized P&L ($)",
    "Unrealized_Pct": "Unrealized P&L (%)",
    "pnl_usd": "Realized P&L ($)",
    "p_raw": "Raw p-Value",
    "p_bh_adj": "FDR Adjusted p-Value",
    "sharpe": "Sharpe Ratio",
    "mdd_r": "Max Drawdown (R)",
}


def render_xref_banner(
    chat_title: str,
    notebook_rel_path: str,
    status: str = "ACTIVE",
    source_title: str = "",
    summary: str = "",
) -> None:
    """Render a compact cross-reference header linking this .ipynb to its Gemini chat thread."""
    badge_colors = {
        "LIVE": ("#00e676", "#0d2818"),
        "VALIDATED": ("#40c4ff", "#0d2230"),
        "ACTIVE": ("#ffd740", "#2b230d"),
        "DONE": ("#b388ff", "#1f1633"),
        "REJECTED": ("#ff5252", "#2d1215"),
    }
    fg, bg = badge_colors.get(status.upper(), ("#e6edf3", "#21262d"))
    src_line = f"<div><b>Gemini Source:</b> <code>{source_title}</code></div>" if source_title else ""
    sum_line = f"<div style='margin-top:6px;color:#c9d1d9;'>{summary}</div>" if summary else ""

    display(HTML(f"""
    <div style="font-family:Inter,-apple-system,sans-serif;background:#161b22;border:1px solid #30363d;
                border-left:4px solid {fg};border-radius:8px;padding:12px 16px;margin:8px 0 14px 0;color:#e6edf3;">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
        <span style="font-size:14px;font-weight:600;">
          Gemini Chat: <code style="color:#79c0ff;">{chat_title}</code>
        </span>
        <span style="background:{bg};color:{fg};border:1px solid {fg};border-radius:12px;
                     padding:2px 10px;font-size:11px;font-weight:700;">{status.upper()}</span>
      </div>
      <div style="font-size:12px;color:#8b949e;line-height:1.6;">
        <div><b>Notebook File:</b> <code>{notebook_rel_path}</code></div>
        {src_line}
        <div><b>Workspace:</b> <a href="{GEMINI_NOTEBOOK_URL}" target="_blank" style="color:#58a6ff;">Quant Trading (Gemini Notebook)</a></div>
      </div>
      {sum_line}
    </div>
    """))


def to_plain_english(
    df: pl.DataFrame | pd.DataFrame,
    custom_map: Optional[dict[str, str]] = None,
    round_decimals: int = 2,
) -> pd.DataFrame:
    """Convert Polars/Pandas DataFrame columns into clean Plain-English titles."""
    mapping = {**PLAIN_ENGLISH_COLUMNS, **(custom_map or {})}

    if isinstance(df, pl.DataFrame):
        pdf = df.to_pandas()
    else:
        pdf = df.copy()

    for col in pdf.select_dtypes(include=["float", "float32", "float64"]).columns:
        decimals = 4 if "p_" in col or "prob" in col else round_decimals
        pdf[col] = pdf[col].round(decimals)

    renamed = {}
    for col in pdf.columns:
        if col in mapping:
            renamed[col] = mapping[col]
        else:
            renamed[col] = col.replace("_", " ").title()

    return pdf.rename(columns=renamed)


def show_table(
    df: pl.DataFrame | pd.DataFrame,
    title: Optional[str] = None,
    sort_by: Optional[str] = None,
    descending: bool = True,
    custom_map: Optional[dict[str, str]] = None,
    page_length: int = 15,
) -> None:
    """Render an interactive sortable/searchable table with Plain-English headers."""
    if title:
        display(HTML(f"<h4 style='font-family:Inter,-apple-system,sans-serif;margin:14px 0 6px 0;'>{title}</h4>"))

    pdf = to_plain_english(df, custom_map=custom_map)
    if pdf.empty:
        display(HTML("<p style='color:#8b949e;font-family:Inter,sans-serif;'>No rows to display.</p>"))
        return

    order = []
    if sort_by:
        target_col = (custom_map or {}).get(sort_by, PLAIN_ENGLISH_COLUMNS.get(sort_by, sort_by))
        if target_col in pdf.columns:
            col_idx = list(pdf.columns).index(target_col)
            order = [[col_idx, "desc" if descending else "asc"]]

    show(pdf, order=order, pageLength=page_length)


def style_plotly(
    fig: go.Figure,
    title: str,
    subtitle: str = "",
    xaxis_title: str = "",
    yaxis_title: str = "",
    height: int = 440,
    dark: bool = True,
) -> go.Figure:
    """Apply clean typography, dark/light styling, and interactive mouse-drawing tools."""
    full_title = (
        f"<b>{title}</b><br><span style='font-size:12px;color:#8b949e;'>{subtitle}</span>"
        if subtitle
        else f"<b>{title}</b>"
    )
    bg = "#0d1117" if dark else "#ffffff"
    panel = "#161b22" if dark else "#f8fafc"
    fg = "#e6edf3" if dark else "#0f172a"
    grid = "#21262d" if dark else "#e2e8f0"

    fig.update_layout(
        title=dict(text=full_title, x=0.01, font=dict(size=17, family="Inter, -apple-system, sans-serif", color=fg)),
        font=dict(family="Inter, -apple-system, BlinkMacSystemFont, sans-serif", size=13, color=fg),
        paper_bgcolor=bg,
        plot_bgcolor=panel,
        height=height,
        margin=dict(l=55, r=30, t=72 if subtitle else 55, b=50),
        hovermode="x unified",
        legend=dict(bgcolor="rgba(0,0,0,0)", font=dict(size=12)),
        dragmode="zoom",
        newshape=dict(line=dict(color="#ffd600", width=2)),
    )
    fig.update_xaxes(title_text=xaxis_title, gridcolor=grid, zerolinecolor=grid, tickfont=dict(size=12))
    fig.update_yaxes(title_text=yaxis_title, gridcolor=grid, zerolinecolor=grid, tickfont=dict(size=12))
    return fig


def show_plotly(fig: go.Figure) -> None:
    """Display a Plotly figure with interactive annotation buttons in the modebar."""
    config = {
        "displaylogo": False,
        "editable": True,
        "modeBarButtonsToAdd": [
            "drawline",
            "drawopenpath",
            "drawrect",
            "eraseshape",
        ],
    }
    fig.show(config=config)


def make_annotatable_plotly(
    fig: go.Figure,
    annotations_file: Optional[Path] = None,
) -> go.FigureWidget:
    """Wrap a Plotly figure in a FigureWidget that auto-saves mouse-drawn shapes to JSON."""
    fw = go.FigureWidget(fig)

    if annotations_file and annotations_file.exists():
        saved = json.loads(annotations_file.read_text(encoding="utf-8"))
        if saved.get("shapes"):
            fw.update_layout(shapes=saved["shapes"])
        if saved.get("annotations"):
            fw.update_layout(annotations=saved["annotations"])

    def _on_relayout(layout, changes):
        if annotations_file and any(k.startswith(("shapes", "annotations")) for k in changes):
            annotations_file.parent.mkdir(parents=True, exist_ok=True)
            payload = {
                "shapes": [s.to_plotly_json() for s in (fw.layout.shapes or [])],
                "annotations": [a.to_plotly_json() for a in (fw.layout.annotations or [])],
            }
            annotations_file.write_text(json.dumps(payload, indent=2), encoding="utf-8")

    fw.layout.on_change(_on_relayout, "shapes", "annotations")
    return fw


def make_tv_chart(
    df_ohlcv: pd.DataFrame,
    sma_cols: Optional[Iterable[tuple[str, str]]] = None,
    drawings_file: Optional[Path] = None,
    width: int = 980,
    height: int = 520,
) -> JupyterChart:
    """Create an interactive TradingView JupyterChart with crisp fonts and mouse drawing tools."""
    chart = JupyterChart(width=width, height=height, toolbox=True)
    chart.layout(
        background_color="#0d1117",
        text_color="#e6edf3",
        font_size=13,
        font_family="Inter, -apple-system, BlinkMacSystemFont, sans-serif",
    )
    chart.grid(vert_enabled=True, horz_enabled=True, color="#21262d")
    chart.legend(visible=True, font_size=13, color="#e6edf3")

    chart.set(df_ohlcv[["time", "open", "high", "low", "close", "volume"]])

    for col_name, hex_color in sma_cols or []:
        if col_name in df_ohlcv.columns:
            line = chart.create_line(name=col_name, color=hex_color, width=2)
            line.set(df_ohlcv[["time", col_name]].dropna())

    if drawings_file and drawings_file.exists():
        chart.toolbox.import_drawings(str(drawings_file))

    return chart
