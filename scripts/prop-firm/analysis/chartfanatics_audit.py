"""ChartFanatics Strategy Backtests — 5 strategies from chartfanatics.com/strategies.

Strategies tested (extracted from web search snippets):
  1. Trader Mayne Structure + OTE — ICT trend-following with Fibonacci 62-79% retracement entries
  2. Lance Breitstein Mean Reversion — capitulation move fade
  3. Anthony Crudele Futures Swing — trend expansion + EMA pullback
  4. SMT Divergence + PO3 — ICT reversal at 50% level after liquidity sweep
  5. Algorithmic Strategy — systematic trend-following portfolio

All tested on EURUSD/GBPUSD/USDJPY 1h, 2015-2026, with the prop firm gate.
"""
from __future__ import annotations
import sys, json, math
from pathlib import Path
import numpy as np
import pandas as pd

sys.path.insert(0, '/home/z/my-project/scripts')
import prop_firm_engine as eng
from sim_vectorized import simulate_vectorized
from phase4b_exit_logic import simulate_with_signal_exit

DATA_DIR = Path('/home/z/my-project/work/data')
OUT_DIR = Path('/home/z/my-project/download')

def load_local(symbol, timeframe):
    fp = DATA_DIR / f'{symbol}_{timeframe}.csv'
    df = pd.read_csv(fp, parse_dates=['Datetime'])
    df = df.rename(columns={'Datetime': 'ts', 'Open': 'open', 'High': 'high',
                             'Low': 'low', 'Close': 'close', 'Volume': 'vol'})
    df = df.set_index('ts').sort_index()
    df = df.loc['2015-01-01':]
    df.attrs['symbol'] = symbol
    return df

# ═══════════════════════════════════════════════════════════════════════════
# STRATEGY 1: Trader Mayne Structure + OTE (Optimal Trade Entry)
# ═══════════════════════════════════════════════════════════════════════════
# ICT concept: OTE is the Fibonacci 62%-79% retracement zone of the prior swing.
# Entry: when price retraces into the OTE zone of the most recent swing, in the
# direction of the higher-timeframe trend (EMA50 slope).
# Stop: below the swing low (for longs) or above swing high (for shorts).
# Exit: signal-based (close on opposite signal = trend reversal).

def find_swings(s, left=10, right=10):
    """Find swing highs and lows."""
    highs = pd.Series(False, index=s.index)
    lows = pd.Series(False, index=s.index)
    for i in range(left, len(s) - right):
        window = s.iloc[i-left:i+right+1]
        if s.iloc[i] == window.max() and s.iloc[i] > s.iloc[i-1]:
            highs.iloc[i] = True
        if s.iloc[i] == window.min() and s.iloc[i] < s.iloc[i-1]:
            lows.iloc[i] = True
    return highs, lows

def strategy_ote(df, ema_period=50, swing_lookback=20, ote_lo=0.62, ote_hi=0.79):
    """Structure + OTE strategy.
    1. Determine trend via EMA50 slope
    2. Find most recent swing high and swing low
    3. Compute OTE zone = 62%-79% retracement of the last swing
    4. Entry: price enters OTE zone in trend direction
    5. Exit: signal-based (trend reversal or opposite OTE)
    """
    s = df['close']
    ema50 = eng.ema(s, ema_period)
    ema_slope = ema50.diff(5)  # 5-bar slope

    # Find swings
    highs, lows = find_swings(s, left=swing_lookback, right=swing_lookback)

    signal = pd.Series(0, index=df.index)
    in_pos = 0  # 0=flat, 1=long, -1=short

    # Track last swing high/low and their prices
    last_swing_high_px = None
    last_swing_low_px = None
    last_swing_high_idx = None
    last_swing_low_idx = None

    for i in range(1, len(s)):
        # Update swings
        if highs.iloc[i-1]:
            last_swing_high_px = s.iloc[i-1]
            last_swing_high_idx = i-1
        if lows.iloc[i-1]:
            last_swing_low_px = s.iloc[i-1]
            last_swing_low_idx = i-1

        if last_swing_high_px is None or last_swing_low_px is None:
            continue

        # Determine trend
        trend_up = ema_slope.iloc[i-1] > 0
        trend_dn = ema_slope.iloc[i-1] < 0

        prev_close = s.iloc[i-1]

        if in_pos == 0:
            # Long setup: trend up, price retraces into OTE zone of the last up-swing
            # OTE zone for longs = between 62% and 79% retracement of (swing_high - swing_low)
            ote_long_hi = last_swing_high_px - (last_swing_high_px - last_swing_low_px) * ote_lo
            ote_long_lo = last_swing_high_px - (last_swing_high_px - last_swing_low_px) * ote_hi
            if trend_up and ote_long_lo <= prev_close <= ote_long_hi:
                signal.iloc[i] = 1
                in_pos = 1
            # Short setup: trend down, price retraces up into OTE zone
            elif trend_dn:
                ote_short_lo = last_swing_low_px + (last_swing_high_px - last_swing_low_px) * ote_lo
                ote_short_hi = last_swing_low_px + (last_swing_high_px - last_swing_low_px) * ote_hi
                if ote_short_lo <= prev_close <= ote_short_hi:
                    signal.iloc[i] = -1
                    in_pos = -1
        elif in_pos == 1:  # long, check exit
            if trend_dn:  # trend reversed
                signal.iloc[i] = -1
                in_pos = 0
        elif in_pos == -1:  # short, check exit
            if trend_up:  # trend reversed
                signal.iloc[i] = 1
                in_pos = 0

    return signal

# ═══════════════════════════════════════════════════════════════════════════
# STRATEGY 2: Lance Breitstein Mean Reversion (Capitulation Fade)
# ═══════════════════════════════════════════════════════════════════════════
# Capitulation = a bar whose range is > 2× ATR14.
# Entry: fade the capitulation (long if capitulation was bearish, short if bullish).
# Stop: beyond the capitulation bar's extreme.
# Exit: 50% retracement of the capitulation move, or signal-based.

def strategy_capitulation_mr(df, atr_mult=2.0, atr_period=14, tp_pct=0.50):
    """Mean reversion on capitulation bars.
    1. Compute ATR14
    2. Capitulation bar = bar where (high-low) > atr_mult × ATR
    3. If capitulation is bearish (close < open): enter LONG (fade)
    4. If capitulation is bullish (close > open): enter SHORT (fade)
    5. Stop: beyond capitulation bar's extreme
    6. TP: 50% retracement of the capitulation bar's range
    """
    s = df['close']
    o = df['open']
    h = df['high']
    l = df['low']
    a = eng.atr(df, atr_period)

    signal = pd.Series(0, index=df.index)
    bar_range = h - l
    is_capitulation = bar_range > (atr_mult * a)

    # Track position and target
    in_pos = 0
    entry_bar_idx = -1
    cap_bar_range = 0
    cap_bar_close = 0
    cap_bar_open = 0

    for i in range(1, len(s)):
        prev_cap = is_capitulation.iloc[i-1]
        if not prev_cap or pd.isna(a.iloc[i-1]):
            # Check exit if in position
            if in_pos == 1:  # long, check 50% retracement
                cap_mid = cap_bar_open - (cap_bar_open - cap_bar_close) * tp_pct
                if s.iloc[i-1] >= cap_mid:
                    signal.iloc[i] = -1  # exit
                    in_pos = 0
            elif in_pos == -1:  # short, check 50% retracement
                cap_mid = cap_bar_open + (cap_bar_close - cap_bar_open) * tp_pct
                if s.iloc[i-1] <= cap_mid:
                    signal.iloc[i] = 1  # exit
                    in_pos = 0
            continue

        # New capitulation signal
        prev_close = s.iloc[i-1]
        prev_open = o.iloc[i-1]

        if in_pos != 0:
            # Exit current position first
            if in_pos == 1:
                signal.iloc[i] = -1
            else:
                signal.iloc[i] = 1
            in_pos = 0

        if prev_close < prev_open:  # bearish capitulation → fade long
            signal.iloc[i] = 1
            in_pos = 1
            cap_bar_open = prev_open
            cap_bar_close = prev_close
        else:  # bullish capitulation → fade short
            signal.iloc[i] = -1
            in_pos = -1
            cap_bar_open = prev_open
            cap_bar_close = prev_close

    return signal

# ═══════════════════════════════════════════════════════════════════════════
# STRATEGY 3: Anthony Crudele Futures Swing (Trend Expansion + EMA Pullback)
# ═══════════════════════════════════════════════════════════════════════════
# Trend-following: EMA20 > EMA50 = uptrend.
# Entry: pullback to EMA20 in the direction of the trend.
# Exit: signal-based (trend reversal = EMA20 crosses EMA50).

def strategy_crudele_swing(df, fast=20, slow=50):
    """Trend expansion + EMA pullback.
    1. Trend: EMA20 > EMA50 (up) or EMA20 < EMA50 (down)
    2. Entry: price pulls back to EMA20 (touches EMA20 ± small buffer)
    3. Exit: EMA20 crosses EMA50 (trend reversal)
    """
    s = df['close']
    ema_fast = eng.ema(s, fast)
    ema_slow = eng.ema(s, slow)
    atr_val = eng.atr(df, 14)
    buffer = atr_val * 0.3  # 30% of ATR as buffer

    signal = pd.Series(0, index=df.index)
    in_pos = 0
    last_cross_dir = 0  # 1 = bull cross, -1 = bear cross

    for i in range(2, len(s)):
        prev_fast = ema_fast.iloc[i-1]
        prev_slow = ema_slow.iloc[i-1]
        prev2_fast = ema_fast.iloc[i-2]
        prev2_slow = ema_slow.iloc[i-2]
        prev_close = s.iloc[i-1]

        if pd.isna(prev_fast) or pd.isna(prev_slow): continue

        # Detect cross
        bull_cross = (prev_fast > prev_slow) and (prev2_fast <= prev2_slow)
        bear_cross = (prev_fast < prev_slow) and (prev2_fast >= prev2_slow)

        if bull_cross: last_cross_dir = 1
        if bear_cross: last_cross_dir = -1

        if in_pos == 0:
            # Entry: trend up + pullback to EMA20
            if last_cross_dir == 1 and prev_fast > prev_slow:
                if abs(prev_close - prev_fast) <= buffer.iloc[i-1]:
                    signal.iloc[i] = 1
                    in_pos = 1
            elif last_cross_dir == -1 and prev_fast < prev_slow:
                if abs(prev_close - prev_fast) <= buffer.iloc[i-1]:
                    signal.iloc[i] = -1
                    in_pos = -1
        elif in_pos == 1:  # long
            if bear_cross:  # trend reversed
                signal.iloc[i] = -1
                in_pos = 0
                last_cross_dir = -1
        elif in_pos == -1:  # short
            if bull_cross:  # trend reversed
                signal.iloc[i] = 1
                in_pos = 0
                last_cross_dir = 1

    return signal

# ═══════════════════════════════════════════════════════════════════════════
# STRATEGY 4: SMT Divergence + PO3 (Liquidity Sweep → 50% Retracement)
# ═══════════════════════════════════════════════════════════════════════════
# ICT reversal strategy:
# 1. Identify a prior range (last N bars' high-low)
# 2. Liquidity sweep: price wicks below the range low then closes back inside
# 3. Entry: enter long targeting 50% of the range
# 4. Stop: below the sweep low
# 5. Exit: at 50% retracement

def strategy_smt_po3(df, range_lookback=20):
    """SMT Divergence + PO3: liquidity sweep reversal targeting 50%.
    1. Prior range = last 20 bars' high-low
    2. Liquidity sweep: price makes a new low below the range low, but closes back inside
    3. Entry: long on the sweep close (fade the sweep)
    4. Target: 50% retracement of the range
    5. Stop: below the sweep low
    """
    s = df['close']
    h = df['high']
    l = df['low']

    signal = pd.Series(0, index=df.index)
    in_pos = 0

    for i in range(range_lookback + 1, len(s)):
        # Prior range
        range_high = h.iloc[i-1-range_lookback:i-1].max()
        range_low = l.iloc[i-1-range_lookback:i-1].min()
        range_mid = (range_high + range_low) / 2

        prev_high = h.iloc[i-1]
        prev_low = l.iloc[i-1]
        prev_close = s.iloc[i-1]

        if in_pos == 0:
            # Bullish sweep: low breaks below range_low, but close is back inside
            if prev_low < range_low and prev_close > range_low:
                signal.iloc[i] = 1
                in_pos = 1
            # Bearish sweep: high breaks above range_high, but close is back inside
            elif prev_high > range_high and prev_close < range_high:
                signal.iloc[i] = -1
                in_pos = -1
        elif in_pos == 1:  # long, exit at 50% retracement
            if prev_close >= range_mid:
                signal.iloc[i] = -1
                in_pos = 0
        elif in_pos == -1:  # short, exit at 50% retracement
            if prev_close <= range_mid:
                signal.iloc[i] = 1
                in_pos = 0

    return signal

# ═══════════════════════════════════════════════════════════════════════════
# STRATEGY 5: Algorithmic Strategy (Systematic Trend-Following Portfolio)
# ═══════════════════════════════════════════════════════════════════════════
# The "algorithmic strategy" on ChartFanatics is described as "systematic, no-code
# algorithmic strategy focused on building, stress-testing, and managing a portfolio
# of trading systems using risk-adjusted performance."
# This is a meta-strategy (portfolio of systems), not a single entry rule.
# I implement it as a multi-MA trend-following system with volatility-based sizing:
# 3 EMA alignment (10/20/50) + ATR-based position sizing + risk-adjusted exit.

def strategy_algorithmic(df, ema1=10, ema2=20, ema3=50):
    """Systematic trend-following with triple-EMA alignment.
    1. Trend: EMA10 > EMA20 > EMA50 (up) or EMA10 < EMA20 < EMA50 (down)
    2. Entry: on the bar where all 3 EMAs align (first bar of full alignment)
    3. Exit: signal-based (alignment breaks)
    """
    s = df['close']
    e1 = eng.ema(s, ema1)
    e2 = eng.ema(s, ema2)
    e3 = eng.ema(s, ema3)

    signal = pd.Series(0, index=df.index)
    in_pos = 0

    for i in range(1, len(s)):
        p1, p2, p3 = e1.iloc[i-1], e2.iloc[i-1], e3.iloc[i-1]
        if pd.isna(p1) or pd.isna(p2) or pd.isna(p3): continue

        bull_align = (p1 > p2) and (p2 > p3)
        bear_align = (p1 < p2) and (p2 < p3)

        if in_pos == 0:
            if bull_align:
                signal.iloc[i] = 1
                in_pos = 1
            elif bear_align:
                signal.iloc[i] = -1
                in_pos = -1
        elif in_pos == 1:
            if not bull_align:
                signal.iloc[i] = -1
                in_pos = 0
        elif in_pos == -1:
            if not bear_align:
                signal.iloc[i] = 1
                in_pos = 0

    return signal

# ═══════════════════════════════════════════════════════════════════════════
# RUN ALL STRATEGIES
# ═══════════════════════════════════════════════════════════════════════════

STRATEGIES = [
    ('Structure_OTE',           strategy_ote),
    ('Capitulation_MR',         strategy_capitulation_mr),
    ('Crudele_Swing',           strategy_crudele_swing),
    ('SMT_PO3',                 strategy_smt_po3),
    ('Algorithmic_Trend',       strategy_algorithmic),
]

INSTRUMENTS = ['EURUSD', 'GBPUSD', 'USDJPY']

print('═' * 70)
print('ChartFanatics Strategy Backtests — 5 strategies × 3 instruments')
print('═' * 70)

all_results = {}

for strat_name, strat_fn in STRATEGIES:
    print(f'\n{"═" * 60}')
    print(f'STRATEGY: {strat_name}')
    print(f'{"═" * 60}')

    strat_results = {}
    all_trades = []

    for sym in INSTRUMENTS:
        df = load_local(sym, '1h')
        try:
            signal = strat_fn(df)
        except Exception as e:
            print(f'  {sym}: signal error: {e}')
            continue
        n_signals = int((signal != 0).sum())
        if n_signals == 0:
            print(f'  {sym}: 0 signals — SKIP')
            continue

        # Use signal-based exit (the standard for trend-following)
        trades, _ = simulate_with_signal_exit(
            df, signal, None, None, 1.0,
            risk_pct=0.5, capital=100_000 / len(INSTRUMENTS),
            use_signal_exit=True, max_hold_bars=240
        )
        if not trades:
            print(f'  {sym}: 0 trades — SKIP')
            continue

        metrics = eng.compute_metrics(trades, capital=100_000 / len(INSTRUMENTS))
        gate = eng.prop_firm_gate(trades, capital=100_000 / len(INSTRUMENTS))
        print(f'  {sym}: n={metrics["n_trades"]:>4} ret={metrics["total_return_pct"]:+7.1f}% DD={metrics["max_dd_pct"]:>7.1f}% PF={metrics["pf"]:>5} Sh={metrics["sharpe"]:>5} gate={gate["passes"]}')

        for t in trades:
            t['instrument'] = sym
            t['strategy'] = strat_name
        all_trades.extend(trades)
        strat_results[sym] = {'metrics': metrics, 'gate': gate, 'n_trades': len(trades)}

    # Portfolio aggregate for this strategy
    if all_trades:
        df_tr = pd.DataFrame(all_trades)
        df_tr['entry_dt'] = pd.to_datetime(df_tr['entry_time'])
        total_return = df_tr['net_usd'].sum() / 100_000 * 100
        cum = df_tr.sort_values('entry_dt')['net_usd'].cumsum()
        max_dd = (cum - cum.cummax()).min() / 100_000 * 100
        n = len(df_tr)
        wins = df_tr[df_tr['net_usd'] > 0]['net_usd']
        losses = df_tr[df_tr['net_usd'] <= 0]['net_usd']
        pf = wins.sum() / abs(losses.sum()) if len(losses) and losses.sum() != 0 else 0
        win_rate = (df_tr['net_usd'] > 0).mean() * 100

        # 30-day window pass rate
        df_tr_sorted = df_tr.sort_values('entry_dt').reset_index(drop=True)
        df_tr_sorted['date'] = df_tr_sorted['entry_dt'].dt.date
        daily_pl = df_tr_sorted.groupby('date')['net_usd'].sum()
        date_min = df_tr_sorted['entry_dt'].min()
        date_max = df_tr_sorted['entry_dt'].max()
        window_starts = pd.date_range(date_min, date_max, freq='30D')
        n_windows = 0; n_pass = 0
        for ws in window_starts:
            we = ws + pd.Timedelta(days=30)
            win_trades = df_tr_sorted[(df_tr_sorted['entry_dt'] >= ws) & (df_tr_sorted['entry_dt'] < we)]
            if len(win_trades) < 3: continue
            win_pl = win_trades['net_usd'].sum()
            n_windows += 1
            if win_pl / 100_000 * 100 >= 8: n_pass += 1
        window_pass_rate = n_pass / n_windows if n_windows > 0 else 0

        # Trades per week
        df_tr_sorted['week'] = df_tr_sorted['entry_dt'].dt.isocalendar().week.astype(str) + '-' + df_tr_sorted['entry_dt'].dt.isocalendar().year.astype(str)
        trades_per_week = df_tr_sorted.groupby('week').size().mean()

        # Daily DD
        daily_cum = daily_pl.cumsum()
        daily_dd = (daily_cum - daily_cum.cummax()).min() / 100_000 * 100

        portfolio_summary = {
            'total_return_pct': round(total_return, 2),
            'max_dd_pct': round(max_dd, 2),
            'daily_dd_pct': round(daily_dd, 2),
            'n_trades': n,
            'win_pct': round(win_rate, 1),
            'pf': round(pf, 2),
            'trades_per_week': round(trades_per_week, 2),
            'window_pass_rate_pct': round(window_pass_rate * 100, 1),
            'n_windows_tested': n_windows,
            'n_windows_passed': n_pass,
            'passes_prop_firm_gate': bool(
                max_dd > -8 and daily_dd > -4 and trades_per_week >= 3 and window_pass_rate >= 0.60
            ),
        }
        print(f'  PORTFOLIO: ret={total_return:+.2f}% DD={max_dd:.2f}% PF={pf:.2f} n={n} 30d_pass={window_pass_rate*100:.1f}% gate={portfolio_summary["passes_prop_firm_gate"]}')
    else:
        portfolio_summary = {'total_return_pct': 0, 'passes_prop_firm_gate': False}

    all_results[strat_name] = {
        'per_instrument': strat_results,
        'portfolio': portfolio_summary,
    }

# Save
with open(OUT_DIR / 'chartfanatics_strategy_audit.json', 'w') as f:
    json.dump(all_results, f, indent=2, default=str)

# Print summary
print(f'\n\n{"═" * 70}')
print(f'CHARTFANATICS STRATEGY AUDIT — SUMMARY')
print(f'{"═" * 70}')
print(f'{"Strategy":<25} {"Ret%":>8} {"DD%":>8} {"PF":>5} {"N":>5} {"Win%":>5} {"30d%":>5} {"Gate":>5}')
for strat_name, _ in STRATEGIES:
    r = all_results.get(strat_name, {})
    p = r.get('portfolio', {})
    if not p: continue
    gate = 'PASS' if p.get('passes_prop_firm_gate') else 'fail'
    print(f'{strat_name:<25} {p.get("total_return_pct",0):>+8.1f} {p.get("max_dd_pct",0):>8.1f} {p.get("pf",0):>5} {p.get("n_trades",0):>5} {p.get("win_pct",0):>5.1f} {p.get("window_pass_rate_pct",0):>5.1f} {gate:>5}')

print(f'\n✓ Saved: {OUT_DIR / "chartfanatics_strategy_audit.json"}')
