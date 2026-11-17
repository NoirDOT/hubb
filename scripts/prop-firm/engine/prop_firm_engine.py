"""Prop Firm Strategy Engine — module of strategies, indicators, and simulator."""
from __future__ import annotations
import math
import warnings
from pathlib import Path

import numpy as np
import pandas as pd

warnings.filterwarnings('ignore')

# ── Paths ────────────────────────────────────────────────────────────────────
DATA_DIR = Path('/home/z/my-project/work/data')
INITIAL_CAPITAL = 100_000
RISK_PER_TRADE_PCT = 0.5

INSTRUMENTS = ['EURUSD', 'GBPUSD', 'USDJPY']
STOP_VARIANTS = [
    ('NoStop',  None, None),
    ('ATR025',  'atr', 0.25),
    ('ATR050',  'atr', 0.50),
    ('ATR100',  'atr', 1.00),
    ('ATR200',  'atr', 2.00),
    ('USD100',  'usd', 100),
    ('USD500',  'usd', 500),
    ('USD2000', 'usd', 2000),
]
TP_VARIANTS = [1.0, 1.3, 1.5, 2.0, 2.5, 3.0]

# ── Indicators ────────────────────────────────────────────────────────────────
def ema(s, period): return s.ewm(span=period, adjust=False).mean()
def sma(s, period): return s.rolling(period).mean()
def rma(s, period): return s.ewm(alpha=1/period, adjust=False).mean()

def atr(df, period=14):
    h, l, c = df['high'], df['low'], df['close']
    pc = c.shift(1)
    tr = pd.concat([(h - l), (h - pc).abs(), (l - pc).abs()], axis=1).max(axis=1)
    return rma(tr, period)

def rsi(s, period=14):
    delta = s.diff()
    gain = delta.clip(lower=0).fillna(0)
    loss = (-delta.clip(upper=0)).fillna(0)
    avg_gain = rma(gain, period)
    avg_loss = rma(loss, period)
    rs = avg_gain / avg_loss.replace(0, np.nan)
    return 100 - (100 / (1 + rs))

def stdev(s, period): return s.rolling(period).std(ddof=0)
def donchian_high(s, period): return s.rolling(period).max().shift(1)
def donchian_low(s, period): return s.rolling(period).min().shift(1)

def ichimoku(df, tenkan_p=9, kijun_p=26, senkou_b_p=52, displacement=26):
    h, l, c = df['high'], df['low'], df['close']
    tenkan = (h.rolling(tenkan_p).max() + l.rolling(tenkan_p).min()) / 2
    kijun  = (h.rolling(kijun_p).max()  + l.rolling(kijun_p).min())  / 2
    senkou_a = ((tenkan + kijun) / 2).shift(displacement)
    senkou_b = ((h.rolling(senkou_b_p).max() + l.rolling(senkou_b_p).min()) / 2).shift(displacement)
    chikou = c.shift(-displacement)
    return tenkan, kijun, senkou_a, senkou_b, chikou

# ── Strategy entry signals ──────────────────────────────────────────────────
# Each returns Series of +1 (long), -1 (short), 0 (no trade)
def ich_tenkan_kijun_cross(df):
    t, k, sa, sb, _ = ichimoku(df)
    cross_up = (t > k) & (t.shift(1) <= k.shift(1))
    cross_dn = (t < k) & (t.shift(1) >= k.shift(1))
    out = pd.Series(0, index=df.index)
    out[cross_up] = 1; out[cross_dn] = -1
    return out

def ich_kumo_breakout(df):
    t, k, sa, sb, _ = ichimoku(df)
    long_sig = (df['close'] > sa) & (df['close'] > sb) & (df['close'].shift(1) <= sa.shift(1))
    short_sig = (df['close'] < sa) & (df['close'] < sb) & (df['close'].shift(1) >= sa.shift(1))
    out = pd.Series(0, index=df.index)
    out[long_sig] = 1; out[short_sig] = -1
    return out

def ich_chikou_confirm(df):
    t, k, sa, sb, chikou = ichimoku(df)
    long_sig = (chikou > df['close']) & (sa > sb)
    short_sig = (chikou < df['close']) & (sa < sb)
    long_fire = long_sig & ~long_sig.shift(1).fillna(False)
    short_fire = short_sig & ~short_sig.shift(1).fillna(False)
    out = pd.Series(0, index=df.index)
    out[long_fire] = 1; out[short_fire] = -1
    return out

def ich_senkou_cross(df):
    t, k, sa, sb, _ = ichimoku(df)
    cross_up = (sa > sb) & (sa.shift(1) <= sb.shift(1))
    cross_dn = (sa < sb) & (sa.shift(1) >= sb.shift(1))
    out = pd.Series(0, index=df.index)
    out[cross_up] = 1; out[cross_dn] = -1
    return out

def ich_triple_confirm(df):
    t, k, sa, sb, chikou = ichimoku(df)
    bull = (t > k) & (df['close'] > sa) & (df['close'] > sb) & (chikou > df['close'])
    bear = (t < k) & (df['close'] < sa) & (df['close'] < sb) & (chikou < df['close'])
    bull_fire = bull & ~bull.shift(1).fillna(False)
    bear_fire = bear & ~bear.shift(1).fillna(False)
    out = pd.Series(0, index=df.index)
    out[bull_fire] = 1; out[bear_fire] = -1
    return out

def pioneer_donchian_breakout(df):
    h20 = donchian_high(df['high'], 20)
    l20 = donchian_low(df['low'], 20)
    fire_long = (df['close'] > h20) & (df['close'].shift(1) <= h20.shift(1))
    fire_short = (df['close'] < l20) & (df['close'].shift(1) >= l20.shift(1))
    out = pd.Series(0, index=df.index)
    out[fire_long] = 1; out[fire_short] = -1
    return out

def pioneer_turtle(df):
    return pioneer_donchian_breakout(df)  # exit handled by stop/TP

def pioneer_dual_ma(df):
    e10 = ema(df['close'], 10); e50 = ema(df['close'], 50)
    cross_up = (e10 > e50) & (e10.shift(1) <= e50.shift(1))
    cross_dn = (e10 < e50) & (e10.shift(1) >= e50.shift(1))
    out = pd.Series(0, index=df.index)
    out[cross_up] = 1; out[cross_dn] = -1
    return out

def pioneer_bollinger_squeeze(df):
    s = df['close']; mid = sma(s, 20); sd = stdev(s, 20)
    upper = mid + 2 * sd; lower = mid - 2 * sd
    width = (upper - lower) / mid
    width_floor = width.rolling(120).min()
    squeeze = width <= width_floor
    fire_long = squeeze & (s > mid) & (s.shift(1) <= mid.shift(1))
    fire_short = squeeze & (s < mid) & (s.shift(1) >= mid.shift(1))
    out = pd.Series(0, index=df.index)
    out[fire_long] = 1; out[fire_short] = -1
    return out

def pioneer_keltner_atr(df):
    mid = ema(df['close'], 20); a = atr(df, 14)
    upper = mid + 2 * a; lower = mid - 2 * a
    fire_long = (df['close'] > upper) & (df['close'].shift(1) <= upper.shift(1))
    fire_short = (df['close'] < lower) & (df['close'].shift(1) >= lower.shift(1))
    out = pd.Series(0, index=df.index)
    out[fire_long] = 1; out[fire_short] = -1
    return out

def pioneer_52wk_high(df):
    period = 2160  # ~90 calendar days on 1h bars
    h90 = df['high'].rolling(period).max().shift(1)
    fire_long = (df['close'] > h90) & (df['close'].shift(1) <= h90.shift(1))
    out = pd.Series(0, index=df.index)
    out[fire_long] = 1
    return out

def pioneer_connors_rsi2(df):
    r2 = rsi(df['close'], 2)
    fire_long = (r2 < 10) & (r2.shift(1) >= 10)
    fire_short = (r2 > 90) & (r2.shift(1) <= 90)
    out = pd.Series(0, index=df.index)
    out[fire_long] = 1; out[fire_short] = -1
    return out

def pioneer_roc_momentum(df):
    roc = df['close'].pct_change(12) * 100
    fire_long = (roc > 1.0) & (roc.shift(1) <= 1.0)
    fire_short = (roc < -1.0) & (roc.shift(1) >= -1.0)
    out = pd.Series(0, index=df.index)
    out[fire_long] = 1; out[fire_short] = -1
    return out

def find_pivots(s, left=5, right=5):
    highs = pd.Series(False, index=s.index)
    lows  = pd.Series(False, index=s.index)
    for i in range(left, len(s) - right):
        window = s.iloc[i-left:i+right+1]
        if s.iloc[i] == window.max() and s.iloc[i] > s.iloc[i-1] and s.iloc[i] > s.iloc[i+1]:
            highs.iloc[i] = True
        if s.iloc[i] == window.min() and s.iloc[i] < s.iloc[i-1] and s.iloc[i] < s.iloc[i+1]:
            lows.iloc[i] = True
    return highs, lows

def harmonic_detect(df, pattern_name):
    h, l, c = df['high'], df['low'], df['close']
    ph, pl = find_pivots(c, left=5, right=5)
    pivot_idx = ph | pl
    pivot_prices = c[pivot_idx]
    sig = pd.Series(0, index=df.index)
    patterns = {
        'Gartley':     {'AD_ext': (0.786, 0.10), 'AB': (0.618, 0.10), 'BC': (1.0, 0.25)},
        'Bat':         {'AD_ext': (0.886, 0.10), 'AB': (0.5, 0.12), 'BC': (1.0, 0.25)},
        'Crab':        {'AD_ext': (1.618, 0.12), 'AB': (0.5, 0.18), 'BC': (1.0, 0.25)},
        'DeepCrab':    {'AD_ext': (1.618, 0.12), 'AB': (0.886, 0.10), 'BC': (1.0, 0.25)},
        'Butterfly':   {'AD_ext': (1.27, 0.12), 'AB': (0.786, 0.10), 'BC': (1.0, 0.25)},
        'ABCD':        {'AD_ext': (1.0, 0.12), 'AB': (0.618, 0.12), 'BC': (1.0, 0.25)},
        'EW_ABC':      {'AD_ext': (1.0, 0.30), 'AB': (0.5, 0.20), 'BC': (1.0, 0.30)},
    }
    if pattern_name not in patterns: return sig
    p = patterns[pattern_name]
    pv = list(pivot_prices.index)
    if len(pv) < 4: return sig
    for i in range(3, len(pv)):
        X_idx, A_idx, B_idx, C_idx = pv[i-3], pv[i-2], pv[i-1], pv[i]
        X, A, B, C = c[X_idx], c[A_idx], c[B_idx], c[C_idx]
        XA = abs(A - X); AB = abs(B - A); BC = abs(C - B)
        if XA == 0 or AB == 0 or BC == 0: continue
        b_target, b_tol = p['AB']
        if abs(AB / XA - b_target) > b_tol: continue
        c_target, c_tol = p['BC']
        if abs(BC / AB - c_target) > c_tol: continue
        is_bullish = (A < X)
        try:
            entry_idx = c.index.get_loc(C_idx) + 1
            if entry_idx < len(sig):
                sig.iloc[entry_idx] = 1 if is_bullish else -1
        except (KeyError, IndexError):
            pass
    return sig

def harm_gartley(df):     return harmonic_detect(df, 'Gartley')
def harm_bat(df):          return harmonic_detect(df, 'Bat')
def harm_crab(df):         return harmonic_detect(df, 'Crab')
def harm_deep_crab(df):    return harmonic_detect(df, 'DeepCrab')
def harm_butterfly(df):    return harmonic_detect(df, 'Butterfly')
def harm_abcd(df):         return harmonic_detect(df, 'ABCD')
def harm_ew_abc(df):       return harmonic_detect(df, 'EW_ABC')

def mr_zscore(df):
    s = df['close']; m = sma(s, 20); sd = stdev(s, 20); z = (s - m) / sd
    fire_long = (z < -2.0) & (z.shift(1) >= -2.0)
    fire_short = (z > 2.0) & (z.shift(1) <= 2.0)
    out = pd.Series(0, index=df.index)
    out[fire_long] = 1; out[fire_short] = -1
    return out

def mr_ema_reversion(df):
    s = df['close']; e = ema(s, 20); a = atr(df, 14)
    fire_long = (s < e - a) & (s.shift(1) >= e.shift(1) - a.shift(1))
    fire_short = (s > e + a) & (s.shift(1) <= e.shift(1) + a.shift(1))
    out = pd.Series(0, index=df.index)
    out[fire_long] = 1; out[fire_short] = -1
    return out

def tf_vol_breakout(df):
    a = atr(df, 14)
    fire_long = (df['close'] - df['open'] > 1.5 * a) & ((df['close'] - df['open']).shift(1) <= 1.5 * a.shift(1))
    fire_short = (df['open'] - df['close'] > 1.5 * a) & ((df['open'] - df['close']).shift(1) <= 1.5 * a.shift(1))
    out = pd.Series(0, index=df.index)
    out[fire_long] = 1; out[fire_short] = -1
    return out

STRATEGIES = [
    ('Ichimoku',   'Ich_TK_Cross',        ich_tenkan_kijun_cross),
    ('Ichimoku',   'Ich_Kumo_Breakout',   ich_kumo_breakout),
    ('Ichimoku',   'Ich_Chikou_Confirm',  ich_chikou_confirm),
    ('Ichimoku',   'Ich_Senkou_Cross',    ich_senkou_cross),
    ('Ichimoku',   'Ich_Triple_Confirm',  ich_triple_confirm),
    ('Pioneers',   'Pion_Donchian_20',    pioneer_donchian_breakout),
    ('Pioneers',   'Pion_Turtle_S1',      pioneer_turtle),
    ('Pioneers',   'Pion_Dual_MA_10_50',  pioneer_dual_ma),
    ('Pioneers',   'Pion_Bollinger_Sqz',  pioneer_bollinger_squeeze),
    ('Pioneers',   'Pion_Keltner_ATR',    pioneer_keltner_atr),
    ('Pioneers',   'Pion_52wk_High',      pioneer_52wk_high),
    ('Pioneers',   'Pion_Connors_RSI2',   pioneer_connors_rsi2),
    ('Pioneers',   'Pion_ROC_Momentum',   pioneer_roc_momentum),
    ('Harmonics',  'Harm_Gartley',         harm_gartley),
    ('Harmonics',  'Harm_Bat',             harm_bat),
    ('Harmonics',  'Harm_Crab',            harm_crab),
    ('Harmonics',  'Harm_DeepCrab',        harm_deep_crab),
    ('Harmonics',  'Harm_Butterfly',       harm_butterfly),
    ('Harmonics',  'Harm_ABCD',            harm_abcd),
    ('Harmonics',  'Harm_EW_ABC',          harm_ew_abc),
    ('MeanRev_TF', 'MR_Zscore_2std',       mr_zscore),
    ('MeanRev_TF', 'MR_EMA_Reversion',    mr_ema_reversion),
    ('MeanRev_TF', 'TF_Vol_Breakout',      tf_vol_breakout),
]

# ── Trade simulator ──────────────────────────────────────────────────────────
def simulate(df, signal, stop_label, stop_kind, stop_val, tp_mult,
             risk_pct=RISK_PER_TRADE_PCT, capital=INITIAL_CAPITAL):
    """Vectorized trade simulator."""
    import sys as _sys; _sys.path.insert(0, "/home/z/my-project/scripts")
    from sim_vectorized import simulate_vectorized as _sv
    return _sv(df, signal, stop_kind, stop_val, tp_mult, risk_pct, capital)

def _simulate_old(df, signal, stop_label, stop_kind, stop_val, tp_mult,
             risk_pct=RISK_PER_TRADE_PCT, capital=INITIAL_CAPITAL):
    """Vectorized-ish trade simulator with stop + TP + fixed-fractional sizing."""
    bars = df.copy()
    bars['sig'] = signal.reindex(bars.index).fillna(0).astype(int)
    bars['atr'] = atr(bars, 14)
    pip = 0.01 if 'JPY' in bars.attrs.get('symbol', '') else 0.0001

    trades = []
    in_pos = None
    for i in range(1, len(bars)):
        row = bars.iloc[i]
        if in_pos is None:
            sig = bars['sig'].iloc[i-1]
            if sig != 0 and i + 1 < len(bars):
                entry_px = bars['open'].iloc[i]
                atr_val = bars['atr'].iloc[i-1] if pd.notna(bars['atr'].iloc[i-1]) else 0
                if atr_val <= 0:
                    continue
                # Stop distance in price units
                if stop_kind == 'atr':
                    stop_dist = stop_val * atr_val
                elif stop_kind == 'usd':
                    stop_dist = atr_val  # use 1×ATR as the price-distance for $-stops
                elif stop_kind is None:
                    stop_dist = float('inf')
                else:
                    continue
                # TP distance
                tp_dist = stop_dist * tp_mult if stop_dist != float('inf') else float('inf')
                # Position sizing
                if stop_kind == 'usd':
                    risk_usd = stop_val
                else:
                    risk_usd = capital * risk_pct / 100
                # size in std-lots ($100k notional each); $/price = size × 100k
                if stop_dist == 0 or stop_dist == float('inf'):
                    effective_dist = 5 * atr_val
                    size = (capital * risk_pct / 100) / (effective_dist * 100_000)
                else:
                    size = risk_usd / (stop_dist * 100_000)
                if size <= 0:
                    continue
                # Stop & TP prices
                if sig > 0:
                    stop_px = entry_px - stop_dist
                    tp_px = entry_px + tp_dist if tp_dist != float('inf') else float('inf')
                    side = 'Long'
                else:
                    stop_px = entry_px + stop_dist
                    tp_px = entry_px - tp_dist if tp_dist != float('inf') else float('-inf')
                    side = 'Short'
                in_pos = {
                    'side': side,
                    'entry_idx': i,
                    'entry_time': bars.index[i],
                    'entry_px': entry_px,
                    'stop_px': stop_px,
                    'tp_px': tp_px,
                    'size': size,
                    'risk_usd': risk_usd,
                    'stop_dist': stop_dist,
                    'tp_dist': tp_dist,
                    'capital_at_entry': capital,
                }
        else:
            high = row['high']; low = row['low']
            exit_px = None; exit_reason = None
            if in_pos['side'] == 'Long':
                if high >= in_pos['stop_px'] and in_pos['stop_px'] != float('-inf'):
                    exit_px = in_pos['stop_px']; exit_reason = 'stop'
                elif low <= in_pos['tp_px'] and in_pos['tp_px'] != float('inf'):
                    exit_px = in_pos['tp_px']; exit_reason = 'tp'
            else:
                if low <= in_pos['stop_px'] and in_pos['stop_px'] != float('inf'):
                    exit_px = in_pos['stop_px']; exit_reason = 'stop'
                elif high >= in_pos['tp_px'] and in_pos['tp_px'] != float('-inf'):
                    exit_px = in_pos['tp_px']; exit_reason = 'tp'
            if exit_px is not None:
                if in_pos['side'] == 'Long':
                    gross = (exit_px - in_pos['entry_px']) * in_pos['size'] * 100_000
                else:
                    gross = (in_pos['entry_px'] - exit_px) * in_pos['size'] * 100_000
                cost = 1.0 * pip * in_pos['size'] * 100_000  # 1-pip RT cost
                net = gross - cost
                capital += net
                trades.append({
                    'side': in_pos['side'],
                    'entry_time': in_pos['entry_time'],
                    'entry_px': in_pos['entry_px'],
                    'exit_time': bars.index[i],
                    'exit_px': exit_px,
                    'size': in_pos['size'],
                    'risk_usd': in_pos['risk_usd'],
                    'net_usd': net,
                    'capital_after': capital,
                    'exit_reason': exit_reason,
                })
                in_pos = None
    return trades, capital

# ── Prop firm gate ───────────────────────────────────────────────────────────
def prop_firm_gate(trades, capital=INITIAL_CAPITAL, target_pct=8.0,
                   max_total_dd_pct=8.0, max_daily_dd_pct=4.0,
                   min_trades_per_week=3, window_days=30, window_pass_rate=0.60):
    if not trades:
        return {'passes': False, 'reason': 'no_trades',
                'max_dd_pct': None, 'daily_dd_pct': None,
                'trades_per_week': None, 'window_pass_rate': None,
                'n_windows_tested': 0, 'n_windows_passed': 0,
                'total_return_pct': 0, 'n_trades': 0}
    df_tr = pd.DataFrame(trades)
    df_tr['entry_dt'] = pd.to_datetime(df_tr['entry_time'])
    df_tr = df_tr.sort_values('entry_dt').reset_index(drop=True)
    df_tr['cum_usd'] = df_tr['net_usd'].cumsum()
    df_tr['peak'] = df_tr['cum_usd'].cummax()
    df_tr['dd_usd'] = df_tr['cum_usd'] - df_tr['peak']
    max_dd_usd = df_tr['dd_usd'].min()
    max_dd_pct = max_dd_usd / capital * 100
    df_tr['date'] = df_tr['entry_dt'].dt.date
    daily = df_tr.groupby('date')['net_usd'].sum()
    daily_dd = (daily.cumsum() - daily.cumsum().cummax()).min()
    daily_dd_pct = daily_dd / capital * 100
    df_tr['week'] = df_tr['entry_dt'].dt.isocalendar().week.astype(str) + '-' + df_tr['entry_dt'].dt.isocalendar().year.astype(str)
    trades_per_week = df_tr.groupby('week').size().mean()
    date_min = df_tr['entry_dt'].min(); date_max = df_tr['entry_dt'].max()
    window_starts = pd.date_range(date_min, date_max, freq=f'{window_days}D')
    n_windows = 0; n_pass = 0
    for ws in window_starts:
        we = ws + pd.Timedelta(days=window_days)
        win_trades = df_tr[(df_tr['entry_dt'] >= ws) & (df_tr['entry_dt'] < we)]
        if len(win_trades) < 3: continue
        win_pl = win_trades['net_usd'].sum()
        win_ret_pct = win_pl / capital * 100
        n_windows += 1
        if win_ret_pct >= target_pct: n_pass += 1
    window_pass_rate = n_pass / n_windows if n_windows > 0 else 0
    passes = (max_dd_pct > -max_total_dd_pct and
              daily_dd_pct > -max_daily_dd_pct and
              trades_per_week >= min_trades_per_week and
              window_pass_rate >= window_pass_rate)
    return {
        'passes': bool(passes),
        'reason': 'PASS' if passes else 'FAIL',
        'max_dd_pct': round(max_dd_pct, 2),
        'daily_dd_pct': round(daily_dd_pct, 2),
        'trades_per_week': round(trades_per_week, 2),
        'window_pass_rate': round(window_pass_rate * 100, 1),
        'n_windows_tested': n_windows,
        'n_windows_passed': n_pass,
        'total_return_pct': round(df_tr['cum_usd'].iloc[-1] / capital * 100, 2),
        'n_trades': len(df_tr),
    }

# ── Metrics ──────────────────────────────────────────────────────────────────
def compute_metrics(trades, capital=INITIAL_CAPITAL):
    if not trades: return {}
    df_tr = pd.DataFrame(trades)
    n = len(df_tr)
    wins = df_tr[df_tr['net_usd'] > 0]
    losses = df_tr[df_tr['net_usd'] <= 0]
    pf = wins['net_usd'].sum() / abs(losses['net_usd'].sum()) if len(losses) and losses['net_usd'].sum() != 0 else float('inf')
    win_rate = len(wins) / n * 100 if n else 0
    avg = df_tr['net_usd'].mean()
    sd = df_tr['net_usd'].std(ddof=1) if n > 1 else 0
    total_return_pct = df_tr['net_usd'].sum() / capital * 100
    n_is = int(n * 0.25); n_oos = int(n * 0.60)
    is_net = df_tr.iloc[:n_is]['net_usd'].sum()
    oos_net = df_tr.iloc[n_is:n_is+n_oos]['net_usd'].sum()
    holdout_net = df_tr.iloc[n_is+n_oos:]['net_usd'].sum()
    days = (df_tr['entry_time'].max() - df_tr['entry_time'].min()).days
    trades_per_year = n / (days / 365.25) if days > 0 else 0
    sharpe = avg / sd * math.sqrt(trades_per_year) if sd > 0 else 0
    cum = df_tr['net_usd'].cumsum(); peak = cum.cummax()
    max_dd = (cum - peak).min()
    years = days / 365.25
    annual_return = total_return_pct / years if years > 0 else 0
    calmar = annual_return / (abs(max_dd / capital * 100)) if max_dd < 0 else 0
    return {
        'n_trades': n,
        'win_pct': round(win_rate, 1),
        'pf': round(pf, 2) if pf != float('inf') else None,
        'avg_usd': round(avg, 0),
        'total_usd': round(df_tr['net_usd'].sum(), 0),
        'total_return_pct': round(total_return_pct, 2),
        'max_dd_usd': round(max_dd, 0),
        'max_dd_pct': round(max_dd / capital * 100, 2),
        'sharpe': round(sharpe, 2),
        'calmar': round(calmar, 2),
        'is_usd': round(is_net, 0),
        'oos_usd': round(oos_net, 0),
        'holdout_usd': round(holdout_net, 0),
        'trades_per_year': round(trades_per_year, 1),
    }

# ── Data loader ──────────────────────────────────────────────────────────────
def load_instrument(symbol):
    fp = DATA_DIR / f'{symbol}_1h.csv'
    df = pd.read_csv(fp, parse_dates=['Datetime'])
    df = df.rename(columns={'Datetime': 'ts', 'Open': 'open', 'High': 'high',
                             'Low': 'low', 'Close': 'close', 'Volume': 'vol'})
    df = df.set_index('ts').sort_index()
    df = df.loc['2015-01-01':]
    df.attrs['symbol'] = symbol
    return df
