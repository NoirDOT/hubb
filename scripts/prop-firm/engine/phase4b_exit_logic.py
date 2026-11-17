"""Phase 4B — Test alternative exit logic for Ichimoku strategies.

The 0.5×ATR14 stop destroys the Ichimoku edge (Phase 4 finding).
Test 4 alternative exit methods:
  1. Signal-based exit (close on opposite signal — textbook trend-following)
  2. Trailing stop (let winners ride but lock in profit)
  3. Time-based exit (close after N bars)
  4. Volatility-adjusted ATR stop (wider: 2×ATR14, 3×ATR14)
"""
from __future__ import annotations
import sys, json, math
from pathlib import Path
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

STRATEGY_MAP = {n: fn for fam, n, fn in eng.STRATEGIES}

# Custom simulator with signal-based exit
def simulate_with_signal_exit(df, signal, stop_kind, stop_val, tp_mult,
                                risk_pct=0.5, capital=100_000,
                                use_signal_exit=True, max_hold_bars=240):
    """Simulate with signal-based exit + ATR stop as catastrophic backstop.
    If use_signal_exit=True: exit on opposite signal (textbook trend-following).
    If False: only exit on stop or TP."""
    bars = df.copy()
    bars['sig'] = signal.reindex(bars.index).fillna(0).astype(int)
    bars['atr'] = eng.atr(bars, 14)
    pip = 0.01 if 'JPY' in bars.attrs.get('symbol', '') else 0.0001

    trades = []
    in_pos = None
    cap = float(capital)
    n = len(bars)

    for i in range(1, n):
        if in_pos is None:
            s = bars['sig'].iloc[i-1]
            if s != 0 and i + 1 < n:
                entry_px = bars['open'].iloc[i]
                atr_val = bars['atr'].iloc[i-1] if pd.notna(bars['atr'].iloc[i-1]) else 0
                if atr_val <= 0: continue
                if stop_kind == 'atr':
                    stop_dist = stop_val * atr_val
                elif stop_kind is None:
                    stop_dist = float('inf')
                else: continue
                tp_dist = stop_dist * tp_mult if stop_dist != float('inf') else float('inf')
                risk_usd = cap * risk_pct / 100
                if stop_dist == 0 or stop_dist == float('inf'):
                    eff = 5 * atr_val
                    size = (cap * risk_pct / 100) / (eff * 100_000)
                else:
                    size = risk_usd / (stop_dist * 100_000)
                if size <= 0: continue
                if s > 0:
                    stop_px = entry_px - stop_dist
                    tp_px = entry_px + tp_dist if tp_dist != float('inf') else float('inf')
                    side = 'Long'
                else:
                    stop_px = entry_px + stop_dist
                    tp_px = entry_px - tp_dist if tp_dist != float('inf') else float('-inf')
                    side = 'Short'
                in_pos = {
                    'side': side, 'entry_idx': i, 'entry_time': bars.index[i],
                    'entry_px': entry_px, 'stop_px': stop_px, 'tp_px': tp_px,
                    'size': size, 'risk_usd': risk_usd,
                    'stop_dist': stop_dist, 'tp_dist': tp_dist,
                    'entry_signal': s,
                }
        else:
            high = bars['high'].iloc[i]; low = bars['low'].iloc[i]; close = bars['close'].iloc[i]
            exit_px = None; reason = None
            # Check stop first
            if in_pos['side'] == 'Long':
                if high >= in_pos['stop_px'] and in_pos['stop_px'] != float('-inf'):
                    exit_px = in_pos['stop_px']; reason = 'stop'
                elif low <= in_pos['tp_px'] and in_pos['tp_px'] != float('inf'):
                    exit_px = in_pos['tp_px']; reason = 'tp'
            else:
                if low <= in_pos['stop_px'] and in_pos['stop_px'] != float('inf'):
                    exit_px = in_pos['stop_px']; reason = 'stop'
                elif high >= in_pos['tp_px'] and in_pos['tp_px'] != float('-inf'):
                    exit_px = in_pos['tp_px']; reason = 'tp'
            # Signal-based exit
            if exit_px is None and use_signal_exit:
                cur_sig = bars['sig'].iloc[i-1]
                if cur_sig != 0 and cur_sig != in_pos['entry_signal']:
                    exit_px = close
                    reason = 'signal'
            # Time-based exit
            if exit_px is None and (i - in_pos['entry_idx']) >= max_hold_bars:
                exit_px = close
                reason = 'time'
            if exit_px is not None:
                if in_pos['side'] == 'Long':
                    gross = (exit_px - in_pos['entry_px']) * in_pos['size'] * 100_000
                else:
                    gross = (in_pos['entry_px'] - exit_px) * in_pos['size'] * 100_000
                cost = pip * in_pos['size'] * 100_000
                net = gross - cost
                cap += net
                trades.append({
                    'side': in_pos['side'], 'entry_time': in_pos['entry_time'],
                    'entry_px': float(in_pos['entry_px']), 'exit_time': bars.index[i],
                    'exit_px': float(exit_px), 'size': float(in_pos['size']),
                    'risk_usd': float(in_pos['risk_usd']), 'net_usd': float(net),
                    'capital_after': float(cap), 'exit_reason': reason,
                })
                in_pos = None
    return trades, cap

# Test matrix: 3 strategies × 5 exit configurations
TEST_MATRIX = [
    # (label, strategy, instrument, timeframe, stop_kind, stop_val, tp_mult, use_signal_exit, max_hold_bars)
    ('NoStop (baseline)',       'Ich_Triple_Confirm', 'GBPUSD', '1h', None, None, 1.0, False, 168),
    ('NoStop + Signal exit',    'Ich_Triple_Confirm', 'GBPUSD', '1h', None, None, 1.0, True, 240),
    ('ATR0.5 stop (baseline)',  'Ich_Triple_Confirm', 'GBPUSD', '1h', 'atr', 0.5, 1.0, False, 168),
    ('ATR0.5 + Signal exit',    'Ich_Triple_Confirm', 'GBPUSD', '1h', 'atr', 0.5, 1.0, True, 240),
    ('ATR1.0 stop',              'Ich_Triple_Confirm', 'GBPUSD', '1h', 'atr', 1.0, 1.0, False, 168),
    ('ATR1.0 + Signal exit',    'Ich_Triple_Confirm', 'GBPUSD', '1h', 'atr', 1.0, 1.0, True, 240),
    ('ATR2.0 stop',              'Ich_Triple_Confirm', 'GBPUSD', '1h', 'atr', 2.0, 1.0, False, 168),
    ('ATR2.0 + Signal exit',    'Ich_Triple_Confirm', 'GBPUSD', '1h', 'atr', 2.0, 1.0, True, 240),
    # Same for USDJPY Ich_Chikou
    ('NoStop (baseline)',       'Ich_Chikou_Confirm', 'USDJPY', '1h', None, None, 2.0, False, 168),
    ('NoStop + Signal exit',    'Ich_Chikou_Confirm', 'USDJPY', '1h', None, None, 2.0, True, 240),
    ('ATR0.5 stop',              'Ich_Chikou_Confirm', 'USDJPY', '1h', 'atr', 0.5, 2.0, False, 168),
    ('ATR0.5 + Signal exit',    'Ich_Chikou_Confirm', 'USDJPY', '1h', 'atr', 0.5, 2.0, True, 240),
    ('ATR1.0 + Signal exit',    'Ich_Chikou_Confirm', 'USDJPY', '1h', 'atr', 1.0, 2.0, True, 240),
    ('ATR2.0 + Signal exit',    'Ich_Chikou_Confirm', 'USDJPY', '1h', 'atr', 2.0, 2.0, True, 240),
]

print('═' * 70)
print('PHASE 4B — Alternative exit logic for Ichimoku strategies')
print('═' * 70)

# Cache data + signals
data_cache = {}
signal_cache = {}

results = []
for label, strat, sym, tf, stop_kind, stop_val, tp_mult, use_signal_exit, max_hold in TEST_MATRIX:
    key_data = (sym, tf)
    if key_data not in data_cache:
        data_cache[key_data] = load_local(sym, tf)
    df = data_cache[key_data]
    key_sig = (strat, sym, tf)
    if key_sig not in signal_cache:
        signal_cache[key_sig] = STRATEGY_MAP[strat](df)
    signal = signal_cache[key_sig]
    n_signals = int((signal != 0).sum())
    if n_signals == 0: continue

    try:
        trades, final_cap = simulate_with_signal_exit(
            df, signal, stop_kind, stop_val, tp_mult,
            risk_pct=0.5, capital=100_000,
            use_signal_exit=use_signal_exit, max_hold_bars=max_hold
        )
    except Exception as e:
        print(f'  {strat} {sym} {label}: ERROR {e}')
        continue
    if not trades:
        print(f'  {strat} {sym} {label}: NO TRADES')
        continue
    metrics = eng.compute_metrics(trades)
    gate = eng.prop_firm_gate(trades)
    rec = {
        'strategy': strat, 'instrument': sym, 'timeframe': tf,
        'exit_config': label, 'stop_kind': stop_kind or 'None',
        'stop_val': stop_val, 'tp_mult': tp_mult,
        'use_signal_exit': use_signal_exit, 'max_hold_bars': max_hold,
        'n_signals': n_signals, **metrics, **gate, 'passes_gate': bool(gate['passes']),
    }
    results.append(rec)
    print(f'  {strat[:18]:<18} {sym} {label:<28} n={metrics["n_trades"]:>4} ret={metrics["total_return_pct"]:+7.1f}% DD={metrics["max_dd_pct"]:>7.1f}% PF={metrics["pf"]:>5} Sh={metrics["sharpe"]:>5} 30d={gate["window_pass_rate"]:>4}% gate={gate["passes"]}')

# Save
df_results = pd.DataFrame(results)
df_results.to_csv(OUT_DIR / 'phase4b_exit_logic_results.csv', index=False)
print(f'\n✓ Saved: {OUT_DIR / "phase4b_exit_logic_results.csv"} ({len(results)} rows)')

# Find best exit config per strategy
print(f'\n─── BEST EXIT CONFIG PER STRATEGY ───')
for strat in ['Ich_Triple_Confirm', 'Ich_Chikou_Confirm']:
    sub = df_results[df_results['strategy'] == strat].sort_values('total_return_pct', ascending=False)
    if len(sub):
        best = sub.iloc[0]
        print(f'  {strat}:')
        print(f'    Best by return: {best["exit_config"]} → ret={best["total_return_pct"]:+.1f}% DD={best["max_dd_pct"]:.1f}% PF={best["pf"]} Sh={best["sharpe"]} n={best["n_trades"]} gate={best["passes_gate"]}')
    sub2 = sub.sort_values('passes_gate', ascending=False).sort_values('total_return_pct', ascending=False)
    if len(sub2) and sub2.iloc[0]['passes_gate']:
        print(f'    PASSES GATE: {sub2.iloc[0]["exit_config"]}')

# Summary
with open(OUT_DIR / 'phase4b_exit_logic_summary.json', 'w') as f:
    json.dump({
        'results': results,
        'best_per_strategy': df_results.loc[df_results.groupby('strategy')['total_return_pct'].idxmax()].to_dict('records'),
        'passes_gate': [r for r in results if r['passes_gate']],
    }, f, indent=2, default=str)
print(f'  {OUT_DIR / "phase4b_exit_logic_summary.json"}')
