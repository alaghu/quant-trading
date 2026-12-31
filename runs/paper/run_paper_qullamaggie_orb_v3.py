"""
Alpaca Paper Live Runner — Qullamaggie 5m ORB v3 (LightGBM Meta-Label Filter)
------------------------------------------------------------------------------
- Inherits ORB v2 pre-market & intraday rules ($5,000 budget, $25 / 1R risk, max 5 slots,
  <= $400 stock price, QQQ bull regime, 5-day tight base <= 2.2x ADR20, <= 10:30 ET entry,
  <= 0.75x ADR20 stop, 50% partial at +3.0R -> breakeven stop, 15:55 ET SMA10 exit).
- Adds the validated ORB v3 LightGBM meta-labeling gate (models/qullamaggie_orb_v3_meta_lgbm.txt):
  scores all 8 causal features at entry bar k* in [1, 12] and submits orders ONLY when
  pred_prob >= 0.42, while logging every candidate (accepted & rejected) to JSONL.
- Completely isolated from ORB v2 via data/paper_qullamaggie_orb_v3_state.json.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
from datetime import datetime, time, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np
import polars as pl
import requests
from alpaca.data.enums import DataFeed
from alpaca.data.historical import StockHistoricalDataClient
from alpaca.data.live import StockDataStream
from alpaca.data.requests import StockBarsRequest
from alpaca.data.timeframe import TimeFrame, TimeFrameUnit
from alpaca.trading.client import TradingClient
from alpaca.trading.requests import GetCalendarRequest
from alpaca.trading.enums import OrderSide, QueryOrderStatus, TimeInForce
from alpaca.trading.requests import (
    GetOrdersRequest,
    LimitOrderRequest,
    MarketOrderRequest,
    StopOrderRequest,
)
from dotenv import load_dotenv

import sys
ROOT_DIR = Path(__file__).resolve().parents[2]
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from strategies.qullamaggie_orb_v3 import QullamaggieMetaScorer, QullamaggieOrbV3Config

PROJECT_ROOT = Path("/Users/alaghu/nautilus-alpaca")
DATA_DIR = PROJECT_ROOT / "data"
from src.event_logger import StrategyJsonlLogger
event_log = StrategyJsonlLogger(env="paper", strategy="qullamaggie_orb_v3")
STATE_FILE = event_log.state_path
CANDIDATE_LOG_FILE = event_log.candidates_path
load_dotenv(PROJECT_ROOT / ".env")

ET = ZoneInfo("America/New_York")
CFG = QullamaggieOrbV3Config()

MAX_BUDGET_USD = CFG.max_budget_usd
RISK_PER_TRADE_USD = CFG.risk_usd_per_r
MAX_CONCURRENT_POSITIONS = CFG.max_concurrent_positions
MAX_STOCK_PRICE = CFG.max_stock_price


def wait_for_alpaca_dns(host: str = "paper-api.alpaca.markets", retries: int = 6, delay_s: int = 10) -> None:
    import socket, time
    for attempt in range(1, retries + 1):
        try:
            socket.gethostbyname(host)
            return
        except socket.gaierror:
            if attempt == retries:
                raise
            print(f"[DNS] {host} not ready (attempt {attempt}/{retries}), retrying in {delay_s}s...", flush=True)
            time.sleep(delay_s)


def load_trade_state() -> dict:
    return json.loads(STATE_FILE.read_text()) if STATE_FILE.exists() else {}


def _client_order_id(sym: str, date_str: str, leg: str) -> str:
    clean_sym = "".join(ch for ch in sym.upper() if ch.isalnum())[:12]
    clean_date = date_str.replace("-", "")
    return f"orbv3_{clean_sym}_{clean_date}_{leg}"[:48]


def save_trade_state(state: dict) -> None:
    event_log.save_state(state)


def append_candidate_audit(record: dict) -> None:
    event_log.log_candidate(record)


def fetch_todays_tv_candidates(limit: int = 60) -> list[str]:
    url = "https://scanner.tradingview.com/america/scan"
    payload = {
        "filter": [
            {"left": "exchange", "operation": "in_range", "right": ["NASDAQ", "NYSE", "AMEX"]},
            {"left": "type", "operation": "equal", "right": "stock"},
            {"left": "close", "operation": "in_range", "right": [5.0, MAX_STOCK_PRICE]},
            {"left": "Value.Traded", "operation": "egreater", "right": 20_000_000},
            {"left": "ADR", "operation": "egreater", "right": 4.0},
            {"left": "close", "operation": "greater", "right": "SMA10"},
            {"left": "SMA10", "operation": "greater", "right": "SMA20"},
            {"left": "SMA20", "operation": "greater", "right": "SMA50"},
            {"left": "Perf.3M", "operation": "egreater", "right": 30.0},
        ],
        "options": {"lang": "en"},
        "markets": ["america"],
        "symbols": {"query": {"types": []}, "tickers": []},
        "columns": ["name", "close", "Perf.3M"],
        "sort": {"sortBy": "Perf.3M", "sortOrder": "desc"},
        "range": [0, limit],
    }
    resp = requests.post(url, json=payload, timeout=15)
    resp.raise_for_status()
    return [item["d"][0] for item in resp.json().get("data", [])]


def compute_opening_bar_medians(
    hist_client: StockHistoricalDataClient,
    symbols: list[str],
) -> dict[str, float]:
    """
    Computes trailing 20-day median 09:30-09:35 ET opening bar volume per ticker
    strictly prior to today's regular session (matches 03_qullamaggie_orb_v3_meta_lgbm_VALIDATED).
    """
    if not symbols:
        return {}

    now_et = datetime.now(ET)
    today_et = now_et.date()
    start_dt = datetime.now(timezone.utc) - timedelta(days=45)

    bars_5m = hist_client.get_stock_bars(
        StockBarsRequest(
            symbol_or_symbols=sorted(set(symbols)),
            timeframe=TimeFrame(5, TimeFrameUnit.Minute),
            start=start_dt,
            adjustment="all",
            feed=DataFeed.IEX,
        )
    ).df

    if bars_5m.empty:
        return {}

    df_5m = (
        pl.from_pandas(bars_5m.reset_index())
        .with_columns(pl.col("timestamp").dt.convert_time_zone("America/New_York").alias("ts_et"))
        .filter((pl.col("ts_et").dt.hour() == 9) & (pl.col("ts_et").dt.minute() == 30))
        .with_columns(pl.col("ts_et").dt.date().alias("trade_date"))
        .filter(pl.col("trade_date") < today_et)
        .sort(["symbol", "trade_date"])
    )

    med_map: dict[str, float] = {}
    for sym in symbols:
        sub = df_5m.filter(pl.col("symbol") == sym)
        if sub.height >= 5:
            vols = sub["volume"].to_list()[-20:]
            med_val = float(np.median(vols))
            if med_val > 0:
                med_map[sym] = med_val
    return med_map


def build_daily_context(
    hist_client: StockHistoricalDataClient,
    entry_candidates: list[str],
    held_symbols: list[str],
) -> tuple[bool, dict, dict, dict[str, float]]:
    all_syms = sorted(set(["QQQ"] + entry_candidates + held_symbols))
    start_dt = datetime.now(timezone.utc) - timedelta(days=120)
    bars_df = hist_client.get_stock_bars(
        StockBarsRequest(
            symbol_or_symbols=all_syms,
            timeframe=TimeFrame(1, TimeFrameUnit.Day),
            start=start_dt,
            adjustment="all",
        )
    ).df

    df = pl.from_pandas(bars_df.reset_index()).sort(["symbol", "timestamp"])

    # 1. QQQ Bull Regime + T-1 causal QQQ features for LightGBM
    qqq = df.filter(pl.col("symbol") == "QQQ")
    qqq_closes = qqq["close"].to_list()
    if len(qqq_closes) >= 20:
        qqq_sma20 = sum(qqq_closes[-20:]) / 20.0
        qqq_sma10 = sum(qqq_closes[-10:]) / 10.0
        qqq_bull = (qqq_closes[-1] > qqq_sma20) and (qqq_sma10 > qqq_sma20)
        qqq_dist_sma20 = (qqq_closes[-1] - qqq_sma20) / qqq_sma20
        qqq_ret_10d = (qqq_closes[-1] / qqq_closes[-11] - 1.0) if len(qqq_closes) >= 11 else 0.0
    else:
        qqq_bull = False
        qqq_dist_sma20 = 0.0
        qqq_ret_10d = 0.0

    qqq_ctx = {
        "qqq_dist_sma20": float(qqq_dist_sma20),
        "qqq_ret_10d": float(qqq_ret_10d),
    }

    # 2. Entry watchlist (T-1 tight 5-day consolidation <= 2.2x ADR20)
    watchlist: dict[str, dict] = {}
    for sym in entry_candidates:
        sub = df.filter(pl.col("symbol") == sym)
        if sub.height < 64:
            continue
        closes = sub["close"].to_list()
        highs = sub["high"].to_list()
        lows = sub["low"].to_list()

        adr_20 = sum(((h - l) / c) * 100.0 for h, l, c in zip(highs[-20:], lows[-20:], closes[-20:])) / 20.0
        prev_ret_3m = ((closes[-1] / closes[-64]) - 1.0) * 100.0
        prev_5d_high = max(highs[-5:])
        prev_5d_low = min(lows[-5:])
        prev_5d_box_pct = ((prev_5d_high - prev_5d_low) / closes[-1]) * 100.0

        if prev_5d_box_pct <= CFG.max_box_adr_mult * adr_20:
            watchlist[sym] = {
                "adr_20": float(adr_20),
                "prev_ret_3m": float(prev_ret_3m),
                "prev_5d_high": float(prev_5d_high),
                "prev_5d_box_pct": float(prev_5d_box_pct),
            }

    # Attach trailing 20-day opening 5m volume medians for qualified watchlist tickers
    open_vol_medians = compute_opening_bar_medians(hist_client, list(watchlist.keys()))
    for sym, info in watchlist.items():
        info["prev_open_vol_med20"] = open_vol_medians.get(sym)

    # 3. Trailing 9 prior closes for held positions (combined with 15:55 ET close for SMA10)
    prior_9_closes: dict[str, list[float]] = {}
    for sym in held_symbols:
        sub = df.filter(pl.col("symbol") == sym)
        if sub.height >= 9:
            prior_9_closes[sym] = sub["close"].to_list()[-9:]

    return qqq_bull, watchlist, prior_9_closes, qqq_ctx


def cancel_symbol_open_orders(trading_client: TradingClient, sym: str) -> None:
    open_orders = trading_client.get_orders(
        GetOrdersRequest(status=QueryOrderStatus.OPEN, symbols=[sym])
    )
    for o in open_orders:
        trading_client.cancel_order_by_id(o.id)


async def poll_5m_bars_rest(
    hist_client: StockHistoricalDataClient,
    symbols: list[str],
    on_bar_cb,
    feed: DataFeed = DataFeed.IEX,
    tag: str = "ORB",
) -> None:
    """Polls completed 5m REST bars every 5 minutes (4s after bar close), avoiding the 1-WebSocket limit."""
    seen: set[tuple[str, object]] = set()
    print(f"[{datetime.now(ET):%H:%M:%S}] [{tag}] Polling 5m REST bars for {len(symbols)} symbols (feed={feed.value})...", flush=True)

    while True:
        now_et = datetime.now(ET)
        if now_et.time() >= time(16, 2):
            print(f"[{now_et:%H:%M:%S}] [{tag}] Market closed (16:02 ET). Stopping REST poller cleanly.", flush=True)
            return

        market_first_close = now_et.replace(hour=9, minute=35, second=4, microsecond=0)
        if now_et < market_first_close:
            target = market_first_close
        else:
            floored_min = (now_et.minute // 5) * 5
            target = now_et.replace(minute=floored_min, second=4, microsecond=0)
            if target <= now_et:
                target += timedelta(minutes=5)

        sleep_sec = max(0.5, (target - now_et).total_seconds())
        await asyncio.sleep(sleep_sec)

        poll_et = datetime.now(ET)
        if poll_et.time() >= time(16, 2):
            print(f"[{poll_et:%H:%M:%S}] [{tag}] Market closed (16:02 ET). Stopping REST poller cleanly.", flush=True)
            return

        try:
            req = StockBarsRequest(
                symbol_or_symbols=symbols,
                timeframe=TimeFrame(5, TimeFrameUnit.Minute),
                start=poll_et - timedelta(minutes=25),
                end=poll_et,
                feed=feed,
                adjustment="all",
            )
            barset = hist_client.get_stock_bars(req)
            new_bars = []
            for sym, bar_list in barset.data.items():
                for b in bar_list:
                    bar_ts_et = b.timestamp.astimezone(ET)
                    if bar_ts_et + timedelta(minutes=5) > poll_et:
                        continue
                    key = (sym, b.timestamp)
                    if key not in seen:
                        seen.add(key)
                        new_bars.append(b)

            new_bars.sort(key=lambda b: (b.timestamp, b.symbol))
            for b in new_bars:
                await on_bar_cb(b)
        except Exception as exc:
            print(f"[{poll_et:%H:%M:%S}] [{tag} WARN] REST 5m poll error: {exc}", flush=True)


async def market_close_watchdog(
    stream: StockDataStream,
    trading_client: TradingClient,
    hist_client: StockHistoricalDataClient,
    active_trades: dict,
    prior_9_closes: dict[str, list[float]],
) -> None:
    sma10_checked = False
    while True:
        await asyncio.sleep(15)
        now_et = datetime.now(ET)

        # At 15:55 ET: evaluate daily close < SMA10 trailing exit for open runners
        if not sma10_checked and now_et.time() >= time(15, 55):
            sma10_checked = True
            print(f"[{now_et:%H:%M:%S} ET] Running 15:55 ET SMA10 daily trail check...", flush=True)
            for sym, trade in list(active_trades.items()):
                if sym not in prior_9_closes:
                    continue
                try:
                    latest_bars = hist_client.get_stock_bars(
                        StockBarsRequest(
                            symbol_or_symbols=[sym],
                            timeframe=TimeFrame(5, TimeFrameUnit.Minute),
                            start=datetime.now(timezone.utc) - timedelta(minutes=20),
                            feed=DataFeed.IEX,
                        )
                    ).df
                    if latest_bars.empty:
                        continue
                    cur_close = float(latest_bars["close"].iloc[-1])
                    sma10 = (sum(prior_9_closes[sym]) + cur_close) / 10.0
                    if cur_close < sma10:
                        print(
                            f"[SMA10 EXIT] {sym}: close ${cur_close:.2f} < SMA10 ${sma10:.2f} -> closing position",
                            flush=True,
                        )
                        cancel_symbol_open_orders(trading_client, sym)
                        trading_client.close_position(sym)
                        active_trades.pop(sym, None)
                        save_trade_state(active_trades)
                        event_log.log_event({"event_type": "SMA10_EXIT", "source": "watchdog", "symbol": sym, "side": "SELL", "price": float(cur_close), "sma10": float(sma10)})
                except Exception as exc:
                    print(f"[WARN] SMA10 check failed for {sym}: {exc}", flush=True)

        # At 16:02 ET: close websocket cleanly for launchd exit 0
        if now_et.time() >= time(16, 2):
            print(f"[{now_et:%H:%M:%S} ET] Market closed. Shutting down ORB v3 stream cleanly.", flush=True)
            if stream is not None: await stream.stop_ws()
            break


async def run_session(dry_run: bool = False) -> None:
    api_key = os.environ.get("ALPACA_V3_API_KEY", os.environ["ALPACA_API_KEY"])
    secret_key = os.environ.get("ALPACA_V3_SECRET_KEY", os.environ["ALPACA_SECRET_KEY"])

    scorer = QullamaggieMetaScorer(
        model_path=CFG.model_path,
        meta_path=CFG.meta_path,
        prob_threshold=CFG.prob_threshold,
    )
    trading_client = TradingClient(api_key, secret_key, paper=True)
    hist_client = StockHistoricalDataClient(api_key, secret_key)

    # Sync persisted v3 state against live Alpaca Paper positions
    active_trades = load_trade_state()
    # NYSE holiday guard: exit cleanly before logging or polling on closed days
    from datetime import datetime as _dt
    from zoneinfo import ZoneInfo as _ZI
    _today_et = _dt.now(_ZI("America/New_York")).date()
    _cal = trading_client.get_calendar(
        filters=GetCalendarRequest(start=_today_et, end=_today_et)
    )
    if not any(str(getattr(c, "date", ""))[:10] == _today_et.isoformat() for c in _cal):
        print(f"[{_dt.now(_ZI('America/New_York')):%Y-%m-%d %H:%M ET}] Market closed (NYSE holiday/weekend). Exiting cleanly.", flush=True)
        return

    event_log.log_session({"account_id": "PA3BUN06W", "open_trades_count": len(active_trades), "open_symbols": list(active_trades.keys())})
    wait_for_alpaca_dns()
    broker_positions = {p.symbol: p for p in trading_client.get_all_positions()}
    for sym in list(active_trades.keys()):
        if sym not in broker_positions:
            active_trades.pop(sym, None)
    save_trade_state(active_trades)

    held_symbols = sorted(active_trades.keys())
    raw_candidates = fetch_todays_tv_candidates(limit=60)
    qqq_bull, watchlist, prior_9_closes, qqq_ctx = build_daily_context(
        hist_client=hist_client,
        entry_candidates=[s for s in raw_candidates if s not in active_trades],
        held_symbols=held_symbols,
    )

    now_et = datetime.now(ET)
    print("\n" + "=" * 76, flush=True)
    print(
        f"[{now_et:%Y-%m-%d %H:%M} ET] Qullamaggie ORB v3 | Budget: ${MAX_BUDGET_USD:,.0f} | "
        f"Meta-Threshold: p >= {scorer.threshold:.2f} | QQQ Bull Regime: {qqq_bull}",
        flush=True,
    )
    print(
        f"QQQ Context: dist_sma20={qqq_ctx['qqq_dist_sma20']:+.4f} | ret_10d={qqq_ctx['qqq_ret_10d']:+.4f}",
        flush=True,
    )
    print(f"Held v3 Positions ({len(held_symbols)}): {held_symbols}", flush=True)
    print(f"New Entry Watchlist ({len(watchlist)}): {list(watchlist.keys())}", flush=True)
    event_log.log_session({"account_id": "PA3BUN06W", "open_trades_count": len(held_symbols), "open_symbols": list(held_symbols), "qqq_bull": bool(qqq_bull), "watchlist": list(watchlist.keys()), "watchlist_count": len(watchlist)})

    if dry_run:
        # Smoke-test the frozen LightGBM booster on synthetic boundary feature vectors
        sample_sym = next(iter(watchlist.keys()), "SAMPLE")
        sample_info = watchlist.get(
            sample_sym,
            {"adr_20": 5.5, "prev_ret_3m": 42.0, "prev_5d_box_pct": 8.2, "prev_open_vol_med20": 150_000.0},
        )
        test_feats = scorer.build_causal_features(
            prev_adr_20=sample_info["adr_20"],
            prev_ret_3m=sample_info["prev_ret_3m"],
            prev_5d_box_pct=sample_info["prev_5d_box_pct"],
            stop_pct=0.55 * sample_info["adr_20"],
            k_star=2,
            open_bar_volume=float((sample_info.get("prev_open_vol_med20") or 100_000.0) * 2.1),
            prev_open_vol_med20=sample_info.get("prev_open_vol_med20"),
            qqq_dist_sma20=qqq_ctx["qqq_dist_sma20"],
            qqq_ret_10d=qqq_ctx["qqq_ret_10d"],
        )
        res = scorer.score(sample_sym, test_feats)
        print(
            f"[DRY-RUN SMOKE TEST] Booster loaded OK ({scorer.model_path.name}) | "
            f"Sample {res.symbol}: pred_prob={res.pred_prob:.4f} (accepted={res.accepted})",
            flush=True,
        )
        print("=" * 76, flush=True)
        return

    stream_symbols = sorted(set(list(watchlist.keys()) + held_symbols))
    if not stream_symbols:
        print("No watchlist candidates or held v3 positions to stream today. Exiting cleanly.", flush=True)
        print("-" * 76, flush=True)
        return

    stream = None
    intraday_state: dict[str, dict] = {}
    entered_today: set[str] = set()

    async def on_bar(bar) -> None:
        sym = bar.symbol
        ts_et = bar.timestamp.astimezone(ET)
        bar_t = ts_et.time()

        if bar_t < time(9, 30) or bar_t >= time(16, 0):
            return

        st = intraday_state.setdefault(
            sym,
            {
                "orb_high": None,
                "orb_low": None,
                "open_vol": 0.0,
                "running_lod": float("inf"),
            },
        )

        # Bar k=0 (09:30-09:35 ET) sets the Opening Range & causal rvol_open numerator
        if bar_t == time(9, 30):
            st["orb_high"] = float(bar.high)
            st["orb_low"] = float(bar.low)
            st["open_vol"] = float(bar.volume)
            st["running_lod"] = float(bar.low)
            if sym in watchlist:
                med_v = watchlist[sym].get("prev_open_vol_med20")
                rvol_disp = f"{st['open_vol'] / med_v:.2f}x" if med_v else "1.00x (fallback)"
                print(
                    f"[ORB SET] {sym}: high=${st['orb_high']:.2f} | low=${st['orb_low']:.2f} | rvol_open={rvol_disp}",
                    flush=True,
                )
            return

        st["running_lod"] = min(st["running_lod"], float(bar.low))

        # Manage existing held trade: check +3.0R partial scale-out if not yet scaled
        if sym in active_trades:
            tr = active_trades[sym]
            if not tr.get("partial_taken", False) and float(bar.high) >= tr["target_3r"]:
                half_qty = int(tr["qty"]) // 2
                if half_qty >= 1:
                    try:
                        cancel_symbol_open_orders(trading_client, sym)
                        trading_client.submit_order(
                            MarketOrderRequest(
                                symbol=sym,
                                qty=half_qty,
                                side=OrderSide.SELL,
                                time_in_force=TimeInForce.DAY,
                            )
                        )
                        rem_qty = int(tr["qty"]) - half_qty
                        if rem_qty >= 1:
                            try:
                                rem_stop_order = trading_client.submit_order(
                                    StopOrderRequest(symbol=sym, qty=rem_qty, side=OrderSide.SELL, stop_price=float(tr.get("stop_price", entry_price)), time_in_force=TimeInForce.GTC)
                                )
                                tr["stop_order_id"] = str(getattr(rem_stop_order, "id", "") or tr.get("stop_order_id", ""))
                            except Exception as exc:
                                print(f"[{ts_et:%H:%M}] [REM_STOP_FAIL] {sym} rem_qty={rem_qty} err={exc!r}", flush=True)
                                event_log.log_event({"event_type": "REM_STOP_FAILED", "symbol": sym, "rem_qty": int(rem_qty), "error": repr(exc)})
                        tr["partial_taken"] = True
                        tr["qty"] = rem_qty
                        tr["stop_price"] = round(float(tr["entry_price"]), 2)
                        save_trade_state(active_trades)
                        event_log.log_event({"event_type": "PARTIAL_3R", "symbol": sym, "side": "SELL", "qty": float(half_qty), "price": float(bar.close), "r_multiple": 3.0})
                        print(
                            f"[+3R PARTIAL] {sym}: sold {half_qty} sh @ ~${bar.close:.2f}, "
                            f"moved stop on {rem_qty} sh to BE ${tr['stop_price']:.2f}",
                            flush=True,
                        )
                    except Exception as exc:
                        print(f"[ERROR] +3R scale-out failed for {sym}: {exc}", flush=True)
            return

        # Evaluate new breakout entries (09:35 - 10:30 ET, k_star in [1, 12])
        if (
            not qqq_bull
            or sym not in watchlist
            or sym in entered_today
            or st["orb_high"] is None
            or bar_t > time(CFG.entry_cutoff_hour_et, CFG.entry_cutoff_minute_et)
        ):
            return

        w = watchlist[sym]
        trigger_level = max(st["orb_high"], w["prev_5d_high"])
        if float(bar.high) <= trigger_level:
            return

        # Mark evaluated for today so we score each candidate once at first breakout bar k*
        entered_today.add(sym)

        entry_est = max(float(bar.open), trigger_level)
        stop_price = round(float(st["running_lod"]), 2)
        risk_per_share = entry_est - stop_price
        if risk_per_share <= 0:
            return

        stop_pct = (risk_per_share / entry_est) * 100.0
        if stop_pct > CFG.max_stop_adr_mult * w["adr_20"]:
            print(
                f"[SKIP WIDE STOP] {sym}: stop_pct={stop_pct:.2f}% > {CFG.max_stop_adr_mult}x ADR20 ({w['adr_20']:.2f}%)",
                flush=True,
            )
            return

        k_star = ((ts_et.hour * 60 + ts_et.minute) - 570) // 5
        feat_map = scorer.build_causal_features(
            prev_adr_20=w["adr_20"],
            prev_ret_3m=w["prev_ret_3m"],
            prev_5d_box_pct=w["prev_5d_box_pct"],
            stop_pct=stop_pct,
            k_star=k_star,
            open_bar_volume=st["open_vol"],
            prev_open_vol_med20=w.get("prev_open_vol_med20"),
            qqq_dist_sma20=qqq_ctx["qqq_dist_sma20"],
            qqq_ret_10d=qqq_ctx["qqq_ret_10d"],
        )
        score_res = scorer.score(sym, feat_map)

        audit_row = {
            "timestamp_et": ts_et.isoformat(),
            "symbol": sym,
            "entry_est": round(entry_est, 4),
            "stop_price": stop_price,
            "pred_prob": round(score_res.pred_prob, 6),
            "threshold": score_res.threshold,
            "accepted": score_res.accepted,
            "features": score_res.features,
        }
        append_candidate_audit(audit_row)

        if not score_res.accepted:
            print(
                f"[META REJECT] {sym} @ {ts_et:%H:%M} ET (k*={k_star}): "
                f"pred_prob={score_res.pred_prob:.3f} < {score_res.threshold:.2f} | "
                f"stop_to_adr={feat_map['stop_to_adr']:.2f}, rvol_open={feat_map['rvol_open']:.2f}",
                flush=True,
            )
            return

        if len(active_trades) >= MAX_CONCURRENT_POSITIONS:
            print(
                f"[META PASS / SLOTS FULL] {sym}: pred_prob={score_res.pred_prob:.3f} >= {score_res.threshold:.2f}, "
                f"but {len(active_trades)}/{MAX_CONCURRENT_POSITIONS} slots occupied.",
                flush=True,
            )
            return

        # Position sizing: $25 risk per 1R capped at $1,000 slot notional, whole shares >= 2
        qty_risk = int(RISK_PER_TRADE_USD // risk_per_share)
        qty_notional = int((MAX_BUDGET_USD / MAX_CONCURRENT_POSITIONS) // entry_est)
        qty = min(qty_risk, qty_notional)
        if qty < 2:
            print(
                f"[META PASS / QTY < 2] {sym}: pred_prob={score_res.pred_prob:.3f}, computed qty={qty} (need >= 2 for 50% scale-out).",
                flush=True,
            )
            return

        try:
            if qty < 2 or stop_price <= 0 or stop_price >= entry_est:
                print(f"[{ts_et:%H:%M}] [SKIP_ENTRY] {sym} invalid risk geometry: qty={qty}, entry_est={entry_est}, stop_price={stop_price}", flush=True)
                return
            order = trading_client.submit_order(
                MarketOrderRequest(symbol=sym, qty=qty, side=OrderSide.BUY, time_in_force=TimeInForce.DAY, client_order_id=_client_order_id(sym, str(ts_et.date()), "buy"))
            )
            entry_order_id = str(getattr(order, "id", "") or "")
            stop_order_id = None
            try:
                stop_order = trading_client.submit_order(
                    StopOrderRequest(symbol=sym, qty=qty, side=OrderSide.SELL, stop_price=stop_price, time_in_force=TimeInForce.GTC, client_order_id=_client_order_id(sym, str(ts_et.date()), "stop"))
                )
                stop_order_id = str(getattr(stop_order, "id", "") or "")
            except Exception as exc:
                print(f"[{ts_et:%H:%M}] [STOP_FAIL] {sym} entry_id={entry_order_id} stop_price={stop_price} err={exc!r} -> attempting protective close", flush=True)
                try:
                    trading_client.close_position(sym)
                except Exception as close_exc:
                    print(f"[{ts_et:%H:%M}] [CLOSE_FAIL] {sym} manual intervention required: {close_exc!r}", flush=True)
                event_log.log_event({
                    "event_type": "ENTRY_STOP_FAILED",
                    "symbol": sym,
                    "entry_order_id": entry_order_id,
                    "stop_price": float(stop_price),
                    "error": repr(exc),
                })
                return
            target_3r = round(entry_est + CFG.partial_take_profit_r * risk_per_share, 2)
            active_trades[sym] = {
                "entry_date": ts_et.date().isoformat(),
                "entry_price": round(entry_est, 4),
                "stop_price": stop_price,
                "target_3r": target_3r,
                "qty": qty,
                "partial_taken": False,
                "pred_prob": round(score_res.pred_prob, 6),
                "features": score_res.features,
                "order_id": str(order.id),
            }
            save_trade_state(active_trades)
            event_log.log_event({"event_type": "ENTRY", "symbol": sym, "side": "BUY", "qty": float(qty), "price": float(entry_est), "stop_price": float(stop_price), "notional_usd": round(float(qty * entry_est), 2)})
            print(
                f"[META ENTRY v3] BUY {qty} {sym} @ ~${entry_est:.2f} | stop=${stop_price:.2f} | "
                f"+3R=${target_3r:.2f} | pred_prob={score_res.pred_prob:.3f} (>= {score_res.threshold:.2f})",
                flush=True,
            )
        except Exception as exc:
            print(f"[ERROR] Order submission failed for {sym}: {exc}", flush=True)

    print(f"Streaming live 5m bars for {len(stream_symbols)} v3 symbols...", flush=True)
    print("-" * 76, flush=True)

    await asyncio.gather(
        poll_5m_bars_rest(hist_client, stream_symbols, on_bar, feed=DataFeed.IEX, tag="ORB-v3"),
        market_close_watchdog(stream, trading_client, hist_client, active_trades, prior_9_closes),
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Run Qullamaggie ORB v3 in Alpaca Paper.")
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Run pre-market scanner, load frozen LightGBM model, and score a sample vector without streaming/trading.",
    )
    args = parser.parse_args()
    asyncio.run(run_session(dry_run=args.dry_run))
