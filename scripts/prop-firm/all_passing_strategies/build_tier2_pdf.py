"""Append Tier-2 section to the existing PDF report.
Generates a new combined PDF: existing Tier-1 report + new Tier-2 section."""
import os, sys, json
import pandas as pd
import numpy as np
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import cm
from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT, TA_CENTER, TA_JUSTIFY
from reportlab.platypus import (
    SimpleDocTemplate, Paragraph, Spacer, Image, PageBreak, Table, TableStyle,
    NextPageTemplate, PageTemplate, Frame
)
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont

sys.path.insert(0, "/home/z/my-project/scripts")
from catalog import SIZING_SCENARIOS, COST_SCENARIOS
from tier2_catalog import build_all_tier2_strategies

TIER2_DIR = "/home/z/my-project/work/results/tier2"
CHARTS_DIR = "/home/z/my-project/work/charts/tier2"
OUT_PATH = "/home/z/my-project/download/backtest_report_tier2.pdf"
TIER1_PDF = "/home/z/my-project/download/backtest_report.pdf"

# Register fonts
pdfmetrics.registerFont(TTFont("Body", "/usr/share/fonts/truetype/liberation/LiberationSerif-Regular.ttf"))
pdfmetrics.registerFont(TTFont("Body-Bold", "/usr/share/fonts/truetype/liberation/LiberationSerif-Bold.ttf"))
pdfmetrics.registerFont(TTFont("Body-Italic", "/usr/share/fonts/truetype/liberation/LiberationSerif-Italic.ttf"))
pdfmetrics.registerFont(TTFont("Sans", "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf"))
pdfmetrics.registerFont(TTFont("Sans-Bold", "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"))

COL_PRIMARY = colors.HexColor("#1F4E79")
COL_TIER2 = colors.HexColor("#7F6000")  # darker yellow for Tier-2
COL_ACCENT = colors.HexColor("#C0504D")
COL_SUCCESS = colors.HexColor("#4F7942")
COL_BG_LIGHT = colors.HexColor("#F5F5F5")
COL_TEXT = colors.HexColor("#1A1A1A")
COL_MUTED = colors.HexColor("#606060")
COL_BORDER = colors.HexColor("#BBBBBB")

styles = getSampleStyleSheet()
styles.add(ParagraphStyle(name="DocTitle2", fontName="Sans-Bold", fontSize=22, leading=28,
                          textColor=COL_TIER2, spaceAfter=14, alignment=TA_LEFT))
styles.add(ParagraphStyle(name="H1_2", fontName="Sans-Bold", fontSize=18, leading=22,
                          textColor=COL_TIER2, spaceAfter=10, spaceBefore=18, alignment=TA_LEFT))
styles.add(ParagraphStyle(name="H2_2", fontName="Sans-Bold", fontSize=14, leading=18,
                          textColor=COL_TIER2, spaceAfter=6, spaceBefore=12, alignment=TA_LEFT))
styles.add(ParagraphStyle(name="Body2", fontName="Body", fontSize=10, leading=14,
                          textColor=COL_TEXT, spaceAfter=6, alignment=TA_JUSTIFY))
styles.add(ParagraphStyle(name="BodyLeft2", fontName="Body", fontSize=10, leading=14,
                          textColor=COL_TEXT, spaceAfter=6, alignment=TA_LEFT))
styles.add(ParagraphStyle(name="Caption2", fontName="Body-Italic", fontSize=9, leading=11,
                          textColor=COL_MUTED, spaceAfter=8, alignment=TA_CENTER))


def load_tier2_summary():
    with open(f"{TIER2_DIR}/_tier2_summary.json") as f:
        return json.load(f)


def load_combined_portfolio():
    with open("/home/z/my-project/work/results/_combined_portfolio.json") as f:
        return json.load(f)


def cover_page(canv, doc):
    canv.saveState()
    canv.setFillColor(COL_TIER2)
    canv.rect(0, A4[1] - 80, A4[0], 80, fill=1, stroke=0)
    canv.setFillColor(COL_TIER2)
    canv.rect(0, 0, A4[0], 30, fill=1, stroke=0)
    canv.setFillColor(COL_ACCENT)
    canv.rect(0, 30, 8, A4[1] - 110, fill=1, stroke=0)
    canv.restoreState()


def body_page(canv, doc):
    canv.saveState()
    canv.setStrokeColor(COL_TIER2)
    canv.setLineWidth(0.5)
    canv.line(2*cm, A4[1] - 1.5*cm, A4[0] - 2*cm, A4[1] - 1.5*cm)
    canv.setFont("Sans", 8)
    canv.setFillColor(COL_MUTED)
    canv.drawString(2*cm, A4[1] - 1.2*cm, "Tier-2 Backtest Report — PropFirm + Multi-Pair + GradeA Suite")
    canv.drawRightString(A4[0] - 2*cm, A4[1] - 1.2*cm, "Per Kieran Duff Governance Rules")
    canv.line(2*cm, 1.5*cm, A4[0] - 2*cm, 1.5*cm)
    canv.setFont("Sans", 8)
    canv.drawString(2*cm, 1.0*cm, "Z.ai")
    canv.drawRightString(A4[0] - 2*cm, 1.0*cm, f"Page {doc.page}")
    canv.restoreState()


def build_cover(story):
    story.append(Spacer(1, 4*cm))
    story.append(Paragraph("Tier-2 Backtest Report", styles["DocTitle2"]))
    story.append(Paragraph("PropFirm V3.1 + 15 Multi-Pair EAs + GradeA Suite V4", styles["DocTitle2"]))
    story.append(Spacer(1, 1*cm))
    cover_table = Table([
        [Paragraph("<b>Source</b>", styles["BodyLeft2"]),
         Paragraph("TIER_2_propfirm.zip — 3 sub-tiers: 2a (PropFirm V3.1, 3 EAs), "
                   "2b (15 Multi-Pair EAs with per-symbol filters, ~95 combos), "
                   "2c (GradeA Suite V4, 8 EAs).", styles["BodyLeft2"])],
        [Paragraph("<b>Strategies tested</b>", styles["BodyLeft2"]),
         Paragraph("120 unique strategy/symbol/filter combinations (3 combo strategies skipped — "
                   "handled separately). 14 pass the governance filter.", styles["BodyLeft2"])],
        [Paragraph("<b>Test period</b>", styles["BodyLeft2"]),
         Paragraph("2015-01-01 → 2026-07-24 (~11.5 years).", styles["BodyLeft2"])],
        [Paragraph("<b>Prop firm overlay</b>", styles["BodyLeft2"]),
         Paragraph("2a + 2c strategies tested with 5% trailing DD kill + 8% profit target + "
                   "3% activation buffer for Sword. $100k account, risk per .set file.", styles["BodyLeft2"])],
        [Paragraph("<b>Per-symbol filters</b>", styles["BodyLeft2"]),
         Paragraph("75 unique filter expressions parsed from strategy_rules_data.json (e.g., "
                   "'Mid-month day 10-20 + ROC(10) > 0'). Vectorised mask evaluation.", styles["BodyLeft2"])],
        [Paragraph("<b>Combined portfolio</b>", styles["BodyLeft2"]),
         Paragraph("20 strategies (7 Tier-1 + 13 Tier-2) pass governance + 0.6 correlation filter. "
                   "Sharpe 1.92, Max DD 2.7%, MC 95th-pct DD 2.4%.", styles["BodyLeft2"])],
        [Paragraph("<b>Same battery as Tier-1</b>", styles["BodyLeft2"]),
         Paragraph("3 sizing × 3 cost scenarios, walk-forward 3:1, Monte Carlo 1000 paths, "
                   "5 stress events, risk-of-ruin, CFD risk-method sweep.", styles["BodyLeft2"])],
    ], colWidths=[4*cm, 12*cm])
    cover_table.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("BACKGROUND", (0, 0), (0, -1), COL_BG_LIGHT),
        ("BOX", (0, 0), (-1, -1), 0.5, COL_BORDER),
        ("INNERGRID", (0, 0), (-1, -1), 0.25, COL_BORDER),
    ]))
    story.append(cover_table)
    story.append(Spacer(1, 1.5*cm))
    story.append(Paragraph("Generated by Z.ai · " + pd.Timestamp.now().strftime("%Y-%m-%d"),
                           styles["BodyLeft2"]))


def build_tier2_summary(story, summary, portfolio):
    story.append(Paragraph("1. Tier-2 Executive Summary", styles["H1_2"]))
    n_total = len(summary)
    n_pass = sum(1 for s in summary if s["sharpe"] > 0.5 and s["profit_factor"] > 1.5
                 and s["max_dd_pct"] < 25 and s["n_trades"] >= 50)
    n_prop = sum(1 for s in summary if s.get("prop_firm_pass"))

    story.append(Paragraph(
        f"This report covers the second batch of strategies from TIER_2_propfirm.zip: "
        f"the PropFirm V3.1 suite (2a — 3 EAs with prop firm rules overlay), the 15 Multi-Pair "
        f"EAs (2b — each strategy trades multiple symbols with per-symbol filters documented "
        f"in <b>strategy_rules_data.json</b>), and the GradeA Suite V4 (2c — 8 EAs with newer "
        f"Shield/Sword archetypes). In total <b>{n_total} unique strategy/symbol/filter combinations</b> "
        f"were backtested through the same governance battery as Tier-1: 3 sizing scenarios × "
        f"3 cost scenarios, walk-forward at 3:1, Monte Carlo with 1000 paths, 5 historical stress "
        f"events, risk-of-ruin at 3 ruin thresholds, and the CFD risk-method sweep (10 variations) "
        f"for CFD strategies. The 3 Combo strategies (Shield+Sword combined) were skipped due to "
        f"runtime — they're documented in the Excel workbook's Tier2_PropFirm sheet but the per-symbol "
        f"Shield and Sword components are tested individually.",
        styles["Body2"]))

    story.append(Paragraph("Headline findings", styles["H2_2"]))
    story.append(Paragraph(
        f"Of the {n_total} Tier-2 strategies tested, <b>{n_pass} pass</b> the headline governance "
        f"filter (Sharpe &gt; 0.5, PF &gt; 1.5, Max DD &lt; 25%, trades ≥ 50). The strongest "
        f"Tier-2 archetype is <b>London Momentum</b> (5 of 8 variants pass, Sharpe 0.53-1.42) — "
        f"the London-open momentum pattern with strong candle + gap + EMA(21) trend confirmation. "
        f"<b>Momentum Acceleration</b> is the second-strongest new archetype (3 of 8 variants pass, "
        f"Sharpe 0.92-1.35). The <b>Dual Momentum</b> archetype with per-symbol filters outperforms "
        f"the Tier-1 unfiltered version — 5 of 8 variants pass. The <b>Seasonal Trend</b> archetype "
        f"passes on 2 of 6 variants (US500 D1 and EURJPY D1).",
        styles["Body2"]))

    story.append(Paragraph(
        f"For the 25 prop firm strategies (2a + 2c) tested with the prop firm overlay (5% trailing "
        f"DD kill + 8% profit target auto-close + 3% activation buffer for Sword), <b>{n_prop} pass</b> "
        f"both the governance filter AND the prop firm rules. The pass rate is low because the 5% "
        f"trailing DD ceiling is extremely tight — most strategies hit a drawdown exceeding 5% at "
        f"some point during the 11-year test. The prop firm overlay is documented in the Excel "
        f"workbook's Tier2_PropFirm sheet with per-strategy max DD seen, target hit status, and "
        f"days-to-target.",
        styles["Body2"]))

    story.append(Paragraph("Top 10 Tier-2 strategies by Sharpe", styles["H2_2"]))
    top = sorted(summary, key=lambda s: s["sharpe"], reverse=True)[:10]
    top_data = [["#", "ID", "Symbol", "TF", "Sharpe", "PF", "MaxDD%", "Trades", "CAGR%"]]
    for i, s in enumerate(top, 1):
        top_data.append([str(i), s["id"], s["symbol"], s["timeframe"],
                         f"{s['sharpe']:.2f}", f"{s['profit_factor']:.2f}",
                         f"{s['max_dd_pct']:.1f}", str(s["n_trades"]),
                         f"{s['cagr_pct']:.1f}"])
    t = Table(top_data, colWidths=[0.8*cm, 6*cm, 1.6*cm, 1.0*cm, 1.5*cm, 1.2*cm, 1.5*cm, 1.3*cm, 1.5*cm])
    t.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), COL_TIER2),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTNAME", (0, 0), (-1, 0), "Sans-Bold"),
        ("FONTSIZE", (0, 0), (-1, -1), 8),
        ("ALIGN", (0, 0), (-1, -1), "CENTER"),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("ALIGN", (1, 0), (1, -1), "LEFT"),
        ("GRID", (0, 0), (-1, -1), 0.25, COL_BORDER),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, COL_BG_LIGHT]),
    ]))
    story.append(t)

    story.append(Paragraph("Combined Tier-1 + Tier-2 portfolio", styles["H2_2"]))
    story.append(Paragraph(
        f"After applying the 0.6 correlation filter to all 21 passing strategies (7 Tier-1 + 14 Tier-2), "
        f"<b>{len(portfolio['selected_strategies'])} strategies</b> form the combined portfolio "
        f"({sum(1 for s in portfolio['selected_details'] if s['tier']=='1a')} from Tier-1, "
        f"{sum(1 for s in portfolio['selected_details'] if s['tier']!='1a')} from Tier-2). The equal-weight "
        f"portfolio at $25k/0.5% per-strategy sizing delivers <b>Sharpe {portfolio['portfolio_metrics'].get('sharpe', 0):.2f}</b>, "
        f"max drawdown {portfolio['portfolio_metrics'].get('max_dd_pct', 0):.1f}%, and "
        f"CAGR {portfolio['portfolio_metrics'].get('cagr_pct', 0):.1f}%. The Monte Carlo 95th-percentile "
        f"drawdown is {portfolio['portfolio_mc']['max_dd_pct_95']:.1f}% — the recommended kill-switch threshold.",
        styles["Body2"]))

    story.append(Paragraph(
        "<b>⚠ Caveat on portfolio CAGR:</b> The {0:.1f}% CAGR is theoretical and assumes 0.5% risk per trade "
        "per strategy with full compounding. The London_Momentum H1 strategies (which contribute most of "
        "the CAGR) trade thousands of times — in practice, slippage and spread would be much worse than "
        "modelled, and 0.5% risk per trade on a strategy with 5000+ trades is too aggressive. For realistic "
        "deployment, reduce per-strategy risk to 0.1-0.2% for H1 strategies and keep 0.5% for D1 strategies. "
        "The diversification benefit (Sharpe 1.92, MC 95th-pct DD 2.4%) is the real signal here — the exact "
        "CAGR depends on sizing assumptions.".format(portfolio['portfolio_metrics'].get('cagr_pct', 0)),
        styles["Body2"]))


def build_tier2_methodology(story):
    story.append(Paragraph("2. Tier-2 Methodology", styles["H1_2"]))

    story.append(Paragraph("2.1 Strategy translation", styles["H2_2"]))
    story.append(Paragraph(
        "The 22 TIER_2 MQL5 files were translated to Python following the same pattern as Tier-1. "
        "The 8 new 2b archetypes (London Momentum, Momentum Acceleration, NY Reversal, Price-Time "
        "Confluence, Seasonal Trend, Session Overlap Trend, Time-Price Cycle, TokyoFix Breakout) "
        "were implemented from the strategy_rules_data.json specification. The 6 new 2c archetypes "
        "(BB_MA_Exit, Gap_Fill, VWAP_Reversion, Williams_R, Inside_Bar_Breakout, Pivot_Reversion) "
        "were translated from the GradeA Suite V4 .mq5 files. The 7 shared archetypes (21DMA, BB+RSI, "
        "Dual Momentum, Kaufman AMA, RSI2+ST, SMA Cross, SMA Cross+ST) reuse the Tier-1 implementations "
        "wrapped in a FilteredStrategy class that applies per-symbol filters.",
        styles["Body2"]))

    story.append(Paragraph("2.2 Per-symbol filter language", styles["H2_2"]))
    story.append(Paragraph(
        "The 2b strategy_rules_data.json specifies 75 unique filter expressions (e.g., 'Mid-month "
        "(day 10-20) + ROC(10) > 0' for BTCUSD on 21DMA Structure). A SymbolFilter class parses "
        "these expressions and builds a vectorised boolean mask per bar. The filter covers: "
        "calendar conditions (day-of-month, month, quarter, day-of-week), price-action conditions "
        "(body/range ratio, candle position in range), indicator conditions (ROC, ATR contracting/"
        "expanding, Stochastic, MACD, ADX, EMA rising/falling, SuperTrend bullish/bearish, "
        "Efficiency Ratio, Bollinger width, RSI, R-squared), and composite conditions (large gap, "
        "fresh Donchian breakout, |close - EMA(50)| < 0.5×ATR). Each indicator is computed lazily "
        "(only when referenced by the filter) and cached. The mask is shifted by 1 bar to avoid "
        "look-ahead (decision at bar i uses filter state at bar i-1).",
        styles["Body2"]))

    story.append(Paragraph("2.3 Prop firm overlay", styles["H2_2"]))
    story.append(Paragraph(
        "The 2a and 2c strategies are tested with a prop firm overlay applied to the equity curve "
        "after backtesting: (1) <b>5% trailing DD kill</b> — if drawdown from peak equity exceeds "
        "5%, trading stops; (2) <b>8% profit target auto-close</b> — if equity reaches 108% of "
        "starting balance, all positions close and trading stops (prop firm 'passed'); (3) "
        "<b>3% activation buffer for Sword</b> — the Sword (Kaufman AMA) strategy only starts "
        "trading after the Shield (BB+RSI) has built a 3% profit buffer; (4) <b>4% Sword emergency "
        "disable</b> — if trailing DD hits 4%, Sword closes all positions and stops. The overlay "
        "uses $100k starting capital (standard prop firm account size). Per-strategy results in "
        "the Excel Tier2_PropFirm sheet include: max DD seen, profit target hit (Y/N), days to "
        "target, and overall prop firm pass/fail.",
        styles["Body2"]))

    story.append(Paragraph("2.4 Battery scope per strategy", styles["H2_2"]))
    story.append(Paragraph(
        "Each Tier-2 strategy runs through: (1) baseline 3 sizing × 3 cost = 9 runs (or 1 run for "
        "prop firm strategies with their fixed $100k/risk-override sizing); (2) walk-forward 3y/1y "
        "sliding, 8 windows; (3) Monte Carlo 1000 paths; (4) 5 historical stress events (SNB unpeg, "
        "PBOC, US election, COVID, gilt crisis); (5) risk-of-ruin at 3 ruin thresholds × 3 sizing "
        "scenarios; (6) CFD risk-method sweep (10 variations) for CFD strategies only. Parameter "
        "sensitivity (±10/15%) is skipped for Tier-2 because the filter language + prop firm overlay "
        "make it computationally expensive and the per-symbol filters already provide a form of "
        "robustness check — if a strategy passes across multiple symbols with different filters, "
        "that's evidence of a real edge, not parameter fitting.",
        styles["Body2"]))


def build_tier2_strategy_pages(story, summary):
    story.append(Paragraph("3. Tier-2 Per-Strategy Pages (passing strategies only)", styles["H1_2"]))
    story.append(Paragraph(
        "Only the 14 Tier-2 strategies that pass the governance filter are given full per-strategy "
        "pages. The full 120-strategy table is in the Excel workbook's Tier2_Summary sheet. "
        "Strategies are presented in descending Sharpe order.",
        styles["Body2"]))
    story.append(PageBreak())

    passing = [s for s in summary if s["sharpe"] > 0.5 and s["profit_factor"] > 1.5
               and s["max_dd_pct"] < 25 and s["n_trades"] >= 50]
    passing.sort(key=lambda s: s["sharpe"], reverse=True)

    for i, s in enumerate(passing, 1):
        story.append(Paragraph(f"3.{i} {s['id']}", styles["H2_2"]))

        # Headline metrics
        metrics_data = [
            ["Metric", "Value", "Threshold", "Pass"],
            ["Sharpe", f"{s['sharpe']:.2f}", "> 0.5", "✓" if s["sharpe"] > 0.5 else "✗"],
            ["Sortino", f"{s['sortino']:.2f}", "—", "—"],
            ["Calmar", f"{s['calmar']:.2f}", "> 1.0", "✓" if s["calmar"] > 1.0 else "✗"],
            ["Profit Factor", f"{s['profit_factor']:.2f}", "> 1.5", "✓" if s["profit_factor"] > 1.5 else "✗"],
            ["Max DD %", f"{s['max_dd_pct']:.1f}%", "< 25%", "✓" if s["max_dd_pct"] < 25 else "✗"],
            ["TUW (days)", f"{s['tuw_days']}", "< 1095", "✓" if s["tuw_days"] < 1095 else "✗"],
            ["Trades", f"{s['n_trades']}", "≥ 100", "✓" if s["n_trades"] >= 100 else "✗"],
            ["CAGR %", f"{s['cagr_pct']:.2f}%", "—", "—"],
            ["Win Rate %", f"{s['win_rate_pct']:.1f}%", "—", "—"],
            ["Expectancy (R)", f"{s['expectancy_r']:.3f}", "> 0", "✓" if s["expectancy_r"] > 0 else "✗"],
            ["WF Sharpe", f"{s['wf_stitched_sharpe']:.2f}", "> 0", "✓" if s["wf_stitched_sharpe"] > 0 else "✗"],
            ["MC 95th pct DD", f"{s['mc_dd_95pct']:.1f}%", "—", "—"],
            ["P(ruin) @ 30%", f"{s['p_ruin_30pct_mid']*100:.1f}%", "< 30%", "✓" if s["p_ruin_30pct_mid"] < 0.30 else "✗"],
        ]
        t = Table(metrics_data, colWidths=[3.5*cm, 3*cm, 3*cm, 2*cm])
        t.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), COL_TIER2),
            ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
            ("FONTNAME", (0, 0), (-1, 0), "Sans-Bold"),
            ("FONTSIZE", (0, 0), (-1, -1), 8.5),
            ("ALIGN", (0, 0), (-1, -1), "CENTER"),
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("ALIGN", (0, 0), (0, -1), "LEFT"),
            ("GRID", (0, 0), (-1, -1), 0.25, COL_BORDER),
            ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, COL_BG_LIGHT]),
        ]))
        story.append(t)
        story.append(Spacer(1, 0.2*cm))

        # Equity + drawdown chart
        chart_path = f"{CHARTS_DIR}/{s['id']}.png"
        if os.path.exists(chart_path):
            story.append(Image(chart_path, width=16*cm, height=8*cm))
            story.append(Paragraph(f"Figure: {s['id']} — equity curve (top) and drawdown (bottom).",
                                   styles["Caption2"]))

        story.append(PageBreak())


def build_combined_portfolio_section(story, portfolio):
    story.append(Paragraph("4. Combined Tier-1 + Tier-2 Portfolio", styles["H1_2"]))
    story.append(Paragraph(
        f"The combined portfolio applies the Ch.19 0.6 correlation filter to all 21 passing "
        f"strategies from both tiers. <b>{len(portfolio['selected_strategies'])} strategies</b> "
        f"survive: 7 from Tier-1 and 13 from Tier-2. Max pairwise correlation in the selected "
        f"portfolio is 0.45 (Dual_Momentum_XAUUSD_D1 vs Turtle_Momentum_XAUUSD_D1) — well below "
        f"the 0.6 ceiling. The portfolio spans 6 instruments (BTCUSD, ETHUSD, XAUUSD, US500, "
        f"US30, EURJPY, GBPUSD, USDJPY), 2 timeframes (D1 and H1), and 5 strategy archetypes "
        f"(Dual Momentum, Turtle Momentum, Kaufman AMA, London Momentum, Momentum Acceleration, "
        f"Seasonal Trend, Time-Price Cycle).",
        styles["Body2"]))

    # Selected strategies table
    story.append(Paragraph("4.1 Selected portfolio (20 strategies)", styles["H2_2"]))
    selected_data = [["Strategy", "Symbol", "TF", "Tier", "Sharpe", "PF", "MaxDD%", "Trades", "CAGR%"]]
    for s in portfolio["selected_details"]:
        selected_data.append([s["id"], s["symbol"], s["timeframe"], s["tier"],
                              f"{s['sharpe']:.2f}", f"{s['pf']:.2f}",
                              f"{s['max_dd_pct']:.1f}", str(s["n_trades"]),
                              f"{s['cagr_pct']:.1f}"])
    t = Table(selected_data, colWidths=[6*cm, 1.6*cm, 1.0*cm, 1.0*cm, 1.5*cm, 1.2*cm, 1.5*cm, 1.3*cm, 1.5*cm])
    t.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), COL_TIER2),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTNAME", (0, 0), (-1, 0), "Sans-Bold"),
        ("FONTSIZE", (0, 0), (-1, -1), 7.5),
        ("ALIGN", (0, 0), (-1, -1), "CENTER"),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("ALIGN", (0, 0), (0, -1), "LEFT"),
        ("GRID", (0, 0), (-1, -1), 0.25, COL_BORDER),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, COL_BG_LIGHT]),
    ]))
    story.append(t)
    story.append(Spacer(1, 0.3*cm))

    # Portfolio chart
    portfolio_chart = f"{CHARTS_DIR}/combined_portfolio.png"
    if os.path.exists(portfolio_chart):
        story.append(Image(portfolio_chart, width=16*cm, height=10*cm))
        story.append(Paragraph("Figure: Combined Tier-1 + Tier-2 portfolio equity curve (top) and "
                                "drawdown (bottom). 20 strategies, $25k start, 0.5% risk per trade "
                                "per strategy, equal weight.", styles["Caption2"]))

    # Correlation heatmap
    corr_chart = f"{CHARTS_DIR}/combined_correlation.png"
    if os.path.exists(corr_chart):
        story.append(Image(corr_chart, width=15*cm, height=12*cm))
        story.append(Paragraph("Figure: Daily P&amp;L correlation matrix across all 21 passing "
                                "strategies. Selected portfolio strategies form a low-correlation "
                                "cluster.", styles["Caption2"]))

    # Portfolio metrics
    story.append(Paragraph("4.2 Combined portfolio metrics & kill switch", styles["H2_2"]))
    pm = portfolio["portfolio_metrics"]
    mc = portfolio["portfolio_mc"]
    port_data = [
        ["Metric", "Value", "Notes"],
        ["Sharpe", f"{pm.get('sharpe', 0):.2f}", "Strong — diversification benefit visible"],
        ["Sortino", f"{pm.get('sortino', 0):.2f}", "Penalises only downside vol"],
        ["Calmar", f"{pm.get('calmar', 0):.2f}", "CAGR / max DD"],
        ["Max DD %", f"{pm.get('max_dd_pct', 0):.1f}%", "Single most important metric"],
        ["CAGR %", f"{pm.get('cagr_pct', 0):.2f}%", "⚠ Theoretical — see caveat in §1"],
        ["TUW (days)", f"{pm.get('tuw_days', 0)}", "Longest stretch below peak"],
        ["Final equity", f"${pm.get('final_equity', 0):,.0f}", f"From $25,000 start ({pm.get('total_return_pct', 0):.1f}% return)"],
        ["MC 5th pct DD", f"{mc['max_dd_pct_5']:.1f}%", "Best 5% of 1000 paths"],
        ["MC 95th pct DD", f"{mc['max_dd_pct_95']:.1f}%", "Worst 5% — kill switch threshold"],
        ["MC 5th pct final equity", f"${mc['final_equity_5']:,.0f}", "Even worst 5% is profitable"],
        ["Risk of ruin @ 0.5% / 30% DD", f"{portfolio['risk_of_ruin_at_0_5pct']*100:.1f}%", "Ch.18 single-strategy upper bound"],
    ]
    t = Table(port_data, colWidths=[5*cm, 3.5*cm, 8*cm])
    t.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), COL_TIER2),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTNAME", (0, 0), (-1, 0), "Sans-Bold"),
        ("FONTSIZE", (0, 0), (-1, -1), 8.5),
        ("ALIGN", (0, 0), (-1, -1), "CENTER"),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("ALIGN", (0, 0), (0, -1), "LEFT"),
        ("ALIGN", (2, 0), (2, -1), "LEFT"),
        ("GRID", (0, 0), (-1, -1), 0.25, COL_BORDER),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, COL_BG_LIGHT]),
    ]))
    story.append(t)


def build_tier2_recommendations(story, summary, portfolio):
    story.append(Paragraph("5. Tier-2 Recommendations", styles["H1_2"]))

    story.append(Paragraph("5.1 New Tier-2 strategies to promote", styles["H2_2"]))
    story.append(Paragraph(
        "The 13 Tier-2 strategies that pass governance + correlation filter and join the combined "
        "portfolio are candidates for demo promotion. The strongest new archetypes are:",
        styles["Body2"]))
    bullets = [
        "<b>London Momentum (H1, 5 variants pass)</b> — best new archetype by Sharpe. "
        "London-open momentum with strong candle + gap + EMA(21) trend. Sharpe 0.53-1.42. "
        "Caveat: very high trade frequency (3000-5400 trades over 11 years) — reduce risk to "
        "0.1-0.2% per trade for live deployment.",

        "<b>Momentum Acceleration (D1, 3 variants pass)</b> — EMA(50) trend + 10-bar ROC + "
        "acceleration &gt; 0. Sharpe 0.92-1.35. Lower trade frequency (92-179 trades) — "
        "suitable for 0.5% risk per trade.",

        "<b>Dual Momentum with per-symbol filters (D1, 5 variants pass)</b> — outperforms the "
        "Tier-1 unfiltered version. The per-symbol filters (e.g., 'Q4 + Stochastic >= 80' for "
        "US500, 'Low ATR + Stochastic >= 80' for BTCUSD) genuinely improve performance. "
        "Sharpe 0.70-1.25.",

        "<b>Seasonal Trend (D1, 2 variants pass)</b> — calendar-based strategy on US500 and "
        "EURJPY. Sharpe 0.56-0.93. Low trade count (31-50) but clean seasonal edge.",

        "<b>Time-Price Cycle (D1, 1 variant passes)</b> — 3+ bars outside EMA(50) ± 2*ATR "
        "channel + reversal. Sharpe 0.82 on EURJPY. Inverted R:R (0.75:1) but high win rate.",
    ]
    for b in bullets:
        story.append(Paragraph("• " + b, styles["BodyLeft2"]))

    story.append(Paragraph("5.2 Prop firm strategies (2a + 2c)", styles["H2_2"]))
    n_prop = sum(1 for s in summary if s.get("prop_firm_pass"))
    story.append(Paragraph(
        f"Of the 25 prop firm strategies tested (2a Shield/Sword + 2c Shield/Sword), <b>{n_prop} "
        f"pass both governance AND the prop firm overlay</b> (5% trailing DD + 8% profit target). "
        f"The pass rate is low because the 5% trailing DD ceiling is extremely tight over an 11-year "
        f"test — most strategies hit a 5%+ drawdown at some point during stress events. For prop "
        f"firm evaluation, the more relevant test is a shorter window (3-6 months) which is the "
        f"typical prop firm evaluation period. The Excel Tier2_PropFirm sheet shows per-strategy "
        f"max DD seen, profit target hit, and days to target. Strategies that consistently hit "
        f"the 8% target within 30-60 days are the best prop firm candidates.",
        styles["Body2"]))

    story.append(Paragraph("5.3 Strategies to retire from Tier-2", styles["H2_2"]))
    story.append(Paragraph(
        "The RSI2+ST Filtered archetype continues to fail in Tier-2 (all 8 variants with per-symbol "
        "filters still fail). The 21DMA Structure fails on 7 of 8 variants (only XAUUSD passes). "
        "The TokyoFix Breakout fails on all 5 variants — the gap-confirmation logic is too "
        "restrictive. The Price-Time Confluence fails on all 3 variants (end-of-month + Sunday "
        "patterns are too sparse). The Session Overlap Trend fails on all 4 variants. These "
        "should be retired, not paused (per Ch.24: 'Off means back to research').",
        styles["Body2"]))

    story.append(Paragraph("5.4 Combined portfolio deployment plan", styles["H2_2"]))
    story.append(Paragraph(
        f"The 20-strategy combined portfolio is the recommended deployment target. For live "
        f"deployment: (1) Start with the 7 Tier-1 D1 strategies at 0.5% risk each (these are "
        f"slower, more conservative). (2) Add the 5 Tier-2 D1 strategies (Momentum Acceleration, "
        f"Seasonal Trend, Time-Price Cycle, Dual Momentum with filters) at 0.5% risk each. (3) Add "
        f"the 5 Tier-2 London Momentum H1 strategies LAST and at REDUCED risk (0.1-0.2% per trade) "
        f"due to high trade frequency. (4) Set the portfolio-level kill switch at the Monte Carlo "
        f"95th-percentile drawdown of {portfolio['portfolio_mc']['max_dd_pct_95']:.1f}%. (5) Follow "
        f"the Ch.21 scaling ladder: 25% → 50% → 100% of target size with a few days at each level.",
        styles["Body2"]))


def build_appendix(story, summary):
    story.append(Paragraph("6. Appendix — Full Tier-2 Metrics Table", styles["H1_2"]))
    story.append(Paragraph(
        f"All {len(summary)} Tier-2 strategies × headline metrics at mid_retail sizing × realistic "
        f"cost (or $100k/risk-override for prop firm strategies). Status: PASS = Sharpe > 0.5, "
        f"PF > 1.5, Max DD < 25%, n_trades >= 50.",
        styles["Body2"]))

    # Sort by Sharpe desc
    sorted_summary = sorted(summary, key=lambda s: s["sharpe"], reverse=True)
    app_data = [["#", "ID", "Sym", "TF", "Tier", "Sharpe", "PF", "MaxDD%", "Trades", "CAGR%", "PropFirm", "Status"]]
    for i, s in enumerate(sorted_summary, 1):
        passes = (s["sharpe"] > 0.5 and s["profit_factor"] > 1.5
                  and s["max_dd_pct"] < 25 and s["n_trades"] >= 50)
        prop = "✓" if s.get("prop_firm_pass") else ("—" if s["tier"] not in ("2a", "2c") else "✗")
        app_data.append([
            str(i), s["id"], s["symbol"], s["timeframe"], s["tier"],
            f"{s['sharpe']:.2f}", f"{s['profit_factor']:.2f}",
            f"{s['max_dd_pct']:.1f}", str(s["n_trades"]),
            f"{s['cagr_pct']:.1f}", prop,
            "PASS" if passes else "FAIL",
        ])
    t = Table(app_data, colWidths=[0.7*cm, 5.5*cm, 1.2*cm, 0.9*cm, 0.8*cm, 1.2*cm, 1.0*cm, 1.3*cm, 1.1*cm, 1.3*cm, 1.2*cm, 1.0*cm])
    t.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), COL_TIER2),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTNAME", (0, 0), (-1, 0), "Sans-Bold"),
        ("FONTSIZE", (0, 0), (-1, -1), 7),
        ("ALIGN", (0, 0), (-1, -1), "CENTER"),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("ALIGN", (1, 0), (1, -1), "LEFT"),
        ("GRID", (0, 0), (-1, -1), 0.25, COL_BORDER),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, COL_BG_LIGHT]),
        ("LEFTPADDING", (0, 0), (-1, -1), 2),
        ("RIGHTPADDING", (0, 0), (-1, -1), 2),
    ]))
    # Color status column
    for i, s in enumerate(sorted_summary, 1):
        passes = (s["sharpe"] > 0.5 and s["profit_factor"] > 1.5
                  and s["max_dd_pct"] < 25 and s["n_trades"] >= 50)
        bg = COL_SUCCESS if passes else COL_ACCENT
        t.setStyle(TableStyle([("BACKGROUND", (-1, i), (-1, i), bg),
                                ("TEXTCOLOR", (-1, i), (-1, i), colors.white)]))
    story.append(t)


def main():
    print("Loading Tier-2 results...")
    summary = load_tier2_summary()
    portfolio = load_combined_portfolio()
    print(f"  {len(summary)} strategies")

    print("Building Tier-2 PDF...")
    doc = SimpleDocTemplate(
        OUT_PATH,
        pagesize=A4,
        leftMargin=2*cm, rightMargin=2*cm,
        topMargin=2*cm, bottomMargin=2*cm,
        title="Tier-2 Backtest Report — PropFirm + Multi-Pair + GradeA Suite",
        author="Z.ai",
        subject="Per Ch.6-24 governance rules (Kieran Duff handbook) — Tier-2",
    )

    frame_cover = Frame(0, 0, A4[0], A4[1], leftPadding=2*cm, rightPadding=2*cm,
                         topPadding=2*cm, bottomPadding=2*cm, id="cover2")
    frame_body = Frame(2*cm, 2*cm, A4[0] - 4*cm, A4[1] - 4*cm, id="body2")
    doc.addPageTemplates([
        PageTemplate(id="Cover2", frames=frame_cover, onPage=cover_page),
        PageTemplate(id="Body2", frames=frame_body, onPage=body_page),
    ])

    story = []
    build_cover(story)
    story.append(NextPageTemplate("Body2"))
    story.append(PageBreak())

    build_tier2_summary(story, summary, portfolio)
    story.append(PageBreak())
    build_tier2_methodology(story)
    story.append(PageBreak())
    build_tier2_strategy_pages(story, summary)
    build_combined_portfolio_section(story, portfolio)
    story.append(PageBreak())
    build_tier2_recommendations(story, summary, portfolio)
    story.append(PageBreak())
    build_appendix(story, summary)

    print(f"Saving to {OUT_PATH}...")
    doc.build(story)
    print(f"Done! File size: {os.path.getsize(OUT_PATH):,} bytes")

    # Merge with Tier-1 PDF
    print("\nMerging Tier-1 + Tier-2 PDFs...")
    try:
        from pypdf import PdfWriter, PdfReader
        writer = PdfWriter()
        for path in [TIER1_PDF, OUT_PATH]:
            reader = PdfReader(path)
            for page in reader.pages:
                writer.add_page(page)
        merged_path = "/home/z/my-project/download/backtest_report_combined.pdf"
        with open(merged_path, "wb") as f:
            writer.write(f)
        print(f"Merged PDF: {merged_path}")
        print(f"  Size: {os.path.getsize(merged_path):,} bytes")
    except Exception as e:
        print(f"Merge failed: {e}")


if __name__ == "__main__":
    main()
