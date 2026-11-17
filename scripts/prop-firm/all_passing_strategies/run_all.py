"""
Main runner — executes the full backtest battery across all 22 EA strategies.

For each strategy:
  1. Baseline: 3 sizing × 3 cost scenarios = 9 runs (per user spec)
  2. Walk-forward: 3y train / 1y test sliding windows (realistic cost, mid sizing)
  3. Monte Carlo: 1000 path resampling on baseline trade list (mid sizing, realistic cost)
  4. Parameter sensitivity: ±10/15% on each numeric param (mid sizing, realistic cost)
  5. Stress event replay: 5 events (SNB, PBOC, US election, COVID, gilt)
  6. Risk of ruin: at each of 3 sizing scenarios

For CFD strategies (BTCUSD, ETHUSD, XAUUSD, US30, US500, USTEC, USDJPY):
  7. Risk-method sweep: 5 fixed-pct/ATR-SL variations + 5 no-SL-with-TP variations
     = 10 runs per strategy (mid sizing, realistic cost)

Output: /home/z/my-project/work/results/{strategy_id}.json (per-strategy)
        + /home/z/my-project/work/results/summary.json (aggregate)
"""
import sys, os, json, time, warnings, traceback
warnings.filterwarnings("ignore")
sys.path.insert(0, "/home/z/my-project/scripts")

from engine import (
    load_ohlcv, run_backtest, get_cost_model, walk_forward, monte_carlo,
    kill_switch_thresholds, risk_of_ruin, stress_event_replay,
    parameter_sensitivity, split_data, SizingMode, STRATEGY_REGISTRY
)
from catalog import EA_STRATEGIES, SIZING_SCENARIOS, COST_SCENARIOS, CFD_RISK_METHODS, is_cfd

OUT_DIR = "/home/z/my-project/work/results"
os.makedirs(OUT_DIR, exist_ok=True)

# Data start date — per Ch. 6 illustrative default 2015-01-01 (covers all stress events)
DATA_START = "2015-01-01"

# Print progress
def log(msg):
    print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)

# Cache loaded dataframes to avoid re-loading
_DF_CACHE = {}
def get_df(symbol, timeframe):
    key = (symbol, timeframe)
    if key not in _DF_CACHE:
        df = load_ohlcv(symbol, timeframe)
        # Filter to multi-regime date range
        df = df.loc[df.index >= DATA_START]
        _DF_CACHE[key] = df
    return _DF_CACHE[key]


def run_strategy_battery(strat_def):
    """Run the full battery for one strategy definition."""
    sid = strat_def["id"]
    strat_class = strat_def["strat"]
    params = strat_def["params"]
    symbol = strat_def["symbol"]
    timeframe = strat_def["timeframe"]

    log(f"=== {sid} ===")
    df = get_df(symbol, timeframe)
    if len(df) < 100:
        log(f"  SKIP — only {len(df)} bars")
        return None

    result = {
        "id": sid,
        "strategy_name": strat_class.__name__ if hasattr(strat_class, '__name__') else strat_class.name,
        "symbol": symbol,
        "timeframe": timeframe,
        "tier": strat_def.get("tier", "?"),
        "gates": strat_def.get("gates", "?"),
        "params": params,
        "hypothesis": strat_class.hypothesis if hasattr(strat_class, 'hypothesis') else "",
        "data_start": str(df.index[0]),
        "data_end": str(df.index[-1]),
        "n_bars": len(df),
        "param_count": len(params),
        # Results filled below
        "baseline": {},         # {sizing: {cost: metrics}}
        "walk_forward": {},     # {sizing: stitched wf result}
        "monte_carlo": {},      # {sizing: mc result}
        "sensitivity": {},      # param -> {shift: metrics}
        "stress_events": [],    # list of per-event results
        "risk_of_ruin": {},     # {sizing: P(ruin) at 30%, 40%, 50% ruin thresholds}
        "kill_switch": {},      # {sizing: kill_switch thresholds}
        "cfd_risk_sweep": {},   # for CFD strategies only
        "equity_curves": {},    # save baseline equity curves for charts (mid sizing, realistic cost)
        "trade_lists": {},      # save baseline trade lists (mid sizing, realistic cost)
    }

    # 1. Baseline: 3 sizing × 3 cost = 9 runs
    log(f"  1/7 Baseline (3 sizing × 3 cost = 9 runs)")
    for sizing in SIZING_SCENARIOS:
        result["baseline"][sizing["name"]] = {}
        for cost_scenario in COST_SCENARIOS:
            try:
                strat = strat_class(**params)
                cost = get_cost_model(symbol, cost_scenario)
                r = run_backtest(df, strat, cost,
                                 initial_capital=sizing["initial_capital"],
                                 risk_pct=sizing["risk_pct"],
                                 sizing_mode=SizingMode.FIXED_PCT)
                result["baseline"][sizing["name"]][cost_scenario] = r.metrics
                # Save mid-size + realistic equity curve + trades
                if sizing["name"] == "mid_retail" and cost_scenario == "realistic":
                    # Convert equity curve + trades to JSON-serialisable form
                    result["equity_curves"]["baseline"] = [
                        (str(ts), float(v)) for ts, v in r.equity_curve.items()
                    ]
                    result["trade_lists"]["baseline"] = [
                        {
                            "entry_time": str(t.entry_time), "entry_price": float(t.entry_price),
                            "exit_time": str(t.exit_time), "exit_price": float(t.exit_price),
                            "direction": int(t.direction), "lots": float(t.lots),
                            "pnl_usd": float(t.pnl_usd), "pnl_r": float(t.pnl_r),
                            "bars_held": int(t.bars_held), "exit_reason": t.exit_reason,
                        } for t in r.trades
                    ]
                    # Save for portfolio analysis later
                    eq_series = r.equity_curve
                    eq_series.to_csv(f"{OUT_DIR}/_equity_{sid}.csv")
                    # Save daily P&L too
                    daily_eq = eq_series.resample("1D").last().dropna()
                    daily_pnl = daily_eq.diff().fillna(0)
                    daily_pnl.to_csv(f"{OUT_DIR}/_pnl_{sid}.csv")
            except Exception as e:
                log(f"    ERROR ({sizing['name']}/{cost_scenario}): {e}")
                result["baseline"][sizing["name"]][cost_scenario] = {"error": str(e)}

    # 2. Walk-forward (mid sizing, realistic cost)
    log(f"  2/7 Walk-forward (3y/1y sliding)")
    sizing = SIZING_SCENARIOS[1]  # mid_retail
    try:
        strat = strat_class(**params)
        cost = get_cost_model(symbol, "realistic")
        wf = walk_forward(df, strat, cost,
                          initial_capital=sizing["initial_capital"],
                          risk_pct=sizing["risk_pct"],
                          train_years=3.0, test_years=1.0)
        result["walk_forward"] = {
            "windows": wf["windows"],
            "stitched_metrics": wf["stitched_metrics"],
        }
    except Exception as e:
        log(f"    ERROR: {e}")
        result["walk_forward"] = {"error": str(e)}

    # 3. Monte Carlo (1000 paths) on baseline trade list (mid sizing, realistic cost)
    log(f"  3/7 Monte Carlo (1000 paths)")
    try:
        strat = strat_class(**params)
        cost = get_cost_model(symbol, "realistic")
        r = run_backtest(df, strat, cost,
                         initial_capital=sizing["initial_capital"],
                         risk_pct=sizing["risk_pct"],
                         sizing_mode=SizingMode.FIXED_PCT)
        mc = monte_carlo(r.trades, sizing["initial_capital"], sizing["risk_pct"], n_sims=1000)
        # Drop the long arrays for the JSON output
        mc_summary = {k: v for k, v in mc.items() if k not in ("max_dds", "final_eqs")}
        result["monte_carlo"] = mc_summary
        # Kill switch thresholds
        result["kill_switch"] = kill_switch_thresholds(mc, r.trades)
    except Exception as e:
        log(f"    ERROR: {e}")
        result["monte_carlo"] = {"error": str(e)}

    # 4. Parameter sensitivity (±10/15%) — only on key numeric params to save time
    log(f"  4/7 Parameter sensitivity (±10/15%)")
    try:
        # Skip slow strategies (Turtle_Momentum has breakout=120 which is heavy)
        if "breakout" in params and params["breakout"] >= 120:
            # Still run, but warn
            log(f"    (note: Turtle long breakout — may be slow)")
        sens = parameter_sensitivity(df, strat_class, params,
                                      get_cost_model(symbol, "realistic"),
                                      sizing["initial_capital"], sizing["risk_pct"])
        result["sensitivity"] = sens
    except Exception as e:
        log(f"    ERROR: {e}")
        result["sensitivity"] = {"error": str(e)}

    # 5. Stress event replay
    log(f"  5/7 Stress event replay (5 events)")
    try:
        strat = strat_class(**params)
        cost = get_cost_model(symbol, "realistic")
        result["stress_events"] = stress_event_replay(
            df, strat, cost, sizing["initial_capital"], sizing["risk_pct"]
        )
    except Exception as e:
        log(f"    ERROR: {e}")
        result["stress_events"] = [{"error": str(e)}]

    # 6. Risk of ruin at each sizing scenario
    log(f"  6/7 Risk of ruin (3 sizing scenarios)")
    for sizing in SIZING_SCENARIOS:
        # Use expectancy_r from baseline (realistic cost) as the "edge"
        baseline_metrics = result["baseline"].get(sizing["name"], {}).get("realistic", {})
        expectancy_r = baseline_metrics.get("expectancy_r", 0)
        # Edge in % of equity = expectancy_r * risk_pct
        edge_pct = expectancy_r * sizing["risk_pct"]
        result["risk_of_ruin"][sizing["name"]] = {
            "edge_pct": edge_pct,
            "risk_pct": sizing["risk_pct"],
            "p_ruin_30pct_drawdown": risk_of_ruin(edge_pct, sizing["risk_pct"], 30.0),
            "p_ruin_40pct_drawdown": risk_of_ruin(edge_pct, sizing["risk_pct"], 40.0),
            "p_ruin_50pct_drawdown": risk_of_ruin(edge_pct, sizing["risk_pct"], 50.0),
        }

    # 7. CFD risk-method sweep (only for CFD strategies)
    if is_cfd(symbol):
        log(f"  7/7 CFD risk-method sweep (10 variations)")
        sizing = SIZING_SCENARIOS[1]  # mid_retail
        for method in CFD_RISK_METHODS:
            if not isinstance(method, dict) or "name" not in method:
                continue
            try:
                strat = strat_class(**params)
                cost = get_cost_model(symbol, "realistic")
                sizing_mode = SizingMode[method["sizing_mode"]]
                tp_rr = method.get("tp_rr")
                risk_pct = method.get("risk_pct", sizing["risk_pct"])
                r = run_backtest(df, strat, cost,
                                 initial_capital=sizing["initial_capital"],
                                 risk_pct=risk_pct,
                                 sizing_mode=sizing_mode,
                                 tp_rr=tp_rr,
                                 max_risk_pct=risk_pct if sizing_mode == SizingMode.NO_SL_MAX_RISK_FIXED_TP else None)
                result["cfd_risk_sweep"][method["name"]] = {
                    "label": method["label"],
                    "metrics": r.metrics,
                }
            except Exception as e:
                log(f"    ERROR ({method['name']}): {e}")
                result["cfd_risk_sweep"][method["name"]] = {"error": str(e)}
    else:
        log(f"  7/7 (skip CFD sweep — non-CFD symbol)")

    return result


def main():
    log(f"Starting backtest battery for {len(EA_STRATEGIES)} strategies")
    log(f"Output dir: {OUT_DIR}")
    log(f"")

    # Resume support: load any existing per-strategy JSON
    all_results = []
    completed_ids = set()
    if os.path.exists(f"{OUT_DIR}/_summary.json"):
        try:
            with open(f"{OUT_DIR}/_summary.json") as f:
                existing_summary = json.load(f)
            for s in existing_summary:
                sid = s["id"]
                path = f"{OUT_DIR}/{sid}.json"
                if os.path.exists(path):
                    with open(path) as f2:
                        all_results.append(json.load(f2))
                    completed_ids.add(sid)
            log(f"Resumed {len(completed_ids)} strategies from prior run")
        except Exception as e:
            log(f"Could not load resume state: {e}")

    for i, strat_def in enumerate(EA_STRATEGIES, 1):
        sid = strat_def['id']
        if sid in completed_ids:
            log(f"[{i}/{len(EA_STRATEGIES)}] {sid} -- already done, skipping")
            continue
        log(f"[{i}/{len(EA_STRATEGIES)}] {sid}")
        t0 = time.time()
        try:
            result = run_strategy_battery(strat_def)
            if result is not None:
                # Write per-strategy JSON
                with open(f"{OUT_DIR}/{strat_def['id']}.json", "w") as f:
                    json.dump(result, f, indent=2, default=str)
                all_results.append(result)
                # Update summary after each strategy so we can resume
                _write_summary(all_results)
                log(f"  Done in {time.time()-t0:.1f}s")
        except Exception as e:
            log(f"  FATAL ERROR: {e}")
            traceback.print_exc()
        log("")

    _write_summary(all_results)
    log(f"\nSummary written to {OUT_DIR}/_summary.json")
    log(f"Total strategies: {len(all_results)}")


def _write_summary(all_results):
    summary = []
    for r in all_results:
        mid_baseline = r.get("baseline", {}).get("mid_retail", {}).get("realistic", {})
        summary.append({
            "id": r["id"],
            "strategy": r["strategy_name"],
            "symbol": r["symbol"],
            "timeframe": r["timeframe"],
            "tier": r["tier"],
            "gates": r["gates"],
            "param_count": r["param_count"],
            "n_bars": r["n_bars"],
            "sharpe": mid_baseline.get("sharpe", 0),
            "sortino": mid_baseline.get("sortino", 0),
            "max_dd_pct": mid_baseline.get("max_dd_pct", 0),
            "calmar": mid_baseline.get("calmar", 0),
            "profit_factor": mid_baseline.get("profit_factor", 0),
            "n_trades": mid_baseline.get("n_trades", 0),
            "win_rate_pct": mid_baseline.get("win_rate_pct", 0),
            "expectancy_r": mid_baseline.get("expectancy_r", 0),
            "tuw_days": mid_baseline.get("tuw_days", 0),
            "cagr_pct": mid_baseline.get("cagr_pct", 0),
            "skew_class": mid_baseline.get("skew_class", "?"),
            "wf_stitched_sharpe": r.get("walk_forward", {}).get("stitched_metrics", {}).get("sharpe", 0),
            "mc_dd_95pct": r.get("monte_carlo", {}).get("max_dd_pct_95", 0),
            "mc_final_eq_5pct": r.get("monte_carlo", {}).get("final_equity_5", 0),
            "kill_switch_dd_threshold": r.get("kill_switch", {}).get("dd_threshold_pct", 0),
            "p_ruin_30pct_mid": r.get("risk_of_ruin", {}).get("mid_retail", {}).get("p_ruin_30pct_drawdown", 0),
        })
    with open(f"{OUT_DIR}/_summary.json", "w") as f:
        json.dump(summary, f, indent=2, default=str)


if __name__ == "__main__":
    main()
