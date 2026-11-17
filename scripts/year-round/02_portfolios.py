"""
Year-Round Investment Framework v2 — Portfolio Builder + Governance
====================================================================

Builds 6 portfolio variations × 3 account types from the 6 base strategies:
- A1 Equal-Weight (no money flow filter)
- A2 Equal-Weight + money flow filter
- B1 Seasonal Rotation (winner from v1)
- B2 Seasonal Rotation + money flow filter
- C1 Risk-Parity (inverse-volatility weighting)
- C2 Risk-Parity + money flow filter

Account types:
- Prop firm: $100k, max DD 8%, daily DD 4%, ≥3 trades/week, 30-day pass ≥60%
- Personal swing: max DD 20%, CAGR target 15-25%, no trade frequency req
- Long-term wealth: max DD 12%, CAGR 8-12%, $250k-$1M account

New angles tested:
- Regime filter (rate-hike vs rate-cut, vol regime)
- Fractal Kelly sizing (94% smaller than standard Kelly)
- Holding-period sweep (3d / 5d / 10d / 21d / 63d)
"""

import os
import json
import numpy as np
import pandas as pd
from datetime import timedelta
from pathlib import Path
from dataclasses import asdict

import sys
sys.path.insert(0, "/home/z/my-project/scripts/investment_v2")
from importlib import import_module
engine = import_module("01_engine")
Trade = engine.Trade
load = engine.load
FRICTION = engine.FRICTION
asset_class = engine.asset_class
HALVING_DATES = engine.HALVING_DATES
compute_metrics = engine.compute_metrics
monte_carlo = engine.monte_carlo

OUT_DIR = Path("/home/z/my-project/work/investment_v2/results")
OUT_DIR.mkdir(parents=True, exist_ok=True)

# ============================================================================
# Account type definitions
# ============================================================================

ACCOUNT_TYPES = {
    "prop_firm": {
        "start_equity": 100_000,
        "max_dd_pct": 8.0,
        "daily_dd_pct": 4.0,
        "trades_per_week_min": 3.0,
        "thirty_day_pass_min": 60.0,
        "target_return_pct": None,  # just pass the gate
    },
    "personal_swing": {
        "start_equity": 50_000,
        "max_dd_pct": 20.0,
        "daily_dd_pct": None,
        "trades_per_week_min": None,
        "thirty_day_pass_min": None,
        "target_return_pct": 200.0,  # 15-25% CAGR over ~10y
    },
    "long_term_wealth": {
        "start_equity": 500_000,
        "max_dd_pct": 12.0,
        "daily_dd_pct": None,
        "trades_per_week_min": None,
        "thirty_day_pass_min": None,
        "target_return_pct": 100.0,  # 8-12% CAGR over ~10y
    },
}

# ============================================================================
# Money flow filter
# ============================================================================

def apply_money_flow_filter(trades, filter_strength="full"):
    """Filter trades based on institutional money flow at entry.
    
    filter_strength: 'full' = skip trades when money flow is negative
                     'soft' = reduce position size by 50% when MF negative
    """
    filtered = []
    skipped = 0
    for t in trades:
        try:
            sig = engine.money_flow_signal(t.symbol)
            if t.entry_date not in sig.index:
                # find nearest
                nearest = sig.index[sig.index <= t.entry_date]
                if len(nearest) == 0:
                    filtered.append(t)
                    continue
                sig_val = sig.iloc[sig.index.get_loc(nearest[-1])]
            else:
                sig_val = sig.loc[t.entry_date]
            
            if sig_val > 0:
                filtered.append(t)
            elif filter_strength == "soft":
                # reduce size 50%
                t.kelly_frac = 0.5
                filtered.append(t)
            else:
                skipped += 1
        except Exception:
            filtered.append(t)
    
    return filtered, skipped

# ============================================================================
# Regime filter
# ============================================================================

def get_vol_regime(symbol: str, lookback: int = 60) -> pd.Series:
    """Classify each day as 'low_vol', 'normal', or 'high_vol'."""
    df = load(symbol)
    if df.empty:
        return pd.Series(dtype=str)
    vol = df["close"].pct_change().rolling(lookback).std() * np.sqrt(252)
    vol_pct = vol.rolling(252, min_periods=60).rank(pct=True)
    regime = pd.cut(vol_pct, bins=[0, 0.33, 0.66, 1.0], labels=["low_vol", "normal", "high_vol"])
    return regime.astype(str)

def get_rate_regime() -> pd.Series:
    """Classify each day as 'hiking' or 'cutting' based on DXY trend."""
    df = load("DXY")
    if df.empty:
        return pd.Series(dtype=str)
    # Use 250-day SMA direction as proxy for rate regime
    sma = df["close"].rolling(250, min_periods=60).mean()
    slope = sma.diff(60)
    regime = pd.Series("neutral", index=df.index)
    regime[slope > 0.5] = "hiking"
    regime[slope < -0.5] = "cutting"
    return regime

def apply_regime_filter(trades, regime_type="vol"):
    """Filter trades based on regime (only trade in favorable regime)."""
    if regime_type == "vol":
        # Only trade in low_vol and normal regimes
        regime_cache = {}
        for t in trades:
            if t.symbol not in regime_cache:
                regime_cache[t.symbol] = get_vol_regime(t.symbol)
            regime = regime_cache[t.symbol]
            if t.entry_date in regime.index:
                r = regime.loc[t.entry_date]
                if r == "high_vol":
                    t.kelly_frac = (t.kelly_frac or 1.0) * 0.5  # halve position in high vol
        return trades
    elif regime_type == "rate":
        rate_regime = get_rate_regime()
        for t in trades:
            if t.entry_date in rate_regime.index:
                r = rate_regime.loc[t.entry_date]
                if r == "hiking":
                    # In rate-hike regime, prefer defensive (gold, VIX, DXY)
                    if t.strategy in ("Anchor_Gold", "VIX_PreEvent", "DXY_Q1"):
                        t.kelly_frac = (t.kelly_frac or 1.0) * 1.2
                    else:
                        t.kelly_frac = (t.kelly_frac or 1.0) * 0.5
        return trades
    return trades

# ============================================================================
# Fractal Kelly sizing
# ============================================================================

def fractal_kelly(trades, lookback: int = 50, max_frac: float = 0.15):
    """Apply V14 fractal Kelly sizing (94% smaller than standard Kelly)."""
    if not trades:
        return trades
    
    # Compute rolling win rate and avg win/loss
    sorted_trades = sorted(trades, key=lambda t: t.entry_date)
    
    for i, t in enumerate(sorted_trades):
        if i < lookback:
            t.kelly_frac = 0.05  # conservative default for first trades
            continue
        
        recent = sorted_trades[max(0, i-lookback):i]
        wins = [r for r in recent if r.net_ret > 0]
        losses = [r for r in recent if r.net_ret <= 0]
        
        if not wins or not losses:
            t.kelly_frac = 0.05
            continue
        
        win_rate = len(wins) / len(recent)
        avg_win = np.mean([r.net_ret for r in wins])
        avg_loss = abs(np.mean([r.net_ret for r in losses]))
        
        if avg_loss == 0:
            t.kelly_frac = max_frac
            continue
        
        b = avg_win / avg_loss  # odds ratio
        # Standard Kelly: f = (b*p - q) / b where p=win_rate, q=1-p
        kelly = (b * win_rate - (1 - win_rate)) / b if b > 0 else 0
        # Fractal Kelly: use sqrt(kelly) — much smaller (94% reduction in size)
        fractal = np.sqrt(max(0, kelly)) * 0.10  # additional 10% cap
        t.kelly_frac = float(min(fractal, max_frac))
    
    return sorted_trades

# ============================================================================
# Portfolio builders
# ============================================================================

def portfolio_equal_weight(trades, money_flow=False, regime_filter=False, kelly=False):
    """Variation A: all strategies always active, equal weight."""
    t = list(trades)
    if money_flow:
        t, _ = apply_money_flow_filter(t, "soft")
    if regime_filter:
        t = apply_regime_filter(t, "vol")
    if kelly:
        t = fractal_kelly(t)
    else:
        for trade in t:
            trade.kelly_frac = 1.0 / 6.0  # 1/6 weight per strategy
    return t

def portfolio_seasonal_rotation(trades, money_flow=False, regime_filter=False, kelly=False):
    """Variation B: capital rotates to in-season strategy each month.
    
    Calendar:
    - Jan-Feb: Santa Rally (exit in Feb)
    - Mar: DXY Q1
    - Apr: VIX Pre-Event (FOMC Apr)
    - May-Aug: Anchor Gold
    - Sep: VIX Pre-Event
    - Oct-Nov: Anchor Gold
    - Dec: Santa Rally (entry)
    - Always (when in window): BTC Halving, BTCD→ETH
    """
    seasonal_map = {
        1: ["Santa_Rally", "BTC_Halving", "BTCD_to_ETH"],
        2: ["Santa_Rally", "BTC_Halving", "BTCD_to_ETH"],
        3: ["DXY_Q1", "BTC_Halving", "BTCD_to_ETH"],
        4: ["VIX_PreEvent", "BTC_Halving", "BTCD_to_ETH"],
        5: ["Anchor_Gold", "BTC_Halving", "BTCD_to_ETH"],
        6: ["VIX_PreEvent", "Anchor_Gold", "BTC_Halving", "BTCD_to_ETH"],
        7: ["Anchor_Gold", "BTC_Halving", "BTCD_to_ETH"],
        8: ["Anchor_Gold", "BTC_Halving", "BTCD_to_ETH"],
        9: ["VIX_PreEvent", "BTC_Halving", "BTCD_to_ETH"],
        10: ["Anchor_Gold", "BTC_Halving", "BTCD_to_ETH"],
        11: ["Anchor_Gold", "BTC_Halving", "BTCD_to_ETH"],
        12: ["Santa_Rally", "BTC_Halving", "BTCD_to_ETH"],
    }
    
    filtered = []
    for t in trades:
        month = t.entry_date.month
        if t.strategy in seasonal_map.get(month, []):
            filtered.append(t)
    
    if money_flow:
        filtered, _ = apply_money_flow_filter(filtered, "soft")
    if regime_filter:
        filtered = apply_regime_filter(filtered, "vol")
    if kelly:
        filtered = fractal_kelly(filtered)
    else:
        # Equal weight among active strategies in that month
        for t in filtered:
            n_active = len(seasonal_map.get(t.entry_date.month, []))
            t.kelly_frac = 1.0 / n_active if n_active else 0.1
    return filtered

def portfolio_risk_parity(trades, money_flow=False, regime_filter=False, kelly=False):
    """Variation C: inverse-volatility weighting across strategies."""
    # Group trades by strategy and compute per-strategy volatility
    by_strat = {}
    for t in trades:
        by_strat.setdefault(t.strategy, []).append(t)
    
    strat_vol = {}
    for s, ts in by_strat.items():
        rets = [t.net_ret for t in ts]
        strat_vol[s] = np.std(rets) if rets else 1.0
    
    # Inverse vol weight (normalized to sum=1)
    total_inv_vol = sum(1.0 / (v + 0.01) for v in strat_vol.values())
    weights = {s: (1.0 / (v + 0.01)) / total_inv_vol for s, v in strat_vol.items()}
    
    filtered = list(trades)
    if money_flow:
        filtered, _ = apply_money_flow_filter(filtered, "soft")
    if regime_filter:
        filtered = apply_regime_filter(filtered, "vol")
    if kelly:
        filtered = fractal_kelly(filtered)
    else:
        for t in filtered:
            t.kelly_frac = weights.get(t.strategy, 0.1)
    return filtered

# ============================================================================
# Prop firm gate evaluation
# ============================================================================

def evaluate_prop_firm_gate(trades, account_type="prop_firm"):
    """Evaluate against the account type's gates."""
    cfg = ACCOUNT_TYPES[account_type]
    
    # Build daily equity curve — use "custom" so per-trade kelly_frac is respected
    equity = engine.trades_to_equity(trades, start_equity=cfg["start_equity"],
                                       sizing="custom" if trades else "equal")
    metrics = compute_metrics(equity, trades)
    
    # Daily drawdown (max 1-day drop)
    if not equity.empty and len(equity) > 1:
        daily_ret = equity["equity"].pct_change()
        daily_dd = (daily_ret.min()) * 100  # worst single-day % loss
    else:
        daily_dd = 0
    
    # Trades per week
    if trades:
        days = (max(t.exit_date for t in trades) - min(t.entry_date for t in trades)).days
        weeks = max(days / 7, 1)
        tpw = len(trades) / weeks
    else:
        tpw = 0
    
    # 30-day window pass rate
    if not equity.empty and len(equity) > 30:
        rolling_30d = equity["equity"].pct_change(periods=21)  # ~21 trading days
        windows_passed = (rolling_30d * 100 >= 8.0).sum()
        total_windows = len(rolling_30d.dropna())
        thirty_day_pass = windows_passed / total_windows * 100 if total_windows else 0
    else:
        thirty_day_pass = 0
    
    # Evaluate gates
    gates = {}
    if cfg["max_dd_pct"]:
        gates["max_dd"] = {"value": float(metrics["max_dd_pct"]), "limit": -cfg["max_dd_pct"],
                           "pass": metrics["max_dd_pct"] >= -cfg["max_dd_pct"]}
    if cfg["daily_dd_pct"]:
        gates["daily_dd"] = {"value": float(daily_dd), "limit": -cfg["daily_dd_pct"],
                              "pass": daily_dd >= -cfg["daily_dd_pct"]}
    if cfg["trades_per_week_min"]:
        gates["trades_per_week"] = {"value": float(tpw), "limit": cfg["trades_per_week_min"],
                                     "pass": tpw >= cfg["trades_per_week_min"]}
    if cfg["thirty_day_pass_min"]:
        gates["thirty_day_pass"] = {"value": float(thirty_day_pass), "limit": cfg["thirty_day_pass_min"],
                                     "pass": thirty_day_pass >= cfg["thirty_day_pass_min"]}
    
    overall_pass = all(g["pass"] for g in gates.values()) if gates else True
    
    return {
        "metrics": metrics,
        "daily_dd_pct": float(daily_dd),
        "trades_per_week": float(tpw),
        "thirty_day_pass_pct": float(thirty_day_pass),
        "gates": gates,
        "overall_pass": bool(overall_pass),
    }

# ============================================================================
# Run all variations × account types
# ============================================================================

def run_all_portfolios(strategy_results):
    """Run all 6 variations × 3 account types."""
    # Aggregate all trades
    all_trades = []
    for strat_name, data in strategy_results.items():
        for t_dict in data["trades"]:
            t = Trade(
                entry_date=pd.Timestamp(t_dict["entry_date"]),
                exit_date=pd.Timestamp(t_dict["exit_date"]),
                symbol=t_dict["symbol"],
                direction=t_dict["direction"],
                entry_price=t_dict["entry_price"],
                exit_price=t_dict["exit_price"],
                gross_ret=t_dict["gross_ret"],
                net_ret=t_dict["net_ret"],
                hold_days=t_dict["hold_days"],
                strategy=t_dict["strategy"],
                regime=t_dict.get("regime", ""),
                kelly_frac=t_dict.get("kelly_frac", 1.0),
            )
            all_trades.append(t)
    
    print(f"Total trades loaded: {len(all_trades)}")
    
    variations = {
        "A1_equal_weight": lambda trades: portfolio_equal_weight(trades, money_flow=False),
        "A2_equal_weight_mf": lambda trades: portfolio_equal_weight(trades, money_flow=True),
        "B1_seasonal_rotation": lambda trades: portfolio_seasonal_rotation(trades, money_flow=False),
        "B2_seasonal_rotation_mf": lambda trades: portfolio_seasonal_rotation(trades, money_flow=True),
        "C1_risk_parity": lambda trades: portfolio_risk_parity(trades, money_flow=False),
        "C2_risk_parity_mf": lambda trades: portfolio_risk_parity(trades, money_flow=True),
    }
    
    all_results = {}
    for var_name, var_fn in variations.items():
        print(f"\n--- {var_name} ---")
        portfolio_trades = var_fn(all_trades)
        for account_type in ACCOUNT_TYPES:
            result = evaluate_prop_firm_gate(portfolio_trades, account_type)
            all_results[f"{var_name}__{account_type}"] = result
            print(f"  [{account_type}] return={result['metrics']['total_return_pct']:.1f}%  "
                  f"max_dd={result['metrics']['max_dd_pct']:.1f}%  "
                  f"Sharpe={result['metrics']['sharpe']:.2f}  "
                  f"trades/week={result['trades_per_week']:.2f}  "
                  f"30d_pass={result['thirty_day_pass_pct']:.1f}%  "
                  f"{'✅ PASS' if result['overall_pass'] else '❌ FAIL'}")
    
    return all_results

# ============================================================================
# New angles: holding period sweep, fractal Kelly comparison, regime filter test
# ============================================================================

def holding_period_sweep():
    """Test different holding periods for each strategy."""
    print("\n=== Holding Period Sweep ===")
    
    # Re-run Santa Rally with different hold periods
    results = {}
    for hold_days in [3, 5, 10, 21, 42, 63]:
        print(f"\nSanta Rally hold={hold_days}d:")
        trades = engine.strat_santa_rally(hold_days=hold_days)
        equity = engine.trades_to_equity(trades)
        m = compute_metrics(equity, trades)
        results[f"santa_{hold_days}d"] = m
        print(f"  return={m['total_return_pct']:.1f}%  DD={m['max_dd_pct']:.1f}%  "
              f"Sharpe={m['sharpe']:.2f}  N={m['n_trades']}")
    
    # Anchor Gold with different holds
    for hold_days in [3, 5, 10, 21]:
        print(f"\nAnchor Gold hold={hold_days}d:")
        trades = engine.strat_anchor_gold(hold_days=hold_days)
        equity = engine.trades_to_equity(trades)
        m = compute_metrics(equity, trades)
        results[f"anchor_{hold_days}d"] = m
        print(f"  return={m['total_return_pct']:.1f}%  DD={m['max_dd_pct']:.1f}%  "
              f"Sharpe={m['sharpe']:.2f}  N={m['n_trades']}")
    
    # VIX Pre-Event with different holds
    for hold_days in [5, 10, 20, 30]:
        print(f"\nVIX Pre-Event hold={hold_days}d:")
        trades = engine.strat_vix_preevent(hold_days=hold_days)
        equity = engine.trades_to_equity(trades)
        m = compute_metrics(equity, trades)
        results[f"vix_{hold_days}d"] = m
        print(f"  return={m['total_return_pct']:.1f}%  DD={m['max_dd_pct']:.1f}%  "
              f"Sharpe={m['sharpe']:.2f}  N={m['n_trades']}")
    
    return results

def regime_filter_test(strategy_results):
    """Test whether regime filter improves results."""
    print("\n=== Regime Filter Test ===")
    
    all_trades = []
    for strat_name, data in strategy_results.items():
        for t_dict in data["trades"]:
            t = Trade(
                entry_date=pd.Timestamp(t_dict["entry_date"]),
                exit_date=pd.Timestamp(t_dict["exit_date"]),
                symbol=t_dict["symbol"],
                direction=t_dict["direction"],
                entry_price=t_dict["entry_price"],
                exit_price=t_dict["exit_price"],
                gross_ret=t_dict["gross_ret"],
                net_ret=t_dict["net_ret"],
                hold_days=t_dict["hold_days"],
                strategy=t_dict["strategy"],
                kelly_frac=1.0,
            )
            all_trades.append(t)
    
    # Baseline (no regime filter)
    equity_baseline = engine.trades_to_equity(all_trades)
    m_baseline = compute_metrics(equity_baseline, all_trades)
    
    # With vol regime filter
    trades_vol = apply_regime_filter([t for t in all_trades], "vol")
    equity_vol = engine.trades_to_equity(trades_vol)
    m_vol = compute_metrics(equity_vol, trades_vol)
    
    # With rate regime filter
    trades_rate = apply_regime_filter([t for t in all_trades], "rate")
    equity_rate = engine.trades_to_equity(trades_rate)
    m_rate = compute_metrics(equity_rate, trades_rate)
    
    print(f"Baseline:           return={m_baseline['total_return_pct']:.1f}%  DD={m_baseline['max_dd_pct']:.1f}%  Sharpe={m_baseline['sharpe']:.2f}")
    print(f"Vol regime filter:  return={m_vol['total_return_pct']:.1f}%  DD={m_vol['max_dd_pct']:.1f}%  Sharpe={m_vol['sharpe']:.2f}")
    print(f"Rate regime filter: return={m_rate['total_return_pct']:.1f}%  DD={m_rate['max_dd_pct']:.1f}%  Sharpe={m_rate['sharpe']:.2f}")
    
    return {
        "baseline": m_baseline,
        "vol_regime": m_vol,
        "rate_regime": m_rate,
    }

def fractal_kelly_test(strategy_results):
    """Compare equal-weight vs fractal Kelly sizing."""
    print("\n=== Fractal Kelly Test ===")
    
    all_trades = []
    for strat_name, data in strategy_results.items():
        for t_dict in data["trades"]:
            t = Trade(
                entry_date=pd.Timestamp(t_dict["entry_date"]),
                exit_date=pd.Timestamp(t_dict["exit_date"]),
                symbol=t_dict["symbol"],
                direction=t_dict["direction"],
                entry_price=t_dict["entry_price"],
                exit_price=t_dict["exit_price"],
                gross_ret=t_dict["gross_ret"],
                net_ret=t_dict["net_ret"],
                hold_days=t_dict["hold_days"],
                strategy=t_dict["strategy"],
                kelly_frac=1.0,
            )
            all_trades.append(t)
    
    # Equal weight (1/6 per trade)
    for t in all_trades:
        t.kelly_frac = 1.0 / 6.0
    equity_eq = engine.trades_to_equity(all_trades)
    m_eq = compute_metrics(equity_eq, all_trades)
    
    # Fractal Kelly
    trades_kelly = fractal_kelly([t for t in all_trades])
    equity_kelly = engine.trades_to_equity(trades_kelly)
    m_kelly = compute_metrics(equity_kelly, trades_kelly)
    
    print(f"Equal weight:        return={m_eq['total_return_pct']:.1f}%  DD={m_eq['max_dd_pct']:.1f}%  Sharpe={m_eq['sharpe']:.2f}")
    print(f"Fractal Kelly:       return={m_kelly['total_return_pct']:.1f}%  DD={m_kelly['max_dd_pct']:.1f}%  Sharpe={m_kelly['sharpe']:.2f}")
    
    return {
        "equal_weight": m_eq,
        "fractal_kelly": m_kelly,
    }


# ============================================================================
# Main
# ============================================================================

if __name__ == "__main__":
    # Load strategy results
    with open(OUT_DIR / "strategy_results.json", "r") as f:
        strategy_results = json.load(f)
    
    # Convert timestamps
    for s_name, s_data in strategy_results.items():
        for t_dict in s_data["trades"]:
            t_dict["entry_date"] = pd.Timestamp(t_dict["entry_date"])
            t_dict["exit_date"] = pd.Timestamp(t_dict["exit_date"])
    
    # 1. Run all portfolio variations
    print("=" * 70)
    print("Portfolio Variations × Account Types")
    print("=" * 70)
    portfolio_results = run_all_portfolios(strategy_results)
    
    # 2. Holding period sweep
    print("\n" + "=" * 70)
    print("Holding Period Sweep")
    print("=" * 70)
    hp_results = holding_period_sweep()
    
    # 3. Regime filter test
    print("\n" + "=" * 70)
    print("Regime Filter Test")
    print("=" * 70)
    regime_results = regime_filter_test(strategy_results)
    
    # 4. Fractal Kelly test
    print("\n" + "=" * 70)
    print("Fractal Kelly Test")
    print("=" * 70)
    kelly_results = fractal_kelly_test(strategy_results)
    
    # Save all results
    all_results = {
        "portfolios": {k: {kk: vv for kk, vv in v.items()} for k, v in portfolio_results.items()},
        "holding_period_sweep": hp_results,
        "regime_filter_test": regime_results,
        "fractal_kelly_test": kelly_results,
    }
    
    def to_jsonable(obj):
        if isinstance(obj, dict):
            return {k: to_jsonable(v) for k, v in obj.items()}
        if isinstance(obj, list):
            return [to_jsonable(x) for x in obj]
        if isinstance(obj, (np.integer, np.int64)):
            return int(obj)
        if isinstance(obj, (np.floating, np.float64)):
            return float(obj)
        if isinstance(obj, np.ndarray):
            return obj.tolist()
        if isinstance(obj, pd.Timestamp):
            return str(obj)
        if isinstance(obj, bool):
            return bool(obj)
        return obj
    
    out_file = OUT_DIR / "portfolio_results.json"
    with open(out_file, "w") as f:
        json.dump(to_jsonable(all_results), f, indent=2, default=str)
    print(f"\n✅ Saved: {out_file}")
    
    # Find best portfolio per account type
    print("\n" + "=" * 70)
    print("BEST PORTFOLIO PER ACCOUNT TYPE")
    print("=" * 70)
    for acct in ACCOUNT_TYPES:
        best_var = None
        best_ret = -float('inf')
        for var_name, var_fn in [("A1", portfolio_equal_weight),
                                  ("B1", portfolio_seasonal_rotation),
                                  ("C1", portfolio_risk_parity)]:
            all_trades = []
            for strat_name, data in strategy_results.items():
                for t_dict in data["trades"]:
                    t = Trade(
                        entry_date=pd.Timestamp(t_dict["entry_date"]),
                        exit_date=pd.Timestamp(t_dict["exit_date"]),
                        symbol=t_dict["symbol"],
                        direction=t_dict["direction"],
                        entry_price=t_dict["entry_price"],
                        exit_price=t_dict["exit_price"],
                        gross_ret=t_dict["gross_ret"],
                        net_ret=t_dict["net_ret"],
                        hold_days=t_dict["hold_days"],
                        strategy=t_dict["strategy"],
                        kelly_frac=1.0,
                    )
                    all_trades.append(t)
            portfolio_trades = var_fn(all_trades)
            result = evaluate_prop_firm_gate(portfolio_trades, acct)
            ret = result["metrics"]["total_return_pct"]
            dd = result["metrics"]["max_dd_pct"]
            if ret > best_ret and dd >= -ACCOUNT_TYPES[acct]["max_dd_pct"]:
                best_ret = ret
                best_var = var_name
        print(f"  {acct:20s} → {best_var}  return={best_ret:.1f}%")
