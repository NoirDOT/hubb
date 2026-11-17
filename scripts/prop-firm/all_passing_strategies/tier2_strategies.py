"""
Tier-2 strategy archetypes — 8 new from 2b (London Momentum, Momentum Acceleration,
NY Reversal, Price-Time Confluence, Seasonal Trend, Session Overlap Trend,
Time-Price Cycle, TokyoFix Breakout) and 6 new from 2c (bb_ma_exit, gap_fill,
vwap_reversion, williams_r, inside_bar_breakout, pivot_reversion).

All inherit from engine.Strategy. Filter language implemented as SymbolFilter
class that parses the rule strings from strategy_rules_data.json.
"""
from __future__ import annotations
import math
import numpy as np
import pandas as pd
from engine import (
    Strategy, sma, ema, atr, rsi, bollinger, donchian, kaufman_ama, supertrend
)


# ---------------------------------------------------------------------------
# Indicator helpers (additions to engine)
# ---------------------------------------------------------------------------

def adx(df: pd.DataFrame, n: int = 14) -> pd.Series:
    """Average Directional Index. Returns ADX series."""
    h, l, c = df["High"], df["Low"], df["Close"]
    up = h.diff()
    down = -l.diff()
    plus_dm = pd.Series(np.where((up > down) & (up > 0), up, 0), index=df.index)
    minus_dm = pd.Series(np.where((down > up) & (down > 0), down, 0), index=df.index)
    tr = pd.concat([(h - l), (h - c.shift(1)).abs(), (l - c.shift(1)).abs()], axis=1).max(axis=1)
    atr_ = tr.ewm(alpha=1/n, adjust=False).mean()
    plus_di = 100 * (plus_dm.ewm(alpha=1/n, adjust=False).mean() / atr_.replace(0, np.nan))
    minus_di = 100 * (minus_dm.ewm(alpha=1/n, adjust=False).mean() / atr_.replace(0, np.nan))
    dx = 100 * (plus_di - minus_di).abs() / (plus_di + minus_di).replace(0, np.nan)
    return dx.ewm(alpha=1/n, adjust=False).mean()


def stochastic(c: pd.Series, h: pd.Series, l: pd.Series, k_period: int = 14, d_period: int = 3) -> pd.Series:
    """Stochastic oscillator %K."""
    hh = h.rolling(k_period).max()
    ll = l.rolling(k_period).min()
    k = 100 * (c - ll) / (hh - ll).replace(0, np.nan)
    return k.rolling(d_period).mean()  # smoothed %K (a.k.a. %D)


def macd(c: pd.Series, fast: int = 12, slow: int = 26, signal: int = 9):
    """MACD. Returns (line, signal, histogram)."""
    ema_fast = c.ewm(span=fast, adjust=False).mean()
    ema_slow = c.ewm(span=slow, adjust=False).mean()
    line = ema_fast - ema_slow
    sig = line.ewm(span=signal, adjust=False).mean()
    return line, sig, line - sig


def roc(c: pd.Series, n: int) -> pd.Series:
    """Rate of change as percentage."""
    return (c - c.shift(n)) / c.shift(n).replace(0, np.nan) * 100


def vwap(df: pd.DataFrame, n: int = 20) -> pd.Series:
    """Volume-weighted average price (rolling window)."""
    tp = (df["High"] + df["Low"] + df["Close"]) / 3
    vol = df["Volume"].replace(0, 1)
    return (tp * vol).rolling(n).sum() / vol.rolling(n).sum()


def williams_r(c: pd.Series, h: pd.Series, l: pd.Series, n: int = 14) -> pd.Series:
    """Williams %R. Range: -100 to 0."""
    hh = h.rolling(n).max()
    ll = l.rolling(n).min()
    return -100 * (hh - c) / (hh - ll).replace(0, np.nan)


def r_squared(c: pd.Series, n: int = 20) -> pd.Series:
    """Rolling R² of linear regression of close vs index."""
    x = np.arange(n)
    x_mean = x.mean()
    ss_xx = ((x - x_mean) ** 2).sum()
    def _r2(y):
        if len(y) < n or np.isnan(y).any():
            return np.nan
        y_mean = y.mean()
        ss_yy = ((y - y_mean) ** 2).sum()
        ss_xy = ((x - x_mean) * (y - y_mean)).sum()
        if ss_yy == 0:
            return np.nan
        return (ss_xy ** 2) / (ss_xx * ss_yy)
    return c.rolling(n).apply(_r2, raw=True)


def donchian_channel_width(h: pd.Series, l: pd.Series, n: int) -> pd.Series:
    hh = h.rolling(n).max()
    ll = l.rolling(n).min()
    return hh - ll


def candle_body_ratio(o: pd.Series, c: pd.Series, h: pd.Series, l: pd.Series) -> pd.Series:
    """Body / range ratio."""
    rng = (h - l).replace(0, np.nan)
    return (c - o).abs() / rng


def candle_position(c: pd.Series, h: pd.Series, l: pd.Series) -> pd.Series:
    """Close position in bar range (0=low, 1=high)."""
    rng = (h - l).replace(0, np.nan)
    return (c - l) / rng


def consecutive_direction(c: pd.Series, direction: int = 1, n: int = 3) -> pd.Series:
    """Returns True if last n closes were all in `direction` (+1 up, -1 down)."""
    diffs = np.sign(c.diff())
    target = direction
    return diffs.rolling(n).apply(lambda x: (x == target).all(), raw=True).fillna(0).astype(bool)


def lower_wick(o, c, h, l):
    """Lower wick length."""
    return (np.minimum(o, c) - l).clip(lower=0)


def upper_wick(o, c, h, l):
    """Upper wick length."""
    return (h - np.maximum(o, c)).clip(lower=0)


# ---------------------------------------------------------------------------
# Symbol filter — parses the natural-language filter strings from
# strategy_rules_data.json and evaluates them per bar.
# ---------------------------------------------------------------------------

class SymbolFilter:
    """Parses and evaluates a per-symbol filter expression.
    Filter strings look like:
      "Mid-month (day 10-20) + ROC(10) > 0"
      "Q1 (Jan-Mar) + SuperTrend(2.5) bearish"
      "Lower-half 100-bar range + EMA(200) falling"
    """
    def __init__(self, filter_str: str):
        self.raw = filter_str
        self.parts = [p.strip().lower() for p in filter_str.split("+")]
        self._mask_cache = {}  # df_id -> boolean mask Series

    def _build_mask(self, df: pd.DataFrame) -> pd.Series:
        """Build a boolean mask (per-bar) for the filter, all at once.
        Lazy: only computes indicators actually referenced in filter parts."""
        cache_key = id(df)
        if cache_key in self._mask_cache:
            return self._mask_cache[cache_key]
        n = len(df)
        mask = pd.Series(True, index=df.index)
        ctx = {}  # lazy indicator cache
        def get_ind(name):
            if name not in ctx:
                ctx[name] = self._compute_indicator(name, df)
            return ctx[name]
        # Timestamp features (cheap, always compute)
        ts = df.index
        months = pd.Series([t.month for t in ts], index=df.index)
        days = pd.Series([t.day for t in ts], index=df.index)
        dows = pd.Series([t.dayofweek for t in ts], index=df.index)
        body_ratio = (df["Close"] - df["Open"]).abs() / (df["High"] - df["Low"]).replace(0, np.nan)
        # Apply each part as a vectorized mask
        for part in self.parts:
            part_mask = self._eval_part_vectorized(part, df, get_ind, months, days, dows, body_ratio)
            mask = mask & part_mask.fillna(True)
        # Shift mask by 1 (we evaluate at i-1 for decision at i)
        mask = mask.shift(1).fillna(False)
        # First 250 bars always False (insufficient data)
        if len(mask) > 250:
            mask.iloc[:250] = False
        else:
            mask.iloc[:] = False
        self._mask_cache[cache_key] = mask
        return mask

    def _compute_indicator(self, name: str, df: pd.DataFrame):
        """Compute a single indicator on demand."""
        if name == "atr14": return atr(df, 14)
        if name == "atr10": return atr(df, 10)
        if name == "ema21": return ema(df["Close"], 21)
        if name == "ema50": return ema(df["Close"], 50)
        if name == "ema200": return ema(df["Close"], 200)
        if name == "sma200": return sma(df["Close"], 200)
        if name == "sma30": return sma(df["Close"], 30)
        if name == "roc10": return roc(df["Close"], 10)
        if name == "roc20": return roc(df["Close"], 20)
        if name == "roc50": return roc(df["Close"], 50)
        if name == "rsi14": return rsi(df["Close"], 14)
        if name == "adx14": return adx(df, 14)
        if name == "stoch14": return stochastic(df["Close"], df["High"], df["Low"], 14)
        if name == "stoch21": return stochastic(df["Close"], df["High"], df["Low"], 21)
        if name == "macd":
            line, sig, hist = macd(df["Close"])
            return {"line": line, "sig": sig, "hist": hist}
        if name == "bbw":
            _, up_bb, dn_bb = bollinger(df["Close"], 20, 2.0)
            return up_bb - dn_bb
        if name == "st20": return supertrend(df, 10, 3.0)
        if name == "st25": return supertrend(df, 10, 2.5)
        if name == "st20_2": return supertrend(df, 10, 2.0)
        if name == "st40": return supertrend(df, 10, 4.0)
        if name == "st35": return supertrend(df, 10, 3.5)
        if name == "pos":
            pos = candle_position(df["Close"], df["High"], df["Low"])
            return {"20": pos.rolling(20).mean(), "50": pos.rolling(50).mean(), "100": pos.rolling(100).mean()}
        if name == "atr_stats":
            a = atr(df, 14)
            return {"sma": a.rolling(20).mean(),
                    "25pct": a.rolling(200, min_periods=50).quantile(0.25),
                    "75pct": a.rolling(200, min_periods=50).quantile(0.75),
                    "median": a.rolling(200, min_periods=50).median(),
                    "atr14": a, "atr10": atr(df, 10)}
        if name == "gap":
            return (df["Open"] - df["Close"].shift(1)).abs() / df["Close"].shift(1).replace(0, np.nan) * 100
        if name == "er_change":
            return df["Close"].diff(10).abs() / df["Close"].diff().abs().rolling(10).sum().replace(0, np.nan)
        if name == "donchian":
            h, l = donchian(df["High"], df["Low"], 20)
            return {"high": h, "low": l}
        if name == "rsq20": return r_squared(df["Close"], 20)
        return None

    def evaluate(self, df: pd.DataFrame, i: int) -> bool:
        """Return True if the filter passes for the bar at index i."""
        mask = self._build_mask(df)
        if i >= len(mask):
            return False
        return bool(mask.iloc[i])

    def _eval_part_vectorized(self, p: str, df, get_ind, months, days, dows, body_ratio) -> pd.Series:
        """Evaluate one filter part as a vectorized boolean Series."""
        n = len(df)
        result = pd.Series(True, index=df.index)

        # Mid-month (day 10-20)
        if "mid-month" in p or "(day 10-20)" in p:
            return (days >= 10) & (days <= 20)
        if "quarter-end" in p:
            return months.isin([3, 6, 9, 12])
        if "q1" in p and "q1 (jan-mar)" in p:
            return months.isin([1, 2, 3])
        if "q4" in p and "q4 (oct-dec)" in p:
            return months.isin([10, 11, 12])
        if "month >= july" in p or "month >= 7" in p:
            return months >= 7
        if "exclude january" in p:
            return months != 1
        if "exclude friday" in p:
            return dows != 4
        if "monday" in p:
            return dows == 0
        if "thursday" in p:
            return dows == 3
        if "wednesday" in p:
            return dows == 2
        if "sunday" in p:
            return dows == 6
        if "day >= 28" in p:
            return days >= 28

        # ROC
        if "roc(10) > 2%" in p:
            return (get_ind("roc10") > 2).fillna(False)
        if "roc(10) > 0" in p:
            return (get_ind("roc10") > 0).fillna(False)
        if "roc(20) > 2%" in p:
            return (get_ind("roc20") > 2).fillna(False)
        if "roc(20) > 0" in p:
            return (get_ind("roc20") > 0).fillna(False)
        if "roc(50) > 2%" in p:
            return (get_ind("roc50") > 2).fillna(False)
        if "roc(50) < 0" in p:
            return (get_ind("roc50") < 0).fillna(False)

        # ATR
        if "atr contracting" in p:
            s = get_ind("atr_stats")
            return (s["atr14"] < s["sma"]).fillna(False)
        if "atr expanding" in p:
            s = get_ind("atr_stats")
            return (s["atr14"] > s["atr10"]).fillna(False)
        if "atr above its own sma" in p or "above its own sma" in p:
            s = get_ind("atr_stats")
            return (s["atr14"] > s["sma"]).fillna(False)
        if "atr above median" in p:
            s = get_ind("atr_stats")
            return (s["atr14"] > s["median"]).fillna(False)
        if "atr below median" in p:
            s = get_ind("atr_stats")
            return (s["atr14"] < s["median"]).fillna(False)
        if "atr in bottom 25th percentile" in p or "low atr (bottom 25%)" in p:
            s = get_ind("atr_stats")
            return (s["atr14"] <= s["25pct"]).fillna(False)
        if "atr between 25th-75th percentile" in p:
            s = get_ind("atr_stats")
            return ((s["atr14"] >= s["25pct"]) & (s["atr14"] <= s["75pct"])).fillna(False)
        if "atr above 25th percentile" in p or "high volatility" in p:
            s = get_ind("atr_stats")
            return (s["atr14"] > s["25pct"]).fillna(False)

        # Range
        if "upper-half 20-bar range" in p:
            return (get_ind("pos")["20"] > 0.5).fillna(False)
        if "lower-half 20-bar range" in p:
            return (get_ind("pos")["20"] < 0.5).fillna(False)
        if "upper-half 50-bar range" in p:
            return (get_ind("pos")["50"] > 0.5).fillna(False)
        if "lower-half 50-bar range" in p:
            return (get_ind("pos")["50"] < 0.5).fillna(False)
        if "upper-half 100-bar range" in p:
            return (get_ind("pos")["100"] > 0.5).fillna(False)
        if "lower-half 100-bar range" in p:
            return (get_ind("pos")["100"] < 0.5).fillna(False)

        # Stochastic
        if "stochastic(14) >= 80" in p:
            return (get_ind("stoch14") >= 80).fillna(False)
        if "stochastic(21) >= 80" in p:
            return (get_ind("stoch21") >= 80).fillna(False)

        # MACD
        if "macd histogram > 0" in p:
            return (get_ind("macd")["hist"] > 0).fillna(False)
        if "macd line > 0" in p:
            return (get_ind("macd")["line"] > 0).fillna(False)

        # ADX
        if "adx >= 30" in p:
            return (get_ind("adx14") >= 30).fillna(False)
        if "adx >= 20" in p:
            return (get_ind("adx14") >= 20).fillna(False)

        # EMA rising/falling
        if "ema(50) rising" in p:
            return (get_ind("ema50").diff() > 0).fillna(False)
        if "ema(50) falling" in p:
            return (get_ind("ema50").diff() < 0).fillna(False)
        if "ema(200) rising" in p:
            return (get_ind("ema200").diff() > 0).fillna(False)
        if "ema(200) falling" in p:
            return (get_ind("ema200").diff() < 0).fillna(False)
        if "ema(21) falling" in p:
            return (get_ind("ema21").diff() < 0).fillna(False)

        # SuperTrend
        if "supertrend(2.5) bullish" in p:
            return (get_ind("st25") > 0).fillna(False)
        if "supertrend(2.5) bearish" in p:
            return (get_ind("st25") < 0).fillna(False)
        if "supertrend(2.0) bullish" in p:
            return (get_ind("st20_2") > 0).fillna(False)
        if "supertrend(2.0) bearish" in p:
            return (get_ind("st20_2") < 0).fillna(False)
        if "supertrend(3.0) bullish" in p:
            return (get_ind("st20") > 0).fillna(False)
        if "supertrend(3.0) bearish" in p:
            return (get_ind("st20") < 0).fillna(False)
        if "supertrend(3.5) bearish" in p:
            return (get_ind("st35") < 0).fillna(False)
        if "supertrend(4.0) bearish" in p:
            return (get_ind("st40") < 0).fillna(False)

        # Efficiency Ratio
        if "efficiency ratio >= 0.3" in p or "kaufman efficiency ratio >= 0.3" in p:
            return (get_ind("er_change") >= 0.3).fillna(False)
        if "efficiency ratio >= 0.5" in p or "kaufman efficiency ratio >= 0.5" in p:
            return (get_ind("er_change") >= 0.5).fillna(False)

        # Bollinger width
        if "bollinger band width < 25" in p or "narrow bands" in p:
            return (get_ind("bbw") < 25).fillna(False)

        # RSI
        if "rsi between 45-55" in p:
            return ((get_ind("rsi14") >= 45) & (get_ind("rsi14") <= 55)).fillna(False)

        # R-squared
        if "r-squared" in p:
            return (get_ind("rsq20") >= 0.7).fillna(False)

        # Large gap
        if "large gap" in p:
            return (get_ind("gap") > 1.0).fillna(False)

        # Body/range > 0.7
        if "body/range > 0.7" in p:
            return (body_ratio > 0.7).fillna(False)

        # |close - EMA(50)| < 0.5 x ATR
        if "|close - ema(50)| < 0.5 x atr" in p:
            e = get_ind("ema50")
            s = get_ind("atr_stats")
            return ((df["Close"] - e).abs() < 0.5 * s["atr14"]).fillna(False)

        # Loss streak cap
        if "max 5 consecutive losses" in p or "loss streak cap" in p:
            return pd.Series(True, index=df.index)

        # No filter
        if "no filter" in p or "baseline" in p:
            return pd.Series(True, index=df.index)

        # Fresh Donchian breakout
        if "fresh donchian breakout" in p:
            d = get_ind("donchian")
            return (df["Close"] >= d["high"]).fillna(False)

        return result


# ---------------------------------------------------------------------------
# New 2b strategy archetypes
# ---------------------------------------------------------------------------

class London_Momentum(Strategy):
    """London Momentum: Strong directional candle (body/range >= 0.6) that gaps in
    EMA(21) trend direction. Tight 20-bar exit. Matches MP_London_Momentum.mq5."""
    name = "London_Momentum"
    hypothesis = ("London open momentum: institutional order flow at session open produces "
                  "strong directional candles with gaps. Capturing these impulses within "
                  "EMA(21) trend direction exploits structural session behaviour.")
    def __init__(self, ema_period=21, atr_period=14, sl_atr=1.0, tp_atr=2.0, max_bars=20):
        self.params = dict(ema_period=ema_period, atr_period=atr_period, sl_atr=sl_atr, tp_atr=tp_atr, max_bars=max_bars)
    def generate_signals(self, df: pd.DataFrame) -> pd.DataFrame:
        p = self.params
        a = atr(df, p["atr_period"])
        e21 = ema(df["Close"], p["ema_period"])
        o1, c1, h1, l1 = df["Open"].shift(1), df["Close"].shift(1), df["High"].shift(1), df["Low"].shift(1)
        o0, c0 = df["Open"], df["Close"]
        rng = h1 - l1
        body = (c1 - o1).abs()
        brr = body / rng.replace(0, np.nan)
        e21_1 = e21.shift(1)
        e21_2 = e21.shift(2)
        e21_rising = e21_1 > e21_2
        e21_falling = e21_1 < e21_2
        gap_up = o0 > o1  # current open > prev open
        gap_dn = o0 < o1
        bull_candle = c0 > o0
        bear_candle = c0 < o0
        long_entry = (brr >= 0.6) & (c1 > o1) & gap_up & bull_candle & e21_rising
        short_entry = (brr >= 0.6) & (c1 < o1) & gap_dn & bear_candle & e21_falling
        signal = pd.Series(0, index=df.index)
        signal[long_entry] = 1
        signal[short_entry] = -1
        return pd.DataFrame({"signal": signal, "exit": False, "sl_price": np.nan, "tp_price": np.nan, "atr": a}, index=df.index)


class Momentum_Acceleration(Strategy):
    """Momentum Acceleration: EMA(50) rising + 10-bar ROC > 0 + ROC acceleration > 0.
    Matches MP_Momentum_Acceleration.mq5."""
    name = "Momentum_Acceleration"
    hypothesis = ("Trend acceleration: when momentum itself is increasing (not just positive), "
                  "the trend is strengthening — captures the sweet spot before peak velocity. "
                  "Behavioural: herding accelerates as trend becomes visible.")
    def __init__(self, ema_period=50, roc_period=10, roc_lookback=5, atr_period=14,
                 sl_atr=1.5, tp_atr=2.5, max_bars=30):
        self.params = dict(ema_period=ema_period, roc_period=roc_period, roc_lookback=roc_lookback,
                           atr_period=atr_period, sl_atr=sl_atr, tp_atr=tp_atr, max_bars=max_bars)
    def generate_signals(self, df: pd.DataFrame) -> pd.DataFrame:
        p = self.params
        a = atr(df, p["atr_period"])
        e50 = ema(df["Close"], p["ema_period"])
        roc_now = (df["Close"] - df["Close"].shift(p["roc_period"])) / df["Close"].shift(p["roc_period"])
        roc_prev = roc_now.shift(p["roc_lookback"])
        roc_now_abs = roc_now.abs()
        roc_prev_abs = roc_prev.abs().replace(0, np.nan)
        accel = (roc_now - roc_prev) / roc_prev_abs
        e50_rising = e50.diff() > 0
        e50_falling = e50.diff() < 0
        long_entry = e50_rising.shift(1) & (roc_now.shift(1) > 0) & (accel.shift(1) > 0)
        short_entry = e50_falling.shift(1) & (roc_now.shift(1) < 0) & (accel.shift(1) > 0)
        signal = pd.Series(0, index=df.index)
        signal[long_entry] = 1
        signal[short_entry] = -1
        return pd.DataFrame({"signal": signal, "exit": False, "sl_price": np.nan, "tp_price": np.nan, "atr": a}, index=df.index)


class NY_Reversal(Strategy):
    """NY Reversal: 3+ consecutive directional closes + rejection candle
    (small body, long wick opposite direction). 25-bar exit."""
    name = "NY_Reversal"
    hypothesis = ("NY afternoon exhaustion: after 3+ consecutive directional closes, a rejection "
                  "candle with small body + long opposing wick signals smart money positioning "
                  "against the prior move. Behavioural: institutional rebalancing at session close.")
    def __init__(self, consec_bars=3, max_body_ratio=0.4, atr_period=14, sl_atr=1.5, tp_atr=2.0, max_bars=25):
        self.params = dict(consec_bars=consec_bars, max_body_ratio=max_body_ratio,
                           atr_period=atr_period, sl_atr=sl_atr, tp_atr=tp_atr, max_bars=max_bars)
    def generate_signals(self, df: pd.DataFrame) -> pd.DataFrame:
        p = self.params
        a = atr(df, p["atr_period"])
        diffs = np.sign(df["Close"].diff())
        # 3+ consecutive down closes ending at i-1
        n = p["consec_bars"]
        down_run = pd.Series(True, index=df.index)
        up_run = pd.Series(True, index=df.index)
        for k in range(1, n + 1):
            down_run = down_run & (diffs.shift(k) == -1)
            up_run = up_run & (diffs.shift(k) == 1)
        o1, c1, h1, l1 = df["Open"].shift(1), df["Close"].shift(1), df["High"].shift(1), df["Low"].shift(1)
        rng = h1 - l1
        body = (c1 - o1).abs()
        body_ratio = body / rng.replace(0, np.nan)
        lower_wick = (np.minimum(o1, c1) - l1).clip(lower=0)
        upper_wick = (h1 - np.maximum(o1, c1)).clip(lower=0)
        bullish_rejection = (c1 > o1) & (lower_wick > body) & (body_ratio < p["max_body_ratio"])
        bearish_rejection = (c1 < o1) & (upper_wick > body) & (body_ratio < p["max_body_ratio"])
        long_entry = down_run & bullish_rejection
        short_entry = up_run & bearish_rejection
        signal = pd.Series(0, index=df.index)
        signal[long_entry] = 1
        signal[short_entry] = -1
        return pd.DataFrame({"signal": signal, "exit": False, "sl_price": np.nan, "tp_price": np.nan, "atr": a}, index=df.index)


class PriceTime_Confluence(Strategy):
    """Price-Time Confluence: two paths.
    Path 1: BB extreme + day >= 28 + RSI extreme (end-of-month window dressing).
    Path 2: |close - SMA(200)| < 0.5*ATR + Sunday + close vs SMA(200) + candle confirm.
    Matches MP_PriceTime_Confluence.mq5."""
    name = "PriceTime_Confluence"
    hypothesis = ("End-of-month window dressing + Sunday open gap near 200 SMA. Both paths exploit "
                  "structural temporal patterns in institutional rebalancing.")
    def __init__(self, bb_period=20, bb_k=2.0, sma_period=200, rsi_period=14, atr_period=14,
                 sl_atr=1.5, tp_atr=2.0, max_bars=35):
        self.params = dict(bb_period=bb_period, bb_k=bb_k, sma_period=sma_period,
                           rsi_period=rsi_period, atr_period=atr_period, sl_atr=sl_atr, tp_atr=tp_atr, max_bars=max_bars)
    def generate_signals(self, df: pd.DataFrame) -> pd.DataFrame:
        p = self.params
        a = atr(df, p["atr_period"])
        mid, up, dn = bollinger(df["Close"], p["bb_period"], p["bb_k"])
        s200 = sma(df["Close"], p["sma_period"])
        r = rsi(df["Close"], p["rsi_period"])
        c1 = df["Close"].shift(1)
        o1 = df["Open"].shift(1)
        ts = df.index
        # day of month and day of week from prev bar
        day = pd.Series([t.day for t in ts], index=ts).shift(1)
        dow = pd.Series([t.dayofweek for t in ts], index=ts).shift(1)
        a1 = a.shift(1)
        s200_1 = s200.shift(1)
        up_1 = up.shift(1)
        dn_1 = dn.shift(1)
        r_1 = r.shift(1)
        # Path 1: BB extreme + day >= 28 + RSI extreme
        path1_long = (c1 <= dn_1 * 1.005) & (day >= 28) & (r_1 < 35)
        path1_short = (c1 >= up_1 * 0.995) & (day >= 28) & (r_1 > 65)
        # Path 2: |close - SMA(200)| < 0.5*ATR + Sunday + close > SMA(200) + bullish candle
        near_sma = (c1 - s200_1).abs() < 0.5 * a1
        is_sunday = dow == 6
        bull_candle = c1 > o1
        bear_candle = c1 < o1
        above_sma = c1 > s200_1
        below_sma = c1 < s200_1
        path2_long = near_sma & is_sunday & above_sma & bull_candle
        path2_short = near_sma & is_sunday & below_sma & bear_candle
        long_entry = path1_long | path2_long
        short_entry = path1_short | path2_short
        signal = pd.Series(0, index=df.index)
        signal[long_entry] = 1
        signal[short_entry] = -1
        return pd.DataFrame({"signal": signal, "exit": False, "sl_price": np.nan, "tp_price": np.nan, "atr": a}, index=df.index)


class Seasonal_Trend(Strategy):
    """Seasonal Trend: bullish months (Nov/Dec/Jan/Apr) buy on pullback bounce;
    bearish months (Sep/Oct/Feb) sell on pullback rejection. EMA(50) trend filter.
    Matches MP_Seasonal_Trend.mq5."""
    name = "Seasonal_Trend"
    hypothesis = ("Calendar-based seasonality: year-end rallies + spring breakouts in bullish months, "
                  "seasonal weakness in Sep/Oct/Feb. Behavioural: tax-loss harvesting, year-end "
                  "rebalancing, behavioural anchoring to calendar.")
    def __init__(self, ema_period=50, atr_period=14, sl_atr=2.0, tp_atr=1.5, max_bars=40):
        self.params = dict(ema_period=ema_period, atr_period=atr_period, sl_atr=sl_atr, tp_atr=tp_atr, max_bars=max_bars)
    def generate_signals(self, df: pd.DataFrame) -> pd.DataFrame:
        p = self.params
        a = atr(df, p["atr_period"])
        e50 = ema(df["Close"], p["ema_period"])
        prev_close = df["Close"].shift(1)
        prev_prev_close = df["Close"].shift(2)
        ts = df.index
        month = pd.Series([t.month for t in ts], index=ts).shift(1)
        bull_month = month.isin([11, 12, 1, 4])
        bear_month = month.isin([9, 10, 2])
        below_ema = prev_close < e50.shift(1)
        above_ema = prev_close > e50.shift(1)
        bounce_up = prev_close > prev_prev_close  # pullback bounce
        bounce_dn = prev_close < prev_prev_close  # pullback rejection
        long_entry = bull_month & below_ema & bounce_up
        short_entry = bear_month & above_ema & bounce_dn
        signal = pd.Series(0, index=df.index)
        signal[long_entry] = 1
        signal[short_entry] = -1
        return pd.DataFrame({"signal": signal, "exit": False, "sl_price": np.nan, "tp_price": np.nan, "atr": a}, index=df.index)


class SessionOverlap_Trend(Strategy):
    """Session Overlap Trend: ADX >= 20 + ATR expanding (ATR14 > ATR10) + close in top/bottom 25%
    of bar range + open position confirmation. 15-bar exit (London-NY overlap impulse)."""
    name = "SessionOverlap_Trend"
    hypothesis = ("London-NY overlap (highest liquidity): ADX confirms trend, ATR expansion confirms "
                  "volatility is increasing not at peak, candle range position confirms directional close. "
                  "Captures overlap session's initial thrust.")
    def __init__(self, adx_period=14, atr_fast=10, atr_slow=14, atr_sl_period=14,
                 sl_atr=1.0, tp_atr=1.5, max_bars=15):
        self.params = dict(adx_period=adx_period, atr_fast=atr_fast, atr_slow=atr_slow,
                           atr_sl_period=atr_sl_period, sl_atr=sl_atr, tp_atr=tp_atr, max_bars=max_bars)
    def generate_signals(self, df: pd.DataFrame) -> pd.DataFrame:
        p = self.params
        a = atr(df, p["atr_sl_period"])
        a_fast = atr(df, p["atr_fast"])
        a_slow = atr(df, p["atr_slow"])
        adx_v = adx(df, p["adx_period"])
        o1, c1, h1, l1 = df["Open"].shift(1), df["Close"].shift(1), df["High"].shift(1), df["Low"].shift(1)
        rng = h1 - l1
        close_pos = (c1 - l1) / rng.replace(0, np.nan)  # 0=low, 1=high
        open_pos = (o1 - l1) / rng.replace(0, np.nan)
        atr_expanding = a_slow.shift(1) > a_fast.shift(1)
        adx_ok = adx_v.shift(1) >= 20
        long_entry = adx_ok & atr_expanding & (close_pos > 0.75) & (open_pos > 0.4)
        short_entry = adx_ok & atr_expanding & (close_pos < 0.25) & (open_pos < 0.6)
        signal = pd.Series(0, index=df.index)
        signal[long_entry] = 1
        signal[short_entry] = -1
        return pd.DataFrame({"signal": signal, "exit": False, "sl_price": np.nan, "tp_price": np.nan, "atr": a}, index=df.index)


class TimePrice_Cycle(Strategy):
    """Time-Price Cycle: 3+ consecutive bars outside EMA(50) ± 2*ATR channel + reversal candle.
    Inverted R:R (0.75:1) — high win rate mean reversion."""
    name = "TimePrice_Cycle"
    hypothesis = ("Cycle-based mean reversion: 3+ bars outside EMA(50) ± 2*ATR channel = statistical "
                  "extreme outlier event. Sharp reversion expected.")
    def __init__(self, ema_period=50, atr_period=14, channel_mult=2.0, consec_bars=3,
                 sl_atr=2.0, tp_atr=1.5, max_bars=30):
        self.params = dict(ema_period=ema_period, atr_period=atr_period, channel_mult=channel_mult,
                           consec_bars=consec_bars, sl_atr=sl_atr, tp_atr=tp_atr, max_bars=max_bars)
    def generate_signals(self, df: pd.DataFrame) -> pd.DataFrame:
        p = self.params
        a = atr(df, p["atr_period"])
        e50 = ema(df["Close"], p["ema_period"])
        upper = e50 + p["channel_mult"] * a
        lower = e50 - p["channel_mult"] * a
        c = df["Close"]
        n = p["consec_bars"]
        below_lower = pd.Series(True, index=df.index)
        above_upper = pd.Series(True, index=df.index)
        for k in range(1, n + 1):
            below_lower = below_lower & (c.shift(k) < lower.shift(k))
            above_upper = above_upper & (c.shift(k) > upper.shift(k))
        # Reversal: current close opposite direction
        reversal_up = c.shift(1) > c.shift(2)
        reversal_dn = c.shift(1) < c.shift(2)
        long_entry = below_lower & reversal_up
        short_entry = above_upper & reversal_dn
        signal = pd.Series(0, index=df.index)
        signal[long_entry] = 1
        signal[short_entry] = -1
        return pd.DataFrame({"signal": signal, "exit": False, "sl_price": np.nan, "tp_price": np.nan, "atr": a}, index=df.index)


class TokyoFix_Breakout(Strategy):
    """TokyoFix Breakout: gap >= 1*ATR% + EMA(50) trend + continuation/reversal pattern.
    Matches MP_TokyoFix_Breakout.mq5."""
    name = "TokyoFix_Breakout"
    hypothesis = ("Tokyo Fix session transition gap: statistically significant gap relative to ATR "
                  "exposes institutional Fix-related flow. EMA(50) determines continuation vs "
                  "failed-breakout scenario.")
    def __init__(self, ema_period=50, atr_period=14, sl_atr=1.5, tp_atr=2.0, max_bars=20):
        self.params = dict(ema_period=ema_period, atr_period=atr_period, sl_atr=sl_atr, tp_atr=tp_atr, max_bars=max_bars)
    def generate_signals(self, df: pd.DataFrame) -> pd.DataFrame:
        p = self.params
        a = atr(df, p["atr_period"])
        e50 = ema(df["Close"], p["ema_period"])
        # Gap = |open[1] - close[2]| / close[2] (Tokyo Fix transition)
        # Per the MQL5: gap_pct = |o1 - c2| / c2; ATR_pct = atr[1] / c1
        o1 = df["Open"].shift(1)
        c2 = df["Close"].shift(2)
        c1 = df["Close"].shift(1)
        gap_pct = (o1 - c2).abs() / c2.replace(0, np.nan)
        atr_pct = a.shift(1) / c1.replace(0, np.nan)
        gap_significant = gap_pct >= 1.0 * atr_pct
        e50_rising = e50.shift(1).diff() > 0
        e50_falling = e50.shift(1).diff() < 0
        gap_up = o1 > c2
        gap_dn = o1 < c2
        bull_candle = c1 > o1
        bear_candle = c1 < o1
        # Case 1: gap in trend direction + continuation
        # Case 2: gap against trend + failed breakout
        long_entry = gap_significant & (
            (gap_up & e50_rising & bull_candle) |  # case 1
            (gap_dn & e50_rising & bull_candle)    # case 2: failed breakdown
        )
        short_entry = gap_significant & (
            (gap_dn & e50_falling & bear_candle) |  # case 1
            (gap_up & e50_falling & bear_candle)    # case 2: failed breakout
        )
        signal = pd.Series(0, index=df.index)
        signal[long_entry] = 1
        signal[short_entry] = -1
        return pd.DataFrame({"signal": signal, "exit": False, "sl_price": np.nan, "tp_price": np.nan, "atr": a}, index=df.index)


# ---------------------------------------------------------------------------
# New 2c GradeA Suite V4 archetypes (6 new ones)
# ---------------------------------------------------------------------------

class BB_MA_Exit(Strategy):
    """BB + MA Exit: BB mean reversion entry, MA-based exit. From 2c bb_ma_exit.mq5."""
    name = "BB_MA_Exit"
    hypothesis = ("BB extreme entry with MA-based exit: enter on BB extreme + RSI confirm, exit on "
                  "MA cross rather than fixed TP/SL. Lets winning trades run further than fixed TP.")
    def __init__(self, bb_period=20, bb_k=2.0, rsi_period=14, rsi_long=30, rsi_short=70,
                 ma_exit_period=10, atr_period=14, sl_atr=1.5, max_bars=50):
        self.params = dict(bb_period=bb_period, bb_k=bb_k, rsi_period=rsi_period,
                           rsi_long=rsi_long, rsi_short=rsi_short,
                           ma_exit_period=ma_exit_period, atr_period=atr_period, sl_atr=sl_atr, max_bars=max_bars)
    def generate_signals(self, df: pd.DataFrame) -> pd.DataFrame:
        p = self.params
        a = atr(df, p["atr_period"])
        mid, up, dn = bollinger(df["Close"], p["bb_period"], p["bb_k"])
        r = rsi(df["Close"], p["rsi_period"])
        ma_exit = sma(df["Close"], p["ma_exit_period"])
        signal = pd.Series(0, index=df.index)
        prev_c = df["Close"].shift(1)
        signal[(prev_c <= dn.shift(1)) & (r.shift(1) <= p["rsi_long"])] = 1
        signal[(prev_c >= up.shift(1)) & (r.shift(1) >= p["rsi_short"])] = -1
        # Exit: when price crosses MA exit line
        # For long: exit when close < MA_exit (after entry)
        # For short: exit when close > MA_exit
        # Engine handles via "exit" column
        exit_long = prev_c < ma_exit.shift(1)
        exit_short = prev_c > ma_exit.shift(1)
        exit_sig = exit_long | exit_short
        return pd.DataFrame({"signal": signal, "exit": exit_sig, "sl_price": np.nan, "tp_price": np.nan, "atr": a}, index=df.index)


class Gap_Fill(Strategy):
    """Gap Fill: trade gap that's expected to fill. From 2c gap_fill.mq5.
    Entry: gap > threshold, trade in opposite direction (expect fill)."""
    name = "Gap_Fill"
    hypothesis = ("Gap-fill tendency: gaps tend to fill within the trading session. Structural: "
                  "overnight news overreaction reverts as liquidity returns.")
    def __init__(self, gap_atr_mult=0.5, atr_period=14, sl_atr=2.0, tp_atr=1.5, max_bars=20):
        self.params = dict(gap_atr_mult=gap_atr_mult, atr_period=atr_period, sl_atr=sl_atr, tp_atr=tp_atr, max_bars=max_bars)
    def generate_signals(self, df: pd.DataFrame) -> pd.DataFrame:
        p = self.params
        a = atr(df, p["atr_period"])
        # Gap = open - prev close
        gap = df["Open"] - df["Close"].shift(1)
        gap_threshold = p["gap_atr_mult"] * a
        gap_up = (gap > gap_threshold).fillna(False)
        gap_dn = (gap < -gap_threshold).fillna(False)
        # Trade opposite direction (expect fill)
        signal = pd.Series(0, index=df.index)
        signal[gap_up.shift(1).fillna(False)] = -1  # gap up → sell short to fill
        signal[gap_dn.shift(1).fillna(False)] = 1   # gap down → buy to fill
        return pd.DataFrame({"signal": signal, "exit": False, "sl_price": np.nan, "tp_price": np.nan, "atr": a}, index=df.index)


class VWAP_Reversion(Strategy):
    """VWAP Reversion: mean reversion to VWAP. From 2c vwap_reversion.mq5.
    Entry: price > VWAP + threshold + RSI overbought → sell."""
    name = "VWAP_Reversion"
    hypothesis = ("VWAP reversion: institutional benchmark price (VWAP) acts as magnet. Extremes "
                  "away from VWAP tend to revert as institutions rebalance at VWAP.")
    def __init__(self, vwap_period=20, dev_mult=1.5, rsi_period=14, rsi_long=70, rsi_short=30,
                 atr_period=14, sl_atr=1.5, tp_atr=2.0, max_bars=15):
        self.params = dict(vwap_period=vwap_period, dev_mult=dev_mult, rsi_period=rsi_period,
                           rsi_long=rsi_long, rsi_short=rsi_short,
                           atr_period=atr_period, sl_atr=sl_atr, tp_atr=tp_atr, max_bars=max_bars)
    def generate_signals(self, df: pd.DataFrame) -> pd.DataFrame:
        p = self.params
        a = atr(df, p["atr_period"])
        v = vwap(df, p["vwap_period"])
        r = rsi(df["Close"], p["rsi_period"])
        deviation = (df["Close"] - v) / a.replace(0, np.nan)
        prev_c = df["Close"].shift(1)
        prev_dev = deviation.shift(1)
        prev_r = r.shift(1)
        signal = pd.Series(0, index=df.index)
        # Price > VWAP + dev_mult*ATR + RSI overbought → sell (expect revert to VWAP)
        signal[(prev_dev > p["dev_mult"]) & (prev_r > p["rsi_long"])] = -1
        signal[(prev_dev < -p["dev_mult"]) & (prev_r < p["rsi_short"])] = 1
        return pd.DataFrame({"signal": signal, "exit": False, "sl_price": np.nan, "tp_price": np.nan, "atr": a}, index=df.index)


class Williams_R(Strategy):
    """Williams %R: oversold/overbought mean reversion. From 2c williams_r.mq5.
    Williams %R range: -100 to 0 (oversold = -80 to -100, overbought = 0 to -20)."""
    name = "Williams_R"
    hypothesis = ("Williams %R extreme reversion: %R < -80 = oversold, %R > -20 = overbought. "
                  "Behavioural: short-term overreaction to news. Classic mean-reversion signal.")
    def __init__(self, wr_period=14, oversold=-80, overbought=-20, atr_period=14,
                 sl_atr=1.5, tp_atr=2.0, max_bars=10):
        self.params = dict(wr_period=wr_period, oversold=oversold, overbought=overbought,
                           atr_period=atr_period, sl_atr=sl_atr, tp_atr=tp_atr, max_bars=max_bars)
    def generate_signals(self, df: pd.DataFrame) -> pd.DataFrame:
        p = self.params
        a = atr(df, p["atr_period"])
        wr = williams_r(df["Close"], df["High"], df["Low"], p["wr_period"])
        wr_prev = wr.shift(1)
        signal = pd.Series(0, index=df.index)
        signal[wr_prev < p["oversold"]] = 1   # oversold → buy
        signal[wr_prev > p["overbought"]] = -1  # overbought → sell
        return pd.DataFrame({"signal": signal, "exit": False, "sl_price": np.nan, "tp_price": np.nan, "atr": a}, index=df.index)


class Inside_Bar_Breakout(Strategy):
    """Inside Bar Breakout: inside bar pattern (current bar H/L within prev bar H/L)
    followed by breakout in either direction. From 2c inside_bar_breakout.mq5."""
    name = "Inside_Bar_Breakout"
    hypothesis = ("Inside bar breakout: inside bar represents consolidation/volatility contraction. "
                  "Breakout direction signals next impulse move. Behavioural: patience accumulation "
                  "before directional resolve.")
    def __init__(self, atr_period=14, sl_atr=1.5, tp_atr=2.5, max_bars=20):
        self.params = dict(atr_period=atr_period, sl_atr=sl_atr, tp_atr=tp_atr, max_bars=max_bars)
    def generate_signals(self, df: pd.DataFrame) -> pd.DataFrame:
        p = self.params
        a = atr(df, p["atr_period"])
        h1, l1 = df["High"].shift(1), df["Low"].shift(1)
        h2, l2 = df["High"].shift(2), df["Low"].shift(2)
        # Inside bar: bar[1] is inside bar[2]
        inside_bar = (h1 < h2) & (l1 > l2)
        # Breakout: bar[i] closes above h2 (bull) or below l2 (bear)
        c0 = df["Close"]
        bull_break = c0 > h2.shift(1)  # current close > prev prev high
        bear_break = c0 < l2.shift(1)
        # Signal: inside bar at i-2, breakout at i-1
        long_entry = inside_bar.shift(1) & bull_break.shift(1)
        short_entry = inside_bar.shift(1) & bear_break.shift(1)
        signal = pd.Series(0, index=df.index)
        signal[long_entry] = 1
        signal[short_entry] = -1
        return pd.DataFrame({"signal": signal, "exit": False, "sl_price": np.nan, "tp_price": np.nan, "atr": a}, index=df.index)


class Pivot_Reversion(Strategy):
    """Pivot Reversion: trade reversion to pivot levels (classic pivot point math).
    From 2c pivot_reversion.mq5. Daily pivots computed from prev day H/L/C."""
    name = "Pivot_Reversion"
    hypothesis = ("Pivot point reversion: classic pivot point math (P = (H+L+C)/3) creates "
                  "structural levels that price respects. Behavioural: self-fulfilling as many "
                  "traders watch these levels.")
    def __init__(self, atr_period=14, sl_atr=1.5, tp_atr=2.0, max_bars=15,
                 r_mult_entry=0.5, r_mult_target=1.0):
        self.params = dict(atr_period=atr_period, sl_atr=sl_atr, tp_atr=tp_atr, max_bars=max_bars,
                           r_mult_entry=r_mult_entry, r_mult_target=r_mult_target)
    def generate_signals(self, df: pd.DataFrame) -> pd.DataFrame:
        p = self.params
        a = atr(df, p["atr_period"])
        # Daily pivots — resample to daily, compute P, R1, S1, then forward-fill back to bar
        daily = df.resample("1D").agg({"High": "max", "Low": "min", "Close": "last"}).dropna()
        daily["P"] = (daily["High"] + daily["Low"] + daily["Close"]) / 3
        daily["R1"] = 2 * daily["P"] - daily["Low"]
        daily["S1"] = 2 * daily["P"] - daily["High"]
        # Reindex to original timeframe using forward fill (use yesterday's pivots for today)
        daily_pivots = daily[["P", "R1", "S1"]].shift(1)  # use prev day's pivots
        # Reindex to original index — last known pivot
        pivots = daily_pivots.reindex(df.index, method="ffill")
        P = pivots["P"]
        R1 = pivots["R1"]
        S1 = pivots["S1"]
        c1 = df["Close"].shift(1)
        # Entry: price touches R1/S1 and reverts
        # Long: price drops below S1 then closes above S1 (rejection)
        # Short: price rises above R1 then closes below R1
        low1 = df["Low"].shift(1)
        high1 = df["High"].shift(1)
        long_entry = (low1 < S1) & (c1 > S1)
        short_entry = (high1 > R1) & (c1 < R1)
        signal = pd.Series(0, index=df.index)
        signal[long_entry] = 1
        signal[short_entry] = -1
        return pd.DataFrame({"signal": signal, "exit": False, "sl_price": np.nan, "tp_price": np.nan, "atr": a}, index=df.index)


# Registry of new archetypes
NEW_ARCHETYPE_REGISTRY = {
    "London_Momentum": London_Momentum,
    "Momentum_Acceleration": Momentum_Acceleration,
    "NY_Reversal": NY_Reversal,
    "PriceTime_Confluence": PriceTime_Confluence,
    "Seasonal_Trend": Seasonal_Trend,
    "SessionOverlap_Trend": SessionOverlap_Trend,
    "TimePrice_Cycle": TimePrice_Cycle,
    "TokyoFix_Breakout": TokyoFix_Breakout,
    "BB_MA_Exit": BB_MA_Exit,
    "Gap_Fill": Gap_Fill,
    "VWAP_Reversion": VWAP_Reversion,
    "Williams_R": Williams_R,
    "Inside_Bar_Breakout": Inside_Bar_Breakout,
    "Pivot_Reversion": Pivot_Reversion,
}


# ---------------------------------------------------------------------------
# Filtered strategy wrapper — applies per-symbol filter on top of base strategy
# ---------------------------------------------------------------------------

class FilteredStrategy(Strategy):
    """Wraps a base strategy and applies a per-symbol filter to gate signals."""
    def __init__(self, base_strategy: Strategy, filter_str: str, symbol_name: str = ""):
        self.base = base_strategy
        self.name = base_strategy.name
        self.params = base_strategy.params
        self.hypothesis = base_strategy.hypothesis
        self.filter = SymbolFilter(filter_str) if filter_str else None
        self.filter_str = filter_str
        self.symbol_name = symbol_name

    def generate_signals(self, df: pd.DataFrame) -> pd.DataFrame:
        sig_df = self.base.generate_signals(df)
        if self.filter is None:
            return sig_df
        # Apply filter mask directly (vectorized)
        mask = self.filter._build_mask(df)
        # Zero out signals where mask is False
        sig_df["signal"] = sig_df["signal"].where(mask, 0)
        return sig_df

    def param_count(self) -> int:
        return len(self.params) + 1
