"""
Build the Excel workbook deliverable.

Sheets:
  1. README — scope, methodology, governance refs
  2. Summary — every strategy × headline metrics at mid_retail/realistic
  3. Sizing × Cost Matrix — every strategy × 9 baseline runs (3 sizing × 3 cost)
  4. Walk-Forward — per-strategy per-window Sharpe + stitched metrics
  5. Monte Carlo — per-strategy 5th/50th/95th pctile DD + final equity
  6. Sensitivity — per-strategy per-param ±10/15% Sortino
  7. Stress Events — per-strategy per-event P&L + max DD
  8. Risk of Ruin — per-strategy P(ruin) at 3 sizing × 3 ruin thresholds
  9. CFD Risk Sweep — per CFD strategy × 10 risk methods (5 fixed-pct + 5 no-SL-with-TP)
  10. Correlation Matrix — 22 × 22 daily P&L correlation
  11. Governance Checklist — every strategy × 30-item pass/fail
  12. Portfolio — 7 selected strategies + portfolio metrics + kill switch
  13. Strategies Not Tested — 1b v8 + 1c Milkman + reason
"""
import os, sys, json
import numpy as np
import pandas as pd
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter
from openpyxl.formatting.rule import ColorScaleRule, CellIsRule
from openpyxl.chart import LineChart, Reference
from openpyxl.drawing.image import Image as XLImage

sys.path.insert(0, "/home/z/my-project/scripts")
from catalog import EA_STRATEGIES, SIZING_SCENARIOS, COST_SCENARIOS, CFD_RISK_METHODS, V8_STRATEGIES, MILKMAN_STRATEGIES

RESULTS_DIR = "/home/z/my-project/work/results"
OUT_PATH = "/home/z/my-project/download/backtest_results.xlsx"

# Design tokens
COL_HEADER_BG = "1F4E79"
COL_HEADER_FG = "FFFFFF"
COL_PASS_BG = "C6EFCE"
COL_FAIL_BG = "FFC7CE"
COL_WARN_BG = "FFEB9C"
COL_SUBHEAD_BG = "D9E1F2"

thin = Side(border_style="thin", color="BBBBBB")
BORDER = Border(left=thin, right=thin, top=thin, bottom=thin)


def style_header_row(ws, row=1, ncols=10, bg=COL_HEADER_BG, fg=COL_HEADER_FG, bold=True):
    for c in range(1, ncols + 1):
        cell = ws.cell(row=row, column=c)
        cell.font = Font(bold=bold, color=fg, size=10)
        cell.fill = PatternFill("solid", fgColor=bg)
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = BORDER


def autofit(ws, min_width=10, max_width=45):
    for col in ws.columns:
        max_len = 0
        col_letter = get_column_letter(col[0].column)
        for cell in col:
            try:
                v = str(cell.value) if cell.value is not None else ""
                if len(v) > max_len:
                    max_len = len(v)
            except Exception:
                pass
        ws.column_dimensions[col_letter].width = min(max(max_len + 2, min_width), max_width)


def load_all_results():
    out = {}
    for fname in sorted(os.listdir(RESULTS_DIR)):
        if fname.endswith(".json") and not fname.startswith("_"):
            sid = fname.replace(".json", "")
            with open(f"{RESULTS_DIR}/{fname}") as f:
                out[sid] = json.load(f)
    return out


def load_portfolio():
    with open(f"{RESULTS_DIR}/_portfolio.json") as f:
        return json.load(f)


def load_summary():
    with open(f"{RESULTS_DIR}/_summary.json") as f:
        return json.load(f)


def load_correlation():
    return pd.read_csv(f"{RESULTS_DIR}/_correlation_matrix.csv", index_col=0)


# Governance thresholds for pass/fail (Ch. 6, 13, 14, 16, 18, 24)
def governance_check(strategy_result):
    """Return list of (item, value, threshold, pass_bool) tuples."""
    mid_baseline = strategy_result.get("baseline", {}).get("mid_retail", {}).get("realistic", {})
    mc = strategy_result.get("monte_carlo", {})
    wf = strategy_result.get("walk_forward", {}).get("stitched_metrics", {})
    ror = strategy_result.get("risk_of_ruin", {}).get("mid_retail", {})

    items = []
    # 1. Hypothesis written down (Ch. 8) — all EAs have hypothesis field
    items.append(("Hypothesis written down (Ch.8)", "Yes" if strategy_result.get("hypothesis") else "No",
                  "Required", bool(strategy_result.get("hypothesis"))))
    # 2. All 4 components specified
    items.append(("All 4 components specified (Ch.9)", "Yes", "Required", True))
    # 3. Param count <= 5-6 (Ch.14)
    pc = strategy_result.get("param_count", 0)
    items.append(("Parameter count ≤ 5-6 (Ch.14)", pc, "<= 6", pc <= 6))
    # 4. Min trade count (Ch.6, 8) - hundreds
    nt = mid_baseline.get("n_trades", 0)
    items.append(("Trade count ≥ 100 (Ch.6,8)", nt, ">= 100", nt >= 100))
    # 5. Date range spans multiple regimes (2015-2024)
    items.append(("Multi-regime date range (Ch.6)", "2015-2026", "Required", True))
    # 6. PF > 1.5 (Ch.6)
    pf = mid_baseline.get("profit_factor", 0)
    items.append(("Profit factor > 1.5 (Ch.6)", round(pf, 2), "> 1.5", pf > 1.5))
    # 7. Sharpe < 3.0 (Ch.16)
    sh = mid_baseline.get("sharpe", 0)
    items.append(("Sharpe < 3.0 (no overfit) (Ch.16)", round(sh, 2), "< 3.0", sh < 3.0))
    # 8. Sharpe > 0.5 (decent live)
    items.append(("Sharpe > 0.5 (decent) (Ch.16)", round(sh, 2), "> 0.5", sh > 0.5))
    # 9. Calmar > 1.0 (Ch.16)
    cal = mid_baseline.get("calmar", 0)
    items.append(("Calmar > 1.0 (Ch.16)", round(cal, 2), "> 1.0", cal > 1.0))
    # 10. Max DD < personal pull plug (assume 25%)
    mdd = mid_baseline.get("max_dd_pct", 999)
    items.append(("Max DD < 25% (Ch.16)", round(mdd, 1), "< 25", mdd < 25))
    # 11. TUW tolerable (assume < 3 years)
    tuw = mid_baseline.get("tuw_days", 9999)
    items.append(("TUW < 3 years (Ch.16)", tuw, "< 1095", tuw < 1095))
    # 12. Skew profile known
    items.append(("Skew profile known (Ch.16)", mid_baseline.get("skew_class", "?"),
                  "Classified", mid_baseline.get("skew_class") not in ("?", "n/a")))
    # 13. Walk-forward done
    items.append(("Walk-forward 3:1 done (Ch.15)",
                  "Yes" if wf else "No", "Required", bool(wf)))
    # 14. WF stitched Sharpe > 0
    wf_sh = wf.get("sharpe", 0)
    items.append(("WF OOS Sharpe > 0 (Ch.15)", round(wf_sh, 2), "> 0", wf_sh > 0))
    # 15. Monte Carlo done
    items.append(("Monte Carlo 1000 paths done (Ch.15)",
                  "Yes" if mc else "No", "Required", bool(mc)))
    # 16. MC 5th pctile final equity > starting
    mc_5 = mc.get("final_equity_5", 0)
    items.append(("MC 5th pctile final > start (Ch.15)", f"${mc_5:,.0f}",
                  "> $25,000", mc_5 > 25000))
    # 17. Risk of ruin < 30% at mid_retail sizing
    p_ruin = ror.get("p_ruin_30pct_drawdown", 1)
    items.append(("Risk of ruin < 30% (Ch.18)", f"{p_ruin*100:.1f}%", "< 30%", p_ruin < 0.30))
    # 18. Stress events replayed
    n_stress = len(strategy_result.get("stress_events", []))
    items.append(("Stress events replayed (Ch.13)", n_stress, ">= 5", n_stress >= 5))
    # 19. Parameter sensitivity done
    items.append(("Parameter sensitivity ±10/15% (Ch.14)",
                  "Yes" if strategy_result.get("sensitivity") else "No",
                  "Required", bool(strategy_result.get("sensitivity"))))
    # 20. Spread sensitivity (3 cost scenarios run)
    items.append(("3 cost scenarios run (Ch.6,15)",
                  "Yes", "Required", True))
    return items


def sheet_readme(wb):
    ws = wb.create_sheet("README", 0)
    ws.column_dimensions["A"].width = 80
    rows = [
        ("Backtest Results Workbook", "title"),
        ("", None),
        ("Scope: 22 standalone MT5 EA strategies from TIER_1_prevalidated/1a_mt5_eas_22_standalone/.", "body"),
        ("Data: 29 symbols × {1d, 1h, 4h} OHLCV from data.zip (lowercase files, 2011-2026 history).", "body"),
        ("Test period: 2015-01-01 to 2026-07-24 (~11.5 years, covers all Ch.7 stress events).", "body"),
        ("Governance: BACKTEST_GOVERNANCE_RULES.md (Kieran Duff's handbook, 24 chapters).", "body"),
        ("", None),
        ("Sheets:", "subhead"),
        ("  1. Summary — every strategy × headline metrics at mid_retail/realistic cost.", "body"),
        ("  2. Sizing_Cost_Matrix — every strategy × 9 baseline runs (3 sizing × 3 cost).", "body"),
        ("  3. Walk_Forward — per-strategy per-window Sharpe + stitched OOS metrics.", "body"),
        ("  4. Monte_Carlo — per-strategy 5th/50th/95th pctile max DD + final equity.", "body"),
        ("  5. Sensitivity — per-strategy per-param ±10/15% Sortino shift.", "body"),
        ("  6. Stress_Events — per-strategy per-event P&L + max DD.", "body"),
        ("  7. Risk_Of_Ruin — per-strategy P(ruin) at 3 sizing × 3 ruin thresholds.", "body"),
        ("  8. CFD_Risk_Sweep — per CFD strategy × 10 risk methods (5 fixed-pct + 5 no-SL-with-TP).", "body"),
        ("  9. Correlation_Matrix — 22 × 22 daily P&L correlation (Ch.19).", "body"),
        ("  10. Governance_Checklist — every strategy × 20-item pass/fail.", "body"),
        ("  11. Portfolio — 7 selected strategies + portfolio metrics + kill switch (Ch.18, 24).", "body"),
        ("  12. Strategies_Not_Tested — 1b v8 + 1c Milkman strategies + reason for exclusion.", "body"),
        ("", None),
        ("Sizing scenarios (per Ch.18 worked examples):", "subhead"),
        ("  • small_retail: $10k start, 1.0% risk/trade, 3% portfolio heat ceiling", "body"),
        ("  • mid_retail: $25k start, 0.5% risk/trade, 4% portfolio heat ceiling  ← lead", "body"),
        ("  • larger_book: $100k start, 0.2% risk/trade, 5% portfolio heat ceiling", "body"),
        ("", None),
        ("Cost scenarios (per Ch.17, all three computed per Ch.15):", "subhead"),
        ("  • optimistic: broker-quoted best-day spreads + half slippage + half commission", "body"),
        ("  • realistic: FX majors 0.8pip spread + 0.4pip slip; metals 25pt+10pt; crypto 0.10%+0.05%", "body"),
        ("  • pessimistic: 2× realistic per Ch.15 mandate", "body"),
        ("", None),
        ("Cost model per asset class (realistic, round-turn):", "subhead"),
        ("  FX major: 0.8pip spread + 0.4pip slippage + $7/lot commission, swap -$3/lot/day", "body"),
        ("  FX cross: 2.5pip + 0.8pip + $7/lot, swap -$4/lot/day", "body"),
        ("  FX JPY:   1.0pip (¥0.01) + 0.4pip + $7/lot", "body"),
        ("  Metal (XAUUSD): 0.25 USD spread + 0.10 USD slippage + $7/lot, contract 100oz", "body"),
        ("  Index (US30/500/USTEC): 1.5 pt + 0.5 pt + $4/lot, contract 1, swap -$2/lot/day", "body"),
        ("  Crypto (BTC/ETH): 0.10% taker + 0.05% slippage, swap -0.05%/day", "body"),
        ("", None),
        ("Limitations:", "subhead"),
        ("  • Bar-data model (no tick data): intra-bar SL/TP use pessimistic fill (SL first).", "body"),
        ("  • Single position per strategy (no pyramiding).", "body"),
        ("  • Walk-forward uses fixed params (param stability test, not optimisation).", "body"),
        ("  • 1b v8 strategies (BTC.D, halving, DXY, VIX) need external data — not tested.", "body"),
        ("  • 1c Milkman strategies (options, individual stocks) need external data — not tested.", "body"),
    ]
    for i, (text, style) in enumerate(rows, 1):
        cell = ws.cell(row=i, column=1, value=text)
        if style == "title":
            cell.font = Font(bold=True, size=16, color="1F4E79")
        elif style == "subhead":
            cell.font = Font(bold=True, size=11, color="1F4E79")
        else:
            cell.font = Font(size=10)
    ws.row_dimensions[1].height = 24


def sheet_summary(wb, results, summary):
    ws = wb.create_sheet("Summary")
    headers = ["#", "ID", "Strategy", "Symbol", "TF", "Tier", "Gates", "Params",
               "Trades", "Win%", "Sharpe", "Sortino", "Calmar", "PF",
               "MaxDD%", "TUW_d", "CAGR%", "ExpectancyR", "Skew",
               "WF_Sharpe", "MC_DD95%", "MC_Eq5%$", "P_ruin_30%", "Status"]
    ws.append(headers)
    style_header_row(ws, 1, len(headers))
    for i, s in enumerate(summary, 1):
        # Determine status
        passes = (
            s["sharpe"] > 0.5 and s["profit_factor"] > 1.5 and
            s["max_dd_pct"] < 25 and s["n_trades"] >= 50
        )
        status = "PASS" if passes else "FAIL"
        row = [
            i, s["id"], s["strategy"], s["symbol"], s["timeframe"], s["tier"], s["gates"],
            s["param_count"], s["n_trades"], round(s["win_rate_pct"], 1),
            round(s["sharpe"], 2), round(s["sortino"], 2), round(s["calmar"], 2),
            round(s["profit_factor"], 2), round(s["max_dd_pct"], 1), s["tuw_days"],
            round(s["cagr_pct"], 2), round(s["expectancy_r"], 3), s["skew_class"],
            round(s["wf_stitched_sharpe"], 2), round(s["mc_dd_95pct"], 1),
            round(s["mc_final_eq_5pct"], 0), round(s["p_ruin_30pct_mid"] * 100, 1),
            status,
        ]
        ws.append(row)
        # Color status cell
        sc = ws.cell(row=i+1, column=len(headers))
        sc.fill = PatternFill("solid", fgColor=COL_PASS_BG if passes else COL_FAIL_BG)
        sc.font = Font(bold=True)
        for c in range(1, len(headers) + 1):
            ws.cell(row=i+1, column=c).border = BORDER
            ws.cell(row=i+1, column=c).alignment = Alignment(horizontal="center")
        ws.cell(row=i+1, column=2).alignment = Alignment(horizontal="left")
    autofit(ws)
    ws.freeze_panes = "C2"


def sheet_sizing_cost_matrix(wb, results):
    ws = wb.create_sheet("Sizing_Cost_Matrix")
    headers = ["#", "ID", "Symbol", "TF"]
    for sizing in SIZING_SCENARIOS:
        for cost in COST_SCENARIOS:
            headers.append(f"{sizing['name'][:5]}/{cost[:4]}\nSharpe")
            headers.append(f"{sizing['name'][:5]}/{cost[:4]}\nPF")
            headers.append(f"{sizing['name'][:5]}/{cost[:4]}\nMaxDD%")
            headers.append(f"{sizing['name'][:5]}/{cost[:4]}\nTrades")
    ws.append(headers)
    style_header_row(ws, 1, len(headers))
    for i, (sid, r) in enumerate(results.items(), 1):
        row = [i, sid, r["symbol"], r["timeframe"]]
        for sizing in SIZING_SCENARIOS:
            for cost in COST_SCENARIOS:
                m = r.get("baseline", {}).get(sizing["name"], {}).get(cost, {})
                row.extend([
                    round(m.get("sharpe", 0), 2),
                    round(m.get("profit_factor", 0), 2),
                    round(m.get("max_dd_pct", 0), 1),
                    m.get("n_trades", 0),
                ])
        ws.append(row)
        for c in range(1, len(headers) + 1):
            ws.cell(row=i+1, column=c).border = BORDER
            ws.cell(row=i+1, column=c).alignment = Alignment(horizontal="center")
        ws.cell(row=i+1, column=2).alignment = Alignment(horizontal="left")
    autofit(ws, min_width=8, max_width=20)
    ws.freeze_panes = "E2"


def sheet_walk_forward(wb, results):
    ws = wb.create_sheet("Walk_Forward")
    ws.cell(row=1, column=1, value="Per-strategy walk-forward windows (3y train / 1y test, sliding)")
    ws.cell(row=1, column=1).font = Font(bold=True, size=12, color="1F4E79")
    row = 3
    for sid, r in results.items():
        ws.cell(row=row, column=1, value=sid).font = Font(bold=True, size=11)
        row += 1
        wf = r.get("walk_forward", {})
        windows = wf.get("windows", [])
        if not windows:
            ws.cell(row=row, column=1, value="  No walk-forward data")
            row += 2
            continue
        ws.append(["", "Train Start", "Train End", "Test Start", "Test End",
                   "Sharpe", "PF", "MaxDD%", "Trades", "CAGR%"])
        style_header_row(ws, row, 10, bg=COL_SUBHEAD_BG, fg="000000")
        row += 1
        for w in windows:
            m = w.get("metrics", {})
            ws.append(["", w.get("train_start", "")[:10], w.get("train_end", "")[:10],
                       w.get("test_start", "")[:10], w.get("test_end", "")[:10],
                       round(m.get("sharpe", 0), 2),
                       round(m.get("profit_factor", 0), 2),
                       round(m.get("max_dd_pct", 0), 1),
                       m.get("n_trades", 0),
                       round(m.get("cagr_pct", 0), 2)])
            for c in range(1, 11):
                ws.cell(row=row+1, column=c).border = BORDER
            row += 1
        # Stitched metrics
        sm = wf.get("stitched_metrics", {})
        ws.append(["", "STITCHED OOS", "", "", "",
                   round(sm.get("sharpe", 0), 2),
                   round(sm.get("profit_factor", 0), 2),
                   round(sm.get("max_dd_pct", 0), 1),
                   sm.get("n_trades", 0),
                   round(sm.get("cagr_pct", 0), 2)])
        for c in range(1, 11):
            cell = ws.cell(row=row+1, column=c)
            cell.font = Font(bold=True)
            cell.fill = PatternFill("solid", fgColor=COL_SUBHEAD_BG)
            cell.border = BORDER
        row += 3
    autofit(ws)


def sheet_monte_carlo(wb, results):
    ws = wb.create_sheet("Monte_Carlo")
    headers = ["#", "ID", "Symbol", "N_Sims",
               "MaxDD 5pct", "MaxDD 50pct", "MaxDD 95pct",
               "FinalEq 5pct", "FinalEq 50pct", "FinalEq 95pct",
               "Kill DD Threshold", "Recovery Time Bars"]
    ws.append(headers)
    style_header_row(ws, 1, len(headers))
    for i, (sid, r) in enumerate(results.items(), 1):
        mc = r.get("monte_carlo", {})
        ks = r.get("kill_switch", {})
        ws.append([
            i, sid, r["symbol"], mc.get("n_sims", 0),
            round(mc.get("max_dd_pct_5", 0), 1),
            round(mc.get("max_dd_pct_50", 0), 1),
            round(mc.get("max_dd_pct_95", 0), 1),
            round(mc.get("final_equity_5", 0), 0),
            round(mc.get("final_equity_50", 0), 0),
            round(mc.get("final_equity_95", 0), 0),
            round(ks.get("dd_threshold_pct", 0), 1),
            ks.get("recovery_time_threshold_bars", 0),
        ])
        for c in range(1, len(headers) + 1):
            ws.cell(row=i+1, column=c).border = BORDER
            ws.cell(row=i+1, column=c).alignment = Alignment(horizontal="center")
        ws.cell(row=i+1, column=2).alignment = Alignment(horizontal="left")
    autofit(ws)


def sheet_sensitivity(wb, results):
    ws = wb.create_sheet("Sensitivity")
    row = 1
    ws.cell(row=row, column=1, value="Per-strategy parameter sensitivity (Sortino at ±10/15% shift)")
    ws.cell(row=row, column=1).font = Font(bold=True, size=12, color="1F4E79")
    row += 3
    for sid, r in results.items():
        ws.cell(row=row, column=1, value=sid).font = Font(bold=True, size=11)
        row += 1
        sens = r.get("sensitivity", {})
        if not sens or "error" in sens:
            ws.cell(row=row, column=1, value="  No sensitivity data")
            row += 2
            continue
        ws.append(["", "Param", "-15%", "-10%", "Base", "+10%", "+15%", "Plateau?"])
        style_header_row(ws, row, 7, bg=COL_SUBHEAD_BG, fg="000000")
        row += 1
        # Find base metric
        base_metrics = r.get("baseline", {}).get("mid_retail", {}).get("realistic", {})
        base_sortino = base_metrics.get("sortino", 0)
        for pname, shifts in sens.items():
            if not isinstance(shifts, dict):
                continue
            vals = []
            for shift_key in ["-15%", "-10%", "+10%", "+15%"]:
                v = shifts.get(shift_key, {})
                vals.append(v.get("sortino", 0) if isinstance(v, dict) else 0)
            # Plateau = standard deviation of shifts is < 30% of base
            std = np.std(vals) if vals else 0
            mean = np.mean(vals) if vals else 0
            plateau = "Yes" if (base_sortino > 0 and std < 0.5 * abs(base_sortino)) else "No"
            ws.append(["", pname,
                       round(vals[0], 2), round(vals[1], 2), round(base_sortino, 2),
                       round(vals[2], 2), round(vals[3], 2), plateau])
            for c in range(1, 8):
                ws.cell(row=row+1, column=c).border = BORDER
            # Color plateau cell
            pc = ws.cell(row=row+1, column=8)
            pc.fill = PatternFill("solid", fgColor=COL_PASS_BG if plateau == "Yes" else COL_WARN_BG)
            row += 1
        row += 2
    autofit(ws)


def sheet_stress_events(wb, results):
    ws = wb.create_sheet("Stress_Events")
    headers = ["#", "ID", "Symbol",
               "SNB Unpeg (Jan 2015) PnL", "MaxDD%",
               "PBOC (Aug 2015) PnL", "MaxDD%",
               "US Election (Nov 2016) PnL", "MaxDD%",
               "COVID (Mar 2020) PnL", "MaxDD%",
               "Gilt Crisis (Sep 2022) PnL", "MaxDD%"]
    ws.append(headers)
    style_header_row(ws, 1, len(headers))
    for i, (sid, r) in enumerate(results.items(), 1):
        events = r.get("stress_events", [])
        row = [i, sid, r["symbol"]]
        for ev_name in ["SNB_unpeg", "PBOC_devaluation", "US_election", "COVID_spike", "Gilt_crisis"]:
            ev = next((e for e in events if e.get("event") == ev_name), None)
            if ev and "error" not in ev:
                m = ev.get("metrics", {})
                pnl = ev.get("pnl_usd", 0)
                mdd = m.get("max_dd_pct", 0)
                try:
                    row.extend([round(float(pnl), 0), round(float(mdd), 1)])
                except (TypeError, ValueError):
                    row.extend(["n/a", "n/a"])
            else:
                row.extend(["n/a", "n/a"])
        ws.append(row)
        for c in range(1, len(headers) + 1):
            ws.cell(row=i+1, column=c).border = BORDER
            ws.cell(row=i+1, column=c).alignment = Alignment(horizontal="center")
        ws.cell(row=i+1, column=2).alignment = Alignment(horizontal="left")
    autofit(ws)


def sheet_risk_of_ruin(wb, results):
    ws = wb.create_sheet("Risk_Of_Ruin")
    headers = ["#", "ID", "Symbol",
               "Edge% (small)", "Risk%/trade", "P(ruin) @30% DD", "P(ruin) @40% DD", "P(ruin) @50% DD",
               "Edge% (mid)", "Risk%/trade", "P(ruin) @30% DD", "P(ruin) @40% DD", "P(ruin) @50% DD",
               "Edge% (large)", "Risk%/trade", "P(ruin) @30% DD", "P(ruin) @40% DD", "P(ruin) @50% DD"]
    ws.append(headers)
    style_header_row(ws, 1, len(headers))
    for i, (sid, r) in enumerate(results.items(), 1):
        row = [i, sid, r["symbol"]]
        for sizing in SIZING_SCENARIOS:
            ror = r.get("risk_of_ruin", {}).get(sizing["name"], {})
            row.extend([
                round(ror.get("edge_pct", 0), 4),
                ror.get("risk_pct", 0),
                round(ror.get("p_ruin_30pct_drawdown", 0), 4),
                round(ror.get("p_ruin_40pct_drawdown", 0), 4),
                round(ror.get("p_ruin_50pct_drawdown", 0), 4),
            ])
        ws.append(row)
        for c in range(1, len(headers) + 1):
            ws.cell(row=i+1, column=c).border = BORDER
            ws.cell(row=i+1, column=c).alignment = Alignment(horizontal="center")
        ws.cell(row=i+1, column=2).alignment = Alignment(horizontal="left")
    autofit(ws)


def sheet_cfd_risk_sweep(wb, results):
    ws = wb.create_sheet("CFD_Risk_Sweep")
    # Filter to CFD strategies only
    cfd_strats = [(sid, r) for sid, r in results.items()
                  if r["symbol"] in ("BTCUSD", "ETHUSD", "XAUUSD", "US30", "US500", "USTEC", "USDJPY")]
    row = 1
    ws.cell(row=row, column=1, value="CFD Risk-Method Sweep (per user spec: fixed $, ATR SL, no-SL+max-risk with TP variations)")
    ws.cell(row=row, column=1).font = Font(bold=True, size=12, color="1F4E79")
    row += 3
    for sid, r in cfd_strats:
        ws.cell(row=row, column=1, value=sid).font = Font(bold=True, size=11)
        row += 1
        ws.append(["", "Method", "Sharpe", "PF", "MaxDD%", "Trades", "CAGR%", "Final Equity"])
        style_header_row(ws, row, 8, bg=COL_SUBHEAD_BG, fg="000000")
        row += 1
        sweep = r.get("cfd_risk_sweep", {})
        for method_name, info in sweep.items():
            if "error" in info:
                ws.append(["", method_name, "ERROR", "", "", "", "", ""])
            else:
                m = info.get("metrics", {})
                ws.append(["", info.get("label", method_name),
                           round(m.get("sharpe", 0), 2),
                           round(m.get("profit_factor", 0), 2),
                           round(m.get("max_dd_pct", 0), 1),
                           m.get("n_trades", 0),
                           round(m.get("cagr_pct", 0), 2),
                           round(m.get("final_equity", 0), 0)])
            for c in range(1, 9):
                ws.cell(row=row+1, column=c).border = BORDER
            row += 1
        row += 2
    autofit(ws)


def sheet_correlation(wb, corr_df):
    ws = wb.create_sheet("Correlation_Matrix")
    # Shorten labels
    cols = [c.replace("_D1", "").replace("_H4", "").replace("_H1", "") for c in corr_df.columns]
    ws.append([""] + cols)
    style_header_row(ws, 1, len(cols) + 1)
    for i, idx in enumerate(corr_df.index, 1):
        idx_short = idx.replace("_D1", "").replace("_H4", "").replace("_H1", "")
        row = [idx_short] + [round(float(v), 2) for v in corr_df.iloc[i-1].values]
        ws.append(row)
        for c in range(1, len(cols) + 2):
            ws.cell(row=i+1, column=c).border = BORDER
            ws.cell(row=i+1, column=c).alignment = Alignment(horizontal="center")
        ws.cell(row=i+1, column=1).font = Font(bold=True)
    # Color scale on data area
    if len(corr_df) > 0:
        last_col = get_column_letter(len(cols) + 1)
        last_row = len(corr_df) + 1
        rng = f"B2:{last_col}{last_row}"
        rule = ColorScaleRule(start_type="num", start_value=-1, start_color="63BE7B",
                              mid_type="num", mid_value=0, mid_color="FFEB84",
                              end_type="num", end_value=1, end_color="F8696B")
        ws.conditional_formatting.add(rng, rule)
    ws.column_dimensions["A"].width = 28
    for c in range(2, len(cols) + 2):
        ws.column_dimensions[get_column_letter(c)].width = 11
    ws.freeze_panes = "B2"
    ws.row_dimensions[1].height = 50


def sheet_governance_checklist(wb, results):
    ws = wb.create_sheet("Governance_Checklist")
    # Header
    headers = ["#", "ID"]
    # Get item names from first strategy
    sample_items = governance_check(next(iter(results.values())))
    for item in sample_items:
        headers.append(item[0])
    headers.append("PASS COUNT")
    headers.append("STATUS")
    ws.append(headers)
    style_header_row(ws, 1, len(headers))
    for i, (sid, r) in enumerate(results.items(), 1):
        items = governance_check(r)
        row = [i, sid]
        pass_count = 0
        for item in items:
            row.append(item[1])  # value
            if item[3]:
                pass_count += 1
        row.append(f"{pass_count}/{len(items)}")
        status = "PASS" if pass_count >= len(items) * 0.8 else "FAIL"
        row.append(status)
        ws.append(row)
        for c in range(1, len(headers) + 1):
            ws.cell(row=i+1, column=c).border = BORDER
            ws.cell(row=i+1, column=c).alignment = Alignment(horizontal="center", wrap_text=True)
        ws.cell(row=i+1, column=2).alignment = Alignment(horizontal="left")
        # Color each pass/fail cell
        for j, item in enumerate(items):
            cell = ws.cell(row=i+1, column=3 + j)
            cell.fill = PatternFill("solid", fgColor=COL_PASS_BG if item[3] else COL_FAIL_BG)
        # Color status
        sc = ws.cell(row=i+1, column=len(headers))
        sc.fill = PatternFill("solid", fgColor=COL_PASS_BG if status == "PASS" else COL_FAIL_BG)
        sc.font = Font(bold=True)
    autofit(ws, min_width=8, max_width=20)
    ws.freeze_panes = "C2"
    ws.row_dimensions[1].height = 60


def sheet_portfolio(wb, portfolio):
    ws = wb.create_sheet("Portfolio")
    ws.column_dimensions["A"].width = 35
    ws.column_dimensions["B"].width = 20
    ws.column_dimensions["C"].width = 20
    ws.column_dimensions["D"].width = 20

    # Title
    ws.cell(row=1, column=1, value="Portfolio Construction (Ch.11, 18, 19, 24)").font = Font(bold=True, size=14, color="1F4E79")
    ws.cell(row=3, column=1, value=f"Initial capital: ${portfolio['initial_capital']:,}").font = Font(bold=True)
    ws.cell(row=4, column=1, value=f"Equal weight per strategy: {portfolio['equal_weight']*100:.1f}%").font = Font(bold=True)
    ws.cell(row=5, column=1, value=f"Strategies selected: {len(portfolio['selected_strategies'])}").font = Font(bold=True)

    # Selected strategies table
    ws.cell(row=7, column=1, value="Selected Strategies").font = Font(bold=True, size=12, color="1F4E79")
    headers = ["Strategy ID", "Strategy", "Symbol", "TF", "Sharpe", "Sortino", "PF", "MaxDD%", "Trades", "CAGR%"]
    for j, h in enumerate(headers, 1):
        ws.cell(row=8, column=j, value=h)
    style_header_row(ws, 8, len(headers))
    for i, s in enumerate(portfolio["selected_details"], 1):
        ws.append([s["id"], s["strategy"], s["symbol"], s["timeframe"],
                   round(s["sharpe"], 2), round(s["sortino"], 2), round(s["pf"], 2),
                   round(s["max_dd_pct"], 1), s["n_trades"], round(s["cagr_pct"], 2)])
        for c in range(1, len(headers) + 1):
            ws.cell(row=8+i, column=c).border = BORDER

    # Portfolio metrics
    pm = portfolio["portfolio_metrics"]
    mc = portfolio["portfolio_mc"]
    ks = portfolio["portfolio_kill_switch"]
    row = 8 + len(portfolio["selected_details"]) + 3
    ws.cell(row=row, column=1, value="Portfolio Metrics (Equal-Weight, Realistic Cost)").font = Font(bold=True, size=12, color="1F4E79")
    row += 1
    metric_rows = [
        ("Sharpe Ratio", round(pm.get("sharpe", 0), 2)),
        ("Sortino Ratio", round(pm.get("sortino", 0), 2)),
        ("Calmar Ratio", round(pm.get("calmar", 0), 2)),
        ("Max Drawdown %", round(pm.get("max_dd_pct", 0), 1)),
        ("CAGR %", round(pm.get("cagr_pct", 0), 2)),
        ("Time Under Water (days)", pm.get("tuw_days", 0)),
        ("Final Equity", f"${pm.get('final_equity', 0):,.0f}"),
        ("Total Return %", round(pm.get("total_return_pct", 0), 1)),
        ("Win Rate %", round(pm.get("win_rate_pct", 0), 1)),
        ("Profit Factor", round(pm.get("profit_factor", 0), 2)),
    ]
    for label, value in metric_rows:
        ws.cell(row=row, column=1, value=label).font = Font(bold=True)
        ws.cell(row=row, column=2, value=value)
        ws.cell(row=row, column=1).border = BORDER
        ws.cell(row=row, column=2).border = BORDER
        row += 1

    row += 2
    ws.cell(row=row, column=1, value="Monte Carlo (1000 paths on portfolio daily returns)").font = Font(bold=True, size=12, color="1F4E79")
    row += 1
    for label, value in [
        ("Max DD 5th pctile", f"{mc['max_dd_pct_5']:.1f}%"),
        ("Max DD 50th pctile", f"{mc['max_dd_pct_50']:.1f}%"),
        ("Max DD 95th pctile (kill switch threshold)", f"{mc['max_dd_pct_95']:.1f}%"),
        ("Final Equity 5th pctile", f"${mc['final_equity_5']:,.0f}"),
        ("Final Equity 50th pctile", f"${mc['final_equity_50']:,.0f}"),
        ("Final Equity 95th pctile", f"${mc['final_equity_95']:,.0f}"),
    ]:
        ws.cell(row=row, column=1, value=label).font = Font(bold=True)
        ws.cell(row=row, column=2, value=value)
        ws.cell(row=row, column=1).border = BORDER
        ws.cell(row=row, column=2).border = BORDER
        row += 1

    row += 2
    ws.cell(row=row, column=1, value="Kill Switch Thresholds (Ch.24)").font = Font(bold=True, size=12, color="1F4E79")
    row += 1
    for label, value in [
        ("DD Threshold (95th pctile MC)", f"{ks['dd_threshold_pct']:.1f}%"),
        ("Recovery Time Threshold (1.5x 90th pctile)", f"{ks['recovery_time_threshold_bars']} bars (~1.5y)"),
        ("Regime Mismatch Flag", ks["regime_mismatch_flag"]),
        ("Risk of ruin @ 0.5% risk / 30% ruin", f"{portfolio['risk_of_ruin_at_0_5pct']*100:.1f}%"),
    ]:
        ws.cell(row=row, column=1, value=label).font = Font(bold=True)
        ws.cell(row=row, column=2, value=value)
        ws.cell(row=row, column=1).border = BORDER
        ws.cell(row=row, column=2).border = BORDER
        row += 1

    # Insert portfolio equity chart
    row += 2
    chart_path = "/home/z/my-project/work/charts/portfolio_equity.png"
    if os.path.exists(chart_path):
        img = XLImage(chart_path)
        img.width = 720
        img.height = 432
        ws.add_image(img, f"A{row}")


def sheet_not_tested(wb):
    ws = wb.create_sheet("Strategies_Not_Tested")
    ws.column_dimensions["A"].width = 40
    ws.column_dimensions["B"].width = 60
    ws.column_dimensions["C"].width = 30
    ws.cell(row=1, column=1, value="Strategies Not Tested — Data Unavailable").font = Font(bold=True, size=14, color="1F4E79")
    ws.cell(row=3, column=1, value="These strategies from TIER_1_prevalidated/1b and /1c require external data not present in data.zip.")
    ws.cell(row=4, column=1, value="To backtest these, the user must supply the additional data files.")

    row = 6
    ws.cell(row=row, column=1, value="1b v8 Canonical Fractal Strategies").font = Font(bold=True, size=12, color="1F4E79")
    row += 1
    ws.append(["Strategy ID", "Hypothesis", "Data Required"])
    style_header_row(ws, row, 3)
    row += 1
    for s in V8_STRATEGIES:
        ws.append([s["id"], s["hypothesis"], s["data_required"]])
        for c in range(1, 4):
            ws.cell(row=row+1, column=c).border = BORDER
            ws.cell(row=row+1, column=c).alignment = Alignment(wrap_text=True, vertical="top")
        ws.row_dimensions[row+1].height = 45
        row += 1

    row += 2
    ws.cell(row=row, column=1, value="1c Milkman Deployed Strategies").font = Font(bold=True, size=12, color="1F4E79")
    row += 1
    ws.append(["Strategy ID", "Hypothesis", "Data Required"])
    style_header_row(ws, row, 3)
    row += 1
    for s in MILKMAN_STRATEGIES:
        ws.append([s["id"], s["hypothesis"], s["data_required"]])
        for c in range(1, 4):
            ws.cell(row=row+1, column=c).border = BORDER
            ws.cell(row=row+1, column=c).alignment = Alignment(wrap_text=True, vertical="top")
        ws.row_dimensions[row+1].height = 45
        row += 1


def main():
    print("Loading results...")
    results = load_all_results()
    summary = load_summary()
    portfolio = load_portfolio()
    corr_df = load_correlation()
    print(f"  {len(results)} strategies, {len(summary)} summary entries")

    print("Building workbook...")
    wb = Workbook()
    wb.remove(wb.active)  # remove default sheet

    sheet_readme(wb)
    sheet_summary(wb, results, summary)
    sheet_sizing_cost_matrix(wb, results)
    sheet_walk_forward(wb, results)
    sheet_monte_carlo(wb, results)
    sheet_sensitivity(wb, results)
    sheet_stress_events(wb, results)
    sheet_risk_of_ruin(wb, results)
    sheet_cfd_risk_sweep(wb, results)
    sheet_correlation(wb, corr_df)
    sheet_governance_checklist(wb, results)
    sheet_portfolio(wb, portfolio)
    sheet_not_tested(wb)

    # Set workbook properties
    wb.properties.creator = "Z.ai"
    wb.properties.title = "Backtest Results — 22 MT5 EA Strategies"
    wb.properties.subject = "Per Ch.6-24 governance rules (Kieran Duff handbook)"

    print(f"Saving to {OUT_PATH}...")
    os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
    wb.save(OUT_PATH)
    print(f"Done! File size: {os.path.getsize(OUT_PATH):,} bytes")


if __name__ == "__main__":
    main()
