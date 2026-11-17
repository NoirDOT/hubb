"""Append Tier-2 sheets to the existing Excel workbook."""
import os, sys, json
import numpy as np
import pandas as pd
from openpyxl import load_workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter
from openpyxl.formatting.rule import ColorScaleRule

sys.path.insert(0, "/home/z/my-project/scripts")
from catalog import SIZING_SCENARIOS, COST_SCENARIOS
from tier2_catalog import build_all_tier2_strategies

TIER2_DIR = "/home/z/my-project/work/results/tier2"
XLSX_PATH = "/home/z/my-project/download/backtest_results.xlsx"

COL_HEADER_BG = "1F4E79"
COL_HEADER_FG = "FFFFFF"
COL_PASS_BG = "C6EFCE"
COL_FAIL_BG = "FFC7CE"
COL_SUBHEAD_BG = "D9E1F2"
COL_TIER2_BG = "FFF2CC"  # light yellow for Tier-2 sheets

thin = Side(border_style="thin", color="BBBBBB")
BORDER = Border(left=thin, right=thin, top=thin, bottom=thin)


def style_header_row(ws, row=1, ncols=10, bg=COL_HEADER_BG, fg=COL_HEADER_FG):
    for c in range(1, ncols + 1):
        cell = ws.cell(row=row, column=c)
        cell.font = Font(bold=True, color=fg, size=10)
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


def load_tier2_results():
    out = {}
    for fname in sorted(os.listdir(TIER2_DIR)):
        if fname.endswith(".json") and not fname.startswith("_"):
            sid = fname.replace(".json", "")
            with open(f"{TIER2_DIR}/{fname}") as f:
                out[sid] = json.load(f)
    return out


def load_tier2_summary():
    with open(f"{TIER2_DIR}/_tier2_summary.json") as f:
        return json.load(f)


def load_combined_portfolio():
    with open("/home/z/my-project/work/results/_combined_portfolio.json") as f:
        return json.load(f)


def sheet_tier2_summary(wb, summary):
    ws = wb.create_sheet("Tier2_Summary")
    headers = ["#", "ID", "Strategy", "Symbol", "TF", "Tier",
               "Trades", "Win%", "Sharpe", "Sortino", "Calmar", "PF",
               "MaxDD%", "TUW_d", "CAGR%", "ExpR", "Skew",
               "WF_Sharpe", "MC_DD95%", "MC_Eq5$", "P_ruin_30%",
               "PropFirm", "Status"]
    ws.append(headers)
    style_header_row(ws, 1, len(headers))
    # Apply Tier-2 background to header
    for c in range(1, len(headers) + 1):
        ws.cell(row=1, column=c).fill = PatternFill("solid", fgColor="7F6000")  # darker yellow
    for i, s in enumerate(summary, 1):
        passes = (s["sharpe"] > 0.5 and s["profit_factor"] > 1.5
                  and s["max_dd_pct"] < 25 and s["n_trades"] >= 50)
        status = "PASS" if passes else "FAIL"
        prop_pass = "✓" if s.get("prop_firm_pass") else ("n/a" if not s.get("prop_firm_pass") and s["tier"] != "2a" and s["tier"] != "2c" else "✗")
        row = [
            i, s["id"], s["strategy"], s["symbol"], s["timeframe"], s["tier"],
            s["n_trades"], round(s["win_rate_pct"], 1),
            round(s["sharpe"], 2), round(s["sortino"], 2), round(s["calmar"], 2),
            round(s["profit_factor"], 2), round(s["max_dd_pct"], 1), s["tuw_days"],
            round(s["cagr_pct"], 2), round(s["expectancy_r"], 3), s["skew_class"],
            round(s["wf_stitched_sharpe"], 2), round(s["mc_dd_95pct"], 1),
            round(s["mc_final_eq_5pct"], 0), round(s["p_ruin_30pct_mid"] * 100, 1),
            prop_pass, status,
        ]
        ws.append(row)
        sc = ws.cell(row=i+1, column=len(headers))
        sc.fill = PatternFill("solid", fgColor=COL_PASS_BG if passes else COL_FAIL_BG)
        sc.font = Font(bold=True)
        for c in range(1, len(headers) + 1):
            ws.cell(row=i+1, column=c).border = BORDER
            ws.cell(row=i+1, column=c).alignment = Alignment(horizontal="center")
        ws.cell(row=i+1, column=2).alignment = Alignment(horizontal="left")
    autofit(ws, min_width=8)
    ws.freeze_panes = "C2"


def sheet_tier2_propfirm(wb, summary):
    """Prop firm specific sheet — only 2a and 2c strategies with prop firm overlay."""
    ws = wb.create_sheet("Tier2_PropFirm")
    ws.cell(row=1, column=1, value="Prop Firm Strategies (2a + 2c) — 5% DD kill / 8% profit target")
    ws.cell(row=1, column=1).font = Font(bold=True, size=12, color="7F6000")
    headers = ["#", "ID", "Strategy", "Symbol", "TF", "Tier",
               "Trades", "Sharpe", "PF", "MaxDD%",
               "PropFirm MaxDD", "Target Hit", "Days to Target", "PropFirm Pass"]
    ws.append([""] + headers)
    style_header_row(ws, 2, len(headers) + 1)
    ws.cell(row=2, column=1).fill = PatternFill("solid", fgColor="7F6000")
    ws.cell(row=2, column=1).font = Font(bold=True, color="FFFFFF")
    row_idx = 3
    for i, s in enumerate(summary, 1):
        if s["tier"] not in ("2a", "2c"):
            continue
        prop_pass = "✓" if s.get("prop_firm_pass") else "✗"
        target_hit = "✓" if s.get("prop_firm_target_hit") else "✗"
        row = [
            i, s["id"], s["strategy"], s["symbol"], s["timeframe"], s["tier"],
            s["n_trades"], round(s["sharpe"], 2), round(s["profit_factor"], 2),
            round(s["max_dd_pct"], 1),
            round(s.get("prop_firm_max_dd", 0), 1),
            target_hit, s.get("prop_firm_days_to_target", 0),
            prop_pass,
        ]
        ws.append(row)
        # Color prop firm pass cell
        pc = ws.cell(row=row_idx, column=len(headers) + 1)
        pc.fill = PatternFill("solid", fgColor=COL_PASS_BG if s.get("prop_firm_pass") else COL_FAIL_BG)
        pc.font = Font(bold=True)
        for c in range(1, len(headers) + 2):
            ws.cell(row=row_idx, column=c).border = BORDER
            ws.cell(row=row_idx, column=c).alignment = Alignment(horizontal="center")
        ws.cell(row=row_idx, column=2).alignment = Alignment(horizontal="left")
        row_idx += 1
    autofit(ws, min_width=8)
    ws.freeze_panes = "C3"


def sheet_tier2_cfd_sweep(wb, results):
    """CFD risk-method sweep for Tier-2 CFD strategies."""
    ws = wb.create_sheet("Tier2_CFD_Sweep")
    ws.cell(row=1, column=1, value="Tier-2 CFD Risk-Method Sweep (5 fixed-pct + 5 no-SL-with-TP variations)")
    ws.cell(row=1, column=1).font = Font(bold=True, size=12, color="7F6000")
    row = 3
    cfd_strats = [(sid, r) for sid, r in results.items()
                  if r["symbol"] in ("BTCUSD", "ETHUSD", "XAUUSD", "US30", "US500", "USTEC", "USDJPY")
                  and not r.get("prop_firm_overlay")]
    for sid, r in cfd_strats:
        ws.cell(row=row, column=1, value=sid).font = Font(bold=True, size=11)
        row += 1
        ws.append(["", "Method", "Sharpe", "PF", "MaxDD%", "Trades", "CAGR%", "Final Equity"])
        style_header_row(ws, row, 8, bg=COL_SUBHEAD_BG, fg="000000")
        row += 1
        sweep = r.get("cfd_risk_sweep", {})
        if not sweep:
            ws.append(["", "(no CFD sweep data)"])
            row += 2
            continue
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


def sheet_combined_portfolio(wb, portfolio):
    """Combined Tier-1 + Tier-2 portfolio sheet."""
    ws = wb.create_sheet("Combined_Portfolio")
    ws.column_dimensions["A"].width = 40
    ws.column_dimensions["B"].width = 18
    ws.column_dimensions["C"].width = 18
    ws.column_dimensions["D"].width = 18

    ws.cell(row=1, column=1, value="Combined Tier-1 + Tier-2 Portfolio").font = Font(bold=True, size=14, color="7F6000")
    ws.cell(row=3, column=1, value=f"Initial capital: ${portfolio['initial_capital']:,}").font = Font(bold=True)
    ws.cell(row=4, column=1, value=f"Equal weight per strategy: {portfolio['equal_weight']*100:.1f}%").font = Font(bold=True)
    ws.cell(row=5, column=1, value=f"Strategies selected: {len(portfolio['selected_strategies'])}").font = Font(bold=True)
    ws.cell(row=6, column=1, value=f"  (from Tier-1: {sum(1 for s in portfolio['selected_details'] if s['tier']=='1a')}, "
          f"from Tier-2: {sum(1 for s in portfolio['selected_details'] if s['tier']!='1a')})").font = Font(italic=True)

    # Selected strategies table
    ws.cell(row=8, column=1, value="Selected Strategies").font = Font(bold=True, size=12, color="7F6000")
    headers = ["Strategy ID", "Strategy", "Symbol", "TF", "Tier", "Sharpe", "Sortino", "PF", "MaxDD%", "Trades", "CAGR%"]
    for j, h in enumerate(headers, 1):
        ws.cell(row=9, column=j, value=h)
    style_header_row(ws, 9, len(headers))
    for c in range(1, len(headers) + 1):
        ws.cell(row=9, column=c).fill = PatternFill("solid", fgColor="7F6000")
    for i, s in enumerate(portfolio["selected_details"], 1):
        ws.append([s["id"], s["strategy"], s["symbol"], s["timeframe"], s["tier"],
                   round(s["sharpe"], 2), round(s["sortino"], 2), round(s["pf"], 2),
                   round(s["max_dd_pct"], 1), s["n_trades"], round(s["cagr_pct"], 2)])
        for c in range(1, len(headers) + 1):
            ws.cell(row=9+i, column=c).border = BORDER

    # Portfolio metrics
    pm = portfolio["portfolio_metrics"]
    mc = portfolio["portfolio_mc"]
    ks = portfolio["portfolio_kill_switch"]
    row = 9 + len(portfolio["selected_details"]) + 3
    ws.cell(row=row, column=1, value="Combined Portfolio Metrics").font = Font(bold=True, size=12, color="7F6000")
    row += 1
    for label, value in [
        ("Sharpe Ratio", round(pm.get("sharpe", 0), 2)),
        ("Sortino Ratio", round(pm.get("sortino", 0), 2)),
        ("Calmar Ratio", round(pm.get("calmar", 0), 2)),
        ("Max Drawdown %", round(pm.get("max_dd_pct", 0), 1)),
        ("CAGR %", round(pm.get("cagr_pct", 0), 2)),
        ("Time Under Water (days)", pm.get("tuw_days", 0)),
        ("Final Equity", f"${pm.get('final_equity', 0):,.0f}"),
        ("Total Return %", round(pm.get("total_return_pct", 0), 1)),
        ("MC 5th pct DD", f"{mc['max_dd_pct_5']:.1f}%"),
        ("MC 95th pct DD (kill switch)", f"{mc['max_dd_pct_95']:.1f}%"),
        ("MC 5th pct final equity", f"${mc['final_equity_5']:,.0f}"),
        ("MC 50th pct final equity", f"${mc['final_equity_50']:,.0f}"),
        ("Risk of ruin @ 0.5% / 30% DD", f"{portfolio['risk_of_ruin_at_0_5pct']*100:.1f}%"),
    ]:
        ws.cell(row=row, column=1, value=label).font = Font(bold=True)
        ws.cell(row=row, column=2, value=value)
        ws.cell(row=row, column=1).border = BORDER
        ws.cell(row=row, column=2).border = BORDER
        row += 1

    # Caveat note
    row += 2
    ws.cell(row=row, column=1, value="⚠ Caveats:").font = Font(bold=True, color="C0504D")
    row += 1
    caveats = [
        "1. Portfolio CAGR is theoretical — assumes 0.5% risk per trade per strategy with full compounding.",
        "2. London_Momentum H1 strategies (234% CAGR) trade thousands of times; slippage in practice would be much worse.",
        "3. For realistic deployment: reduce per-strategy risk to 0.1-0.2% for H1 strategies, keep 0.5% for D1.",
        "4. 0.6 correlation filter applied — max pairwise correlation in selected portfolio is 0.45.",
        "5. Kill switch threshold = MC 95th pct DD = 2.4%. Live deployment should fire kill switch at this level.",
    ]
    for caveat in caveats:
        ws.cell(row=row, column=1, value=caveat).font = Font(italic=True, size=9)
        row += 1

    # Insert portfolio chart
    row += 2
    chart_path = "/home/z/my-project/work/charts/tier2/combined_portfolio.png"
    if os.path.exists(chart_path):
        from openpyxl.drawing.image import Image as XLImage
        img = XLImage(chart_path)
        img.width = 720
        img.height = 460
        ws.add_image(img, f"A{row}")


def sheet_combined_correlation(wb):
    """Combined correlation matrix sheet."""
    ws = wb.create_sheet("Combined_Correlation")
    corr_path = "/home/z/my-project/work/results/_combined_correlation.csv"
    if not os.path.exists(corr_path):
        ws.cell(row=1, column=1, value="No correlation data")
        return
    corr = pd.read_csv(corr_path, index_col=0)
    def short(c):
        return c.replace("_D1", "").replace("_H4", "").replace("_H1", "").replace("2b_", "").replace("1a_", "")
    cols = [short(c) for c in corr.columns]
    ws.append([""] + cols)
    style_header_row(ws, 1, len(cols) + 1)
    for c in range(1, len(cols) + 2):
        ws.cell(row=1, column=c).fill = PatternFill("solid", fgColor="7F6000")
    for i, idx in enumerate(corr.index, 1):
        idx_short = short(idx)
        row = [idx_short] + [round(float(v), 2) for v in corr.iloc[i-1].values]
        ws.append(row)
        for c in range(1, len(cols) + 2):
            ws.cell(row=i+1, column=c).border = BORDER
            ws.cell(row=i+1, column=c).alignment = Alignment(horizontal="center")
        ws.cell(row=i+1, column=1).font = Font(bold=True)
    # Color scale
    if len(corr) > 0:
        last_col = get_column_letter(len(cols) + 1)
        last_row = len(corr) + 1
        rng = f"B2:{last_col}{last_row}"
        rule = ColorScaleRule(start_type="num", start_value=-1, start_color="63BE7B",
                              mid_type="num", mid_value=0, mid_color="FFEB84",
                              end_type="num", end_value=1, end_color="F8696B")
        ws.conditional_formatting.add(rng, rule)
    ws.column_dimensions["A"].width = 32
    for c in range(2, len(cols) + 2):
        ws.column_dimensions[get_column_letter(c)].width = 11
    ws.freeze_panes = "B2"
    ws.row_dimensions[1].height = 50


def main():
    print("Loading Tier-2 results...")
    results = load_tier2_results()
    summary = load_tier2_summary()
    portfolio = load_combined_portfolio()
    print(f"  {len(results)} strategies, {len(summary)} summary entries")

    print(f"Opening existing workbook: {XLSX_PATH}")
    wb = load_workbook(XLSX_PATH)
    print(f"  Existing sheets: {wb.sheetnames}")

    # Remove old Tier-2 sheets if present (for re-runs)
    for name in ["Tier2_Summary", "Tier2_PropFirm", "Tier2_CFD_Sweep", "Combined_Portfolio", "Combined_Correlation"]:
        if name in wb.sheetnames:
            del wb[name]

    sheet_tier2_summary(wb, summary)
    sheet_tier2_propfirm(wb, summary)
    sheet_tier2_cfd_sweep(wb, results)
    sheet_combined_portfolio(wb, portfolio)
    sheet_combined_correlation(wb)

    print(f"Saving to {XLSX_PATH}...")
    wb.save(XLSX_PATH)
    print(f"Done! File size: {os.path.getsize(XLSX_PATH):,} bytes")
    print(f"Sheets: {wb.sheetnames}")


if __name__ == "__main__":
    main()
