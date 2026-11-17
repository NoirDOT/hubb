"""
Combined Tier-1 + Tier-2 portfolio construction.

Loads passing strategies from both tiers, computes correlation across all,
applies 0.6 correlation filter, builds combined portfolio.
"""
import sys, os, json
import numpy as np
import pandas as pd
sys.path.insert(0, "/home/z/my-project/scripts")
from engine import compute_metrics, monte_carlo, kill_switch_thresholds, risk_of_ruin

TIER1_DIR = "/home/z/my-project/work/results"
TIER2_DIR = "/home/z/my-project/work/results/tier2"


def load_tier1_strategies():
    strats = []
    for fname in sorted(os.listdir(TIER1_DIR)):
        if not fname.endswith(".json") or fname.startswith("_"):
            continue
        sid = fname.replace(".json", "")
        with open(f"{TIER1_DIR}/{fname}") as f:
            data = json.load(f)
        pnl_path = f"{TIER1_DIR}/_pnl_{sid}.csv"
        if not os.path.exists(pnl_path):
            continue
        pnl = pd.read_csv(pnl_path, index_col=0, parse_dates=True).iloc[:, 0]
        pnl.name = sid
        data["daily_pnl"] = pnl
        data["tier"] = "1a"
        strats.append(data)
    return strats


def load_tier2_strategies():
    strats = []
    for fname in sorted(os.listdir(TIER2_DIR)):
        if not fname.endswith(".json") or fname.startswith("_"):
            continue
        sid = fname.replace(".json", "")
        with open(f"{TIER2_DIR}/{fname}") as f:
            data = json.load(f)
        pnl_path = f"{TIER2_DIR}/_pnl_{sid}.csv"
        if not os.path.exists(pnl_path):
            continue
        pnl = pd.read_csv(pnl_path, index_col=0, parse_dates=True).iloc[:, 0]
        pnl.name = sid
        data["daily_pnl"] = pnl
        strats.append(data)
    return strats


def main():
    print("Loading Tier-1 strategies...")
    t1 = load_tier1_strategies()
    print(f"  {len(t1)} strategies")
    print("Loading Tier-2 strategies...")
    t2 = load_tier2_strategies()
    print(f"  {len(t2)} strategies")
    all_strats = t1 + t2
    print(f"Total: {len(all_strats)} strategies")

    # --- Filter passing strategies (Tier-1 governance + Tier-2 governance) ---
    passing = []
    for s in all_strats:
        m = s.get("baseline", {}).get("mid_retail", {}).get("realistic", {})
        sharpe = m.get("sharpe", 0)
        pf = m.get("profit_factor", 0)
        max_dd = m.get("max_dd_pct", 999)
        n_trades = m.get("n_trades", 0)
        passed = (sharpe > 0.5) and (pf > 1.5) and (max_dd < 25) and (n_trades >= 50)
        s["_pass_governance"] = passed
        if passed:
            passing.append(s)
    print(f"\nGovernance pass filter: {len(passing)}/{len(all_strats)} strategies")
    for s in passing:
        m = s["baseline"]["mid_retail"]["realistic"]
        print(f"  - {s['id']}: sharpe={m['sharpe']:.2f}, PF={m['profit_factor']:.2f}, tier={s.get('tier','?')}")

    # --- Build correlation matrix across all passing ---
    pnl_df = pd.DataFrame({s["id"]: s["daily_pnl"] for s in passing})
    pnl_df = pnl_df.dropna(how="all").fillna(0)
    print(f"\nP&L matrix: {pnl_df.shape[0]} days × {pnl_df.shape[1]} strategies")
    corr = pnl_df.corr()
    corr.to_csv(f"{TIER1_DIR}/_combined_correlation.csv")

    # --- Apply 0.6 correlation filter (greedy, keep best Sharpe) ---
    passing.sort(key=lambda s: s["baseline"]["mid_retail"]["realistic"]["sharpe"], reverse=True)
    selected = []
    for s in passing:
        sid = s["id"]
        max_corr = 0
        for sel in selected:
            sel_id = sel["id"]
            if sid in corr.columns and sel_id in corr.columns:
                c = corr.loc[sid, sel_id]
                if abs(c) > max_corr:
                    max_corr = abs(c)
        if max_corr < 0.6:
            selected.append(s)
            print(f"  ✓ ADD {sid} (max corr to selected = {max_corr:.2f})")
        else:
            print(f"  ✗ SKIP {sid} (max corr to selected = {max_corr:.2f})")

    print(f"\nFinal combined portfolio: {len(selected)} strategies after 0.6 corr filter")

    # --- Build portfolio equity curve ---
    eq_curves = {}
    for s in selected:
        # Tier-1 equity files are in TIER1_DIR, Tier-2 in TIER2_DIR
        eq_path = f"{TIER1_DIR}/_equity_{s['id']}.csv"
        if s.get("tier") == "1a" and not os.path.exists(eq_path):
            eq_path = f"{TIER1_DIR}/_equity_{s['id']}.csv"
        elif s.get("tier") == "1a":
            pass
        else:
            eq_path = f"{TIER2_DIR}/_equity_{s['id']}.csv"
        if os.path.exists(eq_path):
            eq = pd.read_csv(eq_path, index_col=0, parse_dates=True).iloc[:, 0]
            eq_ret = eq.pct_change().fillna(0)
            eq_curves[s["id"]] = eq_ret
    if not eq_curves:
        print("ERROR: No equity curves found")
        return

    eq_df = pd.DataFrame(eq_curves)
    portfolio_ret = eq_df.mean(axis=1)
    initial_capital = 25_000
    portfolio_equity = initial_capital * (1 + portfolio_ret).cumprod()
    portfolio_equity.name = "portfolio_equity"

    portfolio_metrics = compute_metrics(portfolio_equity, [], initial_capital)

    # Monte Carlo on portfolio
    daily_ret = portfolio_ret.dropna()
    import random
    rng = random.Random(42)
    n_sims = 1000
    max_dds = []
    final_eqs = []
    rets_arr = daily_ret.values
    n = len(rets_arr)
    for _ in range(n_sims):
        order = list(range(n))
        rng.shuffle(order)
        eq = initial_capital
        peak = eq
        max_dd = 0
        for idx in order:
            eq *= (1 + rets_arr[idx])
            if eq > peak: peak = eq
            dd = (peak - eq) / peak if peak > 0 else 0
            if dd > max_dd: max_dd = dd
        max_dds.append(max_dd)
        final_eqs.append(eq)
    max_dds.sort()
    final_eqs.sort()
    def pct(arr, p):
        i = min(int(p * len(arr)), len(arr) - 1)
        return arr[i]
    portfolio_mc = {
        "n_sims": n_sims,
        "max_dd_pct_5":  pct(max_dds, 0.05) * 100,
        "max_dd_pct_50": pct(max_dds, 0.50) * 100,
        "max_dd_pct_95": pct(max_dds, 0.95) * 100,
        "final_equity_5":  pct(final_eqs, 0.05),
        "final_equity_50": pct(final_eqs, 0.50),
        "final_equity_95": pct(final_eqs, 0.95),
    }
    portfolio_kill_switch = {
        "dd_threshold_pct": portfolio_mc["max_dd_pct_95"],
        "recovery_time_threshold_bars": int(1.5 * 252),
    }

    avg_exp_r = np.mean([s["baseline"]["mid_retail"]["realistic"].get("expectancy_r", 0) for s in selected])
    edge_pct = avg_exp_r * 0.5

    portfolio_output = {
        "selected_strategies": [s["id"] for s in selected],
        "selected_details": [
            {
                "id": s["id"],
                "strategy": s.get("strategy_name", "?"),
                "symbol": s.get("symbol", "?"),
                "timeframe": s.get("timeframe", "?"),
                "tier": s.get("tier", "?"),
                "sharpe": s["baseline"]["mid_retail"]["realistic"]["sharpe"],
                "sortino": s["baseline"]["mid_retail"]["realistic"]["sortino"],
                "pf": s["baseline"]["mid_retail"]["realistic"]["profit_factor"],
                "max_dd_pct": s["baseline"]["mid_retail"]["realistic"]["max_dd_pct"],
                "n_trades": s["baseline"]["mid_retail"]["realistic"]["n_trades"],
                "cagr_pct": s["baseline"]["mid_retail"]["realistic"]["cagr_pct"],
                "filter_str": s.get("filter_str", ""),
            } for s in selected
        ],
        "excluded_by_correlation": [
            {"id": s["id"], "sharpe": s["baseline"]["mid_retail"]["realistic"]["sharpe"]}
            for s in passing if s not in selected
        ],
        "portfolio_metrics": portfolio_metrics,
        "portfolio_mc": portfolio_mc,
        "portfolio_kill_switch": portfolio_kill_switch,
        "risk_of_ruin_at_0_5pct": risk_of_ruin(edge_pct, 0.5, 30.0),
        "initial_capital": initial_capital,
        "equal_weight": 1.0 / max(len(selected), 1),
    }

    portfolio_equity.to_csv(f"{TIER1_DIR}/_combined_portfolio_equity.csv")
    with open(f"{TIER1_DIR}/_combined_portfolio.json", "w") as f:
        json.dump(portfolio_output, f, indent=2, default=str)

    print(f"\n=== COMBINED PORTFOLIO (Tier-1 + Tier-2) ===")
    print(f"Strategies: {len(selected)}")
    print(f"Initial capital: ${initial_capital:,}")
    print(f"Portfolio Sharpe: {portfolio_metrics.get('sharpe', 0):.2f}")
    print(f"Portfolio Max DD: {portfolio_metrics.get('max_dd_pct', 0):.1f}%")
    print(f"Portfolio CAGR: {portfolio_metrics.get('cagr_pct', 0):.1f}%")
    print(f"Portfolio MC 95th-pct DD: {portfolio_mc['max_dd_pct_95']:.1f}%")
    print(f"Portfolio MC 5th-pct final equity: ${portfolio_mc['final_equity_5']:,.0f}")
    print(f"Kill switch DD threshold: {portfolio_kill_switch['dd_threshold_pct']:.1f}%")
    print(f"Risk of ruin (30% threshold, 0.5% risk): {portfolio_output['risk_of_ruin_at_0_5pct']:.2%}")
    print(f"\nWritten to {TIER1_DIR}/_combined_portfolio.json")


if __name__ == "__main__":
    main()
