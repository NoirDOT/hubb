"""
Run full backtest battery for all Tier-2 strategies.

Output: /home/z/my-project/work/results/tier2/{strategy_id}.json
        + /home/z/my-project/work/results/_tier2_summary.json
"""
import sys, os, json, time, warnings, traceback
warnings.filterwarnings("ignore")
sys.path.insert(0, "/home/z/my-project/scripts")

from engine import (
    load_ohlcv, run_backtest, get_cost_model, walk_forward, monte_carlo,
    kill_switch_thresholds, risk_of_ruin, stress_event_replay,
    parameter_sensitivity, split_data, SizingMode, compute_metrics
)
from catalog import SIZING_SCENARIOS, COST_SCENARIOS, CFD_RISK_METHODS, is_cfd as is_cfd_tier1
from tier2_catalog import build_all_tier2_strategies, PropFirmOverlay

OUT_DIR = "/home/z/my-project/work/results/tier2"
os.makedirs(OUT_DIR, exist_ok=True)

DATA_START = "2015-01-01"

def log(msg):
    print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)

_DF_CACHE = {}
def get_df(symbol, timeframe):
    key = (symbol, timeframe)
    if key not in _DF_CACHE:
        try:
            df = load_ohlcv(symbol, timeframe)
            df = df.loc[df.index >= DATA_START]
            _DF_CACHE[key] = df
        except Exception as e:
            log(f"  ERROR loading {symbol} {timeframe}: {e}")
            return None
    return _DF_CACHE[key]


def is_cfd(symbol):
    return symbol.upper() in ("BTCUSD", "ETHUSD", "XAUUSD", "US30", "US500", "USTEC", "USDJPY")


def run_tier2_strategy(strat_def):
    """Run full battery for one Tier-2 strategy."""
    sid = strat_def["id"]
    symbol = strat_def["symbol"]
    timeframe = strat_def["timeframe"]
    strat_instance = strat_def["strat_instance"]

    # Combo strategies are handled separately (slow — skip for now, run after)
    if strat_instance is None:
        log(f"  SKIP combo strategy (will run separately)")
        return None
        # return run_combo_strategy(strat_def)

    df = get_df(symbol, timeframe)
    if df is None or len(df) < 100:
        log(f"  SKIP — only {0 if df is None else len(df)} bars")
        return None

    result = {
        "id": sid,
        "strategy_name": strat_instance.name,
        "symbol": symbol,
        "timeframe": timeframe,
        "tier": strat_def["tier"],
        "gates": strat_def.get("gates", "?"),
        "params": strat_def["params"],
        "filter_str": strat_def.get("filter_str", ""),
        "source": strat_def.get("source", ""),
        "hypothesis": strat_instance.hypothesis if hasattr(strat_instance, "hypothesis") else "",
        "data_start": str(df.index[0]),
        "data_end": str(df.index[-1]),
        "n_bars": len(df),
        "param_count": len(strat_def["params"]) + (1 if strat_def.get("filter_str") else 0),
        "prop_firm_overlay": strat_def.get("prop_firm_overlay") is not None,
        "baseline": {},
        "walk_forward": {},
        "monte_carlo": {},
        "sensitivity": {},
        "stress_events": [],
        "risk_of_ruin": {},
        "kill_switch": {},
        "cfd_risk_sweep": {},
        "equity_curves": {},
        "trade_lists": {},
        "prop_firm_result": {},
    }

    # Prop firm overlay settings (use shield risk override if present)
    risk_override = strat_def.get("risk_pct_override", 0.5)
    prop_overlay = strat_def.get("prop_firm_overlay")

    # 1. Baseline: 3 sizing × 3 cost = 9 runs
    # For prop firm strategies, use prop firm risk override
    log(f"  1/7 Baseline (3 sizing × 3 cost = 9 runs)")
    for sizing in SIZING_SCENARIOS:
        result["baseline"][sizing["name"]] = {}
        for cost_scenario in COST_SCENARIOS:
            try:
                cost = get_cost_model(symbol, cost_scenario)
                # For prop firm strategies with override, use the override risk_pct
                if prop_overlay is not None:
                    risk_pct = risk_override
                    initial_capital = 100_000  # prop firm standard $100k account
                else:
                    risk_pct = sizing["risk_pct"]
                    initial_capital = sizing["initial_capital"]
                r = run_backtest(df, strat_instance, cost,
                                 initial_capital=initial_capital,
                                 risk_pct=risk_pct,
                                 sizing_mode=SizingMode.FIXED_PCT)
                # Apply prop firm overlay if present
                if prop_overlay is not None:
                    new_eq, prop_result = prop_overlay.apply(r.equity_curve, initial_capital)
                    result["prop_firm_result"][f"{sizing['name']}/{cost_scenario}"] = prop_result
                    # Recompute metrics on overlay-adjusted equity
                    r_metrics = compute_metrics(new_eq, r.trades, initial_capital)
                    r_metrics["prop_firm"] = prop_result
                    result["baseline"][sizing["name"]][cost_scenario] = r_metrics
                else:
                    result["baseline"][sizing["name"]][cost_scenario] = r.metrics
                # Save mid/realistic equity curve + trades
                if (sizing["name"] == "mid_retail" and cost_scenario == "realistic") or prop_overlay is not None:
                    if prop_overlay is not None:
                        # Use mid/realistic or first scenario for prop firm
                        if not result["equity_curves"]:
                            eq_series = r.equity_curve
                            eq_series.to_csv(f"{OUT_DIR}/_equity_{sid}.csv")
                            daily_eq = eq_series.resample("1D").last().dropna()
                            daily_pnl = daily_eq.diff().fillna(0)
                            daily_pnl.to_csv(f"{OUT_DIR}/_pnl_{sid}.csv")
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
                    else:
                        eq_series = r.equity_curve
                        eq_series.to_csv(f"{OUT_DIR}/_equity_{sid}.csv")
                        daily_eq = eq_series.resample("1D").last().dropna()
                        daily_pnl = daily_eq.diff().fillna(0)
                        daily_pnl.to_csv(f"{OUT_DIR}/_pnl_{sid}.csv")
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
            except Exception as e:
                log(f"    ERROR ({sizing['name']}/{cost_scenario}): {e}")
                result["baseline"][sizing["name"]][cost_scenario] = {"error": str(e)}

    # 2. Walk-forward (mid sizing, realistic cost)
    log(f"  2/7 Walk-forward (3y/1y sliding)")
    sizing = SIZING_SCENARIOS[1]
    try:
        cost = get_cost_model(symbol, "realistic")
        if prop_overlay is not None:
            risk_pct = risk_override
            initial_capital = 100_000
        else:
            risk_pct = sizing["risk_pct"]
            initial_capital = sizing["initial_capital"]
        wf = walk_forward(df, strat_instance, cost,
                          initial_capital=initial_capital,
                          risk_pct=risk_pct,
                          train_years=3.0, test_years=1.0)
        result["walk_forward"] = {
            "windows": wf["windows"],
            "stitched_metrics": wf["stitched_metrics"],
        }
    except Exception as e:
        log(f"    ERROR: {e}")
        result["walk_forward"] = {"error": str(e)}

    # 3. Monte Carlo (1000 paths)
    log(f"  3/7 Monte Carlo (1000 paths)")
    try:
        cost = get_cost_model(symbol, "realistic")
        if prop_overlay is not None:
            risk_pct = risk_override
            initial_capital = 100_000
        else:
            risk_pct = sizing["risk_pct"]
            initial_capital = sizing["initial_capital"]
        r = run_backtest(df, strat_instance, cost,
                         initial_capital=initial_capital,
                         risk_pct=risk_pct,
                         sizing_mode=SizingMode.FIXED_PCT)
        mc = monte_carlo(r.trades, initial_capital, risk_pct, n_sims=1000)
        mc_summary = {k: v for k, v in mc.items() if k not in ("max_dds", "final_eqs")}
        result["monte_carlo"] = mc_summary
        result["kill_switch"] = kill_switch_thresholds(mc, r.trades)
    except Exception as e:
        log(f"    ERROR: {e}")
        result["monte_carlo"] = {"error": str(e)}

    # 4. Parameter sensitivity (skip for filtered/propfirm strategies — too complex)
    log(f"  4/7 Parameter sensitivity (skip for Tier-2 — filter+propfirm makes it expensive)")
    result["sensitivity"] = {"skipped": "Tier-2 strategies have filters + prop firm overlay; sensitivity not run"}

    # 5. Stress event replay
    log(f"  5/7 Stress event replay (5 events)")
    try:
        cost = get_cost_model(symbol, "realistic")
        if prop_overlay is not None:
            risk_pct = risk_override
            initial_capital = 100_000
        else:
            risk_pct = sizing["risk_pct"]
            initial_capital = sizing["initial_capital"]
        result["stress_events"] = stress_event_replay(
            df, strat_instance, cost, initial_capital, risk_pct
        )
    except Exception as e:
        log(f"    ERROR: {e}")
        result["stress_events"] = [{"error": str(e)}]

    # 6. Risk of ruin at each sizing scenario
    log(f"  6/7 Risk of ruin (3 sizing scenarios)")
    for sizing in SIZING_SCENARIOS:
        baseline_metrics = result["baseline"].get(sizing["name"], {}).get("realistic", {})
        expectancy_r = baseline_metrics.get("expectancy_r", 0)
        edge_pct = expectancy_r * sizing["risk_pct"]
        result["risk_of_ruin"][sizing["name"]] = {
            "edge_pct": edge_pct,
            "risk_pct": sizing["risk_pct"],
            "p_ruin_30pct_drawdown": risk_of_ruin(edge_pct, sizing["risk_pct"], 30.0),
            "p_ruin_40pct_drawdown": risk_of_ruin(edge_pct, sizing["risk_pct"], 40.0),
            "p_ruin_50pct_drawdown": risk_of_ruin(edge_pct, sizing["risk_pct"], 50.0),
        }

    # 7. CFD risk-method sweep (only for CFD strategies, only for non-propfirm)
    if is_cfd(symbol) and prop_overlay is None:
        log(f"  7/7 CFD risk-method sweep (10 variations)")
        for method in CFD_RISK_METHODS:
            if not isinstance(method, dict) or "name" not in method:
                continue
            try:
                cost = get_cost_model(symbol, "realistic")
                sizing_mode = SizingMode[method["sizing_mode"]]
                tp_rr = method.get("tp_rr")
                risk_pct = method.get("risk_pct", sizing["risk_pct"])
                r = run_backtest(df, strat_instance, cost,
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
                result["cfd_risk_sweep"][method["name"]] = {"error": str(e)}
    else:
        log(f"  7/7 (skip CFD sweep — non-CFD or prop firm strategy)")

    return result


def run_combo_strategy(strat_def):
    """Run a Combo (Shield + Sword) prop firm strategy.
    Shield runs on multiple symbols (H4), Sword runs on US30 (H1) with activation gate.
    Combined equity curve is sum of both."""
    sid = strat_def["id"]
    combo = strat_def["combo_config"]
    log(f"  Combo: Shield on {combo['shield_symbols']} + Sword on {combo['sword_symbol']}")

    result = {
        "id": sid,
        "strategy_name": "PropFirm_Combo",
        "symbol": strat_def["symbol"],
        "timeframe": "combo",
        "tier": strat_def["tier"],
        "gates": "?",
        "params": strat_def["params"],
        "hypothesis": "Combo: Shield (BB+RSI on H4 FX) + Sword (Kaufman AMA on H1 US30) with activation gate.",
        "data_start": "2015-01-01",
        "data_end": "?",
        "n_bars": 0,
        "param_count": 10,
        "prop_firm_overlay": True,
        "baseline": {},
        "walk_forward": {},
        "monte_carlo": {},
        "sensitivity": {},
        "stress_events": [],
        "risk_of_ruin": {},
        "kill_switch": {},
        "cfd_risk_sweep": {},
        "equity_curves": {},
        "trade_lists": {},
        "prop_firm_result": {},
    }

    prop_overlay = strat_def["prop_firm_overlay"]
    initial_capital = 100_000  # prop firm standard

    # Build Shield equity curve (sum across shield symbols)
    from engine import BB_RSI_Combo, Kaufman_AMA
    shield_eqs = []
    sword_eq = None
    for sym in combo["shield_symbols"]:
        df = get_df(sym, "4h")
        if df is None or len(df) < 100:
            continue
        cost = get_cost_model(sym, "realistic")
        strat = BB_RSI_Combo(**combo["shield_params"])
        r = run_backtest(df, strat, cost,
                         initial_capital=initial_capital / len(combo["shield_symbols"]),
                         risk_pct=combo["shield_risk"],
                         sizing_mode=SizingMode.FIXED_PCT)
        shield_eqs.append(r.equity_curve)

    # Sword
    sword_sym = combo["sword_symbol"]
    df = get_df(sword_sym, "1h")
    if df is not None and len(df) >= 100:
        cost = get_cost_model(sword_sym, "realistic")
        strat = Kaufman_AMA(**combo["sword_params"])
        r = run_backtest(df, strat, cost,
                         initial_capital=initial_capital,
                         risk_pct=combo["sword_risk"],
                         sizing_mode=SizingMode.FIXED_PCT)
        sword_eq = r.equity_curve

    if not shield_eqs:
        result["baseline"]["mid_retail"] = {"realistic": {"error": "no shield data"}}
        return result

    # Combine equity curves: resample to daily, sum
    import pandas as pd
    shield_combined = pd.concat(shield_eqs, axis=1).sum(axis=1)
    if sword_eq is not None:
        # Apply activation gate: Sword equity only accrues after shield reaches 3% buffer
        shield_peak_initial = initial_capital
        # For combo: Sword starts trading only after combined equity exceeds 3% buffer
        # Simplified: combine shield + sword, scale sword by 0 until buffer reached
        # Find buffer reach point
        buffer_target = initial_capital * (1 + prop_overlay.sword_activate_after_pct / 100)
        # Shield equity curve combined
        shield_daily = shield_combined.resample("1D").last().fillna(method="ffill").fillna(initial_capital)
        sword_daily = sword_eq.resample("1D").last().fillna(method="ffill").fillna(initial_capital)
        # Find first day shield_daily >= buffer_target
        buffer_idx = (shield_daily >= buffer_target).idxmax() if (shield_daily >= buffer_target).any() else None
        # Combined equity: shield + (sword only after buffer_idx, scaled to start from shield peak at that point)
        if buffer_idx is not None:
            sword_active = sword_daily.loc[sword_daily.index >= buffer_idx]
            if len(sword_active) > 0:
                # Sword contributes only its returns after activation
                sword_returns = sword_active.pct_change().fillna(0)
                # Apply sword returns to a separate sword-only equity starting at initial_capital
                sword_only_eq = initial_capital * (1 + sword_returns).cumprod()
                # But sword should only contribute its profit (above initial), not double the capital
                # Simplified: sword adds (sword_only_eq - initial_capital) to combined
                shield_at_buffer = shield_daily.loc[buffer_idx]
                sword_contribution = sword_only_eq - initial_capital
                # Combined = shield + sword_contribution
                combined = shield_daily.copy()
                for ts, val in sword_contribution.items():
                    if ts in combined.index:
                        combined.loc[ts] += val
                    else:
                        combined.loc[ts] = val
                combined = combined.sort_index().fillna(method="ffill")
            else:
                combined = shield_daily
        else:
            combined = shield_daily
    else:
        combined = shield_combined.resample("1D").last().fillna(method="ffill").fillna(initial_capital)

    # Apply prop firm overlay to combined
    new_eq, prop_result = prop_overlay.apply(combined, initial_capital)
    result["prop_firm_result"]["mid_retail/realistic"] = prop_result

    # Compute metrics
    metrics = compute_metrics(new_eq, [], initial_capital)
    metrics["prop_firm"] = prop_result
    result["baseline"]["mid_retail"] = {"realistic": metrics}
    # Save equity curve
    new_eq.to_csv(f"{OUT_DIR}/_equity_{sid}.csv")
    daily_pnl = new_eq.diff().fillna(0)
    daily_pnl.to_csv(f"{OUT_DIR}/_pnl_{sid}.csv")
    result["equity_curves"]["baseline"] = [(str(ts), float(v)) for ts, v in new_eq.items()]

    return result


def _write_summary(all_results):
    summary = []
    for r in all_results:
        mid_baseline = r.get("baseline", {}).get("mid_retail", {}).get("realistic", {})
        prop_result = r.get("prop_firm_result", {}).get("mid_retail/realistic", {})
        summary.append({
            "id": r["id"],
            "strategy": r["strategy_name"],
            "symbol": r["symbol"],
            "timeframe": r["timeframe"],
            "tier": r["tier"],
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
            "prop_firm_pass": prop_result.get("prop_pass", False) if isinstance(prop_result, dict) else False,
            "prop_firm_max_dd": prop_result.get("max_dd_seen", 0) if isinstance(prop_result, dict) else 0,
            "prop_firm_target_hit": prop_result.get("profit_target_hit", False) if isinstance(prop_result, dict) else False,
            "prop_firm_days_to_target": prop_result.get("days_to_target", 0) if isinstance(prop_result, dict) else 0,
        })
    with open(f"{OUT_DIR}/_tier2_summary.json", "w") as f:
        json.dump(summary, f, indent=2, default=str)


def main():
    log(f"Loading Tier-2 strategies...")
    strats = build_all_tier2_strategies()
    log(f"Total: {len(strats)} strategies")

    # Resume support
    all_results = []
    completed_ids = set()
    summary_path = f"{OUT_DIR}/_tier2_summary.json"
    if os.path.exists(summary_path):
        try:
            with open(summary_path) as f:
                existing = json.load(f)
            for s in existing:
                sid = s["id"]
                path = f"{OUT_DIR}/{sid}.json"
                if os.path.exists(path):
                    with open(path) as f2:
                        all_results.append(json.load(f2))
                    completed_ids.add(sid)
            log(f"Resumed {len(completed_ids)} strategies from prior run")
        except Exception as e:
            log(f"Could not load resume state: {e}")

    log(f"")
    for i, strat_def in enumerate(strats, 1):
        sid = strat_def["id"]
        if sid in completed_ids:
            continue
        log(f"[{i}/{len(strats)}] {sid}")
        t0 = time.time()
        try:
            result = run_tier2_strategy(strat_def)
            if result is not None:
                with open(f"{OUT_DIR}/{sid}.json", "w") as f:
                    json.dump(result, f, indent=2, default=str)
                all_results.append(result)
                _write_summary(all_results)
                log(f"  Done in {time.time()-t0:.1f}s")
        except Exception as e:
            log(f"  FATAL ERROR: {e}")
            traceback.print_exc()
        log("")

    _write_summary(all_results)
    log(f"\nSummary written to {OUT_DIR}/_tier2_summary.json")
    log(f"Total strategies: {len(all_results)}")


if __name__ == "__main__":
    main()
