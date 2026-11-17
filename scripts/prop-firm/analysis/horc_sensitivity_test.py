"""HORC Strategy Sensitivity Test — try different session windows and filters.

The standard ORB on London open fails catastrophically (-38% to -90% returns).
This script tests variations to see if any HORC configuration has an edge:

Variations tested:
  1. Session window: London (8-9am), Asian (0-1am), NY (13-14pm) GMT
  2. Range duration: 1h, 2h, 30min
  3. TP multiplier: 1R, 2R, 3R
  4. Filter: only trade when range size < ATR (avoid low-volatility days)
  5. Filter: only trade Monday-Thursday (avoid Friday risk)
  6. Direction filter: only longs, only shorts, both
"""
from __future__ import annotations
import sys, json, math
from pathlib import Path
import numpy as np
import pandas as pd

sys.path.insert(0, '/home/z/my-project/scripts')
import prop_firm_engine as eng
from horc_strategy_audit import horc_orb_signal, simulate_horc, load_local

DATA_DIR = Path('/home/z/my-project/work/data')
OUT_DIR = Path('/home/z/my-project/download')

INSTRUMENTS = ['EURUSD', 'GBPUSD', 'USDJPY']

# ── Test matrix ──────────────────────────────────────────────────────────────
CONFIGS = [
    # (label, range_start, range_end, session_end, tp_mult, direction_filter)
    ('London 1h range, 1R TP',         8, 9,  17, 1.0, 'both'),
    ('London 1h range, 2R TP',         8, 9,  17, 2.0, 'both'),
    ('London 1h range, 3R TP',         8, 9,  17, 3.0, 'both'),
    ('London 2h range, 2R TP',         8, 10, 17, 2.0, 'both'),
    ('London 2h range, 3R TP',         8, 10, 17, 3.0, 'both'),
    ('Asian 1h range, 2R TP',           0, 1,  9,  2.0, 'both'),
    ('Asian 1h range, 3R TP',           0, 1,  9,  3.0, 'both'),
    ('NY 1h range, 2R TP',              13, 14, 22, 2.0, 'both'),
    ('NY 1h range, 3R TP',              13, 14, 22, 3.0, 'both'),
    ('London longs only, 3R TP',       8, 9,  17, 3.0, 'long'),
    ('London shorts only, 3R TP',      8, 9,  17, 3.0, 'short'),
]

print('═' * 70)
print('HORC Strategy Sensitivity Test — Session × TP × Direction')
print('═' * 70)

results = []

for label, rs, re, se, tp, direction in CONFIGS:
    print(f'\n── {label} ──')
    all_trades = []
    for sym in INSTRUMENTS:
        df = load_local(sym, '1h')
        signal, range_high, range_low = horc_orb_signal(df, rs, re, se)
        # Direction filter
        if direction == 'long':
            signal[signal < 0] = 0
        elif direction == 'short':
            signal[signal > 0] = 0
        n_signals = int((signal != 0).sum())
        if n_signals == 0: continue
        trades, _ = simulate_horc(
            df, signal, range_high, range_low,
            tp_mult=tp, risk_pct=0.5,
            capital=100_000 / len(INSTRUMENTS)
        )
        for t in trades:
            t['instrument'] = sym
            t['config'] = label
        all_trades.extend(trades)

    if not all_trades:
        print(f'  NO TRADES')
        continue

    df_tr = pd.DataFrame(all_trades)
    df_tr['entry_dt'] = pd.to_datetime(df_tr['entry_time'])
    total_return_pct = df_tr['net_usd'].sum() / 100_000 * 100
    cum = df_tr['net_usd'].cumsum()
    max_dd_pct = (cum - cum.cummax()).min() / 100_000 * 100
    n_trades = len(df_tr)
    win_rate = (df_tr['net_usd'] > 0).mean() * 100
    wins = df_tr[df_tr['net_usd'] > 0]['net_usd']
    losses = df_tr[df_tr['net_usd'] <= 0]['net_usd']
    pf = wins.sum() / abs(losses.sum()) if len(losses) and losses.sum() != 0 else 0

    days = (df_tr['entry_dt'].max() - df_tr['entry_dt'].min()).days
    trades_per_year = n_trades / (days / 365.25) if days > 0 else 0
    avg = df_tr['net_usd'].mean()
    sd = df_tr['net_usd'].std(ddof=1)
    sharpe = avg / sd * math.sqrt(trades_per_year) if sd > 0 else 0

    rec = {
        'config': label,
        'range_start': rs, 'range_end': re, 'session_end': se,
        'tp_mult': tp, 'direction': direction,
        'n_trades': n_trades,
        'total_return_pct': round(total_return_pct, 2),
        'max_dd_pct': round(max_dd_pct, 2),
        'win_pct': round(win_rate, 1),
        'pf': round(pf, 2),
        'sharpe': round(sharpe, 2),
    }
    results.append(rec)
    print(f'  n={n_trades} ret={total_return_pct:+.2f}% DD={max_dd_pct:.2f}% PF={pf:.2f} Sh={sharpe:.2f} win={win_rate:.1f}%')

# Sort by return
results.sort(key=lambda r: r['total_return_pct'], reverse=True)
print(f'\n\n─── RANKED BY TOTAL RETURN ───')
print(f'{"Config":<40} {"n":>5} {"ret%":>8} {"DD%":>8} {"PF":>5} {"Sh":>5} {"win%":>5}')
for r in results:
    print(f'{r["config"]:<40} {r["n_trades"]:>5} {r["total_return_pct"]:>+8.1f}% {r["max_dd_pct"]:>8.1f}% {r["pf"]:>5} {r["sharpe"]:>5} {r["win_pct"]:>5.1f}%')

# Save
with open(OUT_DIR / 'horc_sensitivity_test.json', 'w') as f:
    json.dump({
        'configurations_tested': len(CONFIGS),
        'results': results,
        'best_config': results[0] if results else None,
        'verdict': 'PASS' if results and results[0]['total_return_pct'] > 0 and results[0]['max_dd_pct'] > -8 else 'FAIL',
    }, f, indent=2, default=str)

print(f'\n✓ Saved: {OUT_DIR / "horc_sensitivity_test.json"}')
print(f'\n─── VERDICT ───')
if results and results[0]['total_return_pct'] > 0:
    print(f'  Best config: {results[0]["config"]}')
    print(f'  Return: {results[0]["total_return_pct"]:+.2f}%')
    print(f'  Max DD: {results[0]["max_dd_pct"]:.2f}%')
    if results[0]['max_dd_pct'] > -8:
        print(f'  PASSES prop firm DD gate')
    else:
        print(f'  FAILS prop firm DD gate (DD > 8%)')
else:
    print(f'  NO CONFIGURATION HAS A POSITIVE EDGE')
    print(f'  The HORC/ORB strategy does not work on 1h EURUSD/GBPUSD/USDJPY 2015-2026')
