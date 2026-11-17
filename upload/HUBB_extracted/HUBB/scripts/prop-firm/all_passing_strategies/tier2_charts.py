"""Generate charts for Tier-2 strategies + combined portfolio."""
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
from engine import load_ohlcv, run_backtest, get_cost_model, SizingMode
from tier2_catalog import build_all_tier2_strategies

TIER2_DIR = "/home/z/my-project/work/results/tier2"
CHARTS_DIR = "/home/z/my-project/work/charts/tier2"
os.makedirs(CHARTS_DIR, exist_ok=True)

COLORS = {
    "primary": "#1f4e79",
    "accent": "#c0504d",
    "success": "#4f7942",
    "warning": "#d49a00",
    "optimistic": "#4f7942",
    "realistic": "#1f4e79",
    "pessimistic": "#c0504d",
}

# Cache for re-running baseline
_DF_CACHE = {}
def get_df(symbol, timeframe):
    key = (symbol, timeframe)
    if key not in _DF_CACHE:
        try:
            df = load_ohlcv(symbol, timeframe)
            df = df.loc[df.index >= "2015-01-01"]
            _DF_CACHE[key] = df
        except Exception:
            return None
    return _DF_CACHE[key]


def rerun_equity(strat_def, cost_scenario="realistic"):
    """Re-run baseline to get equity curve for charting."""
    df = get_df(strat_def["symbol"], strat_def["timeframe"])
    if df is None:
        return None
    strat = strat_def["strat_instance"]
    cost = get_cost_model(strat_def["symbol"], cost_scenario)
    # Use prop firm sizing if applicable
    if strat_def.get("prop_firm_overlay") is not None:
        initial_capital = 100_000
        risk_pct = strat_def.get("risk_pct_override", 0.5)
    else:
        initial_capital = 25_000
        risk_pct = 0.5
    r = run_backtest(df, strat, cost,
                     initial_capital=initial_capital,
                     risk_pct=risk_pct,
                     sizing_mode=SizingMode.FIXED_PCT)
    return r


def chart_tier2_strategy(strat_def):
    """Generate equity + drawdown chart for a Tier-2 strategy."""
    sid = strat_def["id"]
    r = rerun_equity(strat_def)
    if r is None or len(r.equity_curve) < 2:
        return
    eq = r.equity_curve
    roll_max = eq.cummax()
    dd = (eq - roll_max) / roll_max * 100

    fig, (ax1, ax2) = plt.subplots(2, 1, figsize=(10, 5), constrained_layout=True)
    ax1.plot(eq.index, eq.values, color=COLORS["primary"], linewidth=1.5)
    ax1.set_title(f"{sid} — Equity Curve", fontsize=11)
    ax1.set_ylabel("Equity ($)")
    ax1.grid(True, alpha=0.3)
    ax1.axhline(y=eq.iloc[0], color="gray", linestyle=":", alpha=0.5)

    ax2.fill_between(dd.index, dd.values, 0, color=COLORS["accent"], alpha=0.4)
    ax2.plot(dd.index, dd.values, color=COLORS["accent"], linewidth=1)
    ax2.set_title(f"{sid} — Drawdown", fontsize=11)
    ax2.set_ylabel("Drawdown (%)")
    ax2.set_xlabel("Date")
    ax2.grid(True, alpha=0.3)

    out = f"{CHARTS_DIR}/{sid}.png"
    plt.savefig(out, dpi=100)
    plt.close()
    return out


def chart_combined_portfolio():
    """Chart the combined Tier-1 + Tier-2 portfolio."""
    eq_path = "/home/z/my-project/work/results/_combined_portfolio_equity.csv"
    if not os.path.exists(eq_path):
        return
    eq = pd.read_csv(eq_path, index_col=0, parse_dates=True).iloc[:, 0]
    roll_max = eq.cummax()
    dd = (eq - roll_max) / roll_max * 100

    fig, (ax1, ax2) = plt.subplots(2, 1, figsize=(11, 7), constrained_layout=True)
    ax1.plot(eq.index, eq.values, color=COLORS["primary"], linewidth=1.5)
    ax1.axhline(25000, color="gray", linestyle=":", alpha=0.5)
    ax1.set_title("Combined Tier-1 + Tier-2 Portfolio Equity Curve (20 strategies, $25k start, 0.5% risk each)",
                  fontsize=11)
    ax1.set_ylabel("Equity ($)")
    ax1.grid(True, alpha=0.3)
    ax1.ticklabel_format(style='plain', axis='y')

    ax2.fill_between(dd.index, dd.values, 0, color=COLORS["accent"], alpha=0.4)
    ax2.plot(dd.index, dd.values, color=COLORS["accent"], linewidth=1)
    ax2.set_title("Combined Portfolio Drawdown", fontsize=11)
    ax2.set_ylabel("Drawdown (%)")
    ax2.set_xlabel("Date")
    ax2.grid(True, alpha=0.3)

    out = f"{CHARTS_DIR}/combined_portfolio.png"
    plt.savefig(out, dpi=120)
    plt.close()

    # Correlation heatmap for combined
    corr_path = "/home/z/my-project/work/results/_combined_correlation.csv"
    if os.path.exists(corr_path):
        corr = pd.read_csv(corr_path, index_col=0)
        # Shorten labels
        def short(c):
            return c.replace("_D1", "").replace("_H4", "").replace("_H1", "").replace("2b_", "").replace("1a_", "")
        corr.columns = [short(c) for c in corr.columns]
        corr.index = list(corr.columns)
        fig, ax = plt.subplots(figsize=(12, 10), constrained_layout=True)
        im = ax.imshow(corr.values, cmap="RdYlGn_r", vmin=-1, vmax=1)
        ax.set_xticks(range(len(corr.columns)))
        ax.set_yticks(range(len(corr.columns)))
        ax.set_xticklabels(corr.columns, rotation=45, ha="right", fontsize=7)
        ax.set_yticklabels(corr.columns, fontsize=7)
        for i in range(len(corr.columns)):
            for j in range(len(corr.columns)):
                v = corr.values[i, j]
                color = "white" if abs(v) > 0.5 else "black"
                ax.text(j, i, f"{v:.2f}", ha="center", va="center", fontsize=5, color=color)
        ax.set_title("Daily P&L Correlation — Combined Tier-1 + Tier-2 (21 passing strategies)", fontsize=11)
        plt.colorbar(im, ax=ax, label="Correlation")
        out2 = f"{CHARTS_DIR}/combined_correlation.png"
        plt.savefig(out2, dpi=120)
        plt.close()


def main():
    print("Generating Tier-2 charts...")
    strats = build_all_tier2_strategies()
    strats = [s for s in strats if s["strat_instance"] is not None]  # skip combo
    print(f"Total: {len(strats)} strategies")

    # Only generate charts for passing strategies + a sample of others
    with open(f"{TIER2_DIR}/_tier2_summary.json") as f:
        summary = json.load(f)
    passing_ids = {s["id"] for s in summary
                   if s["sharpe"] > 0.5 and s["profit_factor"] > 1.5
                   and s["max_dd_pct"] < 25 and s["n_trades"] >= 50}
    print(f"Passing strategies: {len(passing_ids)}")

    count = 0
    for strat_def in strats:
        sid = strat_def["id"]
        if sid not in passing_ids:
            continue  # only chart passing strategies
        try:
            chart_tier2_strategy(strat_def)
            count += 1
            if count % 5 == 0:
                print(f"  {count} charts done")
        except Exception as e:
            print(f"  ERROR {sid}: {e}")

    print(f"\nCombined portfolio charts...")
    chart_combined_portfolio()

    print(f"\nDone. {count + 2} charts in {CHARTS_DIR}")


if __name__ == "__main__":
    main()
