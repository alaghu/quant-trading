import asyncio
import json
import os
from datetime import datetime, time, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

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
from alpaca.trading.requests import GetOrdersRequest, MarketOrderRequest, StopOrderRequest
from dotenv import load_dotenv

PROJECT_ROOT = Path.home() / "nautilus-alpaca"
DATA_DIR = PROJECT_ROOT / "data"
from src.event_logger import StrategyJsonlLogger
event_log = StrategyJsonlLogger(env="paper", strategy="qullamaggie_orb_v2")
STATE_FILE = event_log.state_path
load_dotenv(PROJECT_ROOT / ".env")

ET = ZoneInfo("America/New_York")

# $5,000 Dedicated Sub-Account Parameters
MAX_BUDGET_USD = 5000.0
RISK_PER_TRADE_USD = 25.0       # 0.50% of $5,000 budget
MAX_CONCURRENT_POSITIONS = 5    # $1,000 max notional per slot
MAX_STOCK_PRICE = 400.0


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


def save_trade_state(state: dict) -> None:
    event_log.save_state(state)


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


def build_daily_context(
    hist_client: StockHistoricalDataClient,
    entry_candidates: list[str],
    held_symbols: list[str],
) -> tuple[bool, dict, dict]:
    all_syms = sorted(set(["QQQ"] + entry_candidates + held_symbols))
    start_dt = datetime.now(timezone.utc) - timedelta(days=110)
    bars_df = hist_client.get_stock_bars(
        StockBarsRequest(
            symbol_or_symbols=all_syms,
            timeframe=TimeFrame(1, TimeFrameUnit.Day),
            start=start_dt,
            adjustment="all",
        )
    ).df

    df = pl.from_pandas(bars_df.reset_index()).sort(["symbol", "timestamp"])

    # 1. QQQ Bull Regime check
    qqq = df.filter(pl.col("symbol") == "QQQ")
    qqq_closes = qqq["close"].to_list()
    qqq_bull = (
        len(qqq_closes) >= 20
        and qqq_closes[-1] > sum(qqq_closes[-20:]) / 20.0
        and (sum(qqq_closes[-10:]) / 10.0) > (sum(qqq_closes[-20:]) / 20.0)
    )

    # 2. Entry watchlist (T-1 tight 5-day consolidation <= 2.2x ADR20)
    watchlist = {}
    for sym in entry_candidates:
        sub = df.filter(pl.col("symbol") == sym)
        if sub.height < 64:
            continue
        closes = sub["close"].to_list()
        highs = sub["high"].to_list()
        lows = sub["low"].to_list()

        adr_20 = sum(((h - l) / c) * 100.0 for h, l, c in zip(highs[-20:], lows[-20:], closes[-20:])) / 20.0
        prev_5d_high = max(highs[-5:])
        prev_5d_low = min(lows[-5:])
        prev_5d_box_pct = ((prev_5d_high - prev_5d_low) / closes[-1]) * 100.0

        if prev_5d_box_pct <= 2.20 * adr_20:
            watchlist[sym] = {
                "adr_20": adr_20,
                "prev_5d_high": prev_5d_high,
            }

    # 3. Trailing 9 prior closes for held positions (combined with 15:55 ET close for SMA10)
    prior_9_closes = {}
    for sym in held_symbols:
        sub = df.filter(pl.col("symbol") == sym)
        if sub.height >= 9:
            prior_9_closes[sym] = sub["close"].to_list()[-9:]

    return qqq_bull, watchlist, prior_9_closes


def _client_order_id(sym: str, date_str: str, leg: str) -> str:
    clean_sym = "".join(ch for ch in sym.upper() if ch.isalnum())[:12]
    clean_date = date_str.replace("-", "")
    return f"orbv2_{clean_sym}_{clean_date}_{leg}"[:48]


def _find_open_stop_order_id(trading_client: TradingClient, sym: str) -> str | None:
    try:
        orders = trading_client.get_orders(
            GetOrdersRequest(status=QueryOrderStatus.OPEN, symbols=[sym])
        )
        for o in orders:
            side = str(getattr(o, "side", "")).lower()
            order_type = str(getattr(o, "type", "") or getattr(o, "order_type", "")).lower()
            if "sell" in side and "stop" in order_type:
                return str(getattr(o, "id", "") or "")
    except Exception:
        return None
    return None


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


async def market_close_watchdog(stream, trading_client, hist_client, active_trades, prior_9_closes):
    """Guarantees the 15:55 ET SMA10 check runs and the stream exits at 16:02 ET even on quiet IEX tape."""
    eod_done = False
    while True:
        now_et = datetime.now(ET)
        if now_et.time() >= time(15, 55) and not eod_done and active_trades:
            eod_done = True
            for held_sym in list(active_trades.keys()):
                if held_sym in prior_9_closes:
                    latest_bar = hist_client.get_stock_latest_bar(StockBarsRequest(symbol_or_symbols=held_sym))[held_sym]
                    curr_px = float(latest_bar.close)
                    sma10_today = (sum(prior_9_closes[held_sym]) + curr_px) / 10.0
                    if curr_px < sma10_today:
                        cancel_symbol_open_orders(trading_client, held_sym)
                        trading_client.close_position(held_sym)
                        active_trades.pop(held_sym, None)
                        save_trade_state(active_trades)
                        for sym, meta in active_trades.items():
                            if not meta.get("stop_order_id"):
                                existing_stop = _find_open_stop_order_id(trading_client, sym)
                                if existing_stop:
                                    meta["stop_order_id"] = existing_stop
                        save_trade_state(active_trades)
                        print(f"[{now_et:%H:%M}] [WATCHDOG EOD SMA10 EXIT] Closed {held_sym} @ {curr_px:.2f} < {sma10_today:.2f}", flush=True)
                        event_log.log_event({"event_type": "SMA10_EXIT", "source": "watchdog", "symbol": held_sym, "side": "SELL", "price": float(curr_px), "sma10": float(sma10_today)})

        if now_et.time() >= time(16, 2):
            print(f"[{now_et:%H:%M}] Market closed (16:02 ET). Shutting down stream cleanly.", flush=True)
            if stream is not None: await stream.stop_ws()
            return

        await asyncio.sleep(15)

def main():
    api_key = os.environ["ALPACA_API_KEY"]
    secret_key = os.environ["ALPACA_SECRET_KEY"]

    trading_client = TradingClient(api_key, secret_key, paper=True)
    hist_client = StockHistoricalDataClient(api_key, secret_key)

    # Sync local JSON state against actual open Alpaca paper positions
    wait_for_alpaca_dns()
    broker_positions = {p.symbol: p for p in trading_client.get_all_positions()}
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

    event_log.log_session({"account_id": "PA33RRIFR90R", "open_trades_count": len(active_trades), "open_symbols": list(active_trades.keys())})
    active_trades = {sym: meta for sym, meta in active_trades.items() if sym in broker_positions}
    save_trade_state(active_trades)

    held_symbols = list(broker_positions.keys())
    raw_candidates = fetch_todays_tv_candidates(limit=60)
    qqq_bull, watchlist, prior_9_closes = build_daily_context(hist_client, raw_candidates, held_symbols)

    print("\n" + "=" * 72, flush=True)
    print(f"[{datetime.now(ET):%Y-%m-%d %H:%M ET}] Budget: ${MAX_BUDGET_USD:,.0f} | QQQ Bull Regime: {qqq_bull}", flush=True)
    print(f"Held Positions ({len(held_symbols)}): {held_symbols}", flush=True)
    print(f"New Entry Watchlist ({len(watchlist)}): {list(watchlist.keys())}", flush=True)
    event_log.log_session({"account_id": "PA33RRIFR90R", "open_trades_count": len(held_symbols), "open_symbols": list(held_symbols), "qqq_bull": bool(qqq_bull), "watchlist": list(watchlist.keys()), "watchlist_count": len(watchlist)})

    stream_symbols = sorted(set(held_symbols) | set(watchlist.keys()))
    if not stream_symbols:
        print("No held positions and no setups today. Exiting.", flush=True)
        return

    orb_state = {sym: {"orb_high": None, "running_lod": None, "triggered": False} for sym in watchlist}
    eod_checked_today = False

    stream = None

    async def on_5m_bar(bar):
        nonlocal eod_checked_today
        sym = bar.symbol
        ts_et = bar.timestamp.astimezone(ET)
        bar_t = ts_et.time()

        if bar_t < time(9, 30):
            return

        # Auto-stop stream at 16:00 ET so launchd/caffeinate exits cleanly for the day
        if bar_t >= time(16, 0):
            print(f"[{ts_et:%H:%M}] Market closed. Stopping daily paper stream cleanly.", flush=True)
            if stream is not None: await stream.stop_ws()
            return

        # 1. Manage existing positions (+3.0R partial scale-out & breakeven stop move)
        if sym in active_trades:
            t = active_trades[sym]
            if not t["scaled_out"] and float(bar.high) >= t["entry_price"] + 3.0 * t["risk"]:
                half_qty = t["qty"] // 2
                if half_qty >= 1:
                    cancel_symbol_open_orders(trading_client, sym)
                    trading_client.submit_order(
                        MarketOrderRequest(symbol=sym, qty=half_qty, side=OrderSide.SELL, time_in_force=TimeInForce.DAY)
                    )
                    rem_qty = t["qty"] - half_qty
                    be_stop = round(t["entry_price"], 2)
                    if rem_qty >= 1:
                        trading_client.submit_order(
                            StopOrderRequest(symbol=sym, qty=rem_qty, side=OrderSide.SELL, stop_price=be_stop, time_in_force=TimeInForce.GTC)
                        )
                    t["qty"] = rem_qty
                    t["stop_price"] = be_stop
                    t["scaled_out"] = True
                    save_trade_state(active_trades)
                    print(f"[{ts_et:%H:%M}] [PARTIAL +3R] Sold {half_qty} {sym} @ ~{bar.high:.2f} | Moved stop on {rem_qty} sh to BE ({be_stop:.2f})", flush=True)
                    event_log.log_event({"event_type": "PARTIAL_3R", "symbol": sym, "side": "SELL", "qty": float(half_qty), "price": float(bar.high), "be_stop": float(be_stop), "rem_qty": float(rem_qty), "r_multiple": 3.0})
            return

        # 2. End-of-Day 15:55 ET SMA10 Trailing Exit check across all open positions
        if bar_t >= time(15, 55) and not eod_checked_today and active_trades:
            eod_checked_today = True
            for held_sym in list(active_trades.keys()):
                if held_sym in prior_9_closes:
                    latest_bar = hist_client.get_stock_latest_bar(StockBarsRequest(symbol_or_symbols=held_sym))[held_sym]
                    curr_px = float(latest_bar.close)
                    sma10_today = (sum(prior_9_closes[held_sym]) + curr_px) / 10.0
                    if curr_px < sma10_today:
                        cancel_symbol_open_orders(trading_client, held_sym)
                        trading_client.close_position(held_sym)
                        active_trades.pop(held_sym, None)
                        save_trade_state(active_trades)
                        print(f"[{ts_et:%H:%M}] [EOD SMA10 EXIT] Closed {held_sym} @ {curr_px:.2f} < SMA10 ({sma10_today:.2f})", flush=True)
                        event_log.log_event({"event_type": "SMA10_EXIT", "source": "intraday_eod", "symbol": held_sym, "side": "SELL", "price": float(curr_px), "sma10": float(sma10_today)})
            return

        # 3. Evaluate new ORB entries (09:30–10:30 ET, QQQ Bull Regime only)
        if not qqq_bull or sym not in watchlist:
            return

        st = orb_state[sym]
        if bar_t == time(9, 30):
            st["orb_high"] = float(bar.high)
            st["running_lod"] = float(bar.low)
            print(f"[{ts_et:%H:%M}] [ORB SET] {sym}: high={st['orb_high']:.2f}, low={st['running_lod']:.2f}", flush=True)
            return

        if st["orb_high"] is None or st["triggered"]:
            return

        st["running_lod"] = min(st["running_lod"], float(bar.low))
        if bar_t > time(10, 30):
            return

        if float(bar.high) > st["orb_high"]:
            st["triggered"] = True
            entry_est = max(float(bar.open), st["orb_high"])
            stop_px = round(st["running_lod"], 2)
            stop_pct = ((entry_est - stop_px) / entry_est) * 100.0
            meta = watchlist[sym]

            if entry_est <= meta["prev_5d_high"] or stop_pct <= 0 or stop_pct > 0.75 * meta["adr_20"]:
                return

            open_positions = trading_client.get_all_positions()
            allocated = sum(float(p.market_value) for p in open_positions)
            if len(open_positions) >= MAX_CONCURRENT_POSITIONS or allocated >= MAX_BUDGET_USD:
                return

            slot_budget = min(MAX_BUDGET_USD - allocated, MAX_BUDGET_USD / MAX_CONCURRENT_POSITIONS)
            qty_risk = int(RISK_PER_TRADE_USD // (entry_est - stop_px))
            qty_cash = int(slot_budget // entry_est)
            qty = min(qty_risk, qty_cash)
            if qty < 2:
                return

            if qty < 2 or stop_px <= 0 or stop_px >= entry_est:
                print(f"[{ts_et:%H:%M}] [SKIP_ENTRY] {sym} invalid risk geometry: qty={qty}, entry_est={entry_est}, stop_px={stop_px}", flush=True)
                return

            entry_order = trading_client.submit_order(
                MarketOrderRequest(symbol=sym, qty=qty, side=OrderSide.BUY, time_in_force=TimeInForce.DAY, client_order_id=_client_order_id(sym, str(ts_et.date()), "buy"))
            )
            entry_order_id = str(getattr(entry_order, "id", "") or "")
            stop_order_id = None
            try:
                stop_order = trading_client.submit_order(
                    StopOrderRequest(symbol=sym, qty=qty, side=OrderSide.SELL, stop_price=stop_px, time_in_force=TimeInForce.GTC, client_order_id=_client_order_id(sym, str(ts_et.date()), "stop"))
                )
                stop_order_id = str(getattr(stop_order, "id", "") or "")
            except Exception as exc:
                print(f"[{ts_et:%H:%M}] [STOP_FAIL] {sym} entry_id={entry_order_id} stop_px={stop_px} err={exc!r} -> attempting protective close", flush=True)
                try:
                    trading_client.close_position(sym)
                except Exception as close_exc:
                    print(f"[{ts_et:%H:%M}] [CLOSE_FAIL] {sym} manual intervention required: {close_exc!r}", flush=True)
                event_log.log_event({
                    "event_type": "ENTRY_STOP_FAILED",
                    "symbol": sym,
                    "entry_order_id": entry_order_id,
                    "stop_price": float(stop_px),
                    "error": repr(exc),
                })
                return

            active_trades[sym] = {
                "entry_price": entry_est,
                "stop_price": stop_px,
                "risk": entry_est - stop_px,
                "qty": qty,
                "scaled_out": False,
                "entry_date": str(ts_et.date()),
                "entry_order_id": entry_order_id,
                "stop_order_id": stop_order_id,
            }
            save_trade_state(active_trades)
            print(f"[{ts_et:%H:%M}] [ENTRY] BUY {qty} {sym} @ ~{entry_est:.2f} | Stop={stop_px:.2f} | Notional=${qty*entry_est:.2f}", flush=True)
            event_log.log_event({"event_type": "ENTRY", "symbol": sym, "side": "BUY", "qty": float(qty), "price": float(entry_est), "stop_price": float(stop_px), "notional_usd": round(float(qty * entry_est), 2)})

    async def run_with_watchdog():
        print(f"Streaming live 5m bars for {len(stream_symbols)} symbols...", flush=True)
        print("-" * 72, flush=True)
        await asyncio.gather(
            poll_5m_bars_rest(hist_client, stream_symbols, on_5m_bar, feed=DataFeed.IEX, tag="ORB-v2"),
            market_close_watchdog(stream, trading_client, hist_client, active_trades, prior_9_closes),
        )

    asyncio.run(run_with_watchdog())


if __name__ == "__main__":
    main()
