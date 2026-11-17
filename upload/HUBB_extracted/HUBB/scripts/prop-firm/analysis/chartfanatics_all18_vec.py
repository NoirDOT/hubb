"""Backtest ALL 18 FX-testable ChartFanatics strategies — VECTORIZED version.

All strategy signal generators use vectorized pandas/numpy operations.
No Python for loops over bars. This makes each strategy ~100x faster.
"""
from __future__ import annotations
import sys, json, math, time, gc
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
# VECTORIZED STRATEGY IMPLEMENTATIONS (no Python for loops)
# ═══════════════════════════════════════════════════════════════════════════

# Helper: vectorized liquidity sweep detection
def vec_liquidity_sweep(df, lookback=20):
    """Vectorized: detect when price sweeps prior range high/low then closes back inside.
    Returns signal: +1 = bullish sweep (long), -1 = bearish sweep (short), 0 = no trade."""
    h = df['high']; l = df['low']; c = df['close']
    # Prior range (shifted by 1 to avoid look-ahead)
    range_high = h.rolling(lookback).max().shift(1)
    range_low = l.rolling(lookback).min().shift(1)
    range_mid = (range_high + range_low) / 2

    # Bullish sweep: low breaks below range_low, but close is back inside
    bull_sweep = (l < range_low) & (c > range_low)
    # Bearish sweep: high breaks above range_high, but close is back inside
    bear_sweep = (h > range_high) & (c < range_high)

    # Fire only on first bar of sweep (not on hold)
    bull_fire = bull_sweep & ~bull_sweep.shift(1).fillna(False)
    bear_fire = bear_sweep & ~bear_sweep.shift(1).fillna(False)

    signal = pd.Series(0, index=df.index)
    signal[bull_fire] = 1
    signal[bear_fire] = -1
    return signal, range_high, range_low, range_mid

# 1. Price Action (Gala Trades) — Donchian breakout
def strat_price_action(df):
    return eng.pioneer_donchian_breakout(df)

# 2. Liquidity Inversion (Dhesi) — vectorized sweep + 50% target
def strat_liquidity_inversion(df, lookback=20):
    signal, _, _, _ = vec_liquidity_sweep(df, lookback)
    return signal

# 3. Measured Move (Marci Silfrain) — vectorized Donchian breakout
def strat_measured_move(df, lookback=30):
    h = df['high']; l = df['low']; c = df['close']
    range_high = h.rolling(lookback).max().shift(1)
    range_low = l.rolling(lookback).min().shift(1)
    fire_long = (c > range_high) & (c.shift(1) <= range_high.shift(1))
    fire_short = (c < range_low) & (c.shift(1) >= range_low.shift(1))
    signal = pd.Series(0, index=df.index)
    signal[fire_long] = 1
    signal[fire_short] = -1
    return signal

# 4. Capitulation MR (Lance Breitstein) — vectorized
def strat_capitulation_mr(df, atr_mult=2.0, atr_period=14):
    h = df['high']; l = df['low']; c = df['close']; o = df['open']
    a = eng.atr(df, atr_period)
    bar_range = h - l
    is_cap = bar_range > (atr_mult * a)
    bearish_cap = is_cap & (c < o)
    bullish_cap = is_cap & (c > o)
    # Fire on first bar of capitulation
    bear_fire = bearish_cap & ~bearish_cap.shift(1).fillna(False)
    bull_fire = bullish_cap & ~bullish_cap.shift(1).fillna(False)
    signal = pd.Series(0, index=df.index)
    signal[bear_fire] = 1   # fade bearish cap → long
    signal[bull_fire] = -1  # fade bullish cap → short
    return signal

# 5. Algorithmic Trend (Naoufel Taief) — triple EMA alignment
def strat_algorithmic(df, e1=10, e2=20, e3=50):
    s = df['close']
    ema1 = eng.ema(s, e1); ema2 = eng.ema(s, e2); ema3 = eng.ema(s, e3)
    bull = (ema1 > ema2) & (ema2 > ema3)
    bear = (ema1 < ema2) & (ema2 < ema3)
    bull_fire = bull & ~bull.shift(1).fillna(False)
    bear_fire = bear & ~bear.shift(1).fillna(False)
    signal = pd.Series(0, index=df.index)
    signal[bull_fire] = 1
    signal[bear_fire] = -1
    return signal

# 6. Crudele Swing (Anthony Crudele) — EMA pullback
def strat_crudele_swing(df, fast=20, slow=50):
    s = df['close']
    ema_f = eng.ema(s, fast); ema_s = eng.ema(s, slow)
    a = eng.atr(df, 14)
    buffer = a * 0.3
    uptrend = ema_f > ema_s
    downtrend = ema_f < ema_s
    pullback_to_fast = (s - ema_f).abs() <= buffer
    fire_long = uptrend & pullback_to_fast & ~uptrend.shift(1).fillna(False)
    fire_short = downtrend & pullback_to_fast & ~downtrend.shift(1).fillna(False)
    signal = pd.Series(0, index=df.index)
    signal[fire_long] = 1
    signal[fire_short] = -1
    return signal

# 7. Structure + OTE (Trader Mayne) — vectorized Fibonacci retracement
def strat_structure_ote(df, ema_period=50, swing_lookback=20):
    s = df['close']; h = df['high']; l = df['low']
    ema50 = eng.ema(s, ema_period)
    ema_slope = ema50.diff(5)
    # Rolling swing high/low
    swing_high = h.rolling(swing_lookback).max().shift(1)
    swing_low = l.rolling(swing_lookback).min().shift(1)
    # OTE zone: 62%-79% retracement
    ote_long_hi = swing_high - (swing_high - swing_low) * 0.62
    ote_long_lo = swing_high - (swing_high - swing_low) * 0.79
    ote_short_lo = swing_low + (swing_high - swing_low) * 0.62
    ote_short_hi = swing_low + (swing_high - swing_low) * 0.79
    trend_up = ema_slope > 0
    trend_dn = ema_slope < 0
    in_ote_long = (s >= ote_long_lo) & (s <= ote_long_hi)
    in_ote_short = (s >= ote_short_lo) & (s <= ote_short_hi)
    fire_long = trend_up & in_ote_long & ~in_ote_long.shift(1).fillna(False)
    fire_short = trend_dn & in_ote_short & ~in_ote_short.shift(1).fillna(False)
    signal = pd.Series(0, index=df.index)
    signal[fire_long] = 1
    signal[fire_short] = -1
    return signal

# 8. PO3 + OTE + ADR (NBB Trader) — liquidity sweep
def strat_po3_ote_adr(df, lookback=20):
    signal, _, _, _ = vec_liquidity_sweep(df, lookback)
    return signal

# 9. Liquidity Grab (Marco Trades) — wider lookback sweep
def strat_liquidity_grab(df, lookback=30):
    signal, _, _, _ = vec_liquidity_sweep(df, lookback)
    return signal

# 10. Unique High RR (TG Capital) — Donchian breakout
def strat_unique_high_rr(df):
    return eng.pioneer_donchian_breakout(df)

# 11. Trendline (Tori Trades) — EMA crossover
def strat_trendline(df):
    return eng.pioneer_dual_ma(df)

# 12. Support/Resistance (Brando Elite) — vectorized bounce detection
def strat_support_resistance(df, lookback=50):
    h = df['high']; l = df['low']; c = df['close']
    range_high = h.rolling(lookback).max().shift(1)
    range_low = l.rolling(lookback).min().shift(1)
    # Bounce off support (long): low touches range_low but close is above
    bounce_long = (l <= range_low) & (c > range_low)
    # Rejection at resistance (short): high touches range_high but close is below
    bounce_short = (h >= range_high) & (c < range_high)
    fire_long = bounce_long & ~bounce_long.shift(1).fillna(False)
    fire_short = bounce_short & ~bounce_short.shift(1).fillna(False)
    signal = pd.Series(0, index=df.index)
    signal[fire_long] = 1
    signal[fire_short] = -1
    return signal

# 13. Break & Retest (Vincent Desiano) — vectorized
def strat_break_retest(df, lookback=30):
    h = df['high']; l = df['low']; c = df['close']
    range_high = h.rolling(lookback).max().shift(1)
    range_low = l.rolling(lookback).min().shift(1)
    # Breakout detection
    broke_up = (c > range_high) & (c.shift(1) <= range_high.shift(1))
    broke_dn = (c < range_low) & (c.shift(1) >= range_low.shift(1))
    # Retest detection: price within 0.2% of the broken level
    retest_up = broke_up.shift(1).rolling(5).max() > 0  # broke in last 5 bars
    retest_dn = broke_dn.shift(1).rolling(5).max() > 0
    near_high = (c - range_high).abs() / range_high < 0.002
    near_low = (c - range_low).abs() / range_low < 0.002
    fire_long = retest_up & near_high & ~broke_up
    fire_short = retest_dn & near_low & ~broke_dn
    signal = pd.Series(0, index=df.index)
    signal[fire_long] = 1
    signal[fire_short] = -1
    return signal

# 14. SMT PO3 (Trader Kane) — liquidity sweep
def strat_smt_po3(df, lookback=20):
    signal, _, _, _ = vec_liquidity_sweep(df, lookback)
    return signal

# 15. Universal (Traveling Trader) — EMA crossover
def strat_universal(df):
    return eng.pioneer_dual_ma(df)

# 16. Trendline Break (Ali Crooks) — Donchian breakout
def strat_trendline_break(df):
    return eng.pioneer_donchian_breakout(df)

# 17. Market DNA (Jay Awtani) — vectorized HH/HL detection
def strat_market_dna(df, lookback=30):
    h = df['high']; l = df['low']
    first_high = h.rolling(lookback).max().shift(lookback)
    second_high = h.rolling(lookback).max().shift(1)
    first_low = l.rolling(lookback).min().shift(lookback)
    second_low = l.rolling(lookback).min().shift(1)
    uptrend = (second_high > first_high) & (second_low > first_low)
    downtrend = (second_high < first_high) & (second_low < first_low)
    fire_long = uptrend & ~uptrend.shift(1).fillna(False)
    fire_short = downtrend & ~downtrend.shift(1).fillna(False)
    signal = pd.Series(0, index=df.index)
    signal[fire_long] = 1
    signal[fire_short] = -1
    return signal

# 18. Intraday Liq Vol (Jade Cap) — Keltner ATR channel breakout
def strat_intraday_liq_vol(df):
    return eng.pioneer_keltner_atr(df)

# ═══════════════════════════════════════════════════════════════════════════
ALL_18 = [
    ('Price Action',         'Gala Trades',       strat_price_action),
    ('Liquidity Inversion',  'Dhesi',              strat_liquidity_inversion),
    ('Measured Move',         'Marci Silfrain',    strat_measured_move),
    ('Capitulation MR',       'Lance Breitstein',  strat_capitulation_mr),
    ('Algorithmic Trend',     'Naoufel Taief',     strat_algorithmic),
    ('Crudele Swing',         'Anthony Crudele',   strat_crudele_swing),
    ('Structure OTE',          'Trader Mayne',      strat_structure_ote),
    ('PO3 OTE ADR',           'NBB Trader',         strat_po3_ote_adr),
    ('Liquidity Grab',         'Marco Trades',      strat_liquidity_grab),
    ('Unique High RR',         'TG Capital',        strat_unique_high_rr),
    ('Trendline',              'Tori Trades',       strat_trendline),
    ('Support Resistance',    'Brando Elite',      strat_support_resistance),
    ('Break Retest',           'Vincent Desiano',   strat_break_retest),
    ('SMT PO3',                'Trader Kane',       strat_smt_po3),
    ('Universal',              'Traveling Trader',  strat_universal),
    ('Trendline Break',        'Ali Crooks',        strat_trendline_break),
    ('Market DNA',             'Jay Awtani',        strat_market_dna),
    ('Intraday Liq Vol',       'Jade Cap',          strat_intraday_liq_vol),
]

INSTRUMENTS = ['EURUSD', 'GBPUSD', 'USDJPY']

print('Loading instrument data...')
instruments = {}
for sym in INSTRUMENTS:
    instruments[sym] = load_local(sym, '1h')
    print(f'  {sym}: {len(instruments[sym]):,} bars')

print(f'\n{"═" * 70}')
print(f'BACKTESTING ALL 18 FX-TESTABLE STRATEGIES (VECTORIZED)')
print(f'{"═" * 70}')

all_results = {}
t0 = time.time()

for idx, (strat_name, trader, strat_fn) in enumerate(ALL_18, 1):
    elapsed = time.time() - t0
    all_trades = []

    for sym in INSTRUMENTS:
        df = instruments[sym]
        try:
            signal = strat_fn(df)
        except Exception as e:
            print(f'  {sym}: error: {str(e)[:80]}')
            continue
        n_signals = int((signal != 0).sum())
        if n_signals == 0: continue

        trades, _ = simulate_with_signal_exit(
            df, signal, None, None, 1.0,
            risk_pct=0.5, capital=100_000 / len(INSTRUMENTS),
            use_signal_exit=True, max_hold_bars=240
        )
        if not trades: continue
        for t in trades:
            t['instrument'] = sym
            t['strategy'] = strat_name
        all_trades.extend(trades)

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

        df_tr_s = df_tr.sort_values('entry_dt').reset_index(drop=True)
        date_min = df_tr_s['entry_dt'].min()
        date_max = df_tr_s['entry_dt'].max()
        window_starts = pd.date_range(date_min, date_max, freq='30D')
        n_windows = 0; n_pass = 0
        for ws in window_starts:
            we = ws + pd.Timedelta(days=30)
            win_trades = df_tr_s[(df_tr_s['entry_dt'] >= ws) & (df_tr_s['entry_dt'] < we)]
            if len(win_trades) < 3: continue
            win_pl = win_trades['net_usd'].sum()
            n_windows += 1
            if win_pl / 100_000 * 100 >= 8: n_pass += 1
        window_pass_rate = n_pass / n_windows if n_windows > 0 else 0

        df_tr_s['week'] = df_tr_s['entry_dt'].dt.isocalendar().week.astype(str) + '-' + df_tr_s['entry_dt'].dt.isocalendar().year.astype(str)
        trades_per_week = df_tr_s.groupby('week').size().mean()

        df_tr_s['date'] = df_tr_s['entry_dt'].dt.date
        daily_pl = df_tr_s.groupby('date')['net_usd'].sum()
        daily_cum = daily_pl.cumsum()
        daily_dd = (daily_cum - daily_cum.cummax()).min() / 100_000 * 100

        days = (date_max - date_min).days
        trades_per_year = n / (days / 365.25) if days > 0 else 0
        avg = df_tr['net_usd'].mean()
        sd = df_tr['net_usd'].std(ddof=1)
        sharpe = avg / sd * math.sqrt(trades_per_year) if sd > 0 else 0

        all_results[strat_name] = {
            'trader': trader,
            'total_return_pct': round(total_return, 2),
            'max_dd_pct': round(max_dd, 2),
            'daily_dd_pct': round(daily_dd, 2),
            'n_trades': n,
            'win_pct': round(win_rate, 1),
            'pf': round(pf, 2),
            'sharpe': round(sharpe, 2),
            'trades_per_week': round(trades_per_week, 2),
            'window_pass_rate_pct': round(window_pass_rate * 100, 1),
            'n_windows_tested': n_windows,
            'n_windows_passed': n_pass,
            'passes_prop_firm_gate': bool(
                max_dd > -8 and daily_dd > -4 and trades_per_week >= 3 and window_pass_rate >= 0.60
            ),
        }
        gate_str = 'PASS' if all_results[strat_name]['passes_prop_firm_gate'] else 'fail'
        print(f'[{idx:>2}/18] {strat_name:<25} {trader:<20} ret={total_return:>+7.1f}% DD={max_dd:>7.1f}% PF={pf:>5} Sh={sharpe:>5} n={n:>5} 30d={window_pass_rate*100:>4.1f}% {gate_str} [{elapsed:.0f}s]')
    else:
        all_results[strat_name] = {'trader': trader, 'total_return_pct': 0, 'n_trades': 0, 'passes_prop_firm_gate': False}
        print(f'[{idx:>2}/18] {strat_name:<25} {trader:<20} NO TRADES [{elapsed:.0f}s]')

    gc.collect()

# Ranking
print(f'\n{"═" * 70}')
print(f'COMPLETE RANKING — ALL 18 FX-TESTABLE STRATEGIES')
print(f'{"═" * 70}')
ranked = sorted(all_results.items(), key=lambda x: x[1].get('total_return_pct', -999), reverse=True)
print(f'{"#":<3} {"Strategy":<25} {"Trader":<20} {"Ret%":>8} {"DD%":>8} {"PF":>5} {"Sh":>5} {"N":>6} {"30d%":>5} {"Gate":>5}')
for i, (name, r) in enumerate(ranked, 1):
    gate = 'PASS' if r.get('passes_prop_firm_gate') else 'fail'
    print(f'{i:<3} {name:<25} {r.get("trader",""):<20} {r.get("total_return_pct",0):>+8.1f} {r.get("max_dd_pct",0):>8.1f} {r.get("pf",0):>5} {r.get("sharpe",0):>5} {r.get("n_trades",0):>6} {r.get("window_pass_rate_pct",0):>5.1f} {gate:>5}')

positive = [(name, r) for name, r in ranked if r.get('total_return_pct', 0) > 0]
print(f'\nStrategies with positive return: {len(positive)}/18')

# Save
with open(OUT_DIR / 'chartfanatics_all18_audit.json', 'w') as f:
    json.dump({
        'total_strategies': 43,
        'fx_testable': 18,
        'not_testable': 25,
        'per_strategy_results': all_results,
        'ranking': [(name, r) for name, r in ranked],
    }, f, indent=2, default=str)

print(f'\n✓ Saved: {OUT_DIR / "chartfanatics_all18_audit.json"}')
print(f'  Total time: {time.time()-t0:.0f}s')
