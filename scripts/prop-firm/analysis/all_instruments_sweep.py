"""M15 USDJPY + ALL 29 instruments sweep — the complete test.

Part 1: Test 13 strategies directly on M15 USDJPY (user's local data)
Part 2: Test Ichimoku Triple Confirm (the Phase 4 winner) on ALL 29 instruments
         across 3 timeframes (1h, 4h, 1d) = 87 cells
Part 3: Test the best strategy from Part 2 on ALL instruments to find
         which CFDs have the strongest edges
Part 4: Build the best multi-instrument portfolio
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
    # Handle different column naming conventions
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

def load_m15_usdjpy():
    fp = Path('/home/z/my-project/upload/USDJPY_M15_201001040000_202609042345.csv')
    df = pd.read_csv(fp, sep='\t', parse_dates={'ts': ['<DATE>', '<TIME>']})
    df = df.rename(columns={'<OPEN>': 'open', '<HIGH>': 'high', '<LOW>': 'low',
                             '<CLOSE>': 'close', '<TICKVOL>': 'vol'})
    for col in ['<VOL>', '<SPREAD>']:
        if col in df.columns: df = df.drop(columns=col)
    df = df.set_index('ts').sort_index()
    df = df.loc['2015-01-01':]
    df.attrs['symbol'] = 'USDJPY'
    return df

# Connors RSI-2 + Bollinger Squeeze
def connors_rsi2_signal(df, oversold=10, overbought=90, exit_level=50):
    r2 = eng.rsi(df['close'], 2)
    signal = pd.Series(0, index=df.index)
    in_pos = 0
    for i in range(1, len(r2)):
        prev_r2 = r2.iloc[i-1]
        if pd.isna(prev_r2): continue
        if in_pos == 0:
            if prev_r2 < oversold: signal.iloc[i] = 1; in_pos = 1
            elif prev_r2 > overbought: signal.iloc[i] = -1; in_pos = -1
        elif in_pos == 1:
            if prev_r2 > exit_level: signal.iloc[i] = -1; in_pos = 0
        elif in_pos == -1:
            if prev_r2 < exit_level: signal.iloc[i] = 1; in_pos = 0
    return signal

STRATEGY_MAP = {n: fn for fam, n, fn in eng.STRATEGIES}

ALL_INSTRUMENTS = sorted(list(set(
    f.stem.split('_')[0] for f in DATA_DIR.glob('*.csv')
    if not f.stem.startswith('.')
)))

# ═══════════════════════════════════════════════════════════════════════════
# PART 1: M15 USDJPY — 13 strategies directly on M15
# ═══════════════════════════════════════════════════════════════════════════
print('═' * 70)
print('PART 1: M15 USDJPY — 13 strategies directly on M15 data')
print('═' * 70)

df_m15 = load_m15_usdjpy()
print(f'  {len(df_m15):,} bars ({df_m15.index[0]} → {df_m15.index[-1]})')

M15_STRATEGIES = [
    ('Ich_Triple_Confirm',   STRATEGY_MAP['Ich_Triple_Confirm']),
    ('Ich_Chikou_Confirm',   STRATEGY_MAP['Ich_Chikou_Confirm']),
    ('Ich_TK_Cross',         STRATEGY_MAP['Ich_TK_Cross']),
    ('Ich_Kumo_Breakout',    STRATEGY_MAP['Ich_Kumo_Breakout']),
    ('Ich_Senkou_Cross',     STRATEGY_MAP['Ich_Senkou_Cross']),
    ('Pion_Donchian_20',     STRATEGY_MAP['Pion_Donchian_20']),
    ('Pion_Dual_MA_10_50',   STRATEGY_MAP['Pion_Dual_MA_10_50']),
    ('Pion_Keltner_ATR',     STRATEGY_MAP['Pion_Keltner_ATR']),
    ('Pion_Connors_RSI2',    connors_rsi2_signal),
    ('Pion_Bollinger_Sqz',   STRATEGY_MAP['Pion_Bollinger_Sqz']),
    ('MR_Zscore_2std',       STRATEGY_MAP['MR_Zscore_2std']),
    ('MR_EMA_Reversion',     STRATEGY_MAP['MR_EMA_Reversion']),
    ('TF_Vol_Breakout',      STRATEGY_MAP['TF_Vol_Breakout']),
]

m15_results = {}
m15_trades_by_strat = {}

for strat_name, strat_fn in M15_STRATEGIES:
    t0 = time.time()
    try:
        signal = strat_fn(df_m15)
    except Exception as e:
        print(f'  {strat_name}: signal error: {e}')
        continue
    n_signals = int((signal != 0).sum())
    if n_signals == 0:
        m15_results[strat_name] = {'n_trades': 0, 'total_return_pct': 0}
        continue

    trades, _ = simulate_with_signal_exit(
        df_m15, signal, None, None, 1.0,
        risk_pct=0.5, capital=100_000,
        use_signal_exit=True, max_hold_bars=960  # 10 days on M15
    )
    if not trades:
        m15_results[strat_name] = {'n_trades': 0, 'total_return_pct': 0}
        continue

    m = eng.compute_metrics(trades, capital=100_000)
    gate = eng.prop_firm_gate(trades, capital=100_000)
    wpr = gate.get('window_pass_rate', 0) * 100
    tpw = gate.get('trades_per_week', 0)
    elapsed = time.time() - t0

    m15_results[strat_name] = {
        'total_return_pct': m['total_return_pct'],
        'max_dd_pct': m['max_dd_pct'],
        'n_trades': m['n_trades'],
        'win_pct': m['win_pct'],
        'pf': m['pf'] if m['pf'] is not None else 999,
        'sharpe': m['sharpe'],
        'trades_per_week': round(tpw, 2),
        'window_pass_rate_pct': round(wpr, 1),
        'passes_gate': gate['passes'],
    }
    m15_trades_by_strat[strat_name] = trades
    gate_str = 'PASS' if gate['passes'] else 'fail'
    print(f'  {strat_name:<25} n={m["n_trades"]:>5} ret={m["total_return_pct"]:+8.1f}% DD={m["max_dd_pct"]:>7.1f}% PF={m["pf"]:>5} Sh={m["sharpe"]:>5} 30d={wpr:>5.1f}% tpw={tpw:>5.1f} {gate_str} [{elapsed:.1f}s]')
    gc.collect()

# ═══════════════════════════════════════════════════════════════════════════
# PART 2: Ichimoku Triple Confirm on ALL 29 instruments × 3 timeframes
# ═══════════════════════════════════════════════════════════════════════════
print(f'\n{"═" * 70}')
print(f'PART 2: Ichimoku Triple Confirm on ALL {len(ALL_INSTRUMENTS)} instruments')
print(f'  Testing on 1h + 4h + 1d = {len(ALL_INSTRUMENTS) * 3} cells')
print(f'{"═" * 70}')

TIMEFRAMES = ['1h', '4h', '1d']
all_instrument_results = []

for sym in ALL_INSTRUMENTS:
    for tf in TIMEFRAMES:
        df = load_data(sym, tf)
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
            risk_pct=0.5, capital=100_000,
            use_signal_exit=True, max_hold_bars=240
        )
        if not trades: continue

        m = eng.compute_metrics(trades, capital=100_000)
        gate = eng.prop_firm_gate(trades, capital=100_000)
        wpr = gate.get('window_pass_rate', 0) * 100
        tpw = gate.get('trades_per_week', 0)

        all_instrument_results.append({
            'instrument': sym, 'timeframe': tf,
            'total_return_pct': m['total_return_pct'],
            'max_dd_pct': m['max_dd_pct'],
            'n_trades': m['n_trades'],
            'pf': m['pf'] if m['pf'] is not None else 999,
            'sharpe': m['sharpe'],
            'win_pct': m['win_pct'],
            'trades_per_week': round(tpw, 2),
            'window_pass_rate_pct': round(wpr, 1),
            'passes_gate': gate['passes'],
        })
        gate_str = 'PASS' if gate['passes'] else ''
        ret_str = '★' if m['total_return_pct'] > 50 else ('+' if m['total_return_pct'] > 0 else ' ')
        pf_str = f'{m["pf"]:>5}' if m['pf'] is not None else '  inf'
        print(f'  {ret_str} {sym:<10} {tf:<3} n={m["n_trades"]:>5} ret={m["total_return_pct"]:+8.1f}% DD={m["max_dd_pct"]:>7.1f}% PF={pf_str} Sh={m["sharpe"]:>5} 30d={wpr:>5.1f}% tpw={tpw:>5.1f} {gate_str}')
    gc.collect()

# ═══════════════════════════════════════════════════════════════════════════
# RANKING
# ═══════════════════════════════════════════════════════════════════════════
print(f'\n{"═" * 70}')
print(f'COMPLETE RANKING — ALL INSTRUMENTS × TIMEFRAMES')
print(f'{"═" * 70}')
ranked = sorted(all_instrument_results, key=lambda r: r['total_return_pct'], reverse=True)
print(f'{"#":<3} {"Instrument":<10} {"TF":<3} {"Ret%":>8} {"DD%":>8} {"PF":>5} {"Sh":>5} {"N":>6} {"30d%":>5} {"tpw":>5} {"Gate":>5}')
for i, r in enumerate(ranked[:30], 1):
    gate = 'PASS' if r['passes_gate'] else ''
    pf_val = f'{r["pf"]:>5}' if r.get('pf') is not None else '  inf'
    print(f'{i:<3} {r["instrument"]:<10} {r["timeframe"]:<3} {r["total_return_pct"]:>+8.1f} {r["max_dd_pct"]:>8.1f} {pf_val} {r["sharpe"]:>5} {r["n_trades"]:>6} {r["window_pass_rate_pct"]:>5.1f} {r["trades_per_week"]:>5.1f} {gate:>5}')

positive = [r for r in ranked if r['total_return_pct'] > 0]
print(f'\nCells with positive return: {len(positive)}/{len(ranked)}')
print(f'Cells passing prop firm gate: {sum(1 for r in ranked if r["passes_gate"])}/{len(ranked)}')

# Save
results = {
    'part1_m15_usdjpy': m15_results,
    'part2_all_instruments': all_instrument_results,
    'ranking': ranked[:30],
    'total_instruments_tested': len(ALL_INSTRUMENTS),
    'total_cells': len(all_instrument_results),
    'positive_cells': len(positive),
    'passing_cells': sum(1 for r in ranked if r['passes_gate']),
}
with open(OUT_DIR / 'all_instruments_sweep.json', 'w') as f:
    json.dump(results, f, indent=2, default=str)

print(f'\n✓ Saved: {OUT_DIR / "all_instruments_sweep.json"}')
print(f'  Total time: {time.time()-t0:.0f}s')
