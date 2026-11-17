"""
Generate per-strategy PNG charts for the PDF report.

Per strategy (passing ones get full chart set, failing ones get summary only):
  1. equity_curve.png — baseline equity curve (3 cost scenarios overlaid)
  2. drawdown.png — drawdown curve (realistic cost)
  3. monte_carlo.png — MC band (5th/50th/95th percentile paths + actual)
  4. parameter_sensitivity.png — Sortino vs ±10/15% shift per param
  5. walk_forward.png — stitched OOS equity vs in-sample baseline

Plus portfolio charts:
  P1. portfolio_equity.png
  P2. portfolio_drawdown.png
  P3. correlation_heatmap.png
"""
import sys, os, json
import numpy as np
import pandas as pd
import matplotlib
matplotlib.use("Agg")
import matplotlib.font_manager as fm
fm.fontManager.addfont('/usr/share/fonts/truetype/chinese/SarasaMonoSC-Regular.ttf')
fm.fontManager.addfont('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf')
import matplotlib.pyplot as plt
plt.rcParams['font.sans-serif'] = ['Sarasa Mono SC', 'DejaVu Sans']
plt.rcParams['axes.unicode_minus'] = False

sys.path.insert(0, "/home/z/my-project/scripts")
from engine import load_ohlcv, run_backtest, get_cost_model, SizingMode, monte_carlo
from catalog import EA_STRATEGIES, SIZING_SCENARIOS, COST_SCENARIOS

RESULTS_DIR = "/home/z/my-project/work/results"
CHARTS_DIR = "/home/z/my-project/work/charts"
os.makedirs(CHARTS_DIR, exist_ok=True)

# Color palette
COLORS = {
    "primary": "#1f4e79",
    "accent": "#c0504d",
    "success": "#4f7942",
    "warning": "#d49a00",
    "neutral": "#808080",
    "optimistic": "#4f7942",
    "realistic": "#1f4e79",
    "pessimistic": "#c0504d",
    "mc_actual": "#1f4e79",
    "mc_band": "#d49a00",
}

# Re-run a baseline backtest to get the equity curve + trades
def rerun_baseline(strat_def, cost_scenario="realistic", sizing_name="mid_retail"):
    df = load_ohlcv(strat_def["symbol"], strat_def["timeframe"])
    df = df.loc[df.index >= "2015-01-01"]
    strat = strat_def["strat"](**strat_def["params"])
    cost = get_cost_model(strat_def["symbol"], cost_scenario)
    sizing = next(s for s in SIZING_SCENARIOS if s["name"] == sizing_name)
    r = run_backtest(df, strat, cost,
                     initial_capital=sizing["initial_capital"],
                     risk_pct=sizing["risk_pct"],
                     sizing_mode=SizingMode.FIXED_PCT)
    return r


def chart_equity_curve(strat_def, result_json):
    """Equity curve under 3 cost scenarios."""
    sid = strat_def["id"]
    fig, ax = plt.subplots(figsize=(10, 4), constrained_layout=True)
    for cost_scenario, color in [("optimistic", COLORS["optimistic"]),
                                  ("realistic", COLORS["realistic"]),
                                  ("pessimistic", COLORS["pessimistic"])]:
        try:
            r = rerun_baseline(strat_def, cost_scenario=cost_scenario)
            eq = r.equity_curve
            ax.plot(eq.index, eq.values, label=f"{cost_scenario}", color=color, linewidth=1.5)
        except Exception as e:
            print(f"    ERROR equity {cost_scenario}: {e}")
    ax.set_title(f"{sid} — Equity Curve (mid_retail sizing)", fontsize=11)
    ax.set_xlabel("Date")
    ax.set_ylabel("Equity ($)")
    ax.legend(loc="upper left", fontsize=9)
    ax.grid(True, alpha=0.3)
    ax.axhline(y=25000, color="gray", linestyle=":", alpha=0.5, label="start")
    out = f"{CHARTS_DIR}/{sid}_equity.png"
    plt.savefig(out, dpi=120)
    plt.close()
    return out


def chart_drawdown(strat_def, result_json):
    """Drawdown curve (realistic cost)."""
    sid = strat_def["id"]
    try:
        r = rerun_baseline(strat_def, cost_scenario="realistic")
        eq = r.equity_curve
        roll_max = eq.cummax()
        dd = (eq - roll_max) / roll_max * 100
    except Exception as e:
        print(f"    ERROR dd: {e}")
        return None
    fig, ax = plt.subplots(figsize=(10, 3), constrained_layout=True)
    ax.fill_between(dd.index, dd.values, 0, color=COLORS["accent"], alpha=0.4)
    ax.plot(dd.index, dd.values, color=COLORS["accent"], linewidth=1)
    ax.set_title(f"{sid} — Drawdown (realistic cost)", fontsize=11)
    ax.set_xlabel("Date")
    ax.set_ylabel("Drawdown (%)")
    ax.grid(True, alpha=0.3)
    out = f"{CHARTS_DIR}/{sid}_drawdown.png"
    plt.savefig(out, dpi=120)
    plt.close()
    return out


def chart_monte_carlo(strat_def, result_json):
    """MC band: plot 5th/50th/95th percentile paths + actual equity."""
    sid = strat_def["id"]
    try:
        r = rerun_baseline(strat_def, cost_scenario="realistic")
        trades = r.trades
        if not trades:
            return None
        # Re-run MC to get full path data
        mc = monte_carlo(trades, initial_capital=25000, risk_pct=0.5, n_sims=500)
        # Plot histogram of max DDs
        fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(10, 3.5), constrained_layout=True)
        ax1.hist(mc["max_dds"], bins=40, color=COLORS["primary"], alpha=0.7)
        ax1.axvline(mc["max_dd_pct_5"] / 100, color=COLORS["success"], linestyle="--",
                    label=f"5th pct: {mc['max_dd_pct_5']:.1f}%")
        ax1.axvline(mc["max_dd_pct_95"] / 100, color=COLORS["accent"], linestyle="--",
                    label=f"95th pct: {mc['max_dd_pct_95']:.1f}%")
        actual_dd = r.metrics.get("max_dd_pct", 0) / 100
        ax1.axvline(actual_dd, color="black", linestyle="-", linewidth=2,
                    label=f"actual: {actual_dd*100:.1f}%")
        ax1.set_title("Max Drawdown Distribution", fontsize=10)
        ax1.set_xlabel("Max DD")
        ax1.legend(fontsize=8)
        ax1.grid(True, alpha=0.3)

        ax2.hist(mc["final_eqs"], bins=40, color=COLORS["accent"], alpha=0.7)
        ax2.axvline(mc["final_equity_5"], color=COLORS["accent"], linestyle="--",
                    label=f"5th pct: ${mc['final_equity_5']:,.0f}")
        ax2.axvline(mc["final_equity_50"], color=COLORS["warning"], linestyle="--",
                    label=f"50th pct: ${mc['final_equity_50']:,.0f}")
        ax2.axvline(mc["final_equity_95"], color=COLORS["success"], linestyle="--",
                    label=f"95th pct: ${mc['final_equity_95']:,.0f}")
        actual_final = r.metrics.get("final_equity", 25000)
        ax2.axvline(actual_final, color="black", linestyle="-", linewidth=2,
                    label=f"actual: ${actual_final:,.0f}")
        ax2.set_title("Final Equity Distribution", fontsize=10)
        ax2.set_xlabel("Final Equity ($)")
        ax2.legend(fontsize=8)
        ax2.grid(True, alpha=0.3)
        out = f"{CHARTS_DIR}/{sid}_monte_carlo.png"
        plt.savefig(out, dpi=120)
        plt.close()
        return out
    except Exception as e:
        print(f"    ERROR mc: {e}")
        return None


def chart_parameter_sensitivity(strat_def, result_json):
    """Parameter sensitivity: Sortino vs ±10/15% shift per param."""
    sid = strat_def["id"]
    sens = result_json.get("sensitivity", {})
    if not sens or "error" in sens:
        return None
    fig, ax = plt.subplots(figsize=(10, 4), constrained_layout=True)
    params = list(sens.keys())
    if not params:
        plt.close()
        return None
    x = np.arange(len(params))
    width = 0.2
    shifts = ["-15%", "-10%", "+10%", "+15%"]
    colors = [COLORS["accent"], COLORS["warning"], COLORS["success"], COLORS["primary"]]
    for i, (shift, color) in enumerate(zip(shifts, colors)):
        sortinos = []
        for p in params:
            v = sens[p].get(shift, {})
            sortinos.append(v.get("sortino", 0) if isinstance(v, dict) else 0)
        ax.bar(x + i*width - 1.5*width, sortinos, width, label=shift, color=color)
    ax.set_xticks(x)
    ax.set_xticklabels(params, rotation=30, ha="right", fontsize=9)
    ax.set_ylabel("Sortino Ratio")
    ax.set_title(f"{sid} — Parameter Sensitivity (Sortino)", fontsize=11)
    ax.legend(fontsize=9)
    ax.grid(True, alpha=0.3, axis="y")
    ax.axhline(0, color="black", linewidth=0.5)
    out = f"{CHARTS_DIR}/{sid}_sensitivity.png"
    plt.savefig(out, dpi=120)
    plt.close()
    return out


def chart_walk_forward(strat_def, result_json):
    """Walk-forward: per-window Sharpe bars + stitched OOS equity."""
    sid = strat_def["id"]
    wf = result_json.get("walk_forward", {})
    windows = wf.get("windows", [])
    if not windows:
        return None
    fig, (ax1, ax2) = plt.subplots(2, 1, figsize=(10, 5), constrained_layout=True)
    # Top: per-window Sharpe
    sharpe_vals = [w.get("metrics", {}).get("sharpe", 0) for w in windows]
    trade_counts = [w.get("metrics", {}).get("n_trades", 0) for w in windows]
    labels = [w["test_start"][:7] for w in windows]
    x = np.arange(len(sharpe_vals))
    colors = [COLORS["success"] if s > 0 else COLORS["accent"] for s in sharpe_vals]
    ax1.bar(x, sharpe_vals, color=colors, alpha=0.8)
    ax1.set_xticks(x)
    ax1.set_xticklabels(labels, rotation=30, ha="right", fontsize=8)
    ax1.set_ylabel("Sharpe")
    ax1.set_title(f"{sid} — Walk-Forward (3y/1y) Per-Window Sharpe", fontsize=10)
    ax1.axhline(0, color="black", linewidth=0.5)
    ax1.grid(True, alpha=0.3, axis="y")
    # Bottom: trade counts
    ax2.bar(x, trade_counts, color=COLORS["primary"], alpha=0.7)
    ax2.set_xticks(x)
    ax2.set_xticklabels(labels, rotation=30, ha="right", fontsize=8)
    ax2.set_ylabel("Trades")
    ax2.set_title("Trades per Window", fontsize=10)
    ax2.grid(True, alpha=0.3, axis="y")
    out = f"{CHARTS_DIR}/{sid}_walkforward.png"
    plt.savefig(out, dpi=120)
    plt.close()
    return out


def chart_portfolio():
    """Portfolio charts: equity, drawdown, correlation heatmap."""
    # Portfolio equity
    eq_path = f"{RESULTS_DIR}/_portfolio_equity.csv"
    if not os.path.exists(eq_path):
        return None
    eq = pd.read_csv(eq_path, index_col=0, parse_dates=True).iloc[:, 0]
    fig, (ax1, ax2) = plt.subplots(2, 1, figsize=(10, 6), constrained_layout=True)
    ax1.plot(eq.index, eq.values, color=COLORS["primary"], linewidth=1.5)
    ax1.axhline(25000, color="gray", linestyle=":", alpha=0.5)
    ax1.set_title("Equal-Weight Portfolio Equity Curve (7 strategies, $25k start, 0.5% risk)", fontsize=11)
    ax1.set_ylabel("Equity ($)")
    ax1.grid(True, alpha=0.3)
    # Drawdown
    roll_max = eq.cummax()
    dd = (eq - roll_max) / roll_max * 100
    ax2.fill_between(dd.index, dd.values, 0, color=COLORS["accent"], alpha=0.4)
    ax2.plot(dd.index, dd.values, color=COLORS["accent"], linewidth=1)
    ax2.set_title("Portfolio Drawdown", fontsize=11)
    ax2.set_ylabel("Drawdown (%)")
    ax2.set_xlabel("Date")
    ax2.grid(True, alpha=0.3)
    out = f"{CHARTS_DIR}/portfolio_equity.png"
    plt.savefig(out, dpi=120)
    plt.close()

    # Correlation heatmap
    corr_path = f"{RESULTS_DIR}/_correlation_matrix.csv"
    if os.path.exists(corr_path):
        corr = pd.read_csv(corr_path, index_col=0)
        # Shorten labels
        corr.columns = [c.replace("_D1", "").replace("_H4", "").replace("_H1", "") for c in corr.columns]
        corr.index = list(corr.columns)
        fig, ax = plt.subplots(figsize=(11, 9), constrained_layout=True)
        im = ax.imshow(corr.values, cmap="RdYlGn_r", vmin=-1, vmax=1)
        ax.set_xticks(range(len(corr.columns)))
        ax.set_yticks(range(len(corr.columns)))
        ax.set_xticklabels(corr.columns, rotation=45, ha="right", fontsize=8)
        ax.set_yticklabels(corr.columns, fontsize=8)
        # Annotate cells
        for i in range(len(corr.columns)):
            for j in range(len(corr.columns)):
                v = corr.values[i, j]
                color = "white" if abs(v) > 0.5 else "black"
                ax.text(j, i, f"{v:.2f}", ha="center", va="center", fontsize=6, color=color)
        ax.set_title("Daily P&L Correlation Matrix — All 22 Strategies", fontsize=11)
        plt.colorbar(im, ax=ax, label="Correlation")
        out2 = f"{CHARTS_DIR}/correlation_heatmap.png"
        plt.savefig(out2, dpi=120)
        plt.close()
    return out


def main():
    print("Generating charts for all 22 strategies...")
    for strat_def in EA_STRATEGIES:
        sid = strat_def["id"]
        result_path = f"{RESULTS_DIR}/{sid}.json"
        if not os.path.exists(result_path):
            print(f"  SKIP {sid} — no result JSON")
            continue
        with open(result_path) as f:
            result_json = json.load(f)
        print(f"  {sid}")
        try:
            chart_equity_curve(strat_def, result_json)
        except Exception as e:
            print(f"    equity error: {e}")
        try:
            chart_drawdown(strat_def, result_json)
        except Exception as e:
            print(f"    dd error: {e}")
        try:
            chart_monte_carlo(strat_def, result_json)
        except Exception as e:
            print(f"    mc error: {e}")
        try:
            chart_parameter_sensitivity(strat_def, result_json)
        except Exception as e:
            print(f"    sens error: {e}")
        try:
            chart_walk_forward(strat_def, result_json)
        except Exception as e:
            print(f"    wf error: {e}")

    print("\nPortfolio charts...")
    chart_portfolio()

    print(f"\nDone. Charts in {CHARTS_DIR}")
    print(f"Total: {len(os.listdir(CHARTS_DIR))} files")


if __name__ == "__main__":
    main()
