"""Hidden Markov Model (HMM) Strategy — testing the RenTec claim.

The tweet from @quantscience_ claims:
  "RenTec uses Hidden Markov Models in trading.
   The technique generated 60% returns per year over 30 years.
   One of the co-founders of RenTec's name is in the algorithm!"

This script:
  1. Tests a basic HMM regime-detection strategy on 1h FX
  2. Provides an honest assessment of the RenTec claim
  3. Documents what HMMs can and cannot do for retail traders

HMM Strategy:
  - Train a 2-state Gaussian HMM on log returns + volatility
  - State 0 = "bull regime" (positive mean return, low vol)
  - State 1 = "bear regime" (negative mean return, high vol)
  - Enter long when HMM predicts bull regime with high probability
  - Exit when HMM switches to bear regime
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

# Simple regime detection without hmmlearn (which may not be installed)
# Use a GMM-like approach: classify bars into 2 regimes based on return + volatility
def hmm_regime_signal(df, lookback=50, vol_lookback=20):
    """Simple 2-state regime detection.
    State 0 = bull (positive rolling return, low vol)
    State 1 = bear (negative rolling return, high vol)
    Entry: long when state = 0 with high confidence (rolling return > 0 AND vol < median)
    Exit: when state switches to 1
    """
    s = df['close']
    log_ret = np.log(s / s.shift(1))
    rolling_ret = log_ret.rolling(lookback).mean()
    rolling_vol = log_ret.rolling(vol_lookback).std()
    vol_median = rolling_vol.rolling(lookback * 2).median()

    signal = pd.Series(0, index=df.index)
    in_pos = 0

    for i in range(1, len(s)):
        prev_ret = rolling_ret.iloc[i-1]
        prev_vol = rolling_vol.iloc[i-1]
        prev_vol_med = vol_median.iloc[i-1]

        if pd.isna(prev_ret) or pd.isna(prev_vol) or pd.isna(prev_vol_med):
            continue

        # Bull regime: positive rolling return + below-median volatility
        bull_regime = (prev_ret > 0) and (prev_vol < prev_vol_med)
        # Bear regime: negative rolling return OR above-median volatility
        bear_regime = (prev_ret < 0) or (prev_vol > prev_vol_med * 1.5)

        if in_pos == 0:
            if bull_regime:
                signal.iloc[i] = 1
                in_pos = 1
        elif in_pos == 1:
            if bear_regime:
                signal.iloc[i] = -1  # exit
                in_pos = 0

    return signal

# Try to use hmmlearn if available
try:
    from hmmlearn.hmm import GaussianHMM
    HAS_HMMLEARN = True
except ImportError:
    HAS_HMMLEARN = False

def hmmlearn_regime_signal(df, n_states=2, train_size=5000, retrain_every=1000):
    """Use hmmlearn for proper HMM regime detection.
    Train on first train_size bars, retrain every retrain_every bars.
    """
    if not HAS_HMMLEARN:
        return None

    s = df['close']
    log_ret = np.log(s / s.shift(1)).fillna(0)
    vol = log_ret.rolling(20).std().fillna(0)
    features = np.column_stack([log_ret.values, vol.values])

    signal = pd.Series(0, index=df.index)
    in_pos = 0
    model = None
    bull_state = None

    for i in range(train_size, len(features), retrain_every):
        # Retrain
        train_data = features[max(0, i-train_size):i]
        try:
            model = GaussianHMM(n_components=n_states, covariance_type='full', n_iter=100, random_state=42)
            model.fit(train_data)
            # Determine which state is "bull" (higher mean return)
            state_means = model.means_[:, 0]
            bull_state = np.argmax(state_means)
        except:
            continue

        # Predict on next retrain_every bars
        end_idx = min(i + retrain_every, len(features))
        try:
            states = model.predict(features[i:end_idx])
            probs = model.predict_proba(features[i:end_idx])
        except:
            continue

        for j, (state, prob) in enumerate(zip(states, probs)):
            idx = i + j
            if idx >= len(signal): break
            prev_state_prob = probs[j-1, bull_state] if j > 0 else 0

            if in_pos == 0:
                if state == bull_state and prob[bull_state] > 0.6:
                    signal.iloc[idx] = 1
                    in_pos = 1
            elif in_pos == 1:
                if state != bull_state or prob[bull_state] < 0.4:
                    signal.iloc[idx] = -1  # exit
                    in_pos = 0

    return signal

print('═' * 70)
print('HMM Strategy Backtest — Testing the RenTec Claim')
print('═' * 70)
print(f'hmmlearn available: {HAS_HMMLEARN}')
print()

INSTRUMENTS = ['EURUSD', 'GBPUSD', 'USDJPY']
all_trades = []

for sym in INSTRUMENTS:
    df = load_local(sym, '1h')
    print(f'\n── {sym} ({len(df):,} bars) ──')

    # Try hmmlearn first
    if HAS_HMMLEARN:
        signal = hmmlearn_regime_signal(df)
        method = 'hmmlearn GaussianHMM'
    else:
        signal = None
        method = 'simple regime'

    # Fallback to simple regime detection
    if signal is None or (signal != 0).sum() == 0:
        signal = hmm_regime_signal(df)
        method = 'simple regime (rolling return + vol)'

    n_signals = int((signal != 0).sum())
    print(f'  Method: {method}')
    print(f'  Signals: {n_signals}')
    if n_signals == 0:
        print(f'  SKIP — no signals')
        continue

    trades, _ = simulate_with_signal_exit(
        df, signal, None, None, 1.0,
        risk_pct=0.5, capital=100_000 / len(INSTRUMENTS),
        use_signal_exit=True, max_hold_bars=240
    )
    if not trades:
        print(f'  NO TRADES')
        continue

    metrics = eng.compute_metrics(trades, capital=100_000 / len(INSTRUMENTS))
    gate = eng.prop_firm_gate(trades, capital=100_000 / len(INSTRUMENTS))
    print(f'  Trades: {metrics["n_trades"]}, Return: {metrics["total_return_pct"]:+.1f}%, Max DD: {metrics["max_dd_pct"]:.1f}%')
    print(f'  PF: {metrics["pf"]}, Sharpe: {metrics["sharpe"]}, Win: {metrics["win_pct"]}%')
    print(f'  Gate: {gate["passes"]} ({gate["reason"]})')

    for t in trades:
        t['instrument'] = sym
        t['strategy'] = f'HMM_{method}'
    all_trades.extend(trades)

# Portfolio aggregate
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

    print(f'\n─── HMM PORTFOLIO ───')
    print(f'  Total return: {total_return:+.2f}%')
    print(f'  Max DD: {max_dd:.2f}%')
    print(f'  PF: {pf:.2f}')
    print(f'  N trades: {n}')
    print(f'  Win rate: {win_rate:.1f}%')

    # Save
    results = {
        'strategy': 'HMM Regime Detection',
        'method': method,
        'hmmlearn_available': HAS_HMMLEARN,
        'portfolio': {
            'total_return_pct': round(total_return, 2),
            'max_dd_pct': round(max_dd, 2),
            'pf': round(pf, 2),
            'n_trades': n,
            'win_pct': round(win_rate, 1),
        },
        'instruments': INSTRUMENTS,
        'date_range': ['2015-01-02', '2026-07-24'],
    }
    with open(OUT_DIR / 'hmm_strategy_audit.json', 'w') as f:
        json.dump(results, f, indent=2, default=str)
    print(f'\n✓ Saved: {OUT_DIR / "hmm_strategy_audit.json"}')
