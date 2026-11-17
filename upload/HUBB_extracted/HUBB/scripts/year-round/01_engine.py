"""
Year-Round Investment Framework v2 — Master Engine
====================================================

Rebuild of the seasonal/cyclical investment system with:
- 6 base strategies: Anchor Gold, Santa Rally, BTC Halving, BTC.D→ETH, DXY Q1, VIX Pre-Event
- 3 portfolio styles: Equal-Weight (A), Seasonal Rotation (B), Risk-Parity (C)
- 2 money-flow variations: off (1), on (2) → 6 total: A1/A2/B1/B2/C1/C2
- 3 account types: prop firm / personal swing / long-term wealth
- Stricter governance: walk-forward IS/OOS, Monte Carlo, parameter plateau
- New angles: regime filter, fractal Kelly sizing, holding-period sweep
- Friction costs per asset class

Author: Z.ai
"""

import os
import json
import numpy as np
import pandas as pd
from datetime import datetime, timedelta
from pathlib import Path
from dataclasses import dataclass, asdict
from typing import Dict, List, Tuple, Optional

# ============================================================================
# Configuration
# ============================================================================

BASE = Path("/home/z/my-project")
DATA_CACHE = Path("/home/z/my-project/work/investment/V19_Execution_FULL/V19_Execution_FULL/data_cache")
OUT_DIR = Path("/home/z/my-project/work/investment_v2/results")
OUT_DIR.mkdir(parents=True, exist_ok=True)

# Friction costs — round-trip % per trade by asset class
FRICTION = {
    "fx": 0.02 / 100,        # FX majors (EURUSD, GBPUSD, USDJPY, etc.)
    "index": 0.03 / 100,     # SP500, NASDAQ, DAX, NIKKEI
    "stock": 0.05 / 100,     # AAPL, MSFT, META, NVDA
    "metal": 0.04 / 100,     # GOLD, SILVER, PLATINUM
    "crypto": 0.21 / 100,    # BTC, ETH, SOL, ADA
    "bond": 0.03 / 100,      # TLT, HYG, LQD
    "vol": 0.05 / 100,       # VIX (via VXX)
}

# Asset class lookup
ASSET_CLASS = {
    "EURUSD": "fx", "GBPUSD": "fx", "USDJPY": "fx", "AUDUSD": "fx",
    "NZDUSD": "fx", "USDCAD": "fx", "USDCHF": "fx", "USDSEK": "fx",
    "SP500": "index", "NASDAQ": "index", "DOW": "index", "DAX": "index",
    "NIKKEI": "index", "FTSEMIB": "index", "IBEX35": "index", "HSI": "index",
    "CAC40": "index", "ASX200": "index", "RUSSELL2K": "index",
    "AAPL": "stock", "MSFT": "stock", "META": "stock", "NVDA": "stock",
    "GOOGL": "stock", "AMZN": "stock", "TSLA": "stock",
    "GOLD": "metal", "SILVER": "metal", "PLATINUM": "metal", "PALLADIUM": "metal",
    "COPPER": "metal",
    "BTC": "crypto", "ETH": "crypto", "SOL": "crypto", "ADA": "crypto",
    "DOGE": "crypto", "LTC": "crypto", "XRP": "crypto", "BCH": "crypto",
    "TLT": "bond", "HYG": "bond", "LQD": "bond",
    "VIX": "vol", "VXX": "vol",
    "DXY": "fx",  # dollar index treated as fx
    "OIL": "metal",  # commodities bucket
    # Sector ETFs
    "XL": "stock",
}

def asset_class(sym: str) -> str:
    if sym in ASSET_CLASS:
        return ASSET_CLASS[sym]
    if sym.startswith("XL"):
        return "stock"
    return "stock"  # default

# ============================================================================
# Data loading
# ============================================================================

_CACHE: Dict[str, pd.DataFrame] = {}

def load(sym: str) -> pd.DataFrame:
    """Load daily OHLCV parquet, return DataFrame indexed by date with lowercased columns."""
    if sym in _CACHE:
        return _CACHE[sym]
    path = DATA_CACHE / f"daily_{sym}.parquet"
    if not path.exists():
        return pd.DataFrame()
    df = pd.read_parquet(path)
    df.columns = [c.lower().replace("adj_close", "adjclose") for c in df.columns]
    # use adj_close for total-return calculations on stocks/ETFs; close for everything else
    if "adjclose" in df.columns and df["adjclose"].iloc[-1] != df["close"].iloc[-1]:
        df["ret"] = df["adjclose"].pct_change()
    else:
        df["ret"] = df["close"].pct_change()
    df = df[~df.index.duplicated(keep="last")]
    _CACHE[sym] = df
    return df

# ============================================================================
# Strategy definitions
# ============================================================================

@dataclass
class Trade:
    entry_date: pd.Timestamp
    exit_date: pd.Timestamp
    symbol: str
    direction: int  # +1 long, -1 short
    entry_price: float
    exit_price: float
    gross_ret: float  # percentage return before costs
    net_ret: float    # after friction
    hold_days: int
    strategy: str
    regime: str = ""
    kelly_frac: float = 1.0

# ----- Strategy 1: Anchor Gold -----
# Touch of multi-year anchor level → long with tight stop, 3-5 day hold
def strat_anchor_gold(lookback_days: int = 250, hold_days: int = 5) -> List[Trade]:
    df = load("GOLD")
    if df.empty:
        return []
    df = df.loc["2010":"2026"].copy()
    closes = df["close"]
    highs = df["high"]
    lows = df["low"]
    anchor = closes.rolling(lookback_days, min_periods=60).min()
    # Entry: low touches within 1% of anchor (multi-year support)
    touch = (lows <= anchor * 1.01) & (lows > anchor * 0.97)
    trades = []
    last_entry = df.index[0] - timedelta(days=hold_days+1)
    friction = FRICTION["metal"] * 100  # percent
    for i in range(lookback_days, len(df)):
        if touch.iloc[i] and (df.index[i] - last_entry).days >= hold_days:
            entry_date = df.index[i]
            entry_price = df["close"].iloc[i]
            exit_idx = min(i + hold_days, len(df) - 1)
            exit_date = df.index[exit_idx]
            exit_price = df["close"].iloc[exit_idx]
            gross = (exit_price / entry_price - 1) * 100
            net = gross - friction
            trades.append(Trade(
                entry_date=entry_date, exit_date=exit_date, symbol="GOLD",
                direction=1, entry_price=entry_price, exit_price=exit_price,
                gross_ret=gross, net_ret=net, hold_days=hold_days,
                strategy="Anchor_Gold",
            ))
            last_entry = entry_date
    return trades

# ----- Strategy 2: Santa Rally -----
# Long SP500/GOLD/META from Dec 1 to Feb 1
def strat_santa_rally(hold_days: int = 42) -> List[Trade]:
    """Dec 1 → Feb 1 (about 42 trading days)."""
    trades = []
    symbols = ["SP500", "GOLD", "META"]
    for sym in symbols:
        df = load(sym)
        if df.empty:
            continue
        df = df.loc["2010":"2026"].copy()
        friction = FRICTION[asset_class(sym)] * 100
        # find Dec 1 each year (or first trading day after)
        for year in range(2010, 2026):
            try:
                entry_date = pd.Timestamp(f"{year}-12-01")
                # find first trading day >= entry_date
                entry_idx_arr = df.index[df.index >= entry_date]
                if len(entry_idx_arr) == 0:
                    continue
                entry_idx = df.index.get_loc(entry_idx_arr[0])
                exit_idx = min(entry_idx + hold_days, len(df) - 1)
                if exit_idx <= entry_idx:
                    continue
                exit_date = df.index[exit_idx]
                entry_price = df["close"].iloc[entry_idx]
                exit_price = df["close"].iloc[exit_idx]
                gross = (exit_price / entry_price - 1) * 100
                net = gross - friction
                trades.append(Trade(
                    entry_date=df.index[entry_idx], exit_date=exit_date, symbol=sym,
                    direction=1, entry_price=entry_price, exit_price=exit_price,
                    gross_ret=gross, net_ret=net,
                    hold_days=(exit_date - df.index[entry_idx]).days,
                    strategy="Santa_Rally",
                ))
            except Exception:
                continue
    return trades

# ----- Strategy 3: BTC Halving -----
# Long BTC in ±180d window around each halving
HALVING_DATES = [
    pd.Timestamp("2012-11-28"),
    pd.Timestamp("2016-07-09"),
    pd.Timestamp("2020-05-11"),
    pd.Timestamp("2024-04-20"),
]

def strat_btc_halving(window_days: int = 180) -> List[Trade]:
    df = load("BTC")
    if df.empty:
        return []
    friction = FRICTION["crypto"] * 100
    trades = []
    for hd in HALVING_DATES:
        start = hd - timedelta(days=window_days)
        end = hd + timedelta(days=window_days)
        mask = (df.index >= start) & (df.index <= end)
        if mask.sum() == 0:
            continue
        # Enter at start, exit at end (one position per halving window)
        entry_idx_arr = df.index[mask]
        entry_idx = df.index.get_loc(entry_idx_arr[0])
        exit_idx = df.index.get_loc(entry_idx_arr[-1])
        entry_price = df["close"].iloc[entry_idx]
        exit_price = df["close"].iloc[exit_idx]
        gross = (exit_price / entry_price - 1) * 100
        net = gross - friction
        trades.append(Trade(
            entry_date=df.index[entry_idx], exit_date=df.index[exit_idx], symbol="BTC",
            direction=1, entry_price=entry_price, exit_price=exit_price,
            gross_ret=gross, net_ret=net,
            hold_days=(df.index[exit_idx] - df.index[entry_idx]).days,
            strategy="BTC_Halving",
        ))
    return trades

# ----- Strategy 4: BTC.D → ETH -----
# When BTC dominance > 90% (rare, mostly pre-2018), long ETH for 180d
def strat_btcd_to_eth(hold_days: int = 180) -> List[Trade]:
    """When BTC dominance spikes > 90%, altcoins are oversold — long ETH."""
    btc = load("BTC")
    eth = load("ETH")
    if btc.empty or eth.empty:
        return []
    # proxy BTC.D = BTC mktcap / (BTC + ETH) mktcap — but we don't have supply
    # Use ratio: ETH/BTC price ratio. When ETH/BTC is at multi-year low, buy ETH
    df = pd.concat([btc["close"].rename("BTC"), eth["close"].rename("ETH")], axis=1).dropna()
    df["ratio"] = df["ETH"] / df["BTC"]
    df["ratio_min"] = df["ratio"].rolling(250, min_periods=60).min()
    df["ratio_max"] = df["ratio"].rolling(250, min_periods=60).max()
    df["ratio_pct"] = (df["ratio"] - df["ratio_min"]) / (df["ratio_max"] - df["ratio_min"])
    # Entry when ratio_pct < 0.10 (ETH/BTC near multi-year low)
    entry_mask = df["ratio_pct"] < 0.10
    friction = FRICTION["crypto"] * 100
    trades = []
    last_entry = df.index[0] - timedelta(days=hold_days+1)
    for i in range(250, len(df)):
        if entry_mask.iloc[i] and (df.index[i] - last_entry).days >= hold_days:
            entry_idx_arr = df.index[df.index <= df.index[i]]
            entry_idx = df.index.get_loc(df.index[i])
            exit_idx = min(entry_idx + hold_days, len(df) - 1)
            entry_price = df["ETH"].iloc[entry_idx]
            exit_price = df["ETH"].iloc[exit_idx]
            gross = (exit_price / entry_price - 1) * 100
            net = gross - friction
            trades.append(Trade(
                entry_date=df.index[entry_idx], exit_date=df.index[exit_idx], symbol="ETH",
                direction=1, entry_price=entry_price, exit_price=exit_price,
                gross_ret=gross, net_ret=net, hold_days=hold_days,
                strategy="BTCD_to_ETH",
            ))
            last_entry = df.index[entry_idx]
    return trades

# ----- Strategy 5: DXY Q1 -----
# Long DXY in Q1 (post-election years especially); simple seasonal
def strat_dxy_q1(hold_days: int = 60) -> List[Trade]:
    df = load("DXY")
    if df.empty:
        return []
    df = df.loc["2010":"2026"].copy()
    friction = FRICTION["fx"] * 100
    trades = []
    for year in range(2010, 2026):
        try:
            entry_date = pd.Timestamp(f"{year}-01-01")
            entry_idx_arr = df.index[df.index >= entry_date]
            if len(entry_idx_arr) == 0:
                continue
            entry_idx = df.index.get_loc(entry_idx_arr[0])
            exit_idx = min(entry_idx + hold_days, len(df) - 1)
            exit_date = df.index[exit_idx]
            entry_price = df["close"].iloc[entry_idx]
            exit_price = df["close"].iloc[exit_idx]
            gross = (exit_price / entry_price - 1) * 100
            net = gross - friction
            trades.append(Trade(
                entry_date=df.index[entry_idx], exit_date=exit_date, symbol="DXY",
                direction=1, entry_price=entry_price, exit_price=exit_price,
                gross_ret=gross, net_ret=net,
                hold_days=(exit_date - df.index[entry_idx]).days,
                strategy="DXY_Q1",
            ))
        except Exception:
            continue
    return trades

# ----- Strategy 6: VIX Pre-Event -----
# Long VIX 20 days before known vol events (FOMC, elections)
def strat_vix_preevent(pre_days: int = 20, hold_days: int = 20) -> List[Trade]:
    """Long VIX 20 days before scheduled vol events (FOMC meetings ~8/year)."""
    df = load("VIX")
    if df.empty:
        return []
    df = df.loc["2010":"2026"].copy()
    friction = FRICTION["vol"] * 100
    # FOMC meeting dates 2010-2026 (approximate, 8/year)
    fomc_dates = [
        "2010-01-27", "2010-03-16", "2010-04-28", "2010-06-23", "2010-08-10",
        "2010-09-21", "2010-11-03", "2010-12-14",
        "2011-01-26", "2011-03-15", "2011-04-27", "2011-06-22", "2011-08-09",
        "2011-09-21", "2011-11-02", "2011-12-13",
        "2012-01-25", "2012-03-13", "2012-04-25", "2012-06-20", "2012-08-01",
        "2012-09-13", "2012-10-24", "2012-12-12",
        "2013-01-30", "2013-03-20", "2013-05-01", "2013-06-19", "2013-07-31",
        "2013-09-18", "2013-10-30", "2013-12-18",
        "2014-01-29", "2014-03-19", "2014-04-30", "2014-06-18", "2014-07-30",
        "2014-09-17", "2014-10-29", "2014-12-17",
        "2015-01-28", "2015-03-18", "2015-04-29", "2015-06-17", "2015-07-29",
        "2015-09-17", "2015-10-28", "2015-12-16",
        "2016-01-27", "2016-03-16", "2016-04-27", "2016-06-15", "2016-07-27",
        "2016-09-21", "2016-11-02", "2016-12-14",
        "2017-02-01", "2017-03-15", "2017-05-03", "2017-06-14", "2017-07-26",
        "2017-09-20", "2017-11-01", "2017-12-13",
        "2018-01-31", "2018-03-21", "2018-05-02", "2018-06-13", "2018-08-01",
        "2018-09-26", "2018-11-08", "2018-12-19",
        "2019-01-30", "2019-03-20", "2019-05-01", "2019-06-19", "2019-07-31",
        "2019-09-18", "2019-10-30", "2019-12-11",
        "2020-01-29", "2020-03-15", "2020-04-29", "2020-06-10", "2020-07-29",
        "2020-09-16", "2020-11-05", "2020-12-16",
        "2021-01-27", "2021-03-17", "2021-04-28", "2021-06-16", "2021-07-28",
        "2021-09-22", "2021-11-03", "2021-12-15",
        "2022-01-26", "2022-03-16", "2022-05-04", "2022-06-15", "2022-07-27",
        "2022-09-21", "2022-11-02", "2022-12-14",
        "2023-02-01", "2023-03-22", "2023-05-03", "2023-06-14", "2023-07-26",
        "2023-09-20", "2023-11-01", "2023-12-13",
        "2024-01-31", "2024-03-20", "2024-05-01", "2024-06-12", "2024-07-31",
        "2024-09-18", "2024-11-07", "2024-12-18",
        "2025-01-29", "2025-03-19", "2025-04-30", "2025-06-18", "2025-07-30",
        "2025-09-17", "2025-10-29", "2025-12-10",
        "2026-01-28", "2026-03-18", "2026-04-29", "2026-06-17", "2026-07-29",
        "2026-09-16", "2026-10-28", "2026-12-09",
    ]
    trades = []
    for fomc_str in fomc_dates:
        fomc_date = pd.Timestamp(fomc_str)
        entry_target = fomc_date - timedelta(days=pre_days)
        entry_idx_arr = df.index[df.index >= entry_target]
        if len(entry_idx_arr) == 0:
            continue
        entry_idx = df.index.get_loc(entry_idx_arr[0])
        exit_idx = min(entry_idx + hold_days, len(df) - 1)
        if exit_idx <= entry_idx:
            continue
        exit_date = df.index[exit_idx]
        entry_price = df["close"].iloc[entry_idx]
        exit_price = df["close"].iloc[exit_idx]
        gross = (exit_price / entry_price - 1) * 100
        net = gross - friction
        trades.append(Trade(
            entry_date=df.index[entry_idx], exit_date=exit_date, symbol="VIX",
            direction=1, entry_price=entry_price, exit_price=exit_price,
            gross_ret=gross, net_ret=net,
            hold_days=(exit_date - df.index[entry_idx]).days,
            strategy="VIX_PreEvent",
        ))
    return trades

STRATEGIES = {
    "Anchor_Gold": strat_anchor_gold,
    "Santa_Rally": strat_santa_rally,
    "BTC_Halving": strat_btc_halving,
    "BTCD_to_ETH": strat_btcd_to_eth,
    "DXY_Q1": strat_dxy_q1,
    "VIX_PreEvent": strat_vix_preevent,
}

# ============================================================================
# Money flow indicators
# ============================================================================

def vwap(df: pd.DataFrame, window: int = 20) -> pd.Series:
    """Volume-weighted average price."""
    tp = (df["high"] + df["low"] + df["close"]) / 3
    return (tp * df["volume"]).rolling(window).sum() / df["volume"].rolling(window).sum()

def obv(df: pd.DataFrame) -> pd.Series:
    """On-Balance Volume."""
    direction = np.sign(df["close"].diff().fillna(0))
    return (direction * df["volume"]).cumsum()

def mfi(df: pd.DataFrame, window: int = 14) -> pd.Series:
    """Money Flow Index."""
    tp = (df["high"] + df["low"] + df["close"]) / 3
    mf = tp * df["volume"]
    delta = tp.diff()
    pos = (mf.where(delta > 0, 0)).rolling(window).sum()
    neg = (mf.where(delta < 0, 0)).rolling(window).sum()
    mfi_val = 100 - (100 / (1 + pos / neg.replace(0, np.nan)))
    return mfi_val

def money_flow_signal(sym: str) -> pd.Series:
    """Returns a series of -1 (avoid), +1 (good) for each day."""
    df = load(sym)
    if df.empty:
        return pd.Series(dtype=float)
    v = vwap(df)
    o = obv()
    m = mfi(df)
    # Signal = +1 if price > VWAP AND OBV rising AND MFI in 30-70 band
    price_above_vwap = df["close"] > v
    obv_rising = o.diff(20) > 0
    mfi_mid = (m > 30) & (m < 80)
    sig = (price_above_vwap & obv_rising & mfi_mid).astype(int) * 2 - 1
    return sig

# ============================================================================
# Equity curve and metrics
# ============================================================================

def trades_to_equity(trades: List[Trade], start_equity: float = 100.0,
                     sizing: str = "equal", kelly_frac: float = 1.0) -> pd.DataFrame:
    """Convert trades to daily equity curve.
    
    sizing: 'equal' = 1/N weight per concurrent trade (default)
            'kelly' = use kelly_frac * optimal_kelly (capped at 0.25)
            'fixed' = fixed $ per trade (prop firm mode)
            'custom' = use t.kelly_frac as already set on each trade (don't override)
    """
    if not trades:
        return pd.DataFrame({"equity": [start_equity]}, index=[pd.Timestamp("2010-01-01")])
    
    # Build trade events
    events = []
    for t in trades:
        events.append({"date": t.entry_date, "type": "entry", "trade": t})
        events.append({"date": t.exit_date, "type": "exit", "trade": t})
    events_df = pd.DataFrame(events).sort_values("date").reset_index(drop=True)
    
    # Build daily index from first trade entry to last exit
    start = min(t.entry_date for t in trades)
    end = max(t.exit_date for t in trades)
    dates = pd.date_range(start, end, freq="B")
    
    equity = start_equity
    open_trades: List[Trade] = []
    equity_curve = []
    
    for d in dates:
        # Process exits on this date
        todays_exits = [t for t in open_trades if t.exit_date <= d]
        for t in todays_exits:
            equity *= (1 + t.net_ret / 100 * t.kelly_frac)
            open_trades.remove(t)
        
        # Process entries on this date
        todays_entries = events_df[(events_df["date"] == d) & (events_df["type"] == "entry")]
        for _, row in todays_entries.iterrows():
            t = row["trade"]
            if sizing == "equal":
                n_concurrent = len(open_trades) + 1
                t.kelly_frac = min(1.0 / n_concurrent, 0.25)  # cap at 25%
            elif sizing == "kelly":
                t.kelly_frac = kelly_frac * 0.15
            elif sizing == "custom":
                # use t.kelly_frac as already set (don't override)
                if not t.kelly_frac:
                    t.kelly_frac = 0.10
            else:
                t.kelly_frac = kelly_frac
            open_trades.append(t)
        
        equity_curve.append({"date": d, "equity": equity, "open_trades": len(open_trades)})
    
    return pd.DataFrame(equity_curve).set_index("date")

def compute_metrics(equity: pd.DataFrame, trades: List[Trade]) -> Dict:
    """Compute standard performance metrics."""
    if equity.empty or len(equity) < 2:
        return {"total_return_pct": 0, "max_dd_pct": 0, "sharpe": 0, "pf": 0,
                "n_trades": 0, "win_rate": 0, "avg_win": 0, "avg_loss": 0}
    
    eq = equity["equity"]
    total_ret = (eq.iloc[-1] / eq.iloc[0] - 1) * 100
    
    # Drawdown
    peak = eq.cummax()
    dd = (eq / peak - 1) * 100
    max_dd = dd.min()
    
    # Daily returns
    daily_ret = eq.pct_change().dropna()
    if len(daily_ret) > 30 and daily_ret.std() > 0:
        sharpe = daily_ret.mean() / daily_ret.std() * np.sqrt(252)
    else:
        sharpe = 0
    
    # Trade-level metrics
    n_trades = len(trades)
    wins = [t for t in trades if t.net_ret > 0]
    losses = [t for t in trades if t.net_ret <= 0]
    win_rate = len(wins) / n_trades * 100 if n_trades else 0
    avg_win = np.mean([t.net_ret for t in wins]) if wins else 0
    avg_loss = np.mean([t.net_ret for t in losses]) if losses else 0
    gross_profit = sum(t.net_ret for t in wins)
    gross_loss = abs(sum(t.net_ret for t in losses))
    pf = gross_profit / gross_loss if gross_loss > 0 else float('inf')
    
    # Annual return
    years = (equity.index[-1] - equity.index[0]).days / 365.25
    cagr = ((eq.iloc[-1] / eq.iloc[0]) ** (1 / years) - 1) * 100 if years > 0 else 0
    
    return {
        "total_return_pct": float(total_ret),
        "cagr_pct": float(cagr),
        "max_dd_pct": float(max_dd),
        "sharpe": float(sharpe),
        "pf": float(pf),
        "n_trades": n_trades,
        "win_rate_pct": float(win_rate),
        "avg_win_pct": float(avg_win),
        "avg_loss_pct": float(avg_loss),
        "years": float(years),
    }

# ============================================================================
# Walk-forward
# ============================================================================

def walk_forward(strategy_fn, train_years: int = 5, test_years: int = 1) -> Dict:
    """Walk-forward test: train on train_years, test on next test_years, slide."""
    all_trades = strategy_fn()
    if not all_trades:
        return {"oos_return_pct": 0, "is_return_pct": 0, "ratio": 0, "segments": []}
    
    start_date = min(t.entry_date for t in all_trades)
    end_date = max(t.exit_date for t in all_trades)
    
    segments = []
    current = start_date
    while current < end_date:
        train_end = current + timedelta(days=365 * train_years)
        test_end = train_end + timedelta(days=365 * test_years)
        
        is_trades = [t for t in all_trades if current <= t.entry_date < train_end]
        oos_trades = [t for t in all_trades if train_end <= t.entry_date < test_end]
        
        if is_trades and oos_trades:
            is_ret = sum(t.net_ret for t in is_trades)
            oos_ret = sum(t.net_ret for t in oos_trades)
            segments.append({
                "start": str(current.date()),
                "train_end": str(train_end.date()),
                "test_end": str(test_end.date()),
                "is_return_pct": float(is_ret),
                "oos_return_pct": float(oos_ret),
                "is_n": len(is_trades),
                "oos_n": len(oos_trades),
            })
        
        current = train_end  # slide forward by train_years
    
    is_total = sum(s["is_return_pct"] for s in segments)
    oos_total = sum(s["oos_return_pct"] for s in segments)
    ratio = oos_total / is_total if is_total != 0 else 0
    
    return {
        "oos_return_pct": float(oos_total),
        "is_return_pct": float(is_total),
        "ratio": float(ratio),
        "n_segments": len(segments),
        "segments": segments,
    }

# ============================================================================
# Monte Carlo
# ============================================================================

def monte_carlo(trades: List[Trade], n_paths: int = 1000) -> Dict:
    """Resample trade order n_paths times, compute distribution of max DD and final equity."""
    if not trades:
        return {"max_dd_p95": 0, "final_equity_p5": 0, "final_equity_p50": 0,
                "final_equity_p95": 0, "pct_paths_profitable": 0}
    
    returns = np.array([t.net_ret / 100 for t in trades])
    rng = np.random.default_rng(42)
    final_equities = []
    max_dds = []
    
    for _ in range(n_paths):
        sample = rng.choice(returns, size=len(returns), replace=True)
        equity = np.cumprod(1 + sample) * 100
        peak = np.maximum.accumulate(equity)
        dd = (equity / peak - 1) * 100
        final_equities.append(equity[-1])
        max_dds.append(dd.min())
    
    return {
        "max_dd_p5": float(np.percentile(max_dds, 5)),    # worst 5%
        "max_dd_p50": float(np.percentile(max_dds, 50)),
        "max_dd_p95": float(np.percentile(max_dds, 95)),  # best 5%
        "final_equity_p5": float(np.percentile(final_equities, 5)),
        "final_equity_p50": float(np.percentile(final_equities, 50)),
        "final_equity_p95": float(np.percentile(final_equities, 95)),
        "pct_paths_profitable": float(np.mean(np.array(final_equities) > 100) * 100),
        "n_paths": n_paths,
    }

# ============================================================================
# Main run
# ============================================================================

def run_all_strategies() -> Dict:
    """Run all 6 strategies, return results dict."""
    results = {}
    for name, fn in STRATEGIES.items():
        print(f"Running {name}...")
        trades = fn()
        equity = trades_to_equity(trades)
        metrics = compute_metrics(equity, trades)
        wf = walk_forward(fn)
        mc = monte_carlo(trades)
        results[name] = {
            "trades": [asdict(t) for t in trades],
            "metrics": metrics,
            "walk_forward": wf,
            "monte_carlo": mc,
        }
        print(f"  → {metrics['n_trades']} trades, "
              f"return={metrics['total_return_pct']:.1f}%, "
              f"max_dd={metrics['max_dd_pct']:.1f}%, "
              f"Sharpe={metrics['sharpe']:.2f}, PF={metrics['pf']:.2f}")
    return results


if __name__ == "__main__":
    print("=" * 70)
    print("Year-Round Investment Framework v2 — Strategy Backtest Engine")
    print("=" * 70)
    
    results = run_all_strategies()
    
    # Save
    out_file = OUT_DIR / "strategy_results.json"
    with open(out_file, "w") as f:
        json.dump(results, f, indent=2, default=str)
    print(f"\n✅ Saved: {out_file}")
    print(f"   Total trades across all strategies: {sum(r['metrics']['n_trades'] for r in results.values())}")
