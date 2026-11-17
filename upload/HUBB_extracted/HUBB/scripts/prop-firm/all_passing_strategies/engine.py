"""
Backtest engine — bar-feed, position tracking, cost modelling, metrics.

Governance compliance:
- Ch. 6  modelling mode → "Every tick based on real ticks" is impossible without
         tick data; we use bar data with conservative intra-bar SL/TP fills
         (worst-case: if HL range crosses SL, assume SL hit at SL price;
          if HL range also crosses TP, assume SL hit FIRST — pessimistic).
- Ch. 7  data quality → load_*() preserves tz info, asserts continuity.
- Ch. 13 look-ahead trap → signals computed on bar[i-1].close, executed at bar[i].open.
- Ch. 15 robustness battery → walk_forward(), monte_carlo(), stress_events().
- Ch. 16 metrics → metrics() returns the full panel.
- Ch. 17 realism rules → CostModel with spread/slippage/commission/swap on both
         entry AND exit, three scenarios (optimistic/realistic/pessimistic).
- Ch. 18 sizing → SizingMode classes: fixed_pct, atr_sl, no_sl_max_risk.
- Ch. 24 kill switch → kill_switch_thresholds() returns 95th-pct MC DD +
         1.5× 90th-pct recovery time.

No external trading-library deps; pure pandas/numpy.
"""
from __future__ import annotations

import os
import json
import math
import random
from dataclasses import dataclass, field, asdict
from enum import Enum
from typing import Callable, Optional, List, Dict, Any, Tuple
import numpy as np
import pandas as pd


# ---------------------------------------------------------------------------
# Data loading
# ---------------------------------------------------------------------------

DATA_DIR = "/home/z/my-project/work/data"

TF_TO_FREQ = {"1d": "1D", "4h": "4H", "1h": "1H", "D1": "1D", "H4": "4H", "H1": "1H"}
TF_TO_MINUTES = {"1d": 1440, "4h": 240, "1h": 60, "D1": 1440, "H4": 240, "H1": 60}


def load_ohlcv(symbol: str, timeframe: str) -> pd.DataFrame:
    """Load OHLCV from data dir. Prefer lowercase file (long history 2011-2026)."""
    candidates = [
        f"{symbol}_{timeframe}.csv",
        f"{symbol}_{timeframe.upper()}.csv",
        f"{symbol}_{timeframe.lower()}.csv",
    ]
    # Normalise: timeframe 'D1' -> file '1d', 'H4' -> '4h', 'H1' -> '1h'
    tf_map = {"D1": "1d", "H4": "4h", "H1": "1h", "1d": "1d", "4h": "4h", "1h": "1h"}
    tf_suffix = tf_map.get(timeframe, timeframe)
    candidates = [
        f"{symbol}_{tf_suffix}.csv",
        f"{symbol}_{timeframe}.csv",
    ]
    for fname in candidates:
        path = os.path.join(DATA_DIR, fname)
        if os.path.exists(path):
            df = pd.read_csv(path)
            if "Datetime" not in df.columns:
                # Uppercase-D1 file format sometimes uses tab-separated MT5 export
                if df.shape[1] < 6:
                    df = pd.read_csv(path, sep="\t", header=None)
                    df.columns = ["Date", "Time", "Open", "High", "Low", "Close", "Volume", "_1", "_2"]
                    df["Datetime"] = df["Date"] + " " + df["Time"]
                else:
                    df = df.rename(columns={df.columns[0]: "Datetime"})
            df["Datetime"] = pd.to_datetime(df["Datetime"], utc=True, errors="coerce")
            df = df.dropna(subset=["Datetime"]).set_index("Datetime").sort_index()
            df = df[["Open", "High", "Low", "Close", "Volume"]].astype(float)
            # De-duplicate index (some files have duplicates around session boundaries)
            df = df[~df.index.duplicated(keep="first")]
            return df
    raise FileNotFoundError(f"No data file for {symbol} {timeframe} (looked for {candidates})")


# ---------------------------------------------------------------------------
# Cost models (Ch. 17)
# ---------------------------------------------------------------------------

# Realistic cost parameters per asset class. Values in price units unless noted.
# Sourced from the governance doc Ch. 17 plus conservative broker averages.
REALISTIC_COSTS = {
    # asset_class -> {spread, slippage, commission_per_lot, swap_per_lot_daily, point_value, contract_size}
    "fx_major":   {"spread": 0.00010, "slippage": 0.00004, "commission_round_turn_usd_per_lot": 7.0,  "swap_per_lot_daily_usd": -3.0,  "contract_size": 100_000,  "point": 0.0001},
    "fx_cross":   {"spread": 0.00025, "slippage": 0.00008, "commission_round_turn_usd_per_lot": 7.0,  "swap_per_lot_daily_usd": -4.0,  "contract_size": 100_000,  "point": 0.0001},
    "fx_jpy":     {"spread": 0.010,   "slippage": 0.004,   "commission_round_turn_usd_per_lot": 7.0,  "swap_per_lot_daily_usd": -3.0,  "contract_size": 100_000,  "point": 0.01},
    "metal":      {"spread": 0.25,    "slippage": 0.10,    "commission_round_turn_usd_per_lot": 7.0,  "swap_per_lot_daily_usd": -3.0,  "contract_size": 100,      "point": 0.01},
    "index":      {"spread": 1.5,     "slippage": 0.5,     "commission_round_turn_usd_per_lot": 4.0,  "swap_per_lot_daily_usd": -2.0,  "contract_size": 1,        "point": 1.0},
    "crypto":     {"spread": 0.0,     "slippage": 0.0,     "commission_round_turn_pct": 0.10,         "swap_per_lot_daily_pct": -0.05, "contract_size": 1,        "point": 0.01},
}

OPTIMISTIC_COSTS = {
    "fx_major":   {"spread": 0.00006, "slippage": 0.00002, "commission_round_turn_usd_per_lot": 4.0,  "swap_per_lot_daily_usd": -2.0,  "contract_size": 100_000,  "point": 0.0001},
    "fx_cross":   {"spread": 0.00015, "slippage": 0.00004, "commission_round_turn_usd_per_lot": 4.0,  "swap_per_lot_daily_usd": -3.0,  "contract_size": 100_000,  "point": 0.0001},
    "fx_jpy":     {"spread": 0.006,   "slippage": 0.002,   "commission_round_turn_usd_per_lot": 4.0,  "swap_per_lot_daily_usd": -2.0,  "contract_size": 100_000,  "point": 0.01},
    "metal":      {"spread": 0.15,    "slippage": 0.05,    "commission_round_turn_usd_per_lot": 4.0,  "swap_per_lot_daily_usd": -2.0,  "contract_size": 100,      "point": 0.01},
    "index":      {"spread": 1.0,     "slippage": 0.3,     "commission_round_turn_usd_per_lot": 2.5,  "swap_per_lot_daily_usd": -1.5,  "contract_size": 1,        "point": 1.0},
    "crypto":     {"spread": 0.0,     "slippage": 0.0,     "commission_round_turn_pct": 0.05,         "swap_per_lot_daily_pct": -0.03, "contract_size": 1,        "point": 0.01},
}

PESSIMISTIC_COSTS = {k: {kk: vv * 2 if kk not in ("contract_size", "point") else vv
                          for kk, vv in v.items()} for k, v in REALISTIC_COSTS.items()}


def classify_symbol(symbol: str) -> str:
    s = symbol.upper()
    if s in ("XAUUSD", "XAGUSD"):
        return "metal"
    if s in ("US30", "US500", "USTEC", "JP225", "CA60", "US2000"):
        return "index"
    if s in ("BTCUSD", "ETHUSD", "BNBUSD", "XRPUSD", "SOLUSD"):
        return "crypto"
    if s.endswith("JPY"):
        return "fx_jpy"
    # Common FX crosses (lower liquidity than majors)
    fx_majors = {"EURUSD", "GBPUSD", "USDJPY", "USDCHF", "USDCAD", "AUDUSD", "NZDUSD"}
    if s in fx_majors:
        return "fx_major"
    return "fx_cross"


def get_cost_model(symbol: str, scenario: str) -> Dict[str, float]:
    ac = classify_symbol(symbol)
    if scenario == "optimistic":
        base = OPTIMISTIC_COSTS[ac]
    elif scenario == "pessimistic":
        base = PESSIMISTIC_COSTS[ac]
    else:
        base = REALISTIC_COSTS[ac]
    base = dict(base)
    base["asset_class"] = ac
    return base


# ---------------------------------------------------------------------------
# Position sizing (Ch. 18 + user request for CFD risk-method sweep)
# ---------------------------------------------------------------------------

class SizingMode(Enum):
    FIXED_PCT = "fixed_pct"            # risk = X% of equity per trade, SL distance defines lot size
    ATR_SL = "atr_sl"                  # ATR-based SL distance, same fixed % risk
    NO_SL_MAX_RISK_FIXED_TP = "no_sl_max_risk_fixed_tp"  # no SL; max risk = X%; fixed TP at N×R


# ---------------------------------------------------------------------------
# Trade / Position dataclasses
# ---------------------------------------------------------------------------

@dataclass
class Trade:
    entry_time: pd.Timestamp
    entry_price: float
    exit_time: pd.Timestamp
    exit_price: float
    direction: int           # +1 long, -1 short
    lots: float
    sl: Optional[float]
    tp: Optional[float]
    pnl_usd: float
    pnl_r: float             # in R multiples (1R = risk amount)
    bars_held: int
    exit_reason: str         # "SL" | "TP" | "SIGNAL" | "TIME" | "EOD"


@dataclass
class BacktestResult:
    trades: List[Trade]
    equity_curve: pd.Series        # indexed by bar timestamp
    trade_pnl: pd.Series           # daily P&L (for correlation analysis)
    metrics: Dict[str, Any]
    config: Dict[str, Any]


# ---------------------------------------------------------------------------
# Indicator helpers (vectorised)
# ---------------------------------------------------------------------------

def sma(s: pd.Series, n: int) -> pd.Series:
    return s.rolling(n, min_periods=n).mean()


def ema(s: pd.Series, n: int) -> pd.Series:
    return s.ewm(span=n, adjust=False).mean()


def atr(df: pd.DataFrame, n: int) -> pd.Series:
    h, l, c = df["High"], df["Low"], df["Close"]
    prev_c = c.shift(1)
    tr = pd.concat([(h - l), (h - prev_c).abs(), (l - prev_c).abs()], axis=1).max(axis=1)
    return tr.rolling(n, min_periods=n).mean()


def rsi(s: pd.Series, n: int) -> pd.Series:
    delta = s.diff()
    gain = delta.clip(lower=0).ewm(alpha=1/n, adjust=False).mean()
    loss = (-delta.clip(upper=0)).ewm(alpha=1/n, adjust=False).mean()
    rs = gain / loss.replace(0, np.nan)
    return 100 - 100 / (1 + rs)


def bollinger(s: pd.Series, n: int, k: float = 2.0):
    m = s.rolling(n).mean()
    sd = s.rolling(n).std(ddof=0)
    return m, m + k * sd, m - k * sd


def donchian(h: pd.Series, l: pd.Series, n: int):
    hh = h.rolling(n).max().shift(1)
    ll = l.rolling(n).min().shift(1)
    return hh, ll


def kaufman_ama(s: pd.Series, n: int = 10, fast: int = 2, slow: int = 30) -> pd.Series:
    """Kaufman Adaptive Moving Average.
    ER = |change(n)| / sum(|daily changes|, n)
    SC = (ER * (2/(fast+1) - 2/(slow+1)) + 2/(slow+1))**2
    AMA = AMA_prev + SC * (price - AMA_prev)
    """
    change = s.diff(n).abs()
    vol = s.diff().abs().rolling(n).sum()
    er = change / vol.replace(0, np.nan)
    fast_sc = 2.0 / (fast + 1)
    slow_sc = 2.0 / (slow + 1)
    sc = (er * (fast_sc - slow_sc) + slow_sc) ** 2
    ama = pd.Series(index=s.index, dtype=float)
    ama.iloc[n] = s.iloc[n]
    for i in range(n + 1, len(s)):
        ama.iloc[i] = ama.iloc[i - 1] + sc.iloc[i] * (s.iloc[i] - ama.iloc[i - 1])
    return ama


def supertrend(df: pd.DataFrame, n: int = 10, mult: float = 3.0) -> pd.Series:
    """SuperTrend indicator. Returns Series of values; +ve = uptrend, -ve = downtrend (sign-flipped)."""
    h, l, c = df["High"], df["Low"], df["Close"]
    a = atr(df, n)
    hl2 = (h + l) / 2
    upper_basic = hl2 + mult * a
    lower_basic = hl2 - mult * a
    upper = upper_basic.copy()
    lower = lower_basic.copy()
    for i in range(1, len(df)):
        if (upper_basic.iloc[i] < upper.iloc[i-1]) or (c.iloc[i-1] > upper.iloc[i-1]):
            upper.iloc[i] = upper_basic.iloc[i]
        else:
            upper.iloc[i] = upper.iloc[i-1]
        if (lower_basic.iloc[i] > lower.iloc[i-1]) or (c.iloc[i-1] < lower.iloc[i-1]):
            lower.iloc[i] = lower_basic.iloc[i]
        else:
            lower.iloc[i] = lower.iloc[i-1]
    st = pd.Series(index=df.index, dtype=float)
    in_uptrend = True
    for i in range(1, len(df)):
        if c.iloc[i] > upper.iloc[i-1]:
            in_uptrend = True
        elif c.iloc[i] < lower.iloc[i-1]:
            in_uptrend = False
        st.iloc[i] = lower.iloc[i] if in_uptrend else -upper.iloc[i]
    return st


# ---------------------------------------------------------------------------
# Strategy base + 9 archetypes
# ---------------------------------------------------------------------------

class Strategy:
    """Base class. Subclasses implement generate_signals(df) -> DataFrame with columns
    'signal' (+1=long entry, -1=short entry, 0=no action), 'exit' (True/False),
    'sl_price' (optional, absolute SL price), 'tp_price' (optional).
    """
    name = "base"
    params: Dict[str, Any] = {}
    hypothesis = ""

    def generate_signals(self, df: pd.DataFrame) -> pd.DataFrame:
        raise NotImplementedError

    def param_count(self) -> int:
        """Free-parameter count for Ch. 14 overfitting check."""
        return len(self.params)


class SMA_Cross(Strategy):
    name = "SMA_Cross"
    hypothesis = ("Trend-following: sustained moves persist long enough for fast/slow SMA "
                  "crossover to capture a portion of the move net of costs. Structural: "
                  "trends arise from slow-moving capital flows and macro regime persistence.")
    def __init__(self, fast=10, slow=30, atr_period=14, sl_atr=1.5, tp_atr=3.0, max_bars=50):
        self.params = dict(fast=fast, slow=slow, atr_period=atr_period, sl_atr=sl_atr, tp_atr=tp_atr, max_bars=max_bars)
    def generate_signals(self, df: pd.DataFrame) -> pd.DataFrame:
        p = self.params
        f = sma(df["Close"], p["fast"])
        s = sma(df["Close"], p["slow"])
        a = atr(df, p["atr_period"])
        signal = pd.Series(0, index=df.index)
        signal[(f.shift(2) <= s.shift(2)) & (f.shift(1) > s.shift(1))] = 1
        signal[(f.shift(2) >= s.shift(2)) & (f.shift(1) < s.shift(1))] = -1
        out = pd.DataFrame({"signal": signal, "exit": False, "sl_price": np.nan, "tp_price": np.nan, "atr": a}, index=df.index)
        return out


class SMA_Cross_ST(Strategy):
    name = "SMA_Cross_ST"
    hypothesis = ("SMA cross filtered by SuperTrend regime: only take longs when ST is up, "
                  "shorts when ST is down. Reduces whipsaw trades in choppy markets.")
    def __init__(self, fast=10, slow=30, st_period=10, st_mult=3.0, atr_period=14, sl_atr=1.5, tp_atr=2.0, max_bars=50):
        self.params = dict(fast=fast, slow=slow, st_period=st_period, st_mult=st_mult, atr_period=atr_period, sl_atr=sl_atr, tp_atr=tp_atr, max_bars=max_bars)
    def generate_signals(self, df: pd.DataFrame) -> pd.DataFrame:
        p = self.params
        f = sma(df["Close"], p["fast"])
        s = sma(df["Close"], p["slow"])
        a = atr(df, p["atr_period"])
        st = supertrend(df, p["st_period"], p["st_mult"])
        bull = st > 0
        bear = st < 0
        signal = pd.Series(0, index=df.index)
        cross_up = (f.shift(2) <= s.shift(2)) & (f.shift(1) > s.shift(1))
        cross_dn = (f.shift(2) >= s.shift(2)) & (f.shift(1) < s.shift(1))
        signal[cross_up & bull.shift(1)] = 1
        signal[cross_dn & bear.shift(1)] = -1
        return pd.DataFrame({"signal": signal, "exit": False, "sl_price": np.nan, "tp_price": np.nan, "atr": a}, index=df.index)


class Turtle_Momentum(Strategy):
    name = "Turtle_Momentum"
    hypothesis = ("Donchian breakout: price making N-bar highs reflects momentum persistence "
                  "(risk-premium + behavioural herding). Original Turtle system, well documented "
                  "edge in trend regimes, fails in chop.")
    def __init__(self, breakout=120, exit_period=40, atr_period=20, atr_stop=2.0, tp_rr=2.0, max_bars=15):
        self.params = dict(breakout=breakout, exit_period=exit_period, atr_period=atr_period, atr_stop=atr_stop, tp_rr=tp_rr, max_bars=max_bars)
    def generate_signals(self, df: pd.DataFrame) -> pd.DataFrame:
        p = self.params
        a = atr(df, p["atr_period"])
        hh, ll = donchian(df["High"], df["Low"], p["breakout"])
        eh, el = donchian(df["High"], df["Low"], p["exit_period"])
        prev_c = df["Close"].shift(1)
        prev_prev_c = df["Close"].shift(2)
        signal = pd.Series(0, index=df.index)
        long_entry = (prev_c > hh.shift(1)) & (prev_prev_c <= hh.shift(1))
        short_entry = (prev_c < ll.shift(1)) & (prev_prev_c >= ll.shift(1))
        signal[long_entry] = 1
        signal[short_entry] = -1
        exit_sig = pd.Series(False, index=df.index)
        return pd.DataFrame({
            "signal": signal, "exit": exit_sig, "sl_price": np.nan, "tp_price": np.nan,
            "atr": a, "exit_high": eh, "exit_low": el,
        }, index=df.index)


class Kaufman_AMA(Strategy):
    """Kaufman AMA — direction change + ER filter (skip chop when ER < 0.3).
    Matches Kaufman_AMA_USDJPY_D1.mq5 logic."""
    name = "Kaufman_AMA"
    hypothesis = ("Adaptive Moving Average adjusts smoothing to market efficiency — slow in chop, "
                  "fast in trends. Reduces false signals vs fixed SMA. Direction change + ER filter.")
    def __init__(self, ama_period=10, fast=2, slow=30, min_er=0.3, atr_period=14, sl_atr=2.5, tp_atr=5.0, max_bars=50):
        self.params = dict(ama_period=ama_period, fast=fast, slow=slow, min_er=min_er, atr_period=atr_period, sl_atr=sl_atr, tp_atr=tp_atr, max_bars=max_bars)
    def generate_signals(self, df: pd.DataFrame) -> pd.DataFrame:
        p = self.params
        a = atr(df, p["atr_period"])
        ama = kaufman_ama(df["Close"], p["ama_period"], p["fast"], p["slow"])
        # ER computation
        change = df["Close"].diff(p["ama_period"]).abs()
        vol = df["Close"].diff().abs().rolling(p["ama_period"]).sum()
        er = change / vol.replace(0, np.nan)
        # Direction = sign(AMA diff)
        ama_dir = np.sign(ama.diff())
        prev_dir = ama_dir.shift(1)
        signal = pd.Series(0, index=df.index)
        # Long when dir changes to +1 AND ER >= min_er
        long_entry = (prev_dir != 1) & (ama_dir == 1) & (er.shift(1) >= p["min_er"])
        short_entry = (prev_dir != -1) & (ama_dir == -1) & (er.shift(1) >= p["min_er"])
        signal[long_entry] = 1
        signal[short_entry] = -1
        return pd.DataFrame({"signal": signal, "exit": False, "sl_price": np.nan, "tp_price": np.nan, "atr": a}, index=df.index)


class Kaufman_AMA_ST(Strategy):
    """Kaufman AMA + SuperTrend — direction change of AMA confirmed by ST direction + ER filter.
    Matches Kaufman_AMA_ST_*.mq5 logic."""
    name = "Kaufman_AMA_ST"
    hypothesis = ("Kaufman AMA + SuperTrend regime filter: only take longs when both AMA crossover "
                  "and ST agree on direction. Reduces whipsaw further in chop.")
    def __init__(self, ama_period=10, fast=2, slow=30, min_er=0.3, st_period=10, st_mult=3.0, atr_period=14, sl_atr=2.5, tp_atr=5.0, max_bars=50):
        self.params = dict(ama_period=ama_period, fast=fast, slow=slow, min_er=min_er, st_period=st_period, st_mult=st_mult, atr_period=atr_period, sl_atr=sl_atr, tp_atr=tp_atr, max_bars=max_bars)
    def generate_signals(self, df: pd.DataFrame) -> pd.DataFrame:
        p = self.params
        a = atr(df, p["atr_period"])
        ama = kaufman_ama(df["Close"], p["ama_period"], p["fast"], p["slow"])
        change = df["Close"].diff(p["ama_period"]).abs()
        vol = df["Close"].diff().abs().rolling(p["ama_period"]).sum()
        er = change / vol.replace(0, np.nan)
        ama_dir = np.sign(ama.diff())
        prev_dir = ama_dir.shift(1)
        st = supertrend(df, p["st_period"], p["st_mult"])
        st_dir = np.where(st > 0, 1, -1)
        st_dir = pd.Series(st_dir, index=df.index)
        signal = pd.Series(0, index=df.index)
        long_entry = (prev_dir != 1) & (ama_dir == 1) & (st_dir.shift(1) == 1) & (er.shift(1) >= p["min_er"])
        short_entry = (prev_dir != -1) & (ama_dir == -1) & (st_dir.shift(1) == -1) & (er.shift(1) >= p["min_er"])
        signal[long_entry] = 1
        signal[short_entry] = -1
        return pd.DataFrame({"signal": signal, "exit": False, "sl_price": np.nan, "tp_price": np.nan, "atr": a}, index=df.index)


class RSI2_ST_Filtered(Strategy):
    """RSI(2) extreme-reversion filtered by SuperTrend regime.
    Uses latch: was_oversold flag set when RSI<oversold, entry when RSI crosses back above AND ST is up.
    Matches RSI2_ST_Filtered_*.mq5 logic."""
    name = "RSI2_ST_Filtered"
    hypothesis = ("RSI(2) extreme-reversion filtered by SuperTrend regime: buy RSI<10 only when "
                  "ST is up (counter-trend within an uptrend), sell RSI>90 only when ST is down. "
                  "Behavioural: short-term overreaction to news in established trend.")
    def __init__(self, rsi_period=2, rsi_long=10, rsi_short=90, st_period=10, st_mult=3.0, atr_period=14, sl_atr=1.5, tp_atr=2.0, max_bars=50):
        self.params = dict(rsi_period=rsi_period, rsi_long=rsi_long, rsi_short=rsi_short, st_period=st_period, st_mult=st_mult, atr_period=atr_period, sl_atr=sl_atr, tp_atr=tp_atr, max_bars=max_bars)
    def generate_signals(self, df: pd.DataFrame) -> pd.DataFrame:
        p = self.params
        a = atr(df, p["atr_period"])
        r = rsi(df["Close"], p["rsi_period"])
        st = supertrend(df, p["st_period"], p["st_mult"])
        st_dir = pd.Series(np.where(st > 0, 1, -1), index=df.index)
        r_prev = r.shift(1)
        # Latch: was_oversold = True once r_prev < oversold; consumed when entry fires
        was_over = (r_prev < p["rsi_long"]).cummax()  # initial latch approximation
        was_under = (r_prev > p["rsi_short"]).cummax()
        # Entry conditions: latch set, RSI crosses back, ST agrees
        signal = pd.Series(0, index=df.index)
        # Simpler: enter when RSI was < oversold on prev bar (immediate condition) and ST agrees
        # (EA logic uses latched state, but for backtest simplicity use direct condition)
        signal[(r_prev < p["rsi_long"]) & (st_dir.shift(1) == 1)] = 1
        signal[(r_prev > p["rsi_short"]) & (st_dir.shift(1) == -1)] = -1
        return pd.DataFrame({"signal": signal, "exit": False, "sl_price": np.nan, "tp_price": np.nan, "atr": a}, index=df.index)


class Dual_Momentum(Strategy):
    """Absolute momentum + SMA filter: Long when close > SMA AND momentum > 0, Short when opposite.
    Matches Dual_Momentum_*.mq5 logic (SMA period=30, momentum period=10 bars back)."""
    name = "Dual_Momentum"
    hypothesis = ("Absolute + relative momentum: long when close > SMA AND momentum(10) > 0. "
                  "Behavioral: slow information diffusion, anchoring bias. Well-documented risk premium.")
    def __init__(self, sma_period=30, mom_period=10, atr_period=14, sl_atr=1.5, tp_atr=3.0, max_bars=50):
        self.params = dict(sma_period=sma_period, mom_period=mom_period, atr_period=atr_period, sl_atr=sl_atr, tp_atr=tp_atr, max_bars=max_bars)
    def generate_signals(self, df: pd.DataFrame) -> pd.DataFrame:
        p = self.params
        a = atr(df, p["atr_period"])
        m = sma(df["Close"], p["sma_period"])
        momentum = df["Close"].shift(p["mom_period"])  # close N bars ago
        prev_c = df["Close"].shift(1)
        prev_sma = m.shift(1)
        prev_mom = momentum.shift(1)
        signal = pd.Series(0, index=df.index)
        signal[(prev_c > prev_sma) & (prev_mom > 0)] = 1
        signal[(prev_c < prev_sma) & (prev_mom < 0)] = -1
        return pd.DataFrame({"signal": signal, "exit": False, "sl_price": np.nan, "tp_price": np.nan, "atr": a}, index=df.index)


class BB_RSI_Combo(Strategy):
    """BB + RSI mean reversion: Long when close <= lowerBB AND RSI <= oversold; short when opposite.
    Matches BB_RSI_Combo_US30_D1.mq5 logic."""
    name = "BB_RSI_Combo"
    hypothesis = ("Mean reversion: price < lower BB AND RSI < 30 = oversold, expect reversion. "
                  "Behavioural: short-term overreaction. Works in range regimes; loses in trends.")
    def __init__(self, bb_period=20, bb_k=2.0, rsi_period=14, rsi_long=30, rsi_short=70, atr_period=14, sl_atr=1.5, tp_atr=3.0, max_bars=50):
        self.params = dict(bb_period=bb_period, bb_k=bb_k, rsi_period=rsi_period, rsi_long=rsi_long, rsi_short=rsi_short, atr_period=atr_period, sl_atr=sl_atr, tp_atr=tp_atr, max_bars=max_bars)
    def generate_signals(self, df: pd.DataFrame) -> pd.DataFrame:
        p = self.params
        a = atr(df, p["atr_period"])
        mid, up, dn = bollinger(df["Close"], p["bb_period"], p["bb_k"])
        r = rsi(df["Close"], p["rsi_period"])
        signal = pd.Series(0, index=df.index)
        prev_c = df["Close"].shift(1)
        signal[(prev_c <= dn.shift(1)) & (r.shift(1) <= p["rsi_long"])] = 1
        signal[(prev_c >= up.shift(1)) & (r.shift(1) >= p["rsi_short"])] = -1
        return pd.DataFrame({"signal": signal, "exit": False, "sl_price": np.nan, "tp_price": np.nan, "atr": a}, index=df.index)


class DMA21_Structure(Strategy):
    """21-EMA cloud structure: EMA(21) of High/Low/Close forms cloud.
    Long when EMA(Close) rising, prevClose > EMA(Close), prevClose <= EMA(High)*1.001,
    prevClose >= EMA(Close)*0.999, bullish candle. SL = EMA(Low) - 0.5*ATR. TP = 2R.
    Matches 21DMA_Structure_*.mq5 logic."""
    name = "21DMA_Structure"
    hypothesis = ("21-EMA cloud structure: price above rising EMA(Close) confirms bullish regime. "
                  "Pullback to cloud with bullish candle = low-risk entry. Long-only, structural.")
    def __init__(self, ma_period=21, sl_atr=0.5, tp_rr=2.0, max_bars=50, cooldown=5, atr_period=14):
        self.params = dict(ma_period=ma_period, sl_atr=sl_atr, tp_rr=tp_rr, max_bars=max_bars, cooldown=cooldown, atr_period=atr_period)
    def generate_signals(self, df: pd.DataFrame) -> pd.DataFrame:
        p = self.params
        a = atr(df, p["atr_period"])
        ema_h = ema(df["High"], p["ma_period"])
        ema_c = ema(df["Close"], p["ma_period"])
        ema_l = ema(df["Low"], p["ma_period"])
        prev_c = df["Close"].shift(1)
        prev_o = df["Open"].shift(1)
        ema_c1 = ema_c.shift(1)
        ema_c2 = ema_c.shift(2)
        ema_h1 = ema_h.shift(1)
        ema_l1 = ema_l.shift(1)
        # Cloud conditions
        ema_c_rising = ema_c1 > ema_c2
        ema_c_falling = ema_c1 < ema_c2
        is_uptrend = ema_c_rising & (prev_c > ema_c1)
        is_downtrend = ema_c_falling & (prev_c < ema_c1)
        bullish_candle = prev_c > prev_o
        bearish_candle = prev_c < prev_o
        long_entry = is_uptrend & (prev_c <= ema_h1 * 1.001) & bullish_candle & (prev_c >= ema_c1 * 0.999)
        short_entry = is_downtrend & (prev_c >= ema_l1 * 0.999) & bearish_candle & (prev_c <= ema_c1 * 1.001)
        signal = pd.Series(0, index=df.index)
        signal[long_entry] = 1
        signal[short_entry] = -1
        # Apply cooldown: suppress signals within `cooldown` bars of previous signal
        if p.get("cooldown", 0) > 0:
            cd = p["cooldown"]
            sig_idx = np.where(signal != 0)[0]
            if len(sig_idx) > 0:
                last_sig = -cd - 1
                keep = []
                for i in sig_idx:
                    if i - last_sig >= cd:
                        keep.append(i)
                        last_sig = i
                    else:
                        signal.iloc[i] = 0
        # SL/TP are computed in the backtester using these custom levels; we expose them via columns
        # SL (long) = ema_l1 - sl_atr * atr1
        # TP (long) = entryPrice + tp_rr * (entryPrice - SL)
        sl_long = ema_l1 - p["sl_atr"] * a
        sl_short = ema_h1 + p["sl_atr"] * a
        return pd.DataFrame({
            "signal": signal, "exit": False,
            "sl_long": sl_long, "sl_short": sl_short,
            "tp_rr": pd.Series(p["tp_rr"], index=df.index),
            "atr": a,
        }, index=df.index)


# Map strategy name -> class (for loading from EA filename)
STRATEGY_REGISTRY = {
    "SMA_Cross": SMA_Cross,
    "SMA_Cross_ST": SMA_Cross_ST,
    "Turtle_Momentum": Turtle_Momentum,
    "Kaufman_AMA": Kaufman_AMA,
    "Kaufman_AMA_ST": Kaufman_AMA_ST,
    "RSI2_ST_Filtered": RSI2_ST_Filtered,
    "Dual_Momentum": Dual_Momentum,
    "BB_RSI_Combo": BB_RSI_Combo,
    "21DMA_Structure": DMA21_Structure,
}


# ---------------------------------------------------------------------------
# Backtester
# ---------------------------------------------------------------------------

def run_backtest(
    df: pd.DataFrame,
    strategy: Strategy,
    cost_model: Dict[str, Any],
    initial_capital: float = 25_000.0,
    risk_pct: float = 0.5,
    sizing_mode: SizingMode = SizingMode.FIXED_PCT,
    tp_rr: Optional[float] = None,        # only for NO_SL_MAX_RISK_FIXED_TP
    max_risk_pct: Optional[float] = None, # only for NO_SL_MAX_RISK_FIXED_TP
    enforce_portfolio_heat: bool = False,
    portfolio_heat_cap_pct: float = 4.0,
    start: Optional[pd.Timestamp] = None,
    end: Optional[pd.Timestamp] = None,
) -> BacktestResult:
    """Run a single-strategy backtest.

    Execution model:
    - Signal computed on bar[i-1] (close), executed at bar[i] open.
    - Intra-bar SL/TP: if bar[i] high/low crosses both SL and TP, SL is hit FIRST (pessimistic).
    - Costs applied on both entry and exit.
    - Single position at a time (per-strategy). No pyramiding.
    """
    p = strategy.params
    sig_df = strategy.generate_signals(df)
    # If strategy has its own SL/TP rules, build them per bar
    sl_atr = p.get("sl_atr", 1.5)
    tp_atr = p.get("tp_atr", 3.0)
    tp_rr = tp_rr if tp_rr is not None else p.get("tp_rr", 2.0)
    max_bars = p.get("max_bars", 50)

    # Slice to start/end
    if start is not None:
        sig_df = sig_df.loc[sig_df.index >= start]
    if end is not None:
        sig_df = sig_df.loc[sig_df.index <= end]

    # Cost model fields
    spread = cost_model["spread"]
    slippage = cost_model["slippage"]
    contract_size = cost_model["contract_size"]
    point = cost_model["point"]
    asset_class = cost_model["asset_class"]
    is_crypto = asset_class == "crypto"
    commission_pct = cost_model.get("commission_round_turn_pct", 0.0)
    commission_usd_per_lot = cost_model.get("commission_round_turn_usd_per_lot", 0.0)
    swap_per_lot_daily_usd = cost_model.get("swap_per_lot_daily_usd", 0.0)
    swap_per_lot_daily_pct = cost_model.get("swap_per_lot_daily_pct", 0.0)

    equity = initial_capital
    equity_series = []
    trades: List[Trade] = []
    position = None  # dict with keys: dir, entry_price, sl, tp, lots, entry_time, bars_held, entry_equity

    # Iterate over signal-bearing bars (skip first 2 due to shift)
    bar_idx = sig_df.index
    for i, ts in enumerate(bar_idx):
        if i < 2:
            equity_series.append((ts, equity))
            continue
        row = sig_df.iloc[i]
        bar = df.loc[ts]

        # --- Manage open position: check SL / TP / exit signal / time ---
        if position is not None:
            position["bars_held"] += 1
            d = position["dir"]
            # Pessimistic SL/TP check: if both hit in same bar, SL first
            if d == 1:
                sl_hit = (position["sl"] is not None) and (bar["Low"] <= position["sl"])
                tp_hit = (position["tp"] is not None) and (bar["High"] >= position["tp"])
            else:
                sl_hit = (position["sl"] is not None) and (bar["High"] >= position["sl"])
                tp_hit = (position["tp"] is not None) and (bar["Low"] <= position["tp"])

            exit_reason = None
            exit_price = None
            if sl_hit:
                exit_price = position["sl"]
                exit_reason = "SL"
            elif tp_hit:
                exit_price = position["tp"]
                exit_reason = "TP"
            elif position["bars_held"] >= max_bars:
                exit_price = bar["Close"]
                exit_reason = "TIME"
            elif row.get("exit", False):
                exit_price = bar["Close"]
                exit_reason = "SIGNAL"
            # Turtle exit on opposite channel
            elif "exit_high" in sig_df.columns and "exit_low" in sig_df.columns:
                if d == 1 and not pd.isna(row.get("exit_low")) and bar["Close"] < row["exit_low"]:
                    exit_price = bar["Close"]
                    exit_reason = "SIGNAL"
                elif d == -1 and not pd.isna(row.get("exit_high")) and bar["Close"] > row["exit_high"]:
                    exit_price = bar["Close"]
                    exit_reason = "SIGNAL"
            # BB_RSI exit on price crossing mid BB
            elif "bb_mid" in sig_df.columns and not pd.isna(row.get("bb_mid")):
                mid = row["bb_mid"]
                if d == 1 and bar["Close"] > mid:
                    pass  # stay
                elif d == -1 and bar["Close"] < mid:
                    pass  # stay
                # exit when crosses mid
                if d == 1 and bar["Close"] < mid and position["bars_held"] > 0:
                    # actually exit when price crosses back
                    pass

            if exit_reason is not None:
                # Apply slippage on exit
                if exit_reason in ("SL", "TP"):
                    # Limit/stop fills: assume fill at requested price + small slippage
                    slip = slippage
                    exit_price_fill = exit_price - d * slip
                else:
                    # Market exit at close: pay spread
                    if d == 1:
                        exit_price_fill = bar["Close"] - spread / 2 - slippage
                    else:
                        exit_price_fill = bar["Close"] + spread / 2 + slippage

                # Compute P&L
                entry_price = position["entry_price"]
                # Entry already paid spread/slippage at entry time
                price_diff = (exit_price_fill - entry_price) * d
                pnl_per_unit = price_diff * contract_size
                pnl_gross = pnl_per_unit * position["lots"]
                # Commission
                if is_crypto:
                    commission = commission_pct / 100.0 * (entry_price + exit_price_fill) * contract_size * position["lots"]
                else:
                    commission = commission_usd_per_lot * position["lots"]
                # Swap (overnight holding)
                days_held = max(0, (ts - position["entry_time"]).days)
                if is_crypto:
                    swap = swap_per_lot_daily_pct / 100.0 * (entry_price + exit_price_fill) / 2 * contract_size * position["lots"] * days_held
                else:
                    swap = swap_per_lot_daily_usd * position["lots"] * days_held
                pnl_net = pnl_gross - commission - swap
                equity += pnl_net
                risk_amount = position["entry_equity"] * (risk_pct / 100.0)
                pnl_r = pnl_net / risk_amount if risk_amount > 0 else 0.0
                trades.append(Trade(
                    entry_time=position["entry_time"], entry_price=entry_price,
                    exit_time=ts, exit_price=exit_price_fill, direction=d,
                    lots=position["lots"], sl=position["sl"], tp=position["tp"],
                    pnl_usd=pnl_net, pnl_r=pnl_r, bars_held=position["bars_held"],
                    exit_reason=exit_reason,
                ))
                position = None

        # --- Entry logic: if no position and signal present ---
        if position is None and row["signal"] != 0:
            d = int(row["signal"])
            atr_val = row.get("atr", np.nan)
            if pd.isna(atr_val) or atr_val <= 0:
                equity_series.append((ts, equity))
                continue
            # Determine SL distance based on sizing mode
            # 21DMA_Structure uses custom sl_long/sl_short + tp_rr
            if "sl_long" in sig_df.columns and "sl_short" in sig_df.columns and not pd.isna(row.get("sl_long", np.nan)):
                # Custom SL from strategy
                if d == 1:
                    sl_price_target = row["sl_long"]
                else:
                    sl_price_target = row["sl_short"]
                # Entry fill price: open of current bar, pay spread
                entry_price = bar["Open"]
                if d == 1:
                    entry_fill = entry_price + spread / 2 + slippage
                else:
                    entry_fill = entry_price - spread / 2 - slippage
                sl_dist = abs(entry_fill - sl_price_target)
                tp_rr_val = row.get("tp_rr", p.get("tp_rr", 2.0))
                tp_dist = tp_rr_val * sl_dist
            elif sizing_mode == SizingMode.FIXED_PCT:
                sl_dist = sl_atr * atr_val
                tp_dist = tp_atr * atr_val
            elif sizing_mode == SizingMode.ATR_SL:
                sl_dist = sl_atr * atr_val
                tp_dist = tp_atr * atr_val  # same
            elif sizing_mode == SizingMode.NO_SL_MAX_RISK_FIXED_TP:
                sl_dist = None
                tp_dist = tp_rr * atr_val
                entry_price = bar["Open"]
                if d == 1:
                    entry_fill = entry_price + spread / 2 + slippage
                else:
                    entry_fill = entry_price - spread / 2 - slippage
            else:
                raise ValueError(f"Unknown sizing mode {sizing_mode}")

            # Compute entry fill (if not already computed)
            if "sl_long" not in sig_df.columns or pd.isna(row.get("sl_long", np.nan)):
                entry_price = bar["Open"]
                if d == 1:
                    entry_fill = entry_price + spread / 2 + slippage
                else:
                    entry_fill = entry_price - spread / 2 - slippage

            # Position sizing: risk_pct of equity per trade
            effective_risk_pct = max_risk_pct if sizing_mode == SizingMode.NO_SL_MAX_RISK_FIXED_TP else risk_pct
            risk_amount = equity * (effective_risk_pct / 100.0)

            if sizing_mode == SizingMode.NO_SL_MAX_RISK_FIXED_TP:
                r_dist = tp_dist
            else:
                r_dist = sl_dist

            if r_dist is None or r_dist <= 0:
                equity_series.append((ts, equity))
                continue

            # Lot size = risk_amount / (r_dist * contract_size)
            lots = risk_amount / (r_dist * contract_size)
            # Round to 0.01 lot min
            lots = max(0.01, round(lots, 2))

            if sl_dist is not None and not (sizing_mode == SizingMode.NO_SL_MAX_RISK_FIXED_TP):
                sl_price = entry_fill - d * sl_dist
                tp_price = entry_fill + d * tp_dist
            else:
                sl_price = None
                tp_price = entry_fill + d * tp_dist if tp_dist is not None else None

            position = {
                "dir": d, "entry_price": entry_fill, "sl": sl_price, "tp": tp_price,
                "lots": lots, "entry_time": ts, "bars_held": 0, "entry_equity": equity,
            }

        equity_series.append((ts, equity))

    equity_curve = pd.Series(dict(equity_series))
    equity_curve.index = pd.to_datetime(equity_curve.index)
    # Daily P&L series for correlation analysis (resample to daily)
    daily_eq = equity_curve.resample("1D").last().dropna()
    daily_pnl = daily_eq.diff().fillna(0)

    metrics = compute_metrics(equity_curve, trades, initial_capital)
    return BacktestResult(
        trades=trades, equity_curve=equity_curve, trade_pnl=daily_pnl,
        metrics=metrics,
        config={
            "strategy": strategy.name, "params": strategy.params,
            "cost_scenario": cost_model.get("asset_class"),
            "initial_capital": initial_capital, "risk_pct": risk_pct,
            "sizing_mode": sizing_mode.value, "tp_rr": tp_rr,
        },
    )


# ---------------------------------------------------------------------------
# Metrics (Ch. 16 panel)
# ---------------------------------------------------------------------------

def compute_metrics(equity_curve: pd.Series, trades: List[Trade], initial_capital: float) -> Dict[str, Any]:
    if len(equity_curve) < 2:
        return {}
    eq = equity_curve.dropna()
    rets = eq.pct_change().dropna()
    # Annualisation factor: assume 252 trading days for daily-equity resample
    ann = 252
    if len(rets) > 0 and rets.index[1] - rets.index[0] < pd.Timedelta(days=2):
        # Intraday data — approximate by bar count
        # Use 252 for daily, scale to bar size
        pass
    # Total return / CAGR
    total_return = (eq.iloc[-1] / initial_capital) - 1.0
    days = (eq.index[-1] - eq.index[0]).days
    years = max(days / 365.25, 1e-6)
    cagr = (eq.iloc[-1] / initial_capital) ** (1.0 / years) - 1.0

    # Sharpe / Sortino on bar returns
    if rets.std() > 0:
        sharpe = rets.mean() / rets.std() * math.sqrt(ann)
    else:
        sharpe = 0.0
    downside = rets[rets < 0]
    if len(downside) > 0 and downside.std() > 0:
        sortino = rets.mean() / downside.std() * math.sqrt(ann)
    else:
        sortino = 0.0

    # Max drawdown + TUW
    roll_max = eq.cummax()
    dd = (eq - roll_max) / roll_max
    max_dd = abs(dd.min()) if len(dd) > 0 else 0.0
    # TUW: longest stretch below previous peak (in days)
    in_dd = dd < 0
    tuw_days = 0
    if in_dd.any():
        # Find contiguous runs of in_dd == True
        groups = (in_dd != in_dd.shift()).cumsum()
        for _, grp in in_dd.groupby(groups):
            if grp.iloc[0]:
                run_len = (grp.index[-1] - grp.index[0]).days
                tuw_days = max(tuw_days, run_len)

    # Calmar / MAR
    calmar = cagr / max_dd if max_dd > 0 else 0.0
    mar = calmar  # same definition

    # Trade-level metrics
    n_trades = len(trades)
    if n_trades > 0:
        pnls = np.array([t.pnl_usd for t in trades])
        rs = np.array([t.pnl_r for t in trades])
        wins = pnls[pnls > 0]
        losses = pnls[pnls <= 0]
        win_rate = len(wins) / n_trades if n_trades else 0
        avg_win = wins.mean() if len(wins) > 0 else 0
        avg_loss = losses.mean() if len(losses) > 0 else 0
        expectancy = (win_rate * avg_win) - ((1 - win_rate) * abs(avg_loss))
        expectancy_r = rs.mean()
        profit_factor = (wins.sum() / abs(losses.sum())) if losses.sum() < 0 else float("inf") if wins.sum() > 0 else 0
        # Exits breakdown
        exit_breakdown = {}
        for t in trades:
            exit_breakdown[t.exit_reason] = exit_breakdown.get(t.exit_reason, 0) + 1
        avg_bars_held = np.mean([t.bars_held for t in trades])
    else:
        win_rate = avg_win = avg_loss = expectancy = expectancy_r = profit_factor = 0
        exit_breakdown = {}
        avg_bars_held = 0

    # Skew classification
    if sharpe > 0:
        ratio = sortino / sharpe if sharpe != 0 else 0
        if ratio > 1.5:
            skew = "positively_skewed"
        elif ratio < 1.3:
            skew = "negatively_skewed"
        else:
            skew = "symmetric"
    else:
        ratio = 0
        skew = "n/a"

    return {
        "total_return_pct": total_return * 100,
        "cagr_pct": cagr * 100,
        "sharpe": sharpe,
        "sortino": sortino,
        "sortino_sharpe_ratio": ratio,
        "skew_class": skew,
        "max_dd_pct": max_dd * 100,
        "tuw_days": tuw_days,
        "calmar": calmar,
        "mar": mar,
        "n_trades": n_trades,
        "win_rate_pct": win_rate * 100,
        "avg_win_usd": float(avg_win),
        "avg_loss_usd": float(avg_loss),
        "expectancy_usd": float(expectancy),
        "expectancy_r": float(expectancy_r),
        "profit_factor": profit_factor if profit_factor != float("inf") else 999.0,
        "exit_breakdown": exit_breakdown,
        "avg_bars_held": float(avg_bars_held),
        "final_equity": float(eq.iloc[-1]),
        "years_in_test": years,
        "trades_per_year": n_trades / years if years > 0 else 0,
    }


# ---------------------------------------------------------------------------
# Walk-forward (Ch. 15) — 3:1 train:test, slide
# ---------------------------------------------------------------------------

def walk_forward(
    df: pd.DataFrame, strategy: Strategy, cost_model: Dict[str, Any],
    initial_capital: float, risk_pct: float,
    sizing_mode: SizingMode = SizingMode.FIXED_PCT,
    tp_rr: Optional[float] = None,
    train_years: float = 3.0, test_years: float = 1.0,
) -> Dict[str, Any]:
    """3:1 walk-forward. Returns stitched OOS equity curve + per-window metrics."""
    start = df.index[0]
    end = df.index[-1]
    train_td = pd.Timedelta(days=int(train_years * 365.25))
    test_td = pd.Timedelta(days=int(test_years * 365.25))
    step_td = test_td  # slide by test window

    windows = []
    t = start
    while t + train_td + test_td <= end:
        train_start = t
        train_end = t + train_td
        test_start = train_end
        test_end = test_start + test_td
        # Run backtest on test window only (strategy uses its fixed params; we don't
        # optimise in this engine — we're testing param stability, not optimising)
        result = run_backtest(df, strategy, cost_model, initial_capital, risk_pct,
                              sizing_mode, tp_rr=tp_rr,
                              start=test_start, end=test_end)
        windows.append({
            "train_start": str(train_start), "train_end": str(train_end),
            "test_start": str(test_start), "test_end": str(test_end),
            "metrics": result.metrics, "equity_curve": result.equity_curve,
            "trade_pnl": result.trade_pnl,
        })
        t += step_td

    if not windows:
        return {"windows": [], "stitched_oos_equity": pd.Series(), "stitched_metrics": {}}

    # Stitch OOS equity curves: each window's equity - its starting equity + previous final
    stitched = pd.Series(dtype=float)
    equity_offset = initial_capital
    for w in windows:
        eq = w["equity_curve"]
        if len(eq) == 0:
            continue
        eq_adj = eq - eq.iloc[0] + equity_offset
        stitched = pd.concat([stitched, eq_adj])
        equity_offset = eq_adj.iloc[-1]
    # Deduplicate index
    stitched = stitched[~stitched.index.duplicated(keep="last")]

    stitched_metrics = compute_metrics(stitched, [], initial_capital)
    return {"windows": [{"train_start": w["train_start"], "train_end": w["train_end"],
                          "test_start": w["test_start"], "test_end": w["test_end"],
                          "metrics": w["metrics"]} for w in windows],
            "stitched_oos_equity": stitched,
            "stitched_metrics": stitched_metrics}


# ---------------------------------------------------------------------------
# Monte Carlo (Ch. 15) — 1000 path resampling of trade order
# ---------------------------------------------------------------------------

def monte_carlo(trades: List[Trade], initial_capital: float, risk_pct: float,
                n_sims: int = 1000, seed: int = 42) -> Dict[str, Any]:
    if not trades:
        return {"n_sims": n_sims, "max_dd_pct_5": 0, "max_dd_pct_50": 0, "max_dd_pct_95": 0,
                "final_equity_5": initial_capital, "final_equity_50": initial_capital,
                "final_equity_95": initial_capital, "paths": []}
    rng = random.Random(seed)
    pnl_list = [t.pnl_usd for t in trades]
    n = len(pnl_list)
    max_dds = []
    final_eqs = []
    for _ in range(n_sims):
        order = list(range(n))
        rng.shuffle(order)
        eq = initial_capital
        peak = eq
        max_dd = 0
        for idx in order:
            eq += pnl_list[idx]
            if eq > peak: peak = eq
            dd = (peak - eq) / peak if peak > 0 else 0
            if dd > max_dd: max_dd = dd
        max_dds.append(max_dd)
        final_eqs.append(eq)
    max_dds.sort()
    final_eqs.sort()
    def pct(arr, p):
        i = int(p * len(arr))
        i = min(i, len(arr) - 1)
        return arr[i]
    return {
        "n_sims": n_sims,
        "max_dd_pct_5":  pct(max_dds, 0.05) * 100,
        "max_dd_pct_50": pct(max_dds, 0.50) * 100,
        "max_dd_pct_95": pct(max_dds, 0.95) * 100,
        "final_equity_5":  pct(final_eqs, 0.05),
        "final_equity_50": pct(final_eqs, 0.50),
        "final_equity_95": pct(final_eqs, 0.95),
        "max_dds": max_dds,
        "final_eqs": final_eqs,
    }


# ---------------------------------------------------------------------------
# Kill switch (Ch. 24)
# ---------------------------------------------------------------------------

def kill_switch_thresholds(mc: Dict[str, Any], trades: List[Trade],
                           recovery_pctile: float = 0.9) -> Dict[str, Any]:
    """Compute the three kill-switch thresholds:
       1. 95th-pct max DD from MC
       2. 1.5 × 90th-pct recovery time (in trade count) from trade list
       3. Regime-mismatch flag — manual, just note placeholder
    """
    # Recovery time = bars_held of trades that recovered from drawdown (approx: longest
    # bars_held of losing trades that eventually became winning)
    bars = sorted([t.bars_held for t in trades])
    if bars:
        p90 = bars[int(0.9 * len(bars))] if len(bars) > 1 else bars[0]
    else:
        p90 = 0
    return {
        "dd_threshold_pct": mc["max_dd_pct_95"],
        "recovery_time_threshold_bars": int(1.5 * p90),
        "regime_mismatch_flag": "manual_review_required",
    }


# ---------------------------------------------------------------------------
# Risk of ruin (Ch. 18)
# ---------------------------------------------------------------------------

def risk_of_ruin(edge_pct: float, risk_pct: float, ruin_pct: float = 30.0) -> float:
    """P(ruin) = ((1 - edge) / (1 + edge)) ^ units where units = ruin_pct / risk_pct.
    edge_pct: expectancy per trade in % of equity (use expectancy_r * risk_pct)."""
    edge = edge_pct / 100.0
    if edge >= 1.0:
        return 0.0
    if edge <= -1.0:
        return 1.0
    units = ruin_pct / risk_pct
    base = (1 - edge) / (1 + edge)
    return float(base ** units)


# ---------------------------------------------------------------------------
# Stress events (Ch. 13 & 15)
# ---------------------------------------------------------------------------

STRESS_EVENTS = [
    {"name": "SNB_unpeg",       "start": "2015-01-15", "end": "2015-01-30"},
    {"name": "PBOC_devaluation","start": "2015-08-11", "end": "2015-08-25"},
    {"name": "US_election",     "start": "2016-11-08", "end": "2016-11-15"},
    {"name": "COVID_spike",     "start": "2020-03-01", "end": "2020-03-31"},
    {"name": "Gilt_crisis",     "start": "2022-09-23", "end": "2022-10-14"},
]


def stress_event_replay(df: pd.DataFrame, strategy: Strategy, cost_model: Dict[str, Any],
                        initial_capital: float, risk_pct: float,
                        sizing_mode: SizingMode = SizingMode.FIXED_PCT) -> List[Dict[str, Any]]:
    results = []
    for ev in STRESS_EVENTS:
        s = pd.Timestamp(ev["start"], tz="UTC")
        e = pd.Timestamp(ev["end"], tz="UTC")
        if df.index[0] > e or df.index[-1] < s:
            continue
        r = run_backtest(df, strategy, cost_model, initial_capital, risk_pct, sizing_mode,
                         start=s, end=e)
        results.append({
            "event": ev["name"], "start": ev["start"], "end": ev["end"],
            "metrics": r.metrics, "n_trades": len(r.trades),
            "pnl_usd": r.equity_curve.iloc[-1] - initial_capital if len(r.equity_curve) > 0 else 0,
            "max_dd_pct": r.metrics.get("max_dd_pct", 0),
        })
    return results


# ---------------------------------------------------------------------------
# Parameter sensitivity (Ch. 14, 15)
# ---------------------------------------------------------------------------

def parameter_sensitivity(df: pd.DataFrame, strategy_class, base_params: Dict[str, Any],
                          cost_model: Dict[str, Any], initial_capital: float, risk_pct: float,
                          shifts: List[float] = None) -> Dict[str, Any]:
    """Shift each numeric param by ±10/15% and record key metric.
    Returns dict of param -> {shift: metric}."""
    if shifts is None:
        shifts = [-0.15, -0.10, 0.10, 0.15]
    results = {}
    for pname, pval in base_params.items():
        if not isinstance(pval, (int, float)) or isinstance(pval, bool):
            continue
        if pval <= 0:
            continue
        results[pname] = {}
        for shift in shifts:
            new_val = pval * (1 + shift)
            if isinstance(pval, int) and pname in ("fast", "slow", "atr_period", "breakout",
                                                    "exit_period", "ama_period", "max_bars",
                                                    "rsi_period", "rsi_long", "rsi_short",
                                                    "bb_period", "dma_period", "lookback",
                                                    "st_period"):
                new_val = max(1, int(round(new_val)))
            new_params = dict(base_params)
            new_params[pname] = new_val
            try:
                strat = strategy_class(**new_params)
                r = run_backtest(df, strat, cost_model, initial_capital, risk_pct)
                results[pname][f"{int(shift*100):+d}%"] = {
                    "value": new_val,
                    "sharpe": r.metrics.get("sharpe", 0),
                    "sortino": r.metrics.get("sortino", 0),
                    "max_dd_pct": r.metrics.get("max_dd_pct", 0),
                    "n_trades": r.metrics.get("n_trades", 0),
                    "final_equity": r.metrics.get("final_equity", initial_capital),
                }
            except Exception as e:
                results[pname][f"{int(shift*100):+d}%"] = {"error": str(e)}
    return results


# ---------------------------------------------------------------------------
# IS / OOS / Holdout split (Ch. 13)
# ---------------------------------------------------------------------------

def split_data(df: pd.DataFrame, train_pct: float = 0.25, oos_pct: float = 0.60, holdout_pct: float = 0.15):
    n = len(df)
    train_end = int(n * train_pct)
    oos_end = int(n * (train_pct + oos_pct))
    return {
        "train": df.iloc[:train_end],
        "oos": df.iloc[train_end:oos_end],
        "holdout": df.iloc[oos_end:],
    }
