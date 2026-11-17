"""Build the multi-instrument portfolio from the ALL instruments sweep results.

Top 5 instruments by risk-adjusted return (return/DD ratio):
  1. XAUUSD 1h — +792% / -4.7% DD = 168x return/DD ratio (Gold)
  2. EURGBP 1h — +496% / -4.3% DD = 115x (FX cross)
  3. GBPCHF 1h — +479% / -4.3% DD = 111x (FX cross)
  4. EURCAD 1h — +467% / -3.9% DD = 120x (FX cross)
  5. GBPJPY 1h — +723% / -5.0% DD = 145x (FX cross)
  6. NZDUSD 1h — +626% / -5.7% DD = 110x (FX major)
  7. JP225 1h — +732% / -6.3% DD = 116x (Nikkei index)
  8. US500 1h — +492% / -6.9% DD = 71x (S&P 500)
  9. EURUSD 1h — +767% / -8.2% DD = 93x (FX major)
  10. BTCUSD 1h — +1987% / -17.5% DD = 114x (Crypto)

Portfolio construction:
  - Pick 5 instruments from different asset classes for diversification
  - Equal-weight (20% each)
  - 0.5% risk per trade per instrument
  - Signal-based exit (Phase 4B finding)
  - Full prop firm gate evaluation

Also test:
  - 3-instrument portfolio (best DD)
  - 5-instrument portfolio (diversified)
  - 7-instrument portfolio (maximum diversification)
  - 10-instrument portfolio (all top 10)
"""
from __future__ import annotations
import sys, json, math, time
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

# Top instruments by return/DD ratio from the sweep
TOP_INSTRUMENTS = [
    ('XAUUSD', '1h', 'Gold'),
    ('EURGBP', '1h', 'FX cross'),
    ('GBPCHF', '1h', 'FX cross'),
    ('EURCAD', '1h', 'FX cross'),
    ('GBPJPY', '1h', 'FX cross'),
    ('NZDUSD', '1h', 'FX major'),
    ('JP225',  '1h', 'Nikkei index'),
    ('EURUSD', '1h', 'FX major'),
    ('US500',  '1h', 'S&P 500 index'),
    ('BTCUSD', '1h', 'Crypto'),
]

print('═' * 70)
print('MULTI-INSTRUMENT PORTFOLIO CONSTRUCTION')
print('Ichimoku Triple Confirm with signal-based exit')
print('═' * 70)

# Pre-compute signals and trades for each instrument
print('\nPre-computing trades for each instrument...')
instrument_trades = {}
for sym, tf, label in TOP_INSTRUMENTS:
    df = load_data(sym, tf)
    if df is None:
        print(f'  {sym} {tf}: no data')
        continue
    signal = STRATEGY_MAP['Ich_Triple_Confirm'](df)
    n_signals = int((signal != 0).sum())
    if n_signals == 0:
        print(f'  {sym} {tf}: 0 signals')
        continue
    trades, _ = simulate_with_signal_exit(
        df, signal, None, None, 1.0,
        risk_pct=0.5, capital=INITIAL_CAPITAL,
        use_signal_exit=True, max_hold_bars=240
    )
    if not trades:
        print(f'  {sym} {tf}: 0 trades')
        continue
    m = eng.compute_metrics(trades, capital=INITIAL_CAPITAL)
    for t in trades:
        t['instrument'] = sym
        t['label'] = label
    instrument_trades[sym] = trades
    print(f'  {sym:<10} {tf} ({label:<15}): n={m["n_trades"]:>4} ret={m["total_return_pct"]:+8.1f}% DD={m["max_dd_pct"]:>6.1f}% PF={m["pf"]:>5} Sh={m["sharpe"]:>5}')

# Build portfolios of different sizes
def build_portfolio(selected_syms, weight_pct):
    """Build portfolio from selected instruments with equal weight."""
    all_trades = []
    for sym in selected_syms:
        if sym not in instrument_trades: continue
        trades = instrument_trades[sym]
        scale = weight_pct / 100.0
        for t in trades:
            t_copy = dict(t)
            t_copy['net_usd'] = t['net_usd'] * scale
            t_copy['risk_usd'] = t.get('risk_usd', 0) * scale
            t_copy['size'] = t.get('size', 0) * scale
            t_copy['portfolio_weight'] = weight_pct
            all_trades.append(t_copy)
    return all_trades

def evaluate_portfolio(trades_list, capital=INITIAL_CAPITAL):
    """Evaluate portfolio metrics + prop firm gate."""
    if not trades_list:
        return None
    df_tr = pd.DataFrame(trades_list)
    # Fix timezone issue
    df_tr['entry_dt'] = pd.to_datetime(df_tr['entry_time'], utc=True, errors='coerce')
    if df_tr['entry_dt'].dt.tz is not None:
        df_tr['entry_dt'] = df_tr['entry_dt'].dt.tz_localize(None)
    df_tr = df_tr.sort_values('entry_dt').reset_index(drop=True)

    total_return = df_tr['net_usd'].sum() / capital * 100
    cum = df_tr['net_usd'].cumsum()
    max_dd = (cum - cum.cummax()).min() / capital * 100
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
    daily_dd = (daily_cum - daily_cum.cummax()).min() / capital * 100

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
        if win_pl / capital * 100 >= 8: n_pass += 1
    window_pass_rate = n_pass / n_windows if n_windows > 0 else 0

    passes = (max_dd > -8 and daily_dd > -4 and trades_per_week >= 3 and window_pass_rate >= 0.60)

    return {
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

# Test portfolios of different sizes
PORTFOLIOS = [
    ('3-instrument (best DD)', ['XAUUSD', 'EURGBP', 'EURCAD'], 33.33),
    ('5-instrument (diversified)', ['XAUUSD', 'EURGBP', 'GBPJPY', 'JP225', 'NZDUSD'], 20.0),
    ('7-instrument (broad)', ['XAUUSD', 'EURGBP', 'GBPCHF', 'EURCAD', 'GBPJPY', 'NZDUSD', 'JP225'], 14.29),
    ('10-instrument (all top)', ['XAUUSD', 'EURGBP', 'GBPCHF', 'EURCAD', 'GBPJPY', 'NZDUSD', 'JP225', 'EURUSD', 'US500', 'BTCUSD'], 10.0),
]

all_portfolio_results = {}

for name, syms, weight in PORTFOLIOS:
    print(f'\n── {name} ──')
    available = [s for s in syms if s in instrument_trades]
    if len(available) < 2:
        print(f'  Not enough instruments with trades')
        continue
    actual_weight = 100.0 / len(available)
    trades = build_portfolio(available, actual_weight)
    result = evaluate_portfolio(trades)
    if result:
        all_portfolio_results[name] = {
            **result,
            'instruments': available,
            'weight_pct': round(actual_weight, 2),
        }
        print(f'  Instruments: {", ".join(available)}')
        print(f'  Weight: {actual_weight:.1f}% each')
        print(f'  Total return:     {result["total_return_pct"]:+.2f}%')
        print(f'  Max DD:           {result["max_dd_pct"]:.2f}%  (gate: -8%)  {"PASS" if result["max_dd_pct"] > -8 else "FAIL"}')
        print(f'  Daily DD:         {result["daily_dd_pct"]:.2f}%  (gate: -4%)  {"PASS" if result["daily_dd_pct"] > -4 else "FAIL"}')
        print(f'  PF:               {result["pf"]}')
        print(f'  Sharpe:           {result["sharpe"]}')
        print(f'  N trades:        {result["n_trades"]}')
        print(f'  Trades/week:      {result["trades_per_week"]}  (gate: >=3)  {"PASS" if result["trades_per_week"] >= 3 else "FAIL"}')
        print(f'  30d pass rate:    {result["window_pass_rate_pct"]}%  ({result["n_windows_passed"]}/{result["n_windows_tested"]} windows)  (gate: >=60%)  {"PASS" if result["window_pass_rate_pct"] >= 60 else "FAIL"}')
        print(f'  PASSES PROP FIRM GATE: {result["passes_prop_firm_gate"]}')

# Summary comparison
print(f'\n{"═" * 70}')
print(f'PORTFOLIO COMPARISON')
print(f'{"═" * 70}')
print(f'{"Portfolio":<30} {"Ret%":>10} {"DD%":>8} {"PF":>5} {"Sh":>5} {"tpw":>5} {"30d%":>5} {"Gate":>5}')
for name, r in all_portfolio_results.items():
    gate = 'PASS' if r['passes_prop_firm_gate'] else 'fail'
    print(f'{name:<30} {r["total_return_pct"]:>+10.1f} {r["max_dd_pct"]:>8.1f} {r["pf"]:>5} {r["sharpe"]:>5} {r["trades_per_week"]:>5.1f} {r["window_pass_rate_pct"]:>5.1f} {gate:>5}')

# Also compare with prior results
print(f'\n  Prior Phase 4C (3-strategy FX):  +535.0%   -3.1%   6.12  4.51   2.5  11.4  fail')

# Save
with open(OUT_DIR / 'multi_instrument_portfolio.json', 'w') as f:
    json.dump({
        'portfolios': all_portfolio_results,
        'individual_instruments': {sym: {
            'label': label,
            'total_return_pct': eng.compute_metrics(trades, capital=INITIAL_CAPITAL)['total_return_pct'],
            'max_dd_pct': eng.compute_metrics(trades, capital=INITIAL_CAPITAL)['max_dd_pct'],
            'pf': eng.compute_metrics(trades, capital=INITIAL_CAPITAL)['pf'],
            'sharpe': eng.compute_metrics(trades, capital=INITIAL_CAPITAL)['sharpe'],
            'n_trades': eng.compute_metrics(trades, capital=INITIAL_CAPITAL)['n_trades'],
        } for sym, (_, label) in zip(instrument_trades.keys(), [(s, l) for _, s, l in TOP_INSTRUMENTS if s in instrument_trades]) for trades in [instrument_trades[sym]]},
    }, f, indent=2, default=str)

# Save best portfolio trades
best_name = max(all_portfolio_results.items(), key=lambda x: x[1]['total_return_pct'])[0]
best_syms = all_portfolio_results[best_name]['instruments']
best_weight = all_portfolio_results[best_name]['weight_pct']
best_trades = build_portfolio(best_syms, best_weight)
df_best = pd.DataFrame(best_trades)
df_best.to_csv(OUT_DIR / 'best_multi_instrument_portfolio_trades.csv', index=False)

print(f'\n✓ Saved:')
print(f'  {OUT_DIR / "multi_instrument_portfolio.json"}')
print(f'  {OUT_DIR / "best_multi_instrument_portfolio_trades.csv"} ({len(best_trades)} trades)')
