"""Smoke test: load XAUUSD daily, run SMA_Cross, verify metrics are computed."""
import sys
sys.path.insert(0, "/home/z/my-project/scripts")
from engine import (load_ohlcv, SMA_Cross, run_backtest, get_cost_model,
                    compute_metrics, walk_forward, monte_carlo, SizingMode)

# Load data
df = load_ohlcv("XAUUSD", "1d")
print(f"Loaded {len(df)} bars: {df.index[0]} to {df.index[-1]}")

# Filter to 2015+ for multi-regime test
df = df.loc[df.index >= "2015-01-01"]
print(f"Filtered to {len(df)} bars starting {df.index[0]}")

# Strategy
strat = SMA_Cross()
print(f"Strategy: {strat.name}, params: {strat.params}")

# Cost
cost = get_cost_model("XAUUSD", "realistic")
print(f"Cost model: {cost}")

# Run
result = run_backtest(df, strat, cost, initial_capital=25000, risk_pct=0.5,
                      sizing_mode=SizingMode.FIXED_PCT)
print(f"\n=== Baseline metrics ===")
for k, v in result.metrics.items():
    if isinstance(v, dict):
        print(f"  {k}: {v}")
    else:
        print(f"  {k}: {v:.4f}" if isinstance(v, float) else f"  {k}: {v}")

print(f"\nFirst trade: {result.trades[0] if result.trades else 'none'}")
print(f"Total trades: {len(result.trades)}")

# Walk-forward
print(f"\n=== Walk-forward (3y train, 1y test) ===")
wf = walk_forward(df, strat, cost, initial_capital=25000, risk_pct=0.5)
print(f"Windows: {len(wf['windows'])}")
for w in wf["windows"]:
    m = w["metrics"]
    if m:
        print(f"  {w['test_start']} → {w['test_end']}: sharpe={m.get('sharpe',0):.2f}, "
              f"trades={m.get('n_trades',0)}, max_dd={m.get('max_dd_pct',0):.1f}%")
print(f"Stitched OOS: sharpe={wf['stitched_metrics'].get('sharpe', 0):.2f}, "
      f"trades={wf['stitched_metrics'].get('n_trades', 0)}")

# Monte Carlo
print(f"\n=== Monte Carlo (500 sims) ===")
mc = monte_carlo(result.trades, initial_capital=25000, risk_pct=0.5, n_sims=500)
print(f"  Max DD  5th pctile: {mc['max_dd_pct_5']:.1f}%")
print(f"  Max DD 50th pctile: {mc['max_dd_pct_50']:.1f}%")
print(f"  Max DD 95th pctile: {mc['max_dd_pct_95']:.1f}%")
print(f"  Final equity 5th pctile: ${mc['final_equity_5']:.0f}")
print(f"  Final equity 50th pctile: ${mc['final_equity_50']:.0f}")
