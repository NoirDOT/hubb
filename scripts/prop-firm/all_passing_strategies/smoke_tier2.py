"""Smoke test new Tier-2 strategies on a few symbols."""
import sys
sys.path.insert(0, "/home/z/my-project/scripts")
from engine import load_ohlcv, run_backtest, get_cost_model, SizingMode
from tier2_strategies import (
    London_Momentum, Momentum_Acceleration, NY_Reversal, PriceTime_Confluence,
    Seasonal_Trend, SessionOverlap_Trend, TimePrice_Cycle, TokyoFix_Breakout,
    BB_MA_Exit, Gap_Fill, VWAP_Reversion, Williams_R,
    Inside_Bar_Breakout, Pivot_Reversion, FilteredStrategy
)

# Test on XAUUSD D1 (long history)
df = load_ohlcv("XAUUSD", "1d").loc[lambda x: x.index >= "2015-01-01"]
print(f"XAUUSD D1: {len(df)} bars")

strategies = [
    London_Momentum(),
    Momentum_Acceleration(),
    NY_Reversal(),
    PriceTime_Confluence(),
    Seasonal_Trend(),
    SessionOverlap_Trend(),
    TimePrice_Cycle(),
    TokyoFix_Breakout(),
    BB_MA_Exit(),
    Gap_Fill(),
    VWAP_Reversion(),
    Williams_R(),
    Inside_Bar_Breakout(),
    Pivot_Reversion(),
]

cost = get_cost_model("XAUUSD", "realistic")
for s in strategies:
    try:
        r = run_backtest(df, s, cost, initial_capital=25000, risk_pct=0.5, sizing_mode=SizingMode.FIXED_PCT)
        m = r.metrics
        print(f"  {s.name:25s} → trades={m.get('n_trades', 0):4d}  sharpe={m.get('sharpe', 0):6.2f}  "
              f"PF={m.get('profit_factor', 0):5.2f}  maxDD={m.get('max_dd_pct', 0):6.1f}%  "
              f"CAGR={m.get('cagr_pct', 0):6.2f}%")
    except Exception as e:
        print(f"  {s.name:25s} → ERROR: {e}")

# Test filtered strategy
print("\n--- Filtered strategy test ---")
base = London_Momentum()
fs = FilteredStrategy(base, "ATR below median + month >= July", "XAUUSD")
r = run_backtest(df, fs, cost, initial_capital=25000, risk_pct=0.5, sizing_mode=SizingMode.FIXED_PCT)
m = r.metrics
print(f"  London_Momentum (XAUUSD filtered) → trades={m.get('n_trades', 0)}  sharpe={m.get('sharpe', 0):.2f}")
