"""Phase 4C — Build the risk-adjusted 3-strategy portfolio with signal-based exit.

Uses the Phase 4B finding: NoStop + signal-based exit is the right configuration
for Ichimoku strategies. The portfolio:
  1. Ich_Triple_Confirm / GBPUSD / 1h / NoStop + signal exit
  2. Ich_Chikou_Confirm / USDJPY / 1h / NoStop + signal exit
  3. Pion_52wk_High / USDJPY / 1d / NoStop + signal exit

Computes:
  - Daily P&L of each strategy and the portfolio aggregate
  - Portfolio correlation (should be low)
  - Full prop firm gate
  - Equity curve
"""
from __future__ import annotations
import sys, json, math
from pathlib import Path
import numpy as np
import pandas as pd

sys.path.insert(0, '/home/z/my-project/scripts')
import prop_firm_engine as eng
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

STRATEGY_MAP = {n: fn for fam, n, fn in eng.STRATEGIES}

PORTFOLIO = [
    {
        'name': 'Ich_Triple_Confirm_GBPUSD_1h',
        'strategy': 'Ich_Triple_Confirm',
        'instrument': 'GBPUSD',
        'timeframe': '1h',
        'weight_pct': 33.3,
    },
    {
        'name': 'Ich_Chikou_Confirm_USDJPY_1h',
        'strategy': 'Ich_Chikou_Confirm',
        'instrument': 'USDJPY',
        'timeframe': '1h',
        'weight_pct': 33.3,
    },
    {
        'name': 'Pion_52wk_High_USDJPY_1d',
        'strategy': 'Pion_52wk_High',
        'instrument': 'USDJPY',
        'timeframe': '1d',
        'weight_pct': 33.4,
    },
]

INITIAL_CAPITAL = 100_000
RISK_PER_TRADE_PCT = 0.5

print('═' * 70)
print('PHASE 4C — 3-strategy portfolio with signal-based exit')
print('═' * 70)

all_trades = []
individual_results = {}
daily_pl_per_strategy = {}

for cfg in PORTFOLIO:
    print(f'\n── {cfg["name"]} ──')
    df = load_local(cfg['instrument'], cfg['timeframe'])
    print(f'  Loaded {len(df):,} bars ({df.index[0].date()} → {df.index[-1].date()})')
    fn = STRATEGY_MAP[cfg['strategy']]
    signal = fn(df)
    n_signals = int((signal != 0).sum())
    print(f'  Signals: {n_signals}')
    capital_alloc = INITIAL_CAPITAL * cfg['weight_pct'] / 100
    # Use NoStop + signal-based exit (Phase 4B best)
    trades, final_cap = simulate_with_signal_exit(
        df, signal, None, None, 1.0,  # NoStop
        risk_pct=RISK_PER_TRADE_PCT, capital=capital_alloc,
        use_signal_exit=True, max_hold_bars=240
    )
    if not trades:
        print(f'  NO TRADES')
        continue
    metrics = eng.compute_metrics(trades, capital=capital_alloc)
    gate = eng.prop_firm_gate(trades, capital=capital_alloc)
    print(f'  Trades: {metrics["n_trades"]}, Return: {metrics["total_return_pct"]:+.1f}%, Max DD: {metrics["max_dd_pct"]:.1f}%, PF: {metrics["pf"]}, Sharpe: {metrics["sharpe"]}')
    print(f'  Gate: {gate["passes"]} ({gate["reason"]})')
    # Tag trades
    for t in trades:
        t['strategy'] = cfg['name']
        t['instrument'] = cfg['instrument']
        t['timeframe'] = cfg['timeframe']
    all_trades.extend(trades)
    individual_results[cfg['name']] = {
        'config': cfg,
        'metrics': metrics,
        'gate': gate,
        'n_trades': len(trades),
    }
    # Daily P&L
    df_tr = pd.DataFrame(trades)
    df_tr['entry_dt'] = pd.to_datetime(df_tr['entry_time'])
    df_tr['date'] = df_tr['entry_dt'].dt.date
    daily_pl = df_tr.groupby('date')['net_usd'].sum()
    daily_pl_per_strategy[cfg['name']] = daily_pl

# Build portfolio-level metrics
print(f'\n\n─── PORTFOLIO AGGOLIO AGGREGATE ───')
df_tr = pd.DataFrame(all_trades)
df_tr['entry_dt'] = pd.to_datetime(df_tr['entry_time'])
df_tr = df_tr.sort_values('entry_dt').reset_index(drop=True)

df_tr['cum_usd'] = df_tr['net_usd'].cumsum()
df_tr['peak'] = df_tr['cum_usd'].cummax()
df_tr['dd_usd'] = df_tr['cum_usd'] - df_tr['peak']

total_return_pct = df_tr['cum_usd'].iloc[-1] / INITIAL_CAPITAL * 100
max_dd_pct = df_tr['dd_usd'].min() / INITIAL_CAPITAL * 100

df_tr['date'] = df_tr['entry_dt'].dt.date
daily_pl = df_tr.groupby('date')['net_usd'].sum()
daily_cum = daily_pl.cumsum()
daily_peak = daily_cum.cummax()
daily_dd = (daily_cum - daily_peak).min()
daily_dd_pct = daily_dd / INITIAL_CAPITAL * 100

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
    win_ret_pct = win_pl / INITIAL_CAPITAL * 100
    n_windows += 1
    if win_ret_pct >= 8: n_pass += 1
window_pass_rate = n_pass / n_windows if n_windows > 0 else 0

# Portfolio correlation
daily_df = pd.DataFrame(daily_pl_per_strategy).fillna(0)
if len(daily_df.columns) >= 2:
    portfolio_corr = daily_df.corr()
    avg_pairwise_corr = portfolio_corr.where(np.triu(np.ones(portfolio_corr.shape), k=1).astype(bool)).stack().mean()
else:
    avg_pairwise_corr = 0
    portfolio_corr = pd.DataFrame()

portfolio_summary = {
    'config': '3-strategy portfolio with signal-based exit',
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
    'avg_pairwise_correlation': round(float(avg_pairwise_corr), 3),
    'passes_prop_firm_gate': bool(
        max_dd_pct > -8 and
        daily_dd_pct > -4 and
        trades_per_week >= 3 and
        window_pass_rate >= 0.60
    ),
    'components': [
        {
            'name': cfg['name'],
            'strategy': cfg['strategy'],
            'instrument': cfg['instrument'],
            'timeframe': cfg['timeframe'],
            'exit_method': 'signal-based (close on opposite signal)',
            'stop': 'NoStop (catastrophic backstop = signal reversal)',
            'weight_pct': cfg['weight_pct'],
        }
        for cfg in PORTFOLIO
    ],
    'risk_per_trade_pct': RISK_PER_TRADE_PCT,
    'initial_capital': INITIAL_CAPITAL,
    'date_range': [str(date_min.date()), str(date_max.date())],
}

print(f'\n─── PORTFOLIO METRICS ───')
print(f'  Total return:     {portfolio_summary["total_return_pct"]:+.2f}%')
print(f'  Max DD:           {portfolio_summary["max_dd_pct"]:.2f}%  (gate: -8%)')
print(f'  Daily DD:         {portfolio_summary["daily_dd_pct"]:.2f}%  (gate: -4%)')
print(f'  N trades:        {portfolio_summary["n_trades"]}')
print(f'  Win rate:         {portfolio_summary["win_pct"]:.1f}%')
print(f'  PF:               {portfolio_summary["pf"]}')
print(f'  Sharpe:           {portfolio_summary["sharpe"]}')
print(f'  Trades/week:      {portfolio_summary["trades_per_week"]}  (gate: >=3)')
print(f'  30d pass rate:    {portfolio_summary["window_pass_rate_pct"]:.1f}%  (gate: >=60%)')
print(f'  Avg pairwise corr: {portfolio_summary["avg_pairwise_correlation"]:+.3f}')
print(f'  PASSES PROP FIRM GATE: {portfolio_summary["passes_prop_firm_gate"]}')

# Save
with open(OUT_DIR / 'phase4c_portfolio_signal_exit.json', 'w') as f:
    json.dump({
        'portfolio_summary': portfolio_summary,
        'individual_results': individual_results,
        'correlation_matrix': portfolio_corr.to_dict() if len(portfolio_corr) else {},
    }, f, indent=2, default=str)

df_tr.to_csv(OUT_DIR / 'phase4c_portfolio_trades.csv', index=False)
print(f'\n✓ Saved:')
print(f'  {OUT_DIR / "phase4c_portfolio_signal_exit.json"}')
print(f'  {OUT_DIR / "phase4c_portfolio_trades.csv"} ({len(df_tr)} trades)')
