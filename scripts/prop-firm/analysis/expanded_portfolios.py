"""Test 15, 20, and 25-instrument portfolios to push the 30-day pass rate above 60%.

Prior results:
  3-instrument:  15.6% 30d pass
  5-instrument:  19.1% 30d pass
  7-instrument:  13.5% 30d pass
  10-instrument: 24.1% 30d pass

Testing:
  15-instrument (all 1h instruments with positive return)
  20-instrument (all available 1h + 4h instruments)
  25-instrument (everything available)
  All 29 instruments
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

def load_data(symbol, timeframe):
    fp = DATA_DIR / f'{symbol}_{timeframe}.csv'
    if not fp.exists(): return None
    df = pd.read_csv(fp)
    col_map = {'Datetime': 'ts', 'datetime': 'ts', 'Date': 'ts', 'date': 'ts',
               'Open': 'open', 'open': 'open', 'OPEN': 'open',
               'High': 'high', 'high': 'high', 'HIGH': 'high',
               'Low': 'low', 'low': 'low', 'LOW': 'low',
               'Close': 'close', 'close': 'close', 'CLOSE': 'close',
               'Volume': 'vol', 'volume': 'vol', 'VOL': 'vol'}
    df = df.rename(columns={k: v for k, v in col_map.items() if k in df.columns})
    if 'ts' not in df.columns:
        df.columns = ['ts'] + list(df.columns[1:])
    df['ts'] = pd.to_datetime(df['ts'], errors='coerce')
    df = df.dropna(subset=['ts'])
    df = df.set_index('ts').sort_index()
    df = df.loc['2015-01-01':]
    df.attrs['symbol'] = symbol
    return df

STRATEGY_MAP = {n: fn for fam, n, fn in eng.STRATEGIES}
INITIAL_CAPITAL = 100_000

# ALL instruments available
ALL_INSTRUMENTS = sorted(list(set(
    f.stem.split('_')[0] for f in DATA_DIR.glob('*_1h.csv')
)))

print('═' * 70)
print('EXPANDED PORTFOLIO TEST — 15, 20, 25, 29 instruments')
print(f'Available instruments: {len(ALL_INSTRUMENTS)}')
print('═' * 70)

# Pre-compute trades for ALL instruments on 1h
print('\nPre-computing Ichimoku Triple Confirm on all instruments (1h)...')
instrument_trades = {}

for sym in ALL_INSTRUMENTS:
    df = load_data(sym, '1h')
    if df is None or len(df) < 200:
        continue
    try:
        signal = STRATEGY_MAP['Ich_Triple_Confirm'](df)
    except:
        continue
    n_signals = int((signal != 0).sum())
    if n_signals == 0: continue

    trades, _ = simulate_with_signal_exit(
        df, signal, None, None, 1.0,
        risk_pct=0.5, capital=INITIAL_CAPITAL,
        use_signal_exit=True, max_hold_bars=240
    )
    if not trades: continue

    m = eng.compute_metrics(trades, capital=INITIAL_CAPITAL)
    for t in trades:
        t['instrument'] = sym
    instrument_trades[sym] = trades
    ret_str = '★' if m['total_return_pct'] > 100 else ('+' if m['total_return_pct'] > 0 else ' ')
    print(f'  {ret_str} {sym:<10}: n={m["n_trades"]:>4} ret={m["total_return_pct"]:+8.1f}% DD={m["max_dd_pct"]:>7.1f}% PF={m["pf"] if m["pf"] else "inf":>5}')
    gc.collect()

print(f'\nInstruments with trades: {len(instrument_trades)}/{len(ALL_INSTRUMENTS)}')

# Sort by return
sorted_syms = sorted(instrument_trades.keys(),
    key=lambda s: eng.compute_metrics(instrument_trades[s], capital=INITIAL_CAPITAL)['total_return_pct'],
    reverse=True)

def build_and_evaluate(selected_syms, label):
    """Build equal-weight portfolio and evaluate."""
    available = [s for s in selected_syms if s in instrument_trades]
    if len(available) < 2: return None
    weight = 100.0 / len(available)

    all_trades = []
    for sym in available:
        trades = instrument_trades[sym]
        scale = weight / 100.0
        for t in trades:
            t_copy = dict(t)
            t_copy['net_usd'] = t['net_usd'] * scale
            t_copy['risk_usd'] = t.get('risk_usd', 0) * scale
            t_copy['size'] = t.get('size', 0) * scale
            t_copy['portfolio_weight'] = weight
            all_trades.append(t_copy)

    df_tr = pd.DataFrame(all_trades)
    df_tr['entry_dt'] = pd.to_datetime(df_tr['entry_time'], utc=True, errors='coerce')
    if df_tr['entry_dt'].dt.tz is not None:
        df_tr['entry_dt'] = df_tr['entry_dt'].dt.tz_localize(None)
    df_tr = df_tr.sort_values('entry_dt').reset_index(drop=True)

    total_return = df_tr['net_usd'].sum() / INITIAL_CAPITAL * 100
    cum = df_tr['net_usd'].cumsum()
    max_dd = (cum - cum.cummax()).min() / INITIAL_CAPITAL * 100
    n = len(df_tr)
    wins = df_tr[df_tr['net_usd'] > 0]['net_usd']
    losses = df_tr[df_tr['net_usd'] <= 0]['net_usd']
    pf = wins.sum() / abs(losses.sum()) if len(losses) and losses.sum() != 0 else 0
    win_rate = (df_tr['net_usd'] > 0).mean() * 100
    days = (df_tr['entry_dt'].max() - df_tr['entry_dt'].min()).days
    trades_per_year = n / (days / 365.25) if days > 0 else 0
    avg = df_tr['net_usd'].mean()
    sd = df_tr['net_usd'].std(ddof=1)
    sharpe = avg / sd * math.sqrt(trades_per_year) if sd > 0 else 0

    df_tr['week'] = df_tr['entry_dt'].dt.isocalendar().week.astype(str) + '-' + df_tr['entry_dt'].dt.isocalendar().year.astype(str)
    trades_per_week = df_tr.groupby('week').size().mean()

    df_tr['date'] = df_tr['entry_dt'].dt.date
    daily_pl = df_tr.groupby('date')['net_usd'].sum()
    daily_cum = daily_pl.cumsum()
    daily_dd = (daily_cum - daily_cum.cummax()).min() / INITIAL_CAPITAL * 100

    date_min = df_tr['entry_dt'].min()
    date_max = df_tr['entry_dt'].max()
    window_starts = pd.date_range(date_min, date_max, freq='30D')
    n_windows = 0; n_pass = 0
    for ws in window_starts:
        we = ws + pd.Timedelta(days=30)
        win_trades = df_tr[(df_tr['entry_dt'] >= ws) & (df_tr['entry_dt'] < we)]
        if len(win_trades) < 3: continue
        win_pl = win_trades['net_usd'].sum()
        n_windows += 1
        if win_pl / INITIAL_CAPITAL * 100 >= 8: n_pass += 1
    window_pass_rate = n_pass / n_windows if n_windows > 0 else 0

    passes = (max_dd > -8 and daily_dd > -4 and trades_per_week >= 3 and window_pass_rate >= 0.60)

    result = {
        'instruments': available,
        'n_instruments': len(available),
        'weight_pct': round(weight, 2),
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
        'passes_prop_firm_gate': bool(passes),
    }

    gate_str = 'PASS' if passes else 'fail'
    print(f'\n── {label} ({len(available)} instruments, {weight:.1f}% each) ──')
    print(f'  Total return:     {total_return:+.2f}%')
    print(f'  Max DD:           {max_dd:.2f}%  (gate: -8%)  {"PASS" if max_dd > -8 else "FAIL"}')
    print(f'  Daily DD:         {daily_dd:.2f}%  (gate: -4%)  {"PASS" if daily_dd > -4 else "FAIL"}')
    print(f'  PF:               {pf:.2f}')
    print(f'  Sharpe:           {sharpe:.2f}')
    print(f'  N trades:        {n}')
    print(f'  Trades/week:      {trades_per_week:.2f}  (gate: >=3)  {"PASS" if trades_per_week >= 3 else "FAIL"}')
    print(f'  30d pass rate:    {window_pass_rate*100:.1f}%  ({n_pass}/{n_windows} windows)  (gate: >=60%)  {"PASS" if window_pass_rate >= 0.60 else "FAIL"}')
    print(f'  PASSES PROP FIRM GATE: {passes}')

    # Save trades for the best portfolio
    df_tr.to_csv(OUT_DIR / f'portfolio_{len(available)}inst_trades.csv', index=False)

    return result

# Test portfolios of increasing size
PORTFOLIOS = [
    ('15-instrument', sorted_syms[:15]),
    ('20-instrument', sorted_syms[:20]),
    ('25-instrument', sorted_syms[:25]),
    ('ALL-29-instrument', sorted_syms[:29]),
]

all_results = {}

for label, syms in PORTFOLIOS:
    result = build_and_evaluate(syms, label)
    if result:
        all_results[label] = result

# Final comparison including prior results
print(f'\n{"═" * 70}')
print(f'COMPLETE PORTFOLIO COMPARISON — ALL SIZES')
print(f'{"═" * 70}')
print(f'{"Portfolio":<25} {"Ret%":>10} {"DD%":>8} {"PF":>5} {"Sh":>5} {"tpw":>5} {"30d%":>5} {"Gate":>5}')
# Prior results
prior = [
    ('3-instrument (prior)', 535.0, 3.09, 6.12, 4.51, 2.45, 11.4, False),
    ('10-instrument (prior)', 756.2, 2.41, 7.12, 7.60, 8.62, 24.1, False),
]
for name, ret, dd, pf, sh, tpw, wpr, passes in prior:
    gate = 'PASS' if passes else 'fail'
    print(f'{name:<25} {ret:>+10.1f} {dd:>8.1f} {pf:>5} {sh:>5} {tpw:>5.1f} {wpr:>5.1f} {gate:>5}')
for name, r in all_results.items():
    gate = 'PASS' if r['passes_prop_firm_gate'] else 'fail'
    print(f'{name:<25} {r["total_return_pct"]:>+10.1f} {r["max_dd_pct"]:>8.1f} {r["pf"]:>5} {r["sharpe"]:>5} {r["trades_per_week"]:>5.1f} {r["window_pass_rate_pct"]:>5.1f} {gate:>5}')

# Save
with open(OUT_DIR / 'expanded_portfolio_results.json', 'w') as f:
    json.dump(all_results, f, indent=2, default=str)

print(f'\n✓ Saved: {OUT_DIR / "expanded_portfolio_results.json"}')
