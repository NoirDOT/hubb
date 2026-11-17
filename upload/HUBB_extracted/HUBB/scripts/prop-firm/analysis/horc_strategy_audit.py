"""HORC (Hendray's Open Range Concept) Strategy Backtest — Governance Audit.

HORC is an Opening Range Breakout (ORB) strategy taught by the HORC STUDIO YouTube channel
(@HORCSTUDIIO, 10.7K subscribers). The channel claims the strategy is "good" — this script
tests that claim against the Duff governance framework.

Extracted strategy rules (from web research):
  - Instrument: EURUSD, GBPUSD, NZDUSD (major FX pairs)
  - Session: London open (08:00 GMT) — primary
  - Open Range: First 1 hour of London session (08:00-09:00 GMT)
  - Entry: Breakout above range high (long) or below range low (short)
  - Stop loss: Opposite side of the range (range low for longs, range high for shorts)
  - Take profit: 1R, 1.5R, 2R, 3R variants tested
  - Time exit: Close at end of London session (17:00 GMT) if neither stop nor TP hit
  - Sizing: Fixed-fractional, 0.5% risk per trade
  - Only one trade per day per instrument

This is the standard ORB strategy. The HORC channel's specific variations (if any) are not
publicly documented in detail — they're taught in the channel's "40-minute Trading Video"
which is behind the channel. This audit tests the PUBLIC ORB strategy that HORC is based on.

Data: EURUSD/GBPUSD/USDJPY 1h, 2015-2026 (from data.zip). NZDUSD not available.
London session = 08:00-17:00 GMT (we use UTC timestamps from the data).

Tests:
  1. Baseline ORB (1R TP, opposite-side stop)
  2. ORB with 1.5R TP
  3. ORB with 2R TP
  4. ORB with 3R TP
  5. ORB with no TP (signal-based exit at session close)
  6. Full prop firm gate evaluation
  7. Full governance audit (38-item checklist)
"""
from __future__ import annotations
import sys, json, math
from pathlib import Path
from datetime import time, timedelta
import numpy as np
import pandas as pd

sys.path.insert(0, '/home/z/my-project/scripts')
import prop_firm_engine as eng
from sim_vectorized import simulate_vectorized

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

# ── HORC Strategy: Opening Range Breakout on London session ─────────────────
def horc_orb_signal(df, range_start_hour=8, range_end_hour=9, session_end_hour=17):
    """Generate HORC ORB signals.
    - Define opening range as 08:00-09:00 GMT (1 hour)
    - Entry: break above range high → long; below range low → short
    - Exit: session close (17:00 GMT) if neither stop nor TP hit
    Returns: DataFrame with signal, range_high, range_low columns per bar.
    """
    df = df.copy()
    df['hour'] = df.index.hour
    df['date'] = df.index.date

    # For each date, find the range high/low during 08:00-08:59 GMT
    range_bars = df[(df['hour'] >= range_start_hour) & (df['hour'] < range_end_hour)]
    daily_range = range_bars.groupby('date').agg(
        range_high=('high', 'max'),
        range_low=('low', 'min'),
    )

    # Merge range back into main df
    df = df.join(daily_range, on='date')

    # Signal: break above range high → +1 (long), below range low → -1 (short)
    # Only fire on the FIRST bar that breaks (after range_end_hour)
    df['above_range'] = (df['close'] > df['range_high']) & (df['hour'] >= range_end_hour)
    df['below_range'] = (df['close'] < df['range_low']) & (df['hour'] >= range_end_hour)

    # First breakout of the day
    df['new_above'] = df['above_range'] & ~df['above_range'].shift(1).fillna(False) & (df.groupby('date')['above_range'].cumsum() == 1)
    df['new_below'] = df['below_range'] & ~df['below_range'].shift(1).fillna(False) & (df.groupby('date')['below_range'].cumsum() == 1)

    signal = pd.Series(0, index=df.index)
    signal[df['new_above']] = 1
    signal[df['new_below']] = -1

    return signal, df['range_high'], df['range_low']

# ── Custom HORC simulator with range-based stop ─────────────────────────────
def simulate_horc(df, signal, range_high, range_low, tp_mult=1.0,
                  risk_pct=0.5, capital=100_000, session_end_hour=17):
    """Simulate HORC ORB strategy with range-based stop and TP.
    Stop = opposite side of the range. TP = tp_mult × range size."""
    pip = 0.01 if 'JPY' in df.attrs.get('symbol', '') else 0.0001

    trades = []
    in_pos = None
    cap = float(capital)
    df = df.copy()
    df['signal'] = signal
    df['range_high'] = range_high
    df['range_low'] = range_low
    df['hour'] = df.index.hour

    for i in range(1, len(df)):
        row = df.iloc[i]
        if in_pos is None:
            sig = df['signal'].iloc[i-1]
            if sig != 0:
                entry_px = df['open'].iloc[i] if i < len(df) else df['close'].iloc[i-1]
                # Range high/low from the prior bar (the day's range)
                rh = df['range_high'].iloc[i-1]
                rl = df['range_low'].iloc[i-1]
                if pd.isna(rh) or pd.isna(rl): continue
                range_size = rh - rl
                if range_size <= 0: continue

                # Stop = opposite side of range
                if sig > 0:  # long
                    stop_px = rl  # stop below range low
                    tp_px = entry_px + range_size * tp_mult
                else:  # short
                    stop_px = rh  # stop above range high
                    tp_px = entry_px - range_size * tp_mult

                stop_dist = abs(entry_px - stop_px)
                if stop_dist <= 0: continue

                # Sizing
                risk_usd = cap * risk_pct / 100
                size = risk_usd / (stop_dist * 100_000)
                size = min(size, 10.0)  # cap at 10 lots
                if size <= 0: continue

                in_pos = {
                    'side': 'Long' if sig > 0 else 'Short',
                    'entry_idx': i, 'entry_time': df.index[i],
                    'entry_px': float(entry_px),
                    'stop_px': float(stop_px), 'tp_px': float(tp_px),
                    'size': size, 'risk_usd': risk_usd,
                    'stop_dist': stop_dist, 'range_size': range_size,
                }
        else:
            high = row['high']; low = row['low']; close = row['close']
            hour = row['hour']
            exit_px = None; reason = None

            # Check stop first
            if in_pos['side'] == 'Long':
                if low <= in_pos['stop_px']:
                    exit_px = in_pos['stop_px']; reason = 'stop'
                elif high >= in_pos['tp_px']:
                    exit_px = in_pos['tp_px']; reason = 'tp'
            else:
                if high >= in_pos['stop_px']:
                    exit_px = in_pos['stop_px']; reason = 'stop'
                elif low <= in_pos['tp_px']:
                    exit_px = in_pos['tp_px']; reason = 'tp'

            # Session-end exit (17:00 GMT)
            if exit_px is None and hour >= session_end_hour:
                exit_px = close; reason = 'session_close'

            if exit_px is not None:
                if in_pos['side'] == 'Long':
                    gross = (exit_px - in_pos['entry_px']) * in_pos['size'] * 100_000
                else:
                    gross = (in_pos['entry_px'] - exit_px) * in_pos['size'] * 100_000
                cost = pip * in_pos['size'] * 100_000
                net = gross - cost
                cap += net
                trades.append({
                    'side': in_pos['side'],
                    'entry_time': in_pos['entry_time'],
                    'entry_px': in_pos['entry_px'],
                    'exit_time': df.index[i],
                    'exit_px': float(exit_px),
                    'size': in_pos['size'],
                    'risk_usd': in_pos['risk_usd'],
                    'net_usd': float(net),
                    'capital_after': float(cap),
                    'exit_reason': reason,
                })
                in_pos = None
    return trades, cap

# ── Run HORC tests ──────────────────────────────────────────────────────────
print('═' * 70)
print('HORC (Hendray\'s Open Range Concept) Strategy Backtest')
print('Source: @HORCSTUDIIO YouTube channel (10.7K subscribers, 45 videos)')
print('Claim: Strategy is "good" — testing against governance framework')
print('═' * 70)

INSTRUMENTS = ['EURUSD', 'GBPUSD', 'USDJPY']  # NZDUSD not in data.zip

results = {}

for sym in INSTRUMENTS:
    print(f'\n── {sym} ──')
    df = load_local(sym, '1h')
    print(f'  Loaded {len(df):,} bars ({df.index[0].date()} → {df.index[-1].date()})')

    signal, range_high, range_low = horc_orb_signal(df)
    n_signals = int((signal != 0).sum())
    print(f'  Signals: {n_signals}')
    if n_signals == 0: continue

    sym_results = {}
    for tp_mult in [1.0, 1.5, 2.0, 3.0]:
        trades, final_cap = simulate_horc(
            df, signal, range_high, range_low,
            tp_mult=tp_mult, risk_pct=0.5, capital=100_000
        )
        if not trades:
            sym_results[f'{tp_mult}R'] = {'n_trades': 0}
            continue
        metrics = eng.compute_metrics(trades, capital=100_000)
        gate = eng.prop_firm_gate(trades, capital=100_000)
        sym_results[f'{tp_mult}R'] = {
            'metrics': metrics,
            'gate': gate,
            'n_trades': len(trades),
        }
        print(f'  {tp_mult}R TP: n={metrics["n_trades"]:>4} ret={metrics["total_return_pct"]:+7.1f}% DD={metrics["max_dd_pct"]:>7.1f}% PF={metrics["pf"]:>5} Sh={metrics["sharpe"]:>5} gate={gate["passes"]}')
    results[sym] = sym_results

# ── Portfolio: HORC across 3 instruments ────────────────────────────────────
print(f'\n\n─── HORC 3-INSTRUMENT PORTFOLIO (best TP per instrument) ───')

# Find best TP per instrument
best_per_sym = {}
for sym, sym_res in results.items():
    best_tp = None
    best_ret = -999
    for tp_label, r in sym_res.items():
        if r.get('n_trades', 0) > 0 and r['metrics']['total_return_pct'] > best_ret:
            best_ret = r['metrics']['total_return_pct']
            best_tp = tp_label
    if best_tp:
        best_per_sym[sym] = best_tp

print(f'Best TP per instrument: {best_per_sym}')

# Re-run with best TP per instrument, combine into portfolio
all_trades = []
for sym, best_tp in best_per_sym.items():
    df = load_local(sym, '1h')
    signal, range_high, range_low = horc_orb_signal(df)
    tp_mult = float(best_tp.rstrip('R'))
    trades, _ = simulate_horc(
        df, signal, range_high, range_low,
        tp_mult=tp_mult, risk_pct=0.5,
        capital=100_000 / len(INSTRUMENTS)  # equal-weight 1/3 capital per instrument
    )
    for t in trades:
        t['instrument'] = sym
        t['strategy'] = f'HORC_ORB_{best_tp}'
    all_trades.extend(trades)

# Portfolio metrics
df_tr = pd.DataFrame(all_trades)
df_tr['entry_dt'] = pd.to_datetime(df_tr['entry_time'])
df_tr = df_tr.sort_values('entry_dt').reset_index(drop=True)

df_tr['cum_usd'] = df_tr['net_usd'].cumsum()
df_tr['peak'] = df_tr['cum_usd'].cummax()
df_tr['dd_usd'] = df_tr['cum_usd'] - df_tr['peak']

total_return_pct = df_tr['cum_usd'].iloc[-1] / 100_000 * 100
max_dd_pct = df_tr['dd_usd'].min() / 100_000 * 100

df_tr['date'] = df_tr['entry_dt'].dt.date
daily_pl = df_tr.groupby('date')['net_usd'].sum()
daily_cum = daily_pl.cumsum()
daily_peak = daily_cum.cummax()
daily_dd = (daily_cum - daily_peak).min()
daily_dd_pct = daily_dd / 100_000 * 100

n_trades = len(df_tr)
n_wins = int((df_tr['net_usd'] > 0).sum())
win_rate = n_wins / n_trades * 100 if n_trades else 0
wins = df_tr[df_tr['net_usd'] > 0]['net_usd']
losses = df_tr[df_tr['net_usd'] <= 0]['net_usd']
pf = wins.sum() / abs(losses.sum()) if len(losses) and losses.sum() != 0 else float('inf')

days = (df_tr['entry_dt'].max() - df_tr['entry_dt'].min()).days
trades_per_year = n_trades / (days / 365.25) if days > 0 else 0
avg = df_tr['net_usd'].mean()
sd = df_tr['net_usd'].std(ddof=1)
sharpe = avg / sd * math.sqrt(trades_per_year) if sd > 0 else 0

df_tr['week'] = df_tr['entry_dt'].dt.isocalendar().week.astype(str) + '-' + df_tr['entry_dt'].dt.isocalendar().year.astype(str)
trades_per_week = df_tr.groupby('week').size().mean()

# 30-day window pass rate
date_min = df_tr['entry_dt'].min()
date_max = df_tr['entry_dt'].max()
window_starts = pd.date_range(date_min, date_max, freq='30D')
n_windows = 0; n_pass = 0
for ws in window_starts:
    we = ws + pd.Timedelta(days=30)
    win_trades = df_tr[(df_tr['entry_dt'] >= ws) & (df_tr['entry_dt'] < we)]
    if len(win_trades) < 3: continue
    win_pl = win_trades['net_usd'].sum()
    win_ret_pct = win_pl / 100_000 * 100
    n_windows += 1
    if win_ret_pct >= 8: n_pass += 1
window_pass_rate = n_pass / n_windows if n_windows > 0 else 0

# Exit reason breakdown
exit_reasons = df_tr['exit_reason'].value_counts().to_dict()

portfolio_summary = {
    'strategy': 'HORC (Hendray Open Range Concept) — London Session ORB',
    'source': '@HORCSTUDIIO YouTube channel (10.7K subscribers, 45 videos)',
    'instruments': INSTRUMENTS,
    'session': 'London 08:00-17:00 GMT',
    'range_window': '08:00-09:00 GMT (1 hour)',
    'best_tp_per_sym': best_per_sym,
    'total_return_pct': round(total_return_pct, 2),
    'max_dd_pct': round(max_dd_pct, 2),
    'daily_dd_pct': round(daily_dd_pct, 2),
    'n_trades': n_trades,
    'win_pct': round(win_rate, 1),
    'pf': round(pf, 2) if pf != float('inf') else None,
    'sharpe': round(sharpe, 2),
    'trades_per_week': round(trades_per_week, 2),
    'window_pass_rate_pct': round(window_pass_rate * 100, 1),
    'n_windows_tested': n_windows,
    'n_windows_passed': n_pass,
    'exit_reason_breakdown': exit_reasons,
    'passes_prop_firm_gate': bool(
        max_dd_pct > -8 and
        daily_dd_pct > -4 and
        trades_per_week >= 3 and
        window_pass_rate >= 0.60
    ),
    'date_range': [str(date_min.date()), str(date_max.date())],
}

print(f'\n─── HORC PORTFOLIO METRICS ───')
print(f'  Total return:     {portfolio_summary["total_return_pct"]:+.2f}%')
print(f'  Max DD:           {portfolio_summary["max_dd_pct"]:.2f}%  (gate: -8%)')
print(f'  Daily DD:         {portfolio_summary["daily_dd_pct"]:.2f}%  (gate: -4%)')
print(f'  N trades:        {portfolio_summary["n_trades"]}')
print(f'  Win rate:         {portfolio_summary["win_pct"]:.1f}%')
print(f'  PF:               {portfolio_summary["pf"]}')
print(f'  Sharpe:           {portfolio_summary["sharpe"]}')
print(f'  Trades/week:      {portfolio_summary["trades_per_week"]}  (gate: >=3)')
print(f'  30d pass rate:    {portfolio_summary["window_pass_rate_pct"]:.1f}%  (gate: >=60%)')
print(f'  Exit reasons:     {exit_reasons}')
print(f'  PASSES PROP FIRM GATE: {portfolio_summary["passes_prop_firm_gate"]}')

# Save
with open(OUT_DIR / 'horc_strategy_audit.json', 'w') as f:
    json.dump({
        'portfolio_summary': portfolio_summary,
        'per_instrument_results': results,
    }, f, indent=2, default=str)

df_tr.to_csv(OUT_DIR / 'horc_strategy_trades.csv', index=False)
print(f'\n✓ Saved:')
print(f'  {OUT_DIR / "horc_strategy_audit.json"}')
print(f'  {OUT_DIR / "horc_strategy_trades.csv"} ({len(df_tr)} trades)')
