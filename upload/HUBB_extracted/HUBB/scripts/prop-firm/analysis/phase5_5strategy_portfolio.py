"""Phase 5 — Add 2 new strategies to the portfolio to clear the 30-day window pass rate gate.

Current 3-strategy portfolio (Phase 4C):
  - 30-day window pass rate: 11.4% (gate: 60%)
  - Avg pairwise correlation: -0.017

Adding 2 more uncorrelated strategies to push 30-day window pass rate above 60%:
  4. Connors RSI-2 mean reversion on EURUSD 1h (high-frequency mean reversion)
     - Long when RSI(2) < 10 (oversold); exit when RSI(2) > 50
     - Short when RSI(2) > 90 (overbought); exit when RSI(2) < 50
     - Different timeframe family from the trend-following Ichimoku strategies
     - Should produce 2-5 trades/week, providing monthly consistency

  5. Bollinger Squeeze breakout on EURUSD 4h (volatility expansion)
     - Long when price breaks above BB upper band after a squeeze (BB width < 120-bar low)
     - Exit when price closes below BB middle band
     - Different strategy family (volatility expansion vs trend-following vs mean-reversion)
     - Should produce 1-3 trades/week

Both strategies use signal-based exit (per Phase 4B finding).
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

# ── New strategy 4: Connors RSI-2 with signal-based exit ────────────────────
def connors_rsi2_signal_exit(df, oversold=10, overbought=90, exit_long=50, exit_short=50):
    """Connors RSI-2 mean reversion with signal-based exit.
    Long when RSI(2) < oversold; exit when RSI(2) > exit_long.
    Short when RSI(2) > overbought; exit when RSI(2) < exit_short."""
    r2 = eng.rsi(df['close'], 2)
    signal = pd.Series(0, index=df.index)
    in_pos = 0  # 0 = flat, 1 = long, -1 = short
    for i in range(1, len(r2)):
        prev_r2 = r2.iloc[i-1]
        if pd.isna(prev_r2): continue
        if in_pos == 0:
            if prev_r2 < oversold:
                signal.iloc[i] = 1
                in_pos = 1
            elif prev_r2 > overbought:
                signal.iloc[i] = -1
                in_pos = -1
        elif in_pos == 1:  # long, check exit
            if prev_r2 > exit_long:
                signal.iloc[i] = -1  # opposite signal = exit
                in_pos = 0
        elif in_pos == -1:  # short, check exit
            if prev_r2 < exit_short:
                signal.iloc[i] = 1  # opposite signal = exit
                in_pos = 0
    return signal

# ── New strategy 5: Bollinger Squeeze breakout with signal-based exit ───────
def bollinger_squeeze_signal_exit(df, bb_period=20, bb_mult=2.0, squeeze_lookback=120, exit_below_mid=True):
    """Bollinger Band squeeze breakout with signal-based exit.
    Long when price breaks above BB upper after a squeeze (BB width < squeeze_lookback-bar low).
    Exit when price closes below BB middle band."""
    s = df['close']
    mid = eng.sma(s, bb_period)
    sd = eng.stdev(s, bb_period)
    upper = mid + bb_mult * sd
    lower = mid - bb_mult * sd
    width = (upper - lower) / mid
    width_floor = width.rolling(squeeze_lookback).min()
    squeeze = width <= width_floor

    signal = pd.Series(0, index=df.index)
    in_pos = 0
    for i in range(1, len(s)):
        prev_close = s.iloc[i-1]
        prev_upper = upper.iloc[i-1]
        prev_lower = lower.iloc[i-1]
        prev_mid = mid.iloc[i-1]
        prev_squeeze = squeeze.iloc[i-1] if i-1 < len(squeeze) else False
        if pd.isna(prev_close) or pd.isna(prev_upper): continue
        if in_pos == 0:
            if prev_squeeze and prev_close > prev_upper:
                signal.iloc[i] = 1
                in_pos = 1
            elif prev_squeeze and prev_close < prev_lower:
                signal.iloc[i] = -1
                in_pos = -1
        elif in_pos == 1:  # long
            if exit_below_mid and prev_close < prev_mid:
                signal.iloc[i] = -1  # exit
                in_pos = 0
        elif in_pos == -1:  # short
            if exit_below_mid and prev_close > prev_mid:
                signal.iloc[i] = 1  # exit
                in_pos = 0
    return signal

# ── 5-strategy portfolio ──────────────────────────────────────────────────
PORTFOLIO_5 = [
    # Original 3 strategies (Phase 4)
    {
        'name': 'Ich_Triple_Confirm_GBPUSD_1h',
        'strategy': 'Ich_Triple_Confirm',
        'instrument': 'GBPUSD',
        'timeframe': '1h',
        'weight_pct': 20.0,
        'exit_method': 'signal',
    },
    {
        'name': 'Ich_Chikou_Confirm_USDJPY_1h',
        'strategy': 'Ich_Chikou_Confirm',
        'instrument': 'USDJPY',
        'timeframe': '1h',
        'weight_pct': 20.0,
        'exit_method': 'signal',
    },
    {
        'name': 'Pion_52wk_High_USDJPY_1d',
        'strategy': 'Pion_52wk_High',
        'instrument': 'USDJPY',
        'timeframe': '1d',
        'weight_pct': 20.0,
        'exit_method': 'signal',
    },
    # New strategy 4: Connors RSI-2 on EURUSD 1h
    {
        'name': 'Connors_RSI2_EURUSD_1h',
        'strategy': 'Connors_RSI2',
        'instrument': 'EURUSD',
        'timeframe': '1h',
        'weight_pct': 20.0,
        'exit_method': 'signal',
        'custom_signal_fn': lambda df: connors_rsi2_signal_exit(df),
    },
    # New strategy 5: Bollinger Squeeze on EURUSD 4h
    {
        'name': 'Bollinger_Squeeze_EURUSD_4h',
        'strategy': 'Bollinger_Squeeze',
        'instrument': 'EURUSD',
        'timeframe': '4h',
        'weight_pct': 20.0,
        'exit_method': 'signal',
        'custom_signal_fn': lambda df: bollinger_squeeze_signal_exit(df),
    },
]

INITIAL_CAPITAL = 100_000
RISK_PER_TRADE_PCT = 0.5

STRATEGY_MAP = {n: fn for fam, n, fn in eng.STRATEGIES}

print('═' * 70)
print('PHASE 5 — 5-strategy portfolio with 2 new uncorrelated strategies')
print('═' * 70)

all_trades = []
individual_results = {}
daily_pl_per_strategy = {}

for cfg in PORTFOLIO_5:
    print(f'\n── {cfg["name"]} ──')
    df = load_local(cfg['instrument'], cfg['timeframe'])
    print(f'  Loaded {len(df):,} bars ({df.index[0].date()} → {df.index[-1].date()})')

    # Get signal — either from custom fn or from STRATEGY_MAP
    if 'custom_signal_fn' in cfg:
        signal = cfg['custom_signal_fn'](df)
    else:
        fn = STRATEGY_MAP[cfg['strategy']]
        signal = fn(df)
    n_signals = int((signal != 0).sum())
    print(f'  Signals: {n_signals}')
    if n_signals == 0:
        print(f'  SKIP — no signals')
        continue

    capital_alloc = INITIAL_CAPITAL * cfg['weight_pct'] / 100
    # Use signal-based exit for all strategies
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

    for t in trades:
        t['strategy'] = cfg['name']
        t['instrument'] = cfg['instrument']
        t['timeframe'] = cfg['timeframe']
    all_trades.extend(trades)
    individual_results[cfg['name']] = {
        'config': {k: v for k, v in cfg.items() if k != 'custom_signal_fn'},
        'metrics': metrics,
        'gate': gate,
        'n_trades': len(trades),
    }
    df_tr = pd.DataFrame(trades)
    df_tr['entry_dt'] = pd.to_datetime(df_tr['entry_time'])
    df_tr['date'] = df_tr['entry_dt'].dt.date
    daily_pl = df_tr.groupby('date')['net_usd'].sum()
    daily_pl_per_strategy[cfg['name']] = daily_pl

# Build portfolio-level metrics
print(f'\n\n─── 5-STRATEGY PORTFOLIO AGGREGATE ───')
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
    'config': '5-strategy portfolio with signal-based exit',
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
            'weight_pct': cfg['weight_pct'],
        }
        for cfg in PORTFOLIO_5
    ],
    'risk_per_trade_pct': RISK_PER_TRADE_PCT,
    'initial_capital': INITIAL_CAPITAL,
    'date_range': [str(date_min.date()), str(date_max.date())],
}

print(f'\n─── 5-STRATEGY PORTFOLIO METRICS ───')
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
with open(OUT_DIR / 'phase5_5strategy_portfolio.json', 'w') as f:
    json.dump({
        'portfolio_summary': portfolio_summary,
        'individual_results': individual_results,
        'correlation_matrix': portfolio_corr.to_dict() if len(portfolio_corr) else {},
    }, f, indent=2, default=str)

df_tr.to_csv(OUT_DIR / 'phase5_5strategy_portfolio_trades.csv', index=False)
print(f'\n✓ Saved:')
print(f'  {OUT_DIR / "phase5_5strategy_portfolio.json"}')
print(f'  {OUT_DIR / "phase5_5strategy_portfolio_trades.csv"} ({len(df_tr)} trades)')
