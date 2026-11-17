"""
Year-Round Investment Framework v2 — Chart Generator
=====================================================

Generates 12 publication-quality charts:
1. Per-strategy equity curves (6 small multiples)
2. Portfolio equity comparison (A1/A2/B1/B2/C1/C2)
3. Drawdown comparison
4. Year-by-year returns heatmap
5. Holding period sweep (3 strategies)
6. Regime filter comparison
7. Fractal Kelly vs equal-weight
8. Monte Carlo distribution (max DD)
9. Walk-forward IS vs OOS
10. Trade frequency calendar (when each strategy is active)
11. Account-type gate dashboard (3 panels)
12. Risk-adjusted scatter (return vs DD by portfolio)
"""

import os
import json
import numpy as np
import pandas as pd
from pathlib import Path

import sys
sys.path.insert(0, "/home/z/my-project/scripts/investment_v2")
from importlib import import_module
engine = import_module("01_engine")
portfolios = import_module("02_portfolios")
Trade = engine.Trade
load = engine.load
FRICTION = engine.FRICTION
asset_class = engine.asset_class
compute_metrics = engine.compute_metrics
monte_carlo = engine.monte_carlo

import matplotlib
matplotlib.use("Agg")
import matplotlib.font_manager as fm
fm.fontManager.addfont('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf')
import matplotlib.pyplot as plt
plt.rcParams['font.sans-serif'] = ['DejaVu Sans']
plt.rcParams['axes.unicode_minus'] = False
plt.rcParams['figure.dpi'] = 120
plt.rcParams['savefig.dpi'] = 120

OUT = Path("/home/z/my-project/download/investment_v2/charts")
OUT.mkdir(parents=True, exist_ok=True)
RESULTS_DIR = Path("/home/z/my-project/work/investment_v2/results")

# Color palette
COLORS = {
    "primary": "#1f4e79",
    "accent": "#2e75b6",
    "warm": "#c5504b",
    "gold": "#d4a017",
    "green": "#548235",
    "purple": "#7030a0",
    "gray": "#7f7f7f",
    "soft": "#a8c5e2",
}
STRAT_COLORS = ["#1f4e79", "#2e75b6", "#c5504b", "#d4a017", "#548235", "#7030a0"]
PORTFOLIO_COLORS = {
    "A1": "#c5504b", "A2": "#e08e8a",
    "B1": "#548235", "B2": "#88b066",
    "C1": "#2e75b6", "C2": "#88a8ce",
}

# ============================================================================
# Helpers
# ============================================================================

def load_results():
    with open(RESULTS_DIR / "strategy_results.json") as f:
        strat = json.load(f)
    with open(RESULTS_DIR / "portfolio_results.json") as f:
        port = json.load(f)
    return strat, port

def reconstruct_trades(strat_data):
    """Convert JSON trade dicts back to Trade objects."""
    trades = []
    for s_name, s_data in strat_data.items():
        for t_dict in s_data["trades"]:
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
            trades.append(t)
    return trades

# ============================================================================
# Chart 1: Per-strategy equity curves
# ============================================================================

def chart_01_strategy_equity(strat_data):
    fig, axes = plt.subplots(3, 2, figsize=(14, 10), constrained_layout=True)
    axes = axes.flatten()
    
    for i, (name, data) in enumerate(strat_data.items()):
        ax = axes[i]
        # reconstruct trades and equity
        trades = []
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
            trades.append(t)
        equity = engine.trades_to_equity(trades)
        ax.plot(equity.index, equity["equity"], color=STRAT_COLORS[i % len(STRAT_COLORS)], linewidth=1.5)
        ax.fill_between(equity.index, 100, equity["equity"],
                         where=equity["equity"] >= 100,
                         color=STRAT_COLORS[i % len(STRAT_COLORS)], alpha=0.15)
        ax.axhline(100, color="gray", linestyle=":", linewidth=0.5)
        m = data["metrics"]
        ax.set_title(f"{name}\nReturn {m['total_return_pct']:.1f}% | DD {m['max_dd_pct']:.1f}% | "
                      f"Sharpe {m['sharpe']:.2f} | N={m['n_trades']}",
                      fontsize=10, fontweight="bold")
        ax.set_ylabel("Equity (start=100)", fontsize=9)
        ax.grid(True, alpha=0.3)
        ax.tick_params(axis='x', labelsize=8, rotation=30)
        ax.tick_params(axis='y', labelsize=8)
    
    fig.suptitle("Per-Strategy Equity Curves — 6 Year-Round Investment Strategies",
                  fontsize=13, fontweight="bold", y=1.01)
    out = OUT / "01_strategy_equity.png"
    plt.savefig(out, bbox_inches='tight', facecolor='white')
    plt.close()
    print(f"✅ {out.name}")

# ============================================================================
# Chart 2: Portfolio equity comparison
# ============================================================================

def chart_02_portfolio_equity(strat_data):
    fig, ax = plt.subplots(figsize=(13, 7), constrained_layout=True)
    
    all_trades = reconstruct_trades(strat_data)
    
    # Build each portfolio variation
    builders = [
        ("A1 Equal-Weight", lambda t: portfolios.portfolio_equal_weight(t, money_flow=False)),
        ("A2 Equal-Weight + MF", lambda t: portfolios.portfolio_equal_weight(t, money_flow=True)),
        ("B1 Seasonal Rotation", lambda t: portfolios.portfolio_seasonal_rotation(t, money_flow=False)),
        ("B2 Seasonal Rotation + MF", lambda t: portfolios.portfolio_seasonal_rotation(t, money_flow=True)),
        ("C1 Risk-Parity", lambda t: portfolios.portfolio_risk_parity(t, money_flow=False)),
        ("C2 Risk-Parity + MF", lambda t: portfolios.portfolio_risk_parity(t, money_flow=True)),
    ]
    
    for name, fn in builders:
        # Need to deep-copy the trades to avoid mutating them
        trades_copy = []
        for t in all_trades:
            from copy import deepcopy
            trades_copy.append(deepcopy(t))
        portfolio_trades = fn(trades_copy)
        equity = engine.trades_to_equity(portfolio_trades, start_equity=100, sizing="custom")
        if not equity.empty:
            label_key = name.split()[0]  # A1, A2, B1, etc.
            color = PORTFOLIO_COLORS.get(label_key, "gray")
            ax.plot(equity.index, equity["equity"], label=name, color=color, linewidth=2)
    
    ax.axhline(100, color="gray", linestyle=":", linewidth=0.7)
    ax.set_title("Portfolio Equity Comparison — 6 Variations (2010–2026)", fontsize=13, fontweight="bold")
    ax.set_ylabel("Equity (start = $100)", fontsize=11)
    ax.set_xlabel("Date", fontsize=11)
    ax.legend(loc="upper left", fontsize=10, framealpha=0.9)
    ax.grid(True, alpha=0.3)
    ax.tick_params(axis='x', rotation=30)
    
    out = OUT / "02_portfolio_equity.png"
    plt.savefig(out, bbox_inches='tight', facecolor='white')
    plt.close()
    print(f"✅ {out.name}")

# ============================================================================
# Chart 3: Drawdown comparison
# ============================================================================

def chart_03_drawdown(strat_data):
    fig, ax = plt.subplots(figsize=(13, 6), constrained_layout=True)
    
    all_trades = reconstruct_trades(strat_data)
    
    builders = [
        ("A1", lambda t: portfolios.portfolio_equal_weight(t, money_flow=False)),
        ("B1", lambda t: portfolios.portfolio_seasonal_rotation(t, money_flow=False)),
        ("C1", lambda t: portfolios.portfolio_risk_parity(t, money_flow=False)),
    ]
    
    for name, fn in builders:
        from copy import deepcopy
        trades_copy = [deepcopy(t) for t in all_trades]
        portfolio_trades = fn(trades_copy)
        equity = engine.trades_to_equity(portfolio_trades, start_equity=100, sizing="custom")
        if not equity.empty:
            peak = equity["equity"].cummax()
            dd = (equity["equity"] / peak - 1) * 100
            color = PORTFOLIO_COLORS.get(name, "gray")
            ax.fill_between(dd.index, dd, 0, color=color, alpha=0.25, label=f"{name} (max DD {dd.min():.1f}%)")
            ax.plot(dd.index, dd, color=color, linewidth=1.0)
    
    ax.axhline(0, color="black", linewidth=0.5)
    ax.axhline(-8, color="red", linestyle="--", linewidth=1, alpha=0.6, label="Prop firm DD gate (-8%)")
    ax.axhline(-20, color="orange", linestyle="--", linewidth=1, alpha=0.6, label="Personal swing DD gate (-20%)")
    ax.axhline(-12, color="green", linestyle="--", linewidth=1, alpha=0.6, label="Long-term wealth DD gate (-12%)")
    
    ax.set_title("Drawdown Comparison — A1 / B1 / C1 Portfolios", fontsize=13, fontweight="bold")
    ax.set_ylabel("Drawdown (%)", fontsize=11)
    ax.set_xlabel("Date", fontsize=11)
    ax.legend(loc="lower left", fontsize=9)
    ax.grid(True, alpha=0.3)
    ax.tick_params(axis='x', rotation=30)
    
    out = OUT / "03_drawdown.png"
    plt.savefig(out, bbox_inches='tight', facecolor='white')
    plt.close()
    print(f"✅ {out.name}")

# ============================================================================
# Chart 4: Year-by-year returns heatmap
# ============================================================================

def chart_04_yearly_heatmap(strat_data):
    # Build matrix: strategies × years, values = annual return %
    years = list(range(2010, 2027))
    strategies = list(strat_data.keys())
    matrix = np.zeros((len(strategies), len(years)))
    
    for i, s_name in enumerate(strategies):
        s_data = strat_data[s_name]
        for t_dict in s_data["trades"]:
            entry = pd.Timestamp(t_dict["entry_date"])
            yr = entry.year
            if yr in years:
                matrix[i, years.index(yr)] += t_dict["net_ret"]
    
    fig, ax = plt.subplots(figsize=(14, 5), constrained_layout=True)
    im = ax.imshow(matrix, cmap="RdYlGn", aspect="auto", vmin=-30, vmax=30)
    
    ax.set_xticks(np.arange(len(years)))
    ax.set_xticklabels(years, rotation=45, fontsize=9)
    ax.set_yticks(np.arange(len(strategies)))
    ax.set_yticklabels(strategies, fontsize=10)
    
    # Annotate cells
    for i in range(len(strategies)):
        for j in range(len(years)):
            val = matrix[i, j]
            color = "white" if abs(val) > 20 else "black"
            ax.text(j, i, f"{val:.0f}", ha="center", va="center",
                     color=color, fontsize=8)
    
    ax.set_title("Year-by-Year Return Heatmap — Per Strategy (%)", fontsize=12, fontweight="bold")
    plt.colorbar(im, ax=ax, label="Annual Return (%)", shrink=0.8)
    
    out = OUT / "04_yearly_heatmap.png"
    plt.savefig(out, bbox_inches='tight', facecolor='white')
    plt.close()
    print(f"✅ {out.name}")

# ============================================================================
# Chart 5: Holding period sweep
# ============================================================================

def chart_05_holding_period(port_data):
    fig, axes = plt.subplots(1, 3, figsize=(15, 5), constrained_layout=True)
    
    # Santa Rally
    santa_keys = [k for k in port_data["holding_period_sweep"] if k.startswith("santa_")]
    santa_holds = [int(k.split("_")[1].rstrip("d")) for k in santa_keys]
    santa_rets = [port_data["holding_period_sweep"][k]["total_return_pct"] for k in santa_keys]
    santa_dds = [port_data["holding_period_sweep"][k]["max_dd_pct"] for k in santa_keys]
    santa_sharpe = [port_data["holding_period_sweep"][k]["sharpe"] for k in santa_keys]
    
    ax = axes[0]
    color1, color2 = "#1f4e79", "#c5504b"
    ax.bar(np.array(santa_holds) - 1, santa_rets, width=2, color=color1, alpha=0.7, label="Return %")
    ax.bar(np.array(santa_holds) + 1, santa_dds, width=2, color=color2, alpha=0.7, label="Max DD %")
    ax.set_xlabel("Holding Period (days)")
    ax.set_ylabel("Return / DD (%)")
    ax.set_title("Santa Rally — Holding Period Sweep", fontsize=11, fontweight="bold")
    ax.legend(fontsize=9)
    ax.grid(True, alpha=0.3, axis="y")
    ax.axhline(0, color="black", linewidth=0.5)
    
    # Anchor Gold
    anchor_keys = [k for k in port_data["holding_period_sweep"] if k.startswith("anchor_")]
    anchor_holds = [int(k.split("_")[1].rstrip("d")) for k in anchor_keys]
    anchor_rets = [port_data["holding_period_sweep"][k]["total_return_pct"] for k in anchor_keys]
    anchor_dds = [port_data["holding_period_sweep"][k]["max_dd_pct"] for k in anchor_keys]
    
    ax = axes[1]
    ax.bar(np.array(anchor_holds) - 0.5, anchor_rets, width=1, color=color1, alpha=0.7, label="Return %")
    ax.bar(np.array(anchor_holds) + 0.5, anchor_dds, width=1, color=color2, alpha=0.7, label="Max DD %")
    ax.set_xlabel("Holding Period (days)")
    ax.set_title("Anchor Gold — Holding Period Sweep", fontsize=11, fontweight="bold")
    ax.legend(fontsize=9)
    ax.grid(True, alpha=0.3, axis="y")
    ax.axhline(0, color="black", linewidth=0.5)
    
    # VIX Pre-Event
    vix_keys = [k for k in port_data["holding_period_sweep"] if k.startswith("vix_")]
    vix_holds = [int(k.split("_")[1].rstrip("d")) for k in vix_keys]
    vix_rets = [port_data["holding_period_sweep"][k]["total_return_pct"] for k in vix_keys]
    vix_dds = [port_data["holding_period_sweep"][k]["max_dd_pct"] for k in vix_keys]
    
    ax = axes[2]
    ax.bar(np.array(vix_holds) - 1, vix_rets, width=2, color=color1, alpha=0.7, label="Return %")
    ax.bar(np.array(vix_holds) + 1, vix_dds, width=2, color=color2, alpha=0.7, label="Max DD %")
    ax.set_xlabel("Holding Period (days)")
    ax.set_title("VIX Pre-Event — Holding Period Sweep", fontsize=11, fontweight="bold")
    ax.legend(fontsize=9)
    ax.grid(True, alpha=0.3, axis="y")
    ax.axhline(0, color="black", linewidth=0.5)
    
    out = OUT / "05_holding_period.png"
    plt.savefig(out, bbox_inches='tight', facecolor='white')
    plt.close()
    print(f"✅ {out.name}")

# ============================================================================
# Chart 6: Regime filter comparison
# ============================================================================

def chart_06_regime(port_data):
    fig, ax = plt.subplots(figsize=(10, 6), constrained_layout=True)
    
    labels = ["Baseline (no filter)", "Vol regime filter", "Rate regime filter"]
    keys = ["baseline", "vol_regime", "rate_regime"]
    rets = [port_data["regime_filter_test"][k]["total_return_pct"] for k in keys]
    dds = [port_data["regime_filter_test"][k]["max_dd_pct"] for k in keys]
    sharpes = [port_data["regime_filter_test"][k]["sharpe"] for k in keys]
    
    x = np.arange(len(labels))
    width = 0.25
    
    ax.bar(x - width, rets, width, color="#1f4e79", alpha=0.8, label="Return %")
    ax.bar(x, dds, width, color="#c5504b", alpha=0.8, label="Max DD %")
    
    ax2 = ax.twinx()
    ax2.bar(x + width, sharpes, width, color="#548235", alpha=0.8, label="Sharpe")
    ax2.set_ylabel("Sharpe Ratio", color="#548235", fontsize=11)
    ax2.tick_params(axis='y', labelcolor="#548235")
    
    ax.set_xticks(x)
    ax.set_xticklabels(labels, fontsize=10)
    ax.set_ylabel("Return / Drawdown (%)", fontsize=11)
    ax.set_title("Regime Filter Test — Baseline vs Vol vs Rate Regime", fontsize=12, fontweight="bold")
    ax.grid(True, alpha=0.3, axis="y")
    ax.axhline(0, color="black", linewidth=0.5)
    
    lines1, labels1 = ax.get_legend_handles_labels()
    lines2, labels2 = ax2.get_legend_handles_labels()
    ax.legend(lines1 + lines2, labels1 + labels2, loc="upper right", fontsize=9)
    
    out = OUT / "06_regime_filter.png"
    plt.savefig(out, bbox_inches='tight', facecolor='white')
    plt.close()
    print(f"✅ {out.name}")

# ============================================================================
# Chart 7: Fractal Kelly vs equal weight
# ============================================================================

def chart_07_kelly(port_data):
    fig, axes = plt.subplots(1, 2, figsize=(13, 5), constrained_layout=True)
    
    # Bar chart comparison
    labels = ["Equal Weight", "Fractal Kelly"]
    keys = ["equal_weight", "fractal_kelly"]
    rets = [port_data["fractal_kelly_test"][k]["total_return_pct"] for k in keys]
    dds = [port_data["fractal_kelly_test"][k]["max_dd_pct"] for k in keys]
    sharpes = [port_data["fractal_kelly_test"][k]["sharpe"] for k in keys]
    pf = [port_data["fractal_kelly_test"][k]["pf"] for k in keys]
    
    ax = axes[0]
    x = np.arange(len(labels))
    width = 0.25
    ax.bar(x - width, rets, width, color="#1f4e79", alpha=0.8, label="Return %")
    ax.bar(x, [abs(d) for d in dds], width, color="#c5504b", alpha=0.8, label="|Max DD| %")
    ax.bar(x + width, [s * 100 for s in sharpes], width, color="#548235", alpha=0.8, label="Sharpe × 100")
    ax.set_xticks(x)
    ax.set_xticklabels(labels, fontsize=10)
    ax.set_ylabel("Value", fontsize=11)
    ax.set_title("Equal Weight vs Fractal Kelly", fontsize=12, fontweight="bold")
    ax.legend(fontsize=9)
    ax.grid(True, alpha=0.3, axis="y")
    
    # PF and Sharpe comparison
    ax = axes[1]
    ax.bar(x - width, pf, width, color="#d4a017", alpha=0.8, label="Profit Factor")
    ax.bar(x + width, sharpes, width, color="#7030a0", alpha=0.8, label="Sharpe")
    ax.set_xticks(x)
    ax.set_xticklabels(labels, fontsize=10)
    ax.set_ylabel("Value", fontsize=11)
    ax.set_title("Profit Factor & Sharpe", fontsize=12, fontweight="bold")
    ax.legend(fontsize=9)
    ax.grid(True, alpha=0.3, axis="y")
    
    out = OUT / "07_fractal_kelly.png"
    plt.savefig(out, bbox_inches='tight', facecolor='white')
    plt.close()
    print(f"✅ {out.name}")

# ============================================================================
# Chart 8: Monte Carlo distribution
# ============================================================================

def chart_08_monte_carlo(strat_data):
    """MC distribution for VIX Pre-Event (highest trade count)."""
    fig, axes = plt.subplots(1, 2, figsize=(13, 5), constrained_layout=True)
    
    # Pick VIX (134 trades) and Santa (48)
    for ax, s_name in zip(axes, ["VIX_PreEvent", "Santa_Rally"]):
        s_data = strat_data[s_name]
        trades = []
        for t_dict in s_data["trades"]:
            t = Trade(
                entry_date=pd.Timestamp(t_dict["entry_date"]),
                exit_date=pd.Timestamp(t_dict["exit_date"]),
                symbol=t_dict["symbol"], direction=t_dict["direction"],
                entry_price=t_dict["entry_price"], exit_price=t_dict["exit_price"],
                gross_ret=t_dict["gross_ret"], net_ret=t_dict["net_ret"],
                hold_days=t_dict["hold_days"], strategy=t_dict["strategy"],
                kelly_frac=1.0,
            )
            trades.append(t)
        mc = monte_carlo(trades, n_paths=1000)
        
        # Recompute the distribution for histogram
        returns = np.array([t.net_ret / 100 for t in trades])
        rng = np.random.default_rng(42)
        final_eqs = []
        max_dds = []
        for _ in range(1000):
            sample = rng.choice(returns, size=len(returns), replace=True)
            equity = np.cumprod(1 + sample) * 100
            peak = np.maximum.accumulate(equity)
            dd = (equity / peak - 1) * 100
            final_eqs.append(equity[-1])
            max_dds.append(dd.min())
        
        ax.hist(max_dds, bins=40, color="#c5504b", alpha=0.7, edgecolor="white")
        ax.axvline(mc["max_dd_p5"], color="red", linestyle="--", linewidth=2,
                    label=f"p5 (worst 5%): {mc['max_dd_p5']:.1f}%")
        ax.axvline(mc["max_dd_p50"], color="blue", linestyle="--", linewidth=2,
                    label=f"p50: {mc['max_dd_p50']:.1f}%")
        ax.axvline(s_data["metrics"]["max_dd_pct"], color="green", linestyle="-", linewidth=2,
                    label=f"Backtest: {s_data['metrics']['max_dd_pct']:.1f}%")
        ax.set_title(f"Monte Carlo Max DD Distribution — {s_name}", fontsize=11, fontweight="bold")
        ax.set_xlabel("Max Drawdown (%)", fontsize=10)
        ax.set_ylabel("Frequency (out of 1,000 paths)", fontsize=10)
        ax.legend(fontsize=9)
        ax.grid(True, alpha=0.3)
    
    out = OUT / "08_monte_carlo.png"
    plt.savefig(out, bbox_inches='tight', facecolor='white')
    plt.close()
    print(f"✅ {out.name}")

# ============================================================================
# Chart 9: Walk-forward IS vs OOS
# ============================================================================

def chart_09_walkforward(strat_data):
    fig, ax = plt.subplots(figsize=(13, 6), constrained_layout=True)
    
    width = 0.4
    x_positions = []
    labels = []
    is_vals = []
    oos_vals = []
    colors = []
    
    for i, (s_name, s_data) in enumerate(strat_data.items()):
        wf = s_data["walk_forward"]
        if not wf["segments"]:
            continue
        # Sum IS and OOS across segments
        is_total = sum(s["is_return_pct"] for s in wf["segments"])
        oos_total = sum(s["oos_return_pct"] for s in wf["segments"])
        is_vals.append(is_total)
        oos_vals.append(oos_total)
        colors.append(STRAT_COLORS[i % len(STRAT_COLORS)])
        x_positions.append(i)
        labels.append(s_name)
    
    x = np.array(x_positions)
    ax.bar(x - width/2, is_vals, width, color="#1f4e79", alpha=0.8, label="In-Sample (sum)")
    ax.bar(x + width/2, oos_vals, width, color="#c5504b", alpha=0.8, label="Out-of-Sample (sum)")
    
    # Annotate ratio
    for i, (iv, ov) in enumerate(zip(is_vals, oos_vals)):
        ratio = ov / iv if iv != 0 else 0
        ax.text(i, max(iv, ov) + 5, f"ratio={ratio:.2f}", ha="center", fontsize=9,
                 color="black", fontweight="bold")
    
    ax.set_xticks(x)
    ax.set_xticklabels(labels, rotation=20, fontsize=9)
    ax.set_ylabel("Cumulative Return (%)", fontsize=11)
    ax.set_title("Walk-Forward: In-Sample vs Out-of-Sample Returns (5y train, 1y test, sliding)",
                  fontsize=12, fontweight="bold")
    ax.legend(fontsize=10)
    ax.grid(True, alpha=0.3, axis="y")
    ax.axhline(0, color="black", linewidth=0.5)
    
    out = OUT / "09_walkforward.png"
    plt.savefig(out, bbox_inches='tight', facecolor='white')
    plt.close()
    print(f"✅ {out.name}")

# ============================================================================
# Chart 10: Trade frequency calendar
# ============================================================================

def chart_10_calendar(strat_data):
    # Matrix: strategy × month, value = # of trades
    months = list(range(1, 13))
    strategies = list(strat_data.keys())
    matrix = np.zeros((len(strategies), 12))
    
    for i, s_name in enumerate(strategies):
        for t_dict in strat_data[s_name]["trades"]:
            entry = pd.Timestamp(t_dict["entry_date"])
            matrix[i, entry.month - 1] += 1
    
    fig, ax = plt.subplots(figsize=(13, 5), constrained_layout=True)
    im = ax.imshow(matrix, cmap="Blues", aspect="auto")
    
    ax.set_xticks(np.arange(12))
    ax.set_xticklabels(["Jan", "Feb", "Mar", "Apr", "May", "Jun",
                          "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], fontsize=10)
    ax.set_yticks(np.arange(len(strategies)))
    ax.set_yticklabels(strategies, fontsize=10)
    
    for i in range(len(strategies)):
        for j in range(12):
            val = int(matrix[i, j])
            if val > 0:
                color = "white" if matrix[i, j] > matrix.max() / 2 else "black"
                ax.text(j, i, str(val), ha="center", va="center",
                         color=color, fontsize=9, fontweight="bold")
    
    ax.set_title("Trade Frequency Calendar — When Each Strategy Is Active (# of entries per month)",
                  fontsize=12, fontweight="bold")
    plt.colorbar(im, ax=ax, label="# of Trades", shrink=0.8)
    
    out = OUT / "10_trade_calendar.png"
    plt.savefig(out, bbox_inches='tight', facecolor='white')
    plt.close()
    print(f"✅ {out.name}")

# ============================================================================
# Chart 11: Account-type gate dashboard
# ============================================================================

def chart_11_account_gates(port_data):
    fig, axes = plt.subplots(1, 3, figsize=(15, 5), constrained_layout=True)
    
    account_types = ["prop_firm", "personal_swing", "long_term_wealth"]
    titles = ["Prop Firm ($100k / 8% DD / 3 trades/wk / 60% 30d)",
              "Personal Swing ($50k / 20% DD)",
              "Long-Term Wealth ($500k / 12% DD)"]
    
    for ax, acct, title in zip(axes, account_types, titles):
        labels = []
        rets = []
        dds = []
        passes = []
        for var_name in ["A1_equal_weight", "A2_equal_weight_mf",
                          "B1_seasonal_rotation", "B2_seasonal_rotation_mf",
                          "C1_risk_parity", "C2_risk_parity_mf"]:
            key = f"{var_name}__{acct}"
            if key in port_data["portfolios"]:
                r = port_data["portfolios"][key]
                labels.append(var_name.split("_")[0])
                rets.append(r["metrics"]["total_return_pct"])
                dds.append(abs(r["metrics"]["max_dd_pct"]))
                passes.append(r["overall_pass"])
        
        x = np.arange(len(labels))
        colors = [PORTFOLIO_COLORS.get(l, "gray") for l in labels]
        bars = ax.bar(x, rets, color=colors, alpha=0.8)
        # Mark pass/fail
        for i, p in enumerate(passes):
            if p:
                ax.text(i, rets[i] + 10, "✓ PASS", ha="center", color="green", fontsize=10, fontweight="bold")
            else:
                ax.text(i, rets[i] + 10, "✗", ha="center", color="red", fontsize=10, fontweight="bold")
        
        ax.set_xticks(x)
        ax.set_xticklabels(labels, fontsize=9)
        ax.set_ylabel("Total Return (%)", fontsize=10)
        ax.set_title(title, fontsize=10, fontweight="bold")
        ax.grid(True, alpha=0.3, axis="y")
        ax.axhline(0, color="black", linewidth=0.5)
    
    fig.suptitle("Account-Type Gate Dashboard — Return by Portfolio × Account Type",
                  fontsize=13, fontweight="bold", y=1.02)
    
    out = OUT / "11_account_gates.png"
    plt.savefig(out, bbox_inches='tight', facecolor='white')
    plt.close()
    print(f"✅ {out.name}")

# ============================================================================
# Chart 12: Risk-adjusted scatter
# ============================================================================

def chart_12_risk_scatter(port_data):
    fig, ax = plt.subplots(figsize=(12, 7), constrained_layout=True)
    
    for var_name in ["A1_equal_weight", "A2_equal_weight_mf",
                      "B1_seasonal_rotation", "B2_seasonal_rotation_mf",
                      "C1_risk_parity", "C2_risk_parity_mf"]:
        key = f"{var_name}__personal_swing"
        if key in port_data["portfolios"]:
            r = port_data["portfolios"][key]
            ret = r["metrics"]["total_return_pct"]
            dd = abs(r["metrics"]["max_dd_pct"])
            sharpe = r["metrics"]["sharpe"]
            label = var_name.split("_")[0]
            color = PORTFOLIO_COLORS.get(label, "gray")
            size = max(80, sharpe * 80)
            ax.scatter(dd, ret, s=size, color=color, alpha=0.8, edgecolor="black", linewidth=1)
            ax.annotate(f"{label}\nSharpe {sharpe:.2f}", (dd, ret),
                          textcoords="offset points", xytext=(8, 5), fontsize=9)
    
    # Add account-type gates as vertical lines
    ax.axvline(8, color="red", linestyle="--", linewidth=1.5, alpha=0.7, label="Prop firm DD (-8%)")
    ax.axvline(12, color="green", linestyle="--", linewidth=1.5, alpha=0.7, label="Wealth DD (-12%)")
    ax.axvline(20, color="orange", linestyle="--", linewidth=1.5, alpha=0.7, label="Swing DD (-20%)")
    
    ax.set_xlabel("Max Drawdown (%, absolute)", fontsize=11)
    ax.set_ylabel("Total Return (%)", fontsize=11)
    ax.set_title("Risk-Adjusted Return: Return vs Drawdown (bubble size = Sharpe)", fontsize=12, fontweight="bold")
    ax.legend(loc="lower right", fontsize=10)
    ax.grid(True, alpha=0.3)
    
    out = OUT / "12_risk_scatter.png"
    plt.savefig(out, bbox_inches='tight', facecolor='white')
    plt.close()
    print(f"✅ {out.name}")

# ============================================================================
# Main
# ============================================================================

if __name__ == "__main__":
    print("=" * 60)
    print("Generating 12 charts")
    print("=" * 60)
    
    strat_data, port_data = load_results()
    
    chart_01_strategy_equity(strat_data)
    chart_02_portfolio_equity(strat_data)
    chart_03_drawdown(strat_data)
    chart_04_yearly_heatmap(strat_data)
    chart_05_holding_period(port_data)
    chart_06_regime(port_data)
    chart_07_kelly(port_data)
    chart_08_monte_carlo(strat_data)
    chart_09_walkforward(strat_data)
    chart_10_calendar(strat_data)
    chart_11_account_gates(port_data)
    chart_12_risk_scatter(port_data)
    
    print(f"\n✅ All 12 charts saved to {OUT}")
