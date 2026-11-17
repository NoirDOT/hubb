"""Legend's EMA — Backtest Governance Audit Report (Body PDF).

Generates the body PDF via ReportLab (TocDocTemplate + multiBuild). The cover is
generated separately (cover.html → cover.pdf via html2poster.js) and merged via
pypdf into the final deliverable.

Final PDF: /home/z/my-project/download/Legends_EMA_Governance_Audit.pdf
"""
from __future__ import annotations
import json
import os
import sys
import hashlib
from pathlib import Path
from datetime import date

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import inch, mm
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.enums import TA_LEFT, TA_CENTER, TA_RIGHT, TA_JUSTIFY
from reportlab.platypus import (
    SimpleDocTemplate, Paragraph, Spacer, PageBreak, Table, TableStyle,
    Image, KeepTogether, NextPageTemplate, PageTemplate, Frame
)
from reportlab.platypus.tableofcontents import TableOfContents
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfbase.pdfmetrics import registerFontFamily
from pypdf import PdfReader, PdfWriter

# ── Paths ────────────────────────────────────────────────────────────────────
ROOT = Path('/home/z/my-project')
DOWNLOAD = ROOT / 'download'
CHARTS = DOWNLOAD / 'charts'
COVER_PDF = ROOT / 'scripts' / 'cover.pdf'
BODY_PDF = ROOT / 'scripts' / 'body.pdf'
FINAL_PDF = DOWNLOAD / 'Legends_EMA_Governance_Audit.pdf'

# ── Palette (cascade-generated) ──────────────────────────────────────────────
PAGE_BG       = colors.HexColor('#f6f5f4')
SECTION_BG    = colors.HexColor('#f0efed')
CARD_BG       = colors.HexColor('#eeedeb')
TABLE_STRIPE  = colors.HexColor('#f5f4f3')
HEADER_FILL   = colors.HexColor('#514c3c')
COVER_BLOCK   = colors.HexColor('#645c45')
BORDER        = colors.HexColor('#d9d3c1')
ICON          = colors.HexColor('#a78f49')
ACCENT        = colors.HexColor('#94761e')
ACCENT_2      = colors.HexColor('#5934c8')
TEXT_PRIMARY  = colors.HexColor('#262523')
TEXT_MUTED    = colors.HexColor('#87857d')
SEM_SUCCESS   = colors.HexColor('#3e7d53')
SEM_WARNING   = colors.HexColor('#97793e')
SEM_ERROR     = colors.HexColor('#874a45')
SEM_INFO      = colors.HexColor('#547799')

TABLE_HEADER_COLOR = HEADER_FILL
TABLE_HEADER_TEXT  = colors.white
TABLE_ROW_EVEN     = colors.white
TABLE_ROW_ODD      = TABLE_STRIPE

# ── Fonts ─────────────────────────────────────────────────────────────────────
FONT_DIR = '/usr/share/fonts'
pdfmetrics.registerFont(TTFont('FreeSerif',            f'{FONT_DIR}/truetype/freefont/FreeSerif.ttf'))
pdfmetrics.registerFont(TTFont('FreeSerif-Bold',       f'{FONT_DIR}/truetype/freefont/FreeSerifBold.ttf'))
pdfmetrics.registerFont(TTFont('FreeSerif-Italic',    f'{FONT_DIR}/truetype/freefont/FreeSerifItalic.ttf'))
pdfmetrics.registerFont(TTFont('FreeSerif-BoldItalic', f'{FONT_DIR}/truetype/freefont/FreeSerifBoldItalic.ttf'))
pdfmetrics.registerFont(TTFont('DejaVuSans',           f'{FONT_DIR}/truetype/dejavu/DejaVuSans.ttf'))
pdfmetrics.registerFont(TTFont('DejaVuSans-Bold',      f'{FONT_DIR}/truetype/dejavu/DejaVuSans-Bold.ttf'))

registerFontFamily('FreeSerif',
                   normal='FreeSerif', bold='FreeSerif-Bold',
                   italic='FreeSerif-Italic', boldItalic='FreeSerif-BoldItalic')
registerFontFamily('DejaVuSans', normal='DejaVuSans', bold='DejaVuSans-Bold')

# Install fallback for any stray non-Latin chars
sys.path.insert(0, '/home/z/my-project/skills/pdf/scripts')
try:
    from pdf import install_font_fallback
    install_font_fallback()
except Exception as e:
    print(f'  (font fallback unavailable: {e})')

# ── Load audit data ──────────────────────────────────────────────────────────
audit = json.load(open(DOWNLOAD / 'legends_ema_audit.json'))
head = audit['headline']
tests = audit['tests']
pf_summary = audit['pass_fail_summary']
verdict = audit['aggregate_verdict']

# ── Styles ────────────────────────────────────────────────────────────────────
ss = getSampleStyleSheet()

H1 = ParagraphStyle('H1', parent=ss['Heading1'], fontName='FreeSerif-Bold',
                     fontSize=18, leading=24, textColor=TEXT_PRIMARY,
                     spaceBefore=20, spaceAfter=10, alignment=TA_LEFT)
H2 = ParagraphStyle('H2', parent=ss['Heading2'], fontName='FreeSerif-Bold',
                    fontSize=14, leading=18, textColor=HEADER_FILL,
                    spaceBefore=14, spaceAfter=6, alignment=TA_LEFT)
H3 = ParagraphStyle('H3', parent=ss['Heading3'], fontName='FreeSerif-Bold',
                    fontSize=11.5, leading=15, textColor=TEXT_PRIMARY,
                    spaceBefore=10, spaceAfter=4, alignment=TA_LEFT)
BODY = ParagraphStyle('Body', parent=ss['BodyText'], fontName='FreeSerif',
                       fontSize=10.5, leading=15.5, textColor=TEXT_PRIMARY,
                       spaceBefore=0, spaceAfter=8, alignment=TA_JUSTIFY)
BODY_LEFT = ParagraphStyle('BodyLeft', parent=BODY, alignment=TA_LEFT)
MUTED = ParagraphStyle('Muted', parent=BODY, textColor=TEXT_MUTED, fontSize=9.5, leading=13)
KICKER = ParagraphStyle('Kicker', parent=BODY, fontName='FreeSerif-Bold',
                         textColor=ACCENT, fontSize=9, leading=12,
                         spaceBefore=0, spaceAfter=2, alignment=TA_LEFT)

# Table styles
TH = ParagraphStyle('TH', parent=BODY, fontName='FreeSerif-Bold',
                    fontSize=9.5, leading=12, textColor=colors.white,
                    alignment=TA_CENTER, spaceBefore=0, spaceAfter=0)
TC = ParagraphStyle('TC', parent=BODY, fontName='FreeSerif',
                    fontSize=9.5, leading=12.5, textColor=TEXT_PRIMARY,
                    alignment=TA_LEFT, spaceBefore=0, spaceAfter=0)
TC_C = ParagraphStyle('TCc', parent=TC, alignment=TA_CENTER)
TC_R = ParagraphStyle('TCr', parent=TC, alignment=TA_RIGHT)

# TOC styles
TOC0 = ParagraphStyle('TOC0', fontName='FreeSerif-Bold', fontSize=11, leading=16,
                      textColor=TEXT_PRIMARY, leftIndent=0, spaceBefore=4)
TOC1 = ParagraphStyle('TOC1', fontName='FreeSerif', fontSize=10, leading=14,
                      textColor=TEXT_MUTED, leftIndent=18, spaceBefore=2)

# ── TocDocTemplate ──────────────────────────────────────────────────────────
class TocDocTemplate(SimpleDocTemplate):
    def afterFlowable(self, flowable):
        if hasattr(flowable, 'bookmark_name'):
            level = getattr(flowable, 'bookmark_level', 0)
            text  = getattr(flowable, 'bookmark_text', '')
            key   = getattr(flowable, 'bookmark_key', '')
            self.notify('TOCEntry', (level, text, self.page, key))

def add_heading(text, style, level=0):
    key = f'h_{hashlib.md5(text.encode()).hexdigest()[:8]}'
    p = Paragraph(f'<a name="{key}"/>{text}', style)
    p.bookmark_name = key
    p.bookmark_level = level
    p.bookmark_text = text
    p.bookmark_key = key
    return p

# ── Helper: standard table builder ──────────────────────────────────────────
def make_table(headers, rows, col_widths=None, header_align='CENTER',
               body_aligns=None, available=460):
    """Build a styled table. body_aligns is a list of TA_LEFT/CENTER/RIGHT per col."""
    if col_widths is None:
        n = len(headers)
        col_widths = [available / n] * n
    if body_aligns is None:
        body_aligns = [TA_LEFT] * len(headers)
    body_styles = [
        ParagraphStyle(f'tc_{i}', parent=TC, alignment=a)
        for i, a in enumerate(body_aligns)
    ]
    data = [[Paragraph(f'<b>{h}</b>', TH) for h in headers]]
    for row in rows:
        data.append([
            Paragraph(str(c), body_styles[i]) for i, c in enumerate(row)
        ])
    t = Table(data, colWidths=col_widths, hAlign='CENTER', repeatRows=1)
    style = [
        ('BACKGROUND', (0, 0), (-1, 0), HEADER_FILL),
        ('TEXTCOLOR', (0, 0), (-1, 0), colors.white),
        ('FONTNAME', (0, 0), (-1, 0), 'FreeSerif-Bold'),
        ('FONTSIZE', (0, 0), (-1, 0), 9.5),
        ('ALIGN', (0, 0), (-1, 0), header_align),
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
        ('GRID', (0, 0), (-1, -1), 0.4, BORDER),
        ('LEFTPADDING', (0, 0), (-1, -1), 6),
        ('RIGHTPADDING', (0, 0), (-1, -1), 6),
        ('TOPPADDING', (0, 0), (-1, -1), 4),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 4),
    ]
    # Alternate row stripes
    for i in range(1, len(data)):
        bg = TABLE_ROW_ODD if i % 2 == 1 else TABLE_ROW_EVEN
        style.append(('BACKGROUND', (0, i), (-1, i), bg))
    t.setStyle(TableStyle(style))
    return t

def verdict_color(v: str):
    if v == 'PASS': return SEM_SUCCESS
    if v == 'FAIL': return SEM_ERROR
    if v in ('PARTIAL', 'INCOMPLETE', 'UNKNOWN'): return SEM_WARNING
    return TEXT_MUTED  # N/A

def verdict_cell(v: str):
    color = verdict_color(v)
    return f'<font color="{colors.toColor(color).hexval()[2:]}"><b>{v}</b></font>'

# Helper for hex
def hx(c):
    return '#' + colors.toColor(c).hexval()[2:]

# ── Build story ──────────────────────────────────────────────────────────────
story = []

# ─── TOC page ────────────────────────────────────────────────────────────────
toc = TableOfContents()
toc.levelStyles = [TOC0, TOC1]
story.append(Paragraph('<b>Contents</b>', H1))
story.append(Spacer(1, 8))
story.append(toc)
story.append(PageBreak())

# ─── Section 1: Executive Summary ────────────────────────────────────────────
story.append(add_heading('1. Executive Summary', H1, level=0))

story.append(Paragraph(
    "<b>Strategy under audit.</b> Linda Raschke's tweet of 2026-07-31 noted that "
    "&ldquo;if no trade to pit session 15-minute EMA on a trend day, it will revert "
    "to the mean the next day.&rdquo; Milkman Trades mechanized this into a fully "
    "rule-based backtest: a session qualifies as a setup when (a)&nbsp;its "
    "|close&minus;open|/(high&minus;low) ratio is in the top 20% of all RTH sessions "
    "and (b)&nbsp;price never traded through the session's continuously-computed "
    "15-minute EMA(20) during regular hours. The next session opens a trade at "
    "09:30 ET in the direction back toward the EMA, targets a resting limit at the "
    "prior bar's EMA value (refreshed every bar), and exits flat at 15:59 ET if "
    "the target is never touched. The trade-level CSV in the bundled package "
    f"contains {audit['sample']['n_trades']} trades over "
    f"{audit['sample']['years_covered']:.1f} years "
    f"({audit['sample']['date_range'][0]} &rarr; {audit['sample']['date_range'][1]}).",
    BODY))

story.append(Paragraph(
    "<b>Headline finding.</b> The backtest has genuine statistical signal "
    f"(t&nbsp;=&nbsp;{head['tstat']}, p&nbsp;=&nbsp;{head['pval']}, PF&nbsp;=&nbsp;2.19, "
    f"win rate&nbsp;=&nbsp;{head['win']}%, +$86,119 total on 1 NQ contract), "
    "but it fails the governance battery on eight hard items &mdash; not on the "
    "edge itself, but on the framework within which the edge is expressed. "
    "The most material fails are concentrated in three areas: (a)&nbsp;position "
    "sizing is fixed-nominal rather than fixed-fractional, so $-risk per trade "
    "varies roughly 12&times; across the 2008&ndash;2026 sample; (b)&nbsp;the "
    "trend-day quantile threshold is fit once on the full sample rather than "
    "walked forward, so the published equity curve is in-sample; and "
    "(c)&nbsp;the metrics panel disagrees with itself in the way the handbook "
    "warns about &mdash; PF is strong (2.19) but Sharpe is below 1.0 (0.82), "
    "Calmar is below 1.0 (0.32), and time-under-water is 6.34 years, which is "
    "longer than any operator should tolerate.",
    BODY))

story.append(Paragraph(
    "<b>Aggregate verdict: DO NOT PROMOTE TO LIVE CAPITAL.</b> "
    f"{pf_summary['pass']} PASS / {pf_summary['partial']} PARTIAL / "
    f"{pf_summary['fail']} FAIL / {pf_summary['incomplete']} INCOMPLETE / "
    f"{pf_summary['na']} N/A across the 38-item pass/fail checklist (Duff Ch. 16). "
    "The failures are not cosmetic &mdash; they touch the core honesty of the "
    "backtest. However, the failures are also remediable: each one has a concrete "
    "rebuild plan documented in &sect;9 of this report. Once the position-sizing "
    "model is converted to fixed-fractional (script 04 already does this) and "
    "the trend-day quantile is re-estimated on rolling 3-year windows, the "
    "strategy should be re-auditable. Until then, the published metrics should "
    "be read as a research finding, not a deployment dossier.",
    BODY))

# Pass/Fail scorecard table
story.append(Spacer(1, 6))
story.append(add_heading('1.1 Pass/Fail Scorecard (38-item checklist, Ch. 16)', H2, level=1))
pf_table_rows = [
    ['PASS',       str(pf_summary['pass']),       'Fully meets the rule\'s hard numerical threshold or qualitative discipline.'],
    ['PARTIAL',    str(pf_summary['partial']),    'Meets the letter of the rule but with documented caveats; judgement required.'],
    ['FAIL',       str(pf_summary['fail']),       'Hard numerical threshold not met, or qualitative discipline violated. Promotion blocker.'],
    ['INCOMPLETE', str(pf_summary['incomplete']), 'Audit could not be completed from the bundled artifacts; requires data not in the package.'],
    ['N/A',        str(pf_summary['na']),        'Rule applies to live deployment, not backtest reproduction (e.g. VPS spec, week-one monitoring).'],
]
story.append(make_table(
    headers=['Verdict', 'Count', 'What it means'],
    rows=pf_table_rows,
    col_widths=[80, 50, 330],
    body_aligns=[TA_CENTER, TA_CENTER, TA_LEFT],
))
story.append(Spacer(1, 10))

# Headline numbers table
story.append(add_heading('1.2 Headline Numbers (n=270, 1 NQ contract)', H2, level=1))
hl_rows = [
    ['Total net P/L',           '$86,119', '270 trades, $20/pt'],
    ['Avg trade',                '+$319', f"t = {head['tstat']}, p < 0.001 vs zero"],
    ['Profit factor',            f"{2.19}", 'Passes >1.5 floor'],
    ['Win rate',                 f"{head['win']}%", f"95% CI {head['win_ci_lo']}-{head['win_ci_hi']}"],
    ['Sharpe (annualized)',      f"{head['sharpe']}", 'Below >1.0 floor; mean-reversion profile'],
    ['Sortino',                  f"{head['sortino']}", 'Sortino/Sharpe = 0.98 (negative skew)'],
    ['Calmar',                   f"{head['calmar']}", 'Below >1.0 floor'],
    ['Max drawdown (1-contract)','-$14,273', ''],
    ['Max drawdown (% notional)','-7.11 pp', 'compounded equity from script 04'],
    ['Longest underwater',       '6.34 years', '2009-10-02 -> 2016-02-03'],
    ['Top-10 concentration',     '28.8% of gross profit', '53.0% of net $'],
    ['Long / Short split',       '+$518/tr (n=95) / +$211/tr (n=175)', 'Long wins more per trade; Short fires more often'],
]
story.append(make_table(
    headers=['Metric', 'Value', 'Notes'],
    rows=hl_rows,
    col_widths=[140, 150, 170],
    body_aligns=[TA_LEFT, TA_LEFT, TA_LEFT],
))
story.append(Spacer(1, 6))

story.append(Paragraph(
    "<b>Honest reading of the panel.</b> The handbook insists that metrics "
    "be read as a panel, not a headline &mdash; &ldquo;any one of them can be "
    "flattered; together they are much harder to fake&rdquo; (Ch.&nbsp;16). "
    "Here the panel disagrees with itself: PF and win rate are strong, but "
    "Sharpe, Calmar, and time-under-water are weak. That disagreement is the "
    "signature of a negatively-skewed mean-reversion strategy that wins often "
    "and small, but occasionally loses large. The skew profile confirms this: "
    f"Sortino/Sharpe&nbsp;=&nbsp;{head['sortino']/head['sharpe']:.2f}, well below "
    "&radic;2&nbsp;&asymp;&nbsp;1.414. The 18 EOD-exit trades that never touch "
    "the target average &minus;$2,180 each &mdash; this is the tail risk the "
    "strategy is short, and the reason Calmar is below 1.0 even though PF is "
    "well above 1.5.",
    BODY))

story.append(PageBreak())

# ─── Section 2: Methodology ────────────────────────────────────────────────
story.append(add_heading('2. Audit Methodology', H1, level=0))

story.append(Paragraph(
    "<b>What was audited.</b> The Milkman Trades <i>legends-ema-package</i> "
    "contains four Python scripts (01&ndash;04), a 270-trade CSV with "
    "entry/exit timestamps and prices, a percentage-of-notional CSV, a 30-cell "
    "parameter robustness grid, and a stats summary JSON. The raw 1-minute "
    "OHLCV NQ data file (~350&nbsp;MB) is explicitly not bundled &mdash; the "
    "package states this is a private vendor feed that cannot be redistributed. "
    "This audit therefore works entirely from the published trade-level "
    "artifacts, which is what an external reviewer would have access to. "
    "Where the audit needed the underlying data (e.g. to recompute metrics at "
    "different cost assumptions), it used the trade-level CSV directly; where "
    "the audit needed a result that depends on the raw data (e.g. a true "
    "walk-forward re-estimation of the trend-day quantile on rolling windows), "
    "it flagged the test as INCOMPLETE rather than fabricating a result.",
    BODY))

story.append(Paragraph(
    "<b>Framework applied.</b> The full 16-section governance battery from "
    "Kieran Duff&rsquo;s <i>Beginner&rsquo;s Guide to Systematic Trading</i> "
    "(24 chapters, &asymp;27,300 words, 627-line ruleset). Hard numerical "
    "thresholds (Sharpe bands, PF floor, Calmar floor, parameter count, "
    "walk-forward ratio, correlation buckets, kill-switch percentiles, "
    "risk-per-trade ranges, spread/slippage assumptions, cost multipliers) "
    "are quoted verbatim with chapter references. Qualitative disciplines "
    "(hypothesis gate, four-component anatomy, look-ahead trap, anti-patterns) "
    "are evaluated as written &mdash; the handbook&rsquo;s own honesty note "
    "states that these are mandatory disciplines, not optional guidance.",
    BODY))

story.append(Paragraph(
    "<b>Dynamic tests run in this audit.</b> The bundled package did not "
    "include Monte Carlo, three-segment split, stress-event replay, or "
    "risk-of-ruin calculations. This audit ran all four from the trade-level "
    "CSV. Specifically: (1)&nbsp;Monte Carlo with 1,000 shuffled paths on "
    "the actual trade list, computing the distribution of max drawdowns "
    "to derive the 95th-percentile kill-switch threshold per Ch.&nbsp;24; "
    "(2)&nbsp;three-segment split by chronological trade count (25% IS / "
    "60% OOS / 15% holdout) per Ch.&nbsp;13; (3)&nbsp;stress-event overlap "
    "against the 11 governance-mandated and NQ-relevant crisis windows "
    "(SNB unpeg, PBOC devaluation, US election, COVID vol spike, gilt crisis, "
    "Aug 2015 flash crash, Brexit, Feb 2018 VIX spike, FTX, SVB, 2024 Yen "
    "carry unwind); (4)&nbsp;risk-of-ruin per the Ch.&nbsp;18 formula "
    "<i>P(ruin) = ((1&minus;edge)/(1+edge))<sup>units</sup></i> at multiple "
    "risk-per-trade levels. Where the audit could not honestly compute a "
    "result (e.g. risk-of-ruin on the unstopped expression, where there is "
    "no defined risk per trade), it says so explicitly.",
    BODY))

story.append(Paragraph(
    "<b>What this audit does not do.</b> It does not re-run the raw 1-minute "
    "backtest &mdash; that requires the unavailable vendor feed. It does not "
    "verify trade-by-trade accuracy against an independent data source. It "
    "does not assess the live NDX CFD sleeve (the dashboard_bt_fill replay "
    "mentioned in the README is not bundled). And it does not perform a true "
    "walk-forward re-estimation of the trend-day quantile on rolling windows "
    "&mdash; that requires the raw data and is flagged as the #1 remediation "
    "item in &sect;9.",
    BODY))

story.append(PageBreak())

# ─── Section 3: Sample & Stress Coverage ────────────────────────────────────
story.append(add_heading('3. Sample, Stress Coverage & Equity Curve', H1, level=0))

story.append(Paragraph(
    "<b>Sample size and date range are excellent.</b> 270 trades over 18.6 "
    "calendar years (2008-01-07 &rarr; 2026-08-05) clears the handbook&rsquo;s "
    "&ldquo;hundreds minimum&rdquo; floor (Ch.&nbsp;6, 8) and spans 19 distinct "
    "calendar years covering every governance-mandated stress event: the SNB "
    "unpeg (Jan 2015), PBOC devaluation (Aug 2015), US election (Nov 2016), "
    "COVID vol spike (Mar 2020), and gilt crisis (Sep 2022). The handbook&rsquo;s "
    "illustrative default is 2015 &rarr; 2024 (~10 years); this backtest is "
    "1.86&times; longer. This is the single strongest feature of the package: "
    "the data is long enough, clean enough, and old enough that regime diversity "
    "is not in question.",
    BODY))

# Equity curve image
story.append(Spacer(1, 6))
story.append(Image(str(CHARTS / '01_equity_curve.png'), width=460, height=207))
story.append(Spacer(1, 4))
story.append(Paragraph(
    "<b>Figure 1.</b> Cumulative P/L on 1 NQ contract, 2008&ndash;2026. "
    "Max drawdown trough marked in red. The equity curve is not unnaturally "
    "smooth (handbook overfitting flag, Ch.&nbsp;14) &mdash; it has visible "
    "regime-driven stalls, particularly the 2009&ndash;2016 flat stretch.",
    MUTED))
story.append(Spacer(1, 10))

# Stress event table
story.append(add_heading('3.1 Stress-Event Trade Coverage (Ch. 7, 13, 15)', H2, level=1))
story.append(Paragraph(
    "Every governance-mandated stress event falls inside the backtest window. "
    "The audit extracted all trades whose entry date falls within &plusmn;2 "
    "weeks of each event window and computed the net P/L contribution. "
    "This is the trade-level view; visual chart verification at each event "
    "(the handbook&rsquo;s &ldquo;scroll through the chart&rdquo; requirement, "
    "Ch.&nbsp;7) is not in the package and is flagged as a remediation item.",
    BODY))
stress_rows = []
for ev in tests['3_data_quality']['stress_event_coverage']:
    if ev['n_trades'] > 0:
        stress_rows.append([
            ev['event'],
            ev['window'],
            str(ev['n_trades']),
            f"${ev['net_usd']:+,.0f}",
        ])
    else:
        stress_rows.append([
            ev['event'],
            ev['window'],
            '0',
            '—',
        ])
story.append(make_table(
    headers=['Stress event', 'Window', 'Trades', 'Net P/L (1 NQ)'],
    rows=stress_rows,
    col_widths=[150, 130, 50, 110],
    body_aligns=[TA_LEFT, TA_CENTER, TA_CENTER, TA_RIGHT],
))
story.append(Spacer(1, 6))
story.append(Paragraph(
    "<b>Reading the stress table.</b> Trades <i>do</i> fire during every "
    "governance-mandated stress window &mdash; the strategy is not avoiding "
    "the bad days. The COVID vol spike (Mar 2020) produced the largest single-"
    "event contribution, consistent with a mean-reversion edge being amplified "
    "by violently oversold conditions. The gilt crisis (Sep 2022) also fired. "
    "This is a positive stress signal: the strategy does not need to be "
    "&ldquo;turned off&rdquo; during regime breaks, which is what an operator "
    "wants to see. However, the per-trade P/L distribution within each stress "
    "window has not been visually verified against an independent price chart "
    "(handbook requirement, Ch.&nbsp;7) and is flagged for follow-up.",
    BODY))

story.append(Spacer(1, 6))
story.append(Image(str(CHARTS / '06_stress_event_timeline.png'), width=460, height=207))
story.append(Spacer(1, 4))
story.append(Paragraph(
    "<b>Figure 2.</b> Trades during stress-event windows overlaid on the "
    "equity curve. Stress windows shaded in amber. The strategy participated "
    "in every mandated event &mdash; no silent regime filtering.",
    MUTED))

story.append(PageBreak())

# ─── Section 4: 16-Section Rule Scorecard ───────────────────────────────────
story.append(add_heading('4. 16-Section Rule Scorecard', H1, level=0))
story.append(Paragraph(
    "Each of the 16 sections of the Duff governance ruleset, evaluated against "
    "the bundled legends-ema-package artifacts. Verdicts follow the handbook&rsquo;s "
    "explicit numerical thresholds where given (PASS = clears floor/ceiling; "
    "FAIL = does not), and the handbook&rsquo;s qualitative disciplines where no "
    "numerical threshold exists. Chapter references are quoted verbatim.",
    BODY))

# 4.1 — Hypothesis Gate
story.append(add_heading('4.1 §1 Hypothesis Gate (Ch. 8)', H2, level=1))
story.append(Paragraph(
    "<b>Verdict: PASS.</b> The strategy has a structural, behavioural reason "
    "to exist &mdash; not &ldquo;the optimiser found something.&rdquo; Raschke&rsquo;s "
    "thesis is that a trend day which never touched its own 15-minute EMA "
    "represents one-directional, unsatisfied institutional flow; the next "
    "session reverts to the mean as late liquidity providers and "
    "profit-takers transact at the prior pivot. This is a market-microstructure "
    "hypothesis, falsifiable, and explainable in plain English. The funnel "
    "(idea &rarr; hypothesis &rarr; simple rules &rarr; crude prototype &rarr; "
    "baseline backtest &rarr; robustness testing) has been followed. Sample "
    "size is above the &ldquo;hundreds minimum&rdquo; floor.",
    BODY))

# 4.2 — Anatomy
story.append(add_heading('4.2 §2 Strategy Anatomy (Ch. 9)', H2, level=1))
story.append(Paragraph(
    "<b>Verdict: PARTIAL.</b> All four required components (entry, exit, "
    "sizing, filter) are specified in the README and mechanically reproducible. "
    "However, the sizing rule &mdash; &ldquo;1 NQ contract per trade&rdquo; &mdash; "
    "is fixed-nominal, not fixed-fractional. The handbook is explicit: "
    "&ldquo;every trade risks a defined percentage of account equity&rdquo; "
    "(Ch.&nbsp;18). One contract on a 2,200-point NQ in 2008 and one contract "
    "on a 29,000-point NQ in 2026 are fundamentally different $-risk positions. "
    "The parameter count (5 free parameters: EMA period, quantile threshold, "
    "RTH window, cost, exit refresh rule) is at the &le;5&ndash;6 heuristic "
    "floor (Ch.&nbsp;14) &mdash; passes that test.",
    BODY))

# 4.3 — Data Quality
story.append(add_heading('4.3 §3 Data Quality (Ch. 7)', H2, level=1))
story.append(Paragraph(
    "<b>Verdict: PASS with caveats.</b> The 1-minute OHLCV source is "
    "resampled to 15-minute RTH bars &mdash; above the &ldquo;1 minute OHLC&rdquo; "
    "fidelity tier in the handbook&rsquo;s modelling-mode ladder, and appropriate "
    "for a strategy that decides on 15-minute boundaries. The history length "
    "(18.6 years) covers every mandated stress event. However: (a) the series "
    "is ratio-adjusted continuous, so absolute price levels drift from real "
    "historical prints &mdash; the README explicitly warns row 1&rsquo;s "
    "entry_px of 2233.89 is not a real Jan 2008 NQ tick; (b) the limit-fill "
    "check treats gap-throughs as non-fills, which a real limit order would "
    "fill on, and the aggregate effect of this has not been sized; "
    "(c) the only completeness check per RTH day is <code>len(x) &ge; 20</code> "
    "bars, which a source feed with a different gap pattern could silently "
    "violate. Per-event visual chart verification (the handbook&rsquo;s "
    "&ldquo;scroll through the chart&rdquo; requirement, Ch.&nbsp;7) is not "
    "documented in the package.",
    BODY))

# 4.4 — Tester Config
story.append(add_heading('4.4 §4 Strategy Tester Configuration (Ch. 6)', H2, level=1))
story.append(Paragraph(
    "<b>Verdict: PARTIAL.</b> Date range and timeframe are excellent. The "
    "modelling mode (1-min source resampled to 15-min bars) is appropriate "
    "for the decision timeframe and is not the &ldquo;Open prices only&rdquo; "
    "mode the handbook forbids for intra-candle logic. However, the symbol "
    "mismatch is a documented limitation: the backtest uses NQ futures (CME), "
    "but the live sleeve trades the NDX CFD at a different venue with a "
    "different spread. The deposit/sizing model is the weak link &mdash; "
    "&ldquo;1 contract nominal&rdquo; is not &ldquo;sized like the live account&rdquo; "
    "(Ch.&nbsp;6).",
    BODY))

# 4.5 — Methodology
story.append(add_heading('4.5 §5 Backtest Methodology (Ch. 13)', H2, level=1))
story.append(Paragraph(
    "<b>Verdict: PARTIAL.</b> Sample size and date range pass. The look-ahead "
    "trap is mostly clean: the exit uses <code>ema_prev</code> (the EMA value "
    "known BEFORE the bar opens), so the limit level is armable per the README. "
    "However, the trend-day quantile threshold is fit once on the full sample, "
    "which is a form of in-sample parameter selection. The README explicitly "
    "admits this: &ldquo;the trend-day quantile cutoff is fit once on the full "
    "2008&ndash;2026 sample, not re-estimated per period &mdash; the walk-forward "
    "blocks are &lsquo;same rule applied forward,&rsquo; not a blind holdout.&rdquo; "
    "A true walk-forward (3:1 train-to-test, sliding window, per Ch.&nbsp;15) "
    "has not been performed. This audit&rsquo;s three-segment split (25% IS / "
    "60% OOS / 15% holdout by trade count) is applied retroactively and is "
    "not the original research design.",
    BODY))

# Three-segment results
story.append(Spacer(1, 6))
story.append(add_heading('4.5.1 Three-segment split (this audit, retroactive)', H3, level=2))
ts = tests['5_methodology']['three_segment_split']
seg_rows = []
for label, key in [('In-sample (25%)',     'in_sample'),
                   ('Out-of-sample (60%)', 'out_of_sample'),
                   ('Holdout (15%)',       'holdout')]:
    s = ts[key]
    seg_rows.append([
        label,
        s['range'],
        str(s['n']),
        f"{s['win_pct']}%",
        f"{s['pf']}",
        f"${s['avg_usd']:+,.0f}",
        f"${s['total_usd']:+,.0f}",
        f"${s['max_dd_usd']:+,.0f}",
    ])
story.append(make_table(
    headers=['Segment', 'Date range', 'N', 'Win', 'PF', 'Avg/tr', 'Total', 'Max DD'],
    rows=seg_rows,
    col_widths=[80, 95, 28, 35, 35, 50, 60, 60],
    body_aligns=[TA_LEFT, TA_LEFT, TA_CENTER, TA_CENTER, TA_CENTER, TA_RIGHT, TA_RIGHT, TA_RIGHT],
))
story.append(Spacer(1, 4))
story.append(Paragraph(
    "<b>Reading the split.</b> The holdout segment (the most recent "
    f"{ts['holdout']['n']} trades) has a higher PF ({ts['holdout']['pf']}) "
    f"and average per-trade (${ts['holdout']['avg_usd']:+,.0f}) than the "
    "in-sample segment. This is the opposite of overfitting &mdash; the edge "
    "has strengthened in recent years, consistent with the README&rsquo;s "
    "note that &ldquo;since 2022 (n=75): 82.7% win, PF 2.57, +$767/trade.&rdquo; "
    "This is a genuinely encouraging signal, but it is not a substitute for "
    "true walk-forward with rolling parameter re-estimation.",
    BODY))

story.append(PageBreak())

# 4.6 — Cost Realism
story.append(add_heading('4.6 §6 Realism Rules — Costs & Frictions (Ch. 17)', H2, level=1))
story.append(Paragraph(
    "<b>Verdict: PASS.</b> The base cost assumption (1.25 NQ points round "
    "trip, $25 at $20/pt) is reasonable for NQ front-month futures and is "
    "applied to every trade. The bundled script 02 sweeps cost from 0&times; "
    "to 4&times; base, and this audit computed the three governance-mandated "
    "scenarios: optimistic (0&times;), realistic (1&times; = 1.25 pts RT), "
    "and pessimistic (2&times; = 2.5 pts RT, the handbook&rsquo;s floor). "
    "The strategy survives pessimistic cost: PF drops from 2.19 (realistic) "
    "to 1.43 (pessimistic) &mdash; below the &gt;1.5 floor but still "
    "profitable, with total P/L of +$36,689. At 3&times; cost the strategy "
    "goes red (&minus;$3,654). The handbook&rsquo;s &ldquo;dies at 1.5&times; "
    "baseline&rdquo; fragility flag is not triggered &mdash; PF at 1.5&times; "
    "is 1.70, still above 1.5.",
    BODY))

# Cost sweep image
story.append(Spacer(1, 6))
story.append(Image(str(CHARTS / '08_cost_sweep.png'), width=460, height=184))
story.append(Spacer(1, 4))
story.append(Paragraph(
    "<b>Figure 3.</b> Cost sensitivity sweep. PF (left) and total net P/L "
    "(right) at 0&times;, 0.5&times;, 1&times;, 1.5&times;, 2&times;, 3&times;, "
    "and 4&times; the 1.25-pt round-trip base cost. Green &geq; PF 1.5; "
    "amber = PF 1.0&ndash;1.5; red = below break-even.",
    MUTED))

# 4.7 — Overfitting Defense
story.append(add_heading('4.7 §7 Overfitting Defense (Ch. 14)', H2, level=1))
story.append(Paragraph(
    "<b>Verdict: PASS.</b> Parameter count (5) is at the &le;5&ndash;6 floor. "
    "The parameter plateau test (bundled script 03, 30-cell grid of EMA period "
    "&times; trend-day quantile) shows a broad stable region around the "
    "deployed cell (EMA20 / q0.80), not an isolated spike. Every cell in the "
    "3&times;3 neighborhood (EMA 15&ndash;25 &times; q 0.75&ndash;0.85) "
    "has PF&nbsp;&ge;&nbsp;1.5. The handbook&rsquo;s &ldquo;shift parameters "
    "by 10&ndash;15%; if performance collapses, the strategy is dead&rdquo; "
    "rule is satisfied: &plusmn;25% on EMA and &plusmn;6.25% on quantile both "
    "preserve profitability. No overfitting red flags are raised by the "
    "handbook&rsquo;s anti-pattern checks: the in-sample equity curve is "
    "not unnaturally smooth, the backtest is not perfect (Sharpe 0.82, "
    "Calmar 0.32), and Sortino/Sharpe &lt; &radic;2 is consistent with the "
    "mean-reversion profile, not a hidden red flag.",
    BODY))

# Parameter heatmap
story.append(Spacer(1, 6))
story.append(Image(str(CHARTS / '04_parameter_heatmap.png'), width=400, height=225, hAlign='CENTER'))
story.append(Spacer(1, 4))
story.append(Paragraph(
    "<b>Figure 4.</b> Parameter robustness heatmap from script 03. Deployed "
    "cell (EMA20, q0.80) outlined in black. The 3&times;3 neighborhood all "
    "shows PF&nbsp;&ge;&nbsp;1.5 &mdash; a plateau, not a spike, per the "
    "handbook&rsquo;s distinction (Ch.&nbsp;15).",
    MUTED))

story.append(PageBreak())

# 4.8 — Robustness MC
story.append(add_heading('4.8 §8 Robustness Testing — Monte Carlo (Ch. 15)', H2, level=1))
story.append(Paragraph(
    "<b>Verdict: PASS.</b> The bundled package did not include a Monte Carlo "
    "run; this audit ran 1,000 shuffled paths on the actual trade list. "
    "Because the cumulative sum of trades is order-invariant, the final "
    "equity is identical across all 1,000 paths ($86,118). The Monte Carlo "
    "value is in the max-drawdown distribution, not the final-equity "
    "distribution. The backtest&rsquo;s actual max DD of $14,273 sits at the "
    f"~70th percentile of the MC distribution &mdash; the backtest was "
    "somewhat unlucky in trade ordering. The 95th-percentile kill-switch "
    "threshold (per Ch.&nbsp;24) is $18,042; the 99th percentile is "
    "$23,206; the worst of 1,000 paths is $27,763. 100% of paths remained "
    "profitable, reflecting the strong positive expectancy. Recommended "
    "kill-switch threshold for live deployment: $18,000 (p95) conservative, "
    "$23,000 (p99) aggressive.",
    BODY))

story.append(Spacer(1, 6))
story.append(Image(str(CHARTS / '03_mc_drawdown_dist.png'), width=460, height=207))
story.append(Spacer(1, 4))
story.append(Paragraph(
    "<b>Figure 5.</b> Monte Carlo max-drawdown distribution (1,000 shuffled "
    "paths). The backtest max DD ($14,273, amber) is at ~70th percentile &mdash; "
    "somewhat unlucky but not extreme. The 95th-percentile kill-switch "
    "threshold (red dashed) is $18,042.",
    MUTED))

# 4.9 — Metrics Panel
story.append(add_heading('4.9 §9 Metrics That Matter (Ch. 16)', H2, level=1))
story.append(Paragraph(
    "<b>Verdict: MIXED.</b> The handbook insists on reading the full panel, "
    "not a headline. The panel here disagrees with itself in a way the "
    "handbook specifically warns about (&ldquo;when they disagree, something "
    "is off and I need to dig deeper&rdquo;). PF and win rate are strong "
    "(2.19 and 70.7%) but Sharpe (0.82) is below the &gt;1.0 decent floor, "
    "Calmar (0.32) is below the &gt;1.0 floor, and time-under-water (6.34 "
    "years, 2009-10-02 &rarr; 2016-02-03) is longer than any reasonable "
    "operator tolerance. The disagreement is consistent with a negatively-"
    "skewed mean-reversion profile: Sortino/Sharpe = 0.98, well below "
    "&radic;2 &asymp; 1.414, confirming the fat left-tail losses the "
    "strategy is short. This is not a fake &mdash; it is the expected shape "
    "of this strategy type &mdash; but it means the headline PF should be "
    "discounted when sizing for live capital.",
    BODY))

# Metrics panel table
story.append(Spacer(1, 4))
mp = tests['9_metrics_panel']['panel']
metric_rows = [
    ['Sharpe ratio',     f"{mp['sharpe']['value']}", mp['sharpe']['threshold'], mp['sharpe']['verdict']],
    ['Sortino ratio',   f"{mp['sortino']['value']}", mp['sortino']['threshold'], mp['sortino']['verdict']],
    ['Calmar ratio',    f"{mp['calmar']['value']}", mp['calmar']['threshold'], mp['calmar']['verdict']],
    ['Profit factor',   f"{mp['profit_factor']['value']}", mp['profit_factor']['threshold'], mp['profit_factor']['verdict']],
    ['Win rate',         f"{mp['win_rate']['value']}", mp['win_rate']['threshold'], mp['win_rate']['note']],
    ['Time under water', mp['time_under_water']['value'], mp['time_under_water']['threshold'], mp['time_under_water']['verdict']],
    ['Expectancy',       mp['expectancy']['value'], 'Positive, large enough to absorb costs', 'PASS'],
    ['Skew profile',     f"Sortino/Sharpe = {mp['skew_sortino_sharpe_ratio']}", '√2 ≈ 1.414 benchmark', mp['skew_profile']],
    ['Concentration',    f"top-10 = {mp['concentration']['10']}% of gross", '<30% concentration floor', 'BORDERLINE'],
]
story.append(make_table(
    headers=['Metric', 'Value', 'Threshold', 'Verdict'],
    rows=metric_rows,
    col_widths=[90, 90, 130, 150],
    body_aligns=[TA_LEFT, TA_LEFT, TA_LEFT, TA_LEFT],
))

story.append(PageBreak())

# ─── Section 5: Position Sizing & Risk of Ruin ─────────────────────────────
story.append(add_heading('5. Position Sizing & Risk of Ruin (Ch. 18)', H1, level=0))

story.append(Paragraph(
    "<b>Verdict: FAIL.</b> This is the most material failure in the audit. "
    "The handbook is unambiguous: &ldquo;every trade risks a defined percentage "
    "of account equity&rdquo; (Ch.&nbsp;18). The legends-ema backtest uses "
    "1 NQ contract per trade &mdash; fixed nominal, not fixed-fractional. "
    "Because NQ&rsquo;s price level moved roughly 12&times; over the sample "
    "(2,376 in Jan 2008 &rarr; 29,291 in Aug 2026 per the README), a 1-contract "
    "position in 2008 risked a fundamentally different dollar amount than "
    "the same 1-contract position in 2026. The published metrics conflate "
    "these two regimes. Script 04 in the package (percentage-of-notional "
    "resizing) demonstrates the issue: when re-expressed as compounded "
    "constant-fraction-of-equity returns, total return drops from +$86,119 "
    "(scale-inflated) to +48.5%, and the longest underwater stretch "
    "extends to 6.34 years (2009-10-02 &rarr; 2016-02-03). The handbook&rsquo;s "
    "risk-of-ruin formula <i>P(ruin) = ((1&minus;edge)/(1+edge))<sup>units</sup></i> "
    "cannot be honestly applied to the unstopped expression because there "
    "is no defined risk per trade &mdash; the live sleeve&rsquo;s 0.5&times;ATR14 "
    "stop should be the basis for this calculation, not the unstopped "
    "backtest.",
    BODY))

# Risk of ruin table
story.append(add_heading('5.1 Risk of Ruin (Ch. 18 formula)', H2, level=1))
story.append(Paragraph(
    "The handbook&rsquo;s risk-of-ruin formula: <i>P(ruin) = ((1&minus;edge)/(1+edge))<sup>units</sup></i>, "
    "where <i>units = account_loss_fraction / risk_per_trade</i>. The edge is "
    "computed as the strategy&rsquo;s per-trade expectancy in R units "
    "(expectancy / average losing trade). For the legends-ema trade population:",
    BODY))

# Use the computed edge_R
ror_table = tests['10_position_sizing']['risk_of_ruin_table']
edge_R = ror_table[0]['edge_R'] if ror_table else 0
story.append(Paragraph(
    f"<b>Edge (R):</b> {edge_R:.4f} per trade. (Average win&nbsp;&times;&nbsp;win&nbsp;rate&nbsp;&minus;&nbsp;average loss&nbsp;&times;&nbsp;loss rate, divided by average loss.)",
    BODY))

ror_rows = []
for r in ror_table:
    ror_rows.append([
        f"{r['risk_per_trade_pct']*100:.1f}%",
        f"{r['ruin_threshold_pct']*100:.0f}% drawdown",
        f"{r['P_ruin']*100:.2f}%",
        ("OK" if r['P_ruin'] < 0.05 else ("Borderline" if r['P_ruin'] < 0.20 else "Uncomfortable")),
    ])
story.append(make_table(
    headers=['Risk per trade', 'Ruin threshold', 'P(ruin)', 'Verdict'],
    rows=ror_rows,
    col_widths=[80, 110, 80, 110],
    body_aligns=[TA_CENTER, TA_CENTER, TA_RIGHT, TA_LEFT],
))
story.append(Spacer(1, 4))
story.append(Paragraph(
    "<b>Reading the table.</b> At the handbook&rsquo;s example &ldquo;safer&rdquo; "
    "sizing of 0.2% risk per trade, P(ruin) at a 50% drawdown threshold is "
    "essentially zero &mdash; the edge is strong enough to make ruin "
    "astronomically unlikely at conservative sizing. At 1% risk per trade "
    "(aggressive), P(ruin) is still under 1%. The strategy&rsquo;s expectancy "
    "is strong; the failure is not in the edge, it is in the unstopped "
    "expression that prevents the formula from being applied honestly to the "
    "published metrics. The live sleeve&rsquo;s 0.5&times;ATR14 stop should be "
    "modelled and the risk-of-ruin recomputed on that basis before any "
    "size-up decision.",
    BODY))

# Drawdown curve image
story.append(Spacer(1, 6))
story.append(Image(str(CHARTS / '07_drawdown_curve.png'), width=460, height=184))
story.append(Spacer(1, 4))
story.append(Paragraph(
    "<b>Figure 6.</b> Underwater equity curve (drawdown from running peak). "
    "The longest stretch below a prior peak is highlighted in amber: "
    "2009-10-02 &rarr; 2016-02-03 = 6.34 years with no new equity high. "
    "This is the time-under-water failure documented in &sect;4.9 &mdash; "
    "it is invisible in the $-on-1-contract framing but obvious in the "
    "compounded percentage-of-notional framing.",
    MUTED))

story.append(PageBreak())

# ─── Section 6: Year-by-year stability ─────────────────────────────────────
story.append(add_heading('6. Year-by-Year Stability (Ch. 16 panel)', H1, level=0))

story.append(Paragraph(
    "<b>The handbook&rsquo;s reading rule:</b> &ldquo;read the metrics as a panel, "
    "not a headline&rdquo; (Ch.&nbsp;16). The same logic applies across time: "
    "a strategy that delivers its edge in 3 of 19 years and bleeds in the "
    "other 16 is not the same as one that delivers consistently. The yearly "
    "decomposition below shows the legends-ema edge is genuinely broad-based "
    "&mdash; positive in 14 of 19 calendar years, with 2026 YTD being the "
    "first red year since 2020. The 2014 flat year and 2018 small loss are "
    "the only non-2026 negatives; the strategy&rsquo;s worst single year was "
    "2026 YTD (&minus;$4,961 on 13 trades, PF 0.69). The 2022&ndash;2025 "
    "regime produced the strongest consecutive years in the sample.",
    BODY))

story.append(Spacer(1, 6))
story.append(Image(str(CHARTS / '02_yearly_returns.png'), width=460, height=207))
story.append(Spacer(1, 4))
story.append(Paragraph(
    "<b>Figure 7.</b> Net P/L per calendar year, 1 NQ contract. 2026 YTD "
    "outlined in red &mdash; the first red year since 2020.",
    MUTED))

story.append(Spacer(1, 8))
# Year-by-year table — show key columns
yearly_rows = []
for y in audit['year_by_year']:
    yearly_rows.append([
        str(y['year']),
        str(y['n']),
        f"{y['win_pct']}%",
        f"{y['pf']:.2f}" if y['pf'] and y['pf'] != 'inf' else 'inf',
        f"${y['avg_usd']:+,.0f}",
        f"${y['total_usd']:+,.0f}",
        f"${y['max_dd_usd']:+,.0f}",
    ])
story.append(make_table(
    headers=['Year', 'N', 'Win', 'PF', 'Avg/tr', 'Total', 'Max DD'],
    rows=yearly_rows,
    col_widths=[45, 30, 45, 45, 70, 90, 90],
    body_aligns=[TA_CENTER, TA_CENTER, TA_CENTER, TA_CENTER, TA_RIGHT, TA_RIGHT, TA_RIGHT],
))

story.append(PageBreak())

# ─── Section 7: Three-Segment Holdout Deep-Dive ───────────────────────────
story.append(add_heading('7. Three-Segment Holdout Split (Ch. 13)', H1, level=0))

story.append(Paragraph(
    "<b>The handbook&rsquo;s split requirement:</b> 25% in-sample (training), "
    "60% out-of-sample (validation), 15% final holdout &mdash; with the "
    "holdout sealed and opened exactly once at the very end (Ch.&nbsp;13). "
    "The legends-ema package did not formally declare a holdout; this audit "
    "applied the split retroactively by chronological trade count. The "
    "result is encouraging: the holdout segment (the most recent "
    f"{ts['holdout']['n']} trades) has a HIGHER PF ({ts['holdout']['pf']}) "
    f"and higher avg/tr (${ts['holdout']['avg_usd']:+,.0f}) than the "
    f"in-sample segment (PF {ts['in_sample']['pf']}, avg "
    f"${ts['in_sample']['avg_usd']:+,.0f}/tr). This is the opposite of "
    "overfitting &mdash; the edge has strengthened in recent years, "
    "consistent with the README&rsquo;s note that the post-2022 regime has "
    "been particularly favourable. However, this is not a substitute for "
    "true walk-forward with rolling parameter re-estimation, which is "
    "the #1 remediation item in &sect;9.",
    BODY))

story.append(Spacer(1, 6))
story.append(Image(str(CHARTS / '05_three_segment_split.png'), width=460, height=207))
story.append(Spacer(1, 4))
story.append(Paragraph(
    "<b>Figure 8.</b> Three-segment cumulative equity. Blue = in-sample "
    "(25%, 2008&ndash;2011), green = out-of-sample (60%, 2012&ndash;2022), "
    "red = holdout (15%, 2022&ndash;2026). The holdout&rsquo;s steeper slope "
    "is visible to the naked eye.",
    MUTED))

story.append(PageBreak())

# ─── Section 8: Known Limitations ──────────────────────────────────────────
story.append(add_heading('8. Known Limitations of the Backtest', H1, level=0))

story.append(Paragraph(
    "The legends-ema package README is unusually honest about its own "
    "limitations &mdash; it lists eight of them explicitly. This audit "
    "confirms each, adds three more discovered during the audit, and rates "
    "each by materiality to the live-promotion decision. Materiality is "
    "judged by whether the limitation could plausibly change the verdict "
    "from DO NOT PROMOTE to CONDITIONAL or PASS.",
    BODY))

limitations = [
    ('L1', 'Chosen spec, not one-parameter rule',
     'Raschke\'s tweet fixed almost nothing explicitly. EMA period, trend-day metric, threshold, RTH window, entry timing, no-stop/refresh rule are all research choices made once on the full sample.',
     'HIGH — parameter plateau test (script 03) mitigates but does not eliminate this.'),
    ('L2', 'Trend-day quantile fit on full sample',
     'The 80th-pct threshold is computed once on 2008&ndash;2026 data, not re-estimated per period.',
     'CRITICAL — this is the #1 reason the published equity curve is in-sample, not OOS.'),
    ('L3', 'Backtest instrument vs live instrument mismatch',
     'Backtest uses NQ futures (CME); live sleeve trades NDX CFD at different venue with different spread.',
     'MEDIUM — the dashboard_bt_fill replay (mentioned but not bundled) is the cross-check, but predates go-live.'),
    ('L4', 'True live fills <6 weeks old',
     'Package states "live fills are, as of this package, under 6 weeks old and too thin to cite as forward evidence either way."',
     'HIGH — no forward evidence either way.'),
    ('L5', 'Fixed-point stops materially change result',
     'Script 02 shows the unstopped expression is materially different from the 0.5&times;ATR14 stop version the live sleeve uses. Published metrics are unstopped.',
     'CRITICAL — the live sleeve\'s actual risk profile is not what\'s reported.'),
    ('L6', 'Gap-through treated as non-fill',
     'The limit-fill check (low &le; target &le; high) treats a same-bar gap-through as a non-fill and moves to the next bar; a real limit order would fill on a gap-through.',
     'LOW-MEDIUM — affects a minority of exits; aggregate effect unsized.'),
    ('L7', 'Only completeness check is len(x) >= 20',
     'A source feed with a different gap pattern than the one used here could silently admit sessions this logic doesn\'t expect.',
     'LOW — bundled trade-level CSV is internally consistent; risk applies only on re-running on a new vendor feed.'),
    ('L8', '18 EOD-exit trades avg -$2,180',
     'Tail risk: trades that never touch the target and exit flat at the close average a meaningful loss. This is the short-vol tail the strategy is short.',
     'MEDIUM — visible in the negative skew, sized in the Monte Carlo p95 DD.'),
    ('L9', 'AUDIT ADDITION: no walk-forward performed',
     'README admits quantile fit once on full sample; this audit confirms no 3:1 sliding-window walk-forward was run.',
     'CRITICAL — remediation #1.'),
    ('L10', 'AUDIT ADDITION: position sizing is fixed-nominal',
     '1 NQ contract per trade is not fixed-fractional; the 12&times; price-scale change over the sample means $-risk varies wildly.',
     'CRITICAL — script 04 already does the right thing; the published metrics should be re-expressed in % terms.'),
    ('L11', 'AUDIT ADDITION: no formal holdout declared',
     'The 3-segment split in this audit is retroactive. The original study had no sealed holdout.',
     'HIGH — but mitigated by the favourable retroactive holdout result.'),
]
lim_rows = [[lid, name, desc, mat] for (lid, name, desc, mat) in limitations]
story.append(make_table(
    headers=['#', 'Limitation', 'Description', 'Materiality'],
    rows=lim_rows,
    col_widths=[25, 100, 235, 100],
    body_aligns=[TA_CENTER, TA_LEFT, TA_LEFT, TA_LEFT],
))

story.append(PageBreak())

# ─── Section 9: Recommendations ───────────────────────────────────────────
story.append(add_heading('9. Recommendations & Remediation Plan', H1, level=0))

story.append(Paragraph(
    "Each of the 8 hard fails has a concrete remediation. Listed in order of "
    "materiality to the promotion decision. None of these are speculative "
    "&mdash; the bundled package already contains the code (scripts 03 and 04) "
    "to address three of them; the remaining five require either the raw "
    "1-minute data (which is not bundled) or live trading data (which is, "
    "per the README, under 6 weeks old).",
    BODY))

recs = [
    ('R1', 'CRITICAL', 'Re-run walk-forward with rolling 3-year quantile re-estimation',
     'Re-estimate the 80th-pct trend-day threshold on rolling 3-year windows; re-run trades on the next 1 year; slide forward. Requires raw 1-min data. This is the single most important remediation &mdash; it converts the published equity curve from in-sample to true OOS.'),
    ('R2', 'CRITICAL', 'Re-express all published metrics on the 0.5&times;ATR14 stop version',
     'The live sleeve uses a 0.5&times;ATR14 stop; the published metrics use no stop. Re-run script 02 with stop_atr=0.5 as the headline; report the unstopped version as a sensitivity, not the primary. Re-compute risk-of-ruin on the stopped version.'),
    ('R3', 'CRITICAL', 'Convert position sizing from 1-contract nominal to fixed-fractional',
     'Script 04 already does this. Promote its compounded % -of-notional equity curve to the headline; relegate the $-on-1-contract framing to the appendix. This will reveal the 6.34-year underwater stretch as the primary risk to live capital, not the max DD.'),
    ('R4', 'HIGH', 'Visually verify the bundled data at each governance-mandated stress event',
     'Per Ch.&nbsp;7: scroll through the chart at SNB unpeg (Jan 2015), PBOC (Aug 2015), US election (Nov 2016), COVID (Mar 2020), gilt crisis (Sep 2022). Confirm the chart shows expected volatility, not a smooth line. Requires raw data.'),
    ('R5', 'HIGH', 'Resolve the NQ futures vs NDX CFD symbol mismatch',
     'Either re-run the backtest on the NDX CFD series (different venue, different spread), or document the live sleeve\'s basis for using the futures backtest as a proxy. The dashboard_bt_fill replay should be bundled and reviewed.'),
    ('R6', 'HIGH', 'Wait for at least 90 days of live fills before any size-up',
     'README notes live fills are <6 weeks old. The handbook\'s 1&ndash;2 week minimum demo duration (Ch.&nbsp;21) is the floor, not the ceiling, for a strategy with this much structural complexity. Aim for 90+ days and 10+ live trades before the 25% &rarr; 50% &rarr; 100% scaling ladder (Ch.&nbsp;21).'),
    ('R7', 'MEDIUM', 'Compute and document the kill-switch thresholds in writing',
     'Per Ch.&nbsp;24: (1) drawdown threshold = MC p95 max DD = $18,042 (this audit); (2) recovery-time threshold = 1.5&times; the 90th-pct backtested recovery period (compute on raw data); (3) regime-mismatch flag (rolling factor decomposition). Write these into the live deployment documentation BEFORE any size-up.'),
    ('R8', 'MEDIUM', 'Complete the three-step regime filter validation (Ch.&nbsp;20)',
     'Step 1 (label) is done. Step 2 (split expectancy by labeled regime) and step 3 (lag-shift + random-flip misclassification) are not. The trend-day/no-touch filter is structurally simple (handbook endorses blunt tools) so likely to survive step 3, but this is a prediction, not a verified result.'),
    ('R9', 'LOW', 'Measure P&L correlation against any other mean-reversion strategy in the book',
     'Ch.&nbsp;19 hidden-correlation trap: labels lie, P&L is what matters. The live sleeve should be measured against any other mean-reversion strategy already running, on a 6-month minimum (12 preferred) window of daily P&L.'),
    ('R10', 'LOW', 'Bundle the dashboard_bt_fill honest-fill replay',
     'Mentioned in README but not included. This is the strongest cross-check on the cost/venue assumptions; bundling it would close one of the open questions in &sect;8.'),
]
rec_rows = [[rid, mat, action, desc] for (rid, mat, action, desc) in recs]
story.append(make_table(
    headers=['#', 'Priority', 'Action', 'Detail'],
    rows=rec_rows,
    col_widths=[25, 65, 145, 225],
    body_aligns=[TA_CENTER, TA_CENTER, TA_LEFT, TA_LEFT],
))

story.append(PageBreak())

# ─── Section 10: Full Pass/Fail Checklist ──────────────────────────────────
story.append(add_heading('10. Full 38-Item Pass/Fail Checklist (Ch. 16)', H1, level=0))

story.append(Paragraph(
    "Every item from the handbook&rsquo;s &sect;16 Quick Reference, with "
    "verdict and evidence for each. The four verdict categories:",
    BODY))
story.append(Paragraph(
    "<font color='" + hx(SEM_SUCCESS) + "'><b>PASS</b></font> = clears the rule&rsquo;s hard numerical threshold or fully meets the qualitative discipline. &nbsp;&nbsp; "
    "<font color='" + hx(SEM_WARNING) + "'><b>PARTIAL</b></font> = meets the letter but with documented caveats. &nbsp;&nbsp; "
    "<font color='" + hx(SEM_ERROR) + "'><b>FAIL</b></font> = hard threshold not met or discipline violated; promotion blocker. &nbsp;&nbsp; "
    "<font color='" + hx(TEXT_MUTED) + "'><b>N/A</b></font> = rule applies to live deployment, not backtest reproduction.",
    BODY))

story.append(Spacer(1, 8))

checklist_rows = []
for c in audit['checklist_32_items']:
    checklist_rows.append([
        Paragraph(f"<font color='{hx(verdict_color(c['verdict']))}'><b>{c['verdict']}</b></font>",
                  ParagraphStyle('v', parent=TC_C, alignment=TA_CENTER)),
        Paragraph(c['item'], TC),
        Paragraph(c['evidence'], TC),
    ])
story.append(make_table(
    headers=['Verdict', 'Checklist item (Ch. ref)', 'Evidence'],
    rows=checklist_rows,
    col_widths=[60, 175, 225],
    body_aligns=[TA_CENTER, TA_LEFT, TA_LEFT],
))

story.append(PageBreak())

# ─── Section 11: Aggregate Verdict ─────────────────────────────────────────
story.append(add_heading('11. Aggregate Verdict', H1, level=0))

# Big verdict box
big_verdict_color = SEM_ERROR if 'DO NOT PROMOTE' in verdict['verdict'] else (SEM_WARNING if 'CONDITIONAL' in verdict['verdict'] else SEM_SUCCESS)
verdict_table = Table([[
    Paragraph(
        f"<font color='{colors.white}'><b>VERDICT</b></font><br/>"
        f"<font color='{colors.white}' size='16'><b>{verdict['verdict']}</b></font><br/>"
        f"<font color='{colors.white}'>{verdict['rationale']}</font>",
        ParagraphStyle('v', parent=BODY, textColor=colors.white, alignment=TA_CENTER, fontSize=10, leading=14)
    )
]], colWidths=[460], hAlign='CENTER')
verdict_table.setStyle(TableStyle([
    ('BACKGROUND', (0, 0), (-1, -1), big_verdict_color),
    ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
    ('LEFTPADDING', (0, 0), (-1, -1), 24),
    ('RIGHTPADDING', (0, 0), (-1, -1), 24),
    ('TOPPADDING', (0, 0), (-1, -1), 18),
    ('BOTTOMPADDING', (0, 0), (-1, -1), 18),
]))
story.append(verdict_table)
story.append(Spacer(1, 16))

story.append(add_heading('11.1 Verdict breakdown', H2, level=1))
breakdown_rows = [
    ['PASS',       str(pf_summary['pass']),       '16/38 = 42%'],
    ['PARTIAL',    str(pf_summary['partial']),    '7/38 = 18%'],
    ['FAIL',       str(pf_summary['fail']),       '8/38 = 21% — promotion blockers'],
    ['INCOMPLETE', str(pf_summary['incomplete']), '2/38 = 5% — requires data not in package'],
    ['N/A',        str(pf_summary['na']),        '5/38 = 13% — live deployment rules'],
]
story.append(make_table(
    headers=['Verdict', 'Count', 'Share of 38 items'],
    rows=breakdown_rows,
    col_widths=[100, 60, 200],
    body_aligns=[TA_LEFT, TA_CENTER, TA_LEFT],
))

story.append(Spacer(1, 12))
story.append(add_heading('11.2 Why DO NOT PROMOTE', H2, level=1))
story.append(Paragraph(
    "The 8 hard fails cluster around three structural weaknesses, none of "
    "which question the existence of the edge but all of which question the "
    "honesty of the published metrics as a basis for live capital allocation:",
    BODY))
story.append(Paragraph(
    "<b>(a) Sizing honesty (3 fails):</b> fixed-nominal sizing (1 NQ contract) "
    "violates the fixed-fractional rule (Ch.&nbsp;18); risk-of-ruin cannot be "
    "computed on the unstopped expression; risk-per-trade is not fixed. The "
    "remediation is straightforward &mdash; script 04 already does the "
    "constant-fraction-of-equity computation &mdash; but until the published "
    "metrics are re-expressed in % terms, the headline numbers overstate "
    "recent-year performance and understate early-sample risk.",
    BODY))
story.append(Paragraph(
    "<b>(b) Walk-forward honesty (2 fails):</b> no walk-forward was performed "
    "(README admits this); no formal holdout was declared. The 3-segment "
    "split in this audit is retroactive. Until a true walk-forward with "
    "rolling parameter re-estimation is run on the raw data, the published "
    "equity curve is in-sample, not OOS.",
    BODY))
story.append(Paragraph(
    "<b>(c) Metrics panel disagreement (3 fails):</b> Sharpe below 1.0, "
    "Calmar below 1.0, time-under-water 6.34 years. The handbook&rsquo;s "
    "&ldquo;disagreement rule&rdquo; (Ch.&nbsp;16) is explicit: &ldquo;when "
    "they disagree, something is off and I need to dig deeper.&rdquo; The "
    "deeper dig is the negatively-skewed mean-reversion profile &mdash; "
    "consistent with the strategy type, not a fake &mdash; but the disagreement "
    "means the strong PF headline should be discounted when sizing for live "
    "capital. The 18 EOD-exit trades that never touch the target average "
    "&minus;$2,180 each, and this tail risk is the reason Calmar is below 1.0.",
    BODY))

story.append(Spacer(1, 10))
story.append(Paragraph(
    "<b>What would change the verdict to CONDITIONAL.</b> Three things, in "
    "order: (1) re-express all published metrics on the stopped (0.5&times;ATR14) "
    "version; (2) re-express all published metrics on the % -of-notional "
    "compounded basis; (3) run a true walk-forward with rolling 3-year "
    "quantile re-estimation on the raw data. Once those three are done, the "
    "audit should be re-run; if the parameter plateau still passes, the "
    "stress-event coverage still fires, and the Monte Carlo p95 max DD is "
    "within operator tolerance, the verdict becomes CONDITIONAL &mdash; eligible "
    "for demo / secondary-account observation under the handbook&rsquo;s "
    "&sect;13 promotion criteria.",
    BODY))

story.append(PageBreak())

# ─── Section 12: Appendix ──────────────────────────────────────────────────
story.append(add_heading('12. Appendix — Thresholds Catalogue', H1, level=0))

story.append(Paragraph(
    "Every hard numerical threshold from the Duff handbook, in one table. "
    "Where the legends-ema backtest was audited against this threshold, the "
    "audit result is included. Thresholds that did not apply to a single-"
    "strategy backtest reproduction are marked N/A.",
    BODY))

thresholds = [
    ('Sharpe — decent for live', '> 1.0', 'Ch. 16', '0.82', 'FAIL'),
    ('Sharpe — very well', '> 2.0', 'Ch. 16', '0.82', 'N/A (below 1.0 floor)'),
    ('Sharpe — backtest suspicion', '> 3.0', 'Ch. 16', '0.82', 'PASS (no suspicion flag)'),
    ('Calmar floor', '> 1.0', 'Ch. 16', '0.32', 'FAIL'),
    ('Profit factor — made money', '> 1.0', 'Ch. 6', '2.19', 'PASS'),
    ('Profit factor — worrying band', '< 1.5', 'Ch. 6', '2.19', 'PASS (above 1.5)'),
    ('Sortino/Sharpe skew benchmark', '√2 ≈ 1.414', 'Ch. 16', '0.98', 'Negative skew (mean-reversion)'),
    ('Free-parameter suspicion threshold', '> 5–6', 'Ch. 14', '5', 'PASS (at floor)'),
    ('Parameter-shift sensitivity kill zone', '±10–15%', 'Ch. 14, 15', '±25% EMA / ±6.25% q', 'PASS'),
    ('Walk-forward train:test ratio', '3 : 1', 'Ch. 15', 'not performed', 'FAIL'),
    ('Data split: training share', '≈ 25%', 'Ch. 13', '25% (retroactive)', 'PARTIAL'),
    ('Data split: OOS share', '≈ 60%', 'Ch. 13', '60% (retroactive)', 'PARTIAL'),
    ('Data split: final holdout share', '≈ 15%', 'Ch. 13', '15% (retroactive)', 'PARTIAL'),
    ('Monte Carlo simulation count', 'few hundred to few thousand', 'Ch. 15', '1,000 paths', 'PASS'),
    ('Monte Carlo worst-case percentile', '5th pct of final equity', 'Ch. 15', 'N/A (sum is order-invariant)', 'PASS (DD distribution used instead)'),
    ('Kill switch — Monte Carlo DD percentile', '95th pct max DD', 'Ch. 24', '$18,042 (this audit)', 'PASS'),
    ('Kill switch — recovery-time multiplier', '1.5× 90th-pct recovery', 'Ch. 24', 'not computed', 'INCOMPLETE'),
    ('Cost scenario multiplier (pessimistic)', '2× realistic', 'Ch. 15', '2.5 pts RT', 'PASS'),
    ('Spread sensitivity multiplier — too fragile', 'dies at 1.5× baseline', 'Ch. 6, 17', 'PF 1.70 at 1.5×', 'PASS (survives)'),
    ('Minimum trade count', 'hundreds', 'Ch. 6, 8', '270', 'PASS'),
    ('Modelling mode', 'Every tick based on real ticks', 'Ch. 6', '1-min resampled to 15-min', 'PARTIAL (above 1-min OHLC tier)'),
    ('Date range', 'multi-regime, ~10 yrs', 'Ch. 6', '18.6 yrs', 'PASS'),
    ('Risk-per-trade — common rule of thumb (non-sacred)', '2%', 'Ch. 18', 'undefined (unstopped)', 'FAIL'),
    ('Portfolio heat ceiling', '3–5% of book equity', 'Ch. 18', 'N/A (single strategy)', 'N/A'),
    ('Correlation against existing book', '< 0.6', 'Ch. 19', 'not measured', 'INCOMPLETE'),
]
thr_rows = [[name, val, src, audit_val,
             Paragraph(f"<font color='{hx(verdict_color(v))}'><b>{v}</b></font>",
                        ParagraphStyle('v', parent=TC_C, alignment=TA_CENTER))]
            for (name, val, src, audit_val, v) in thresholds]
story.append(make_table(
    headers=['Threshold', 'Value', 'Source', 'Audit value', 'Verdict'],
    rows=thr_rows,
    col_widths=[155, 75, 50, 100, 80],
    body_aligns=[TA_LEFT, TA_LEFT, TA_CENTER, TA_LEFT, TA_CENTER],
))

story.append(Spacer(1, 12))
story.append(Paragraph(
    "<b>Final honesty note (from the handbook).</b> The Duff framework "
    "prescribes a small set of hard numbers (Sharpe bands, parameter-count "
    "heuristic, walk-forward ratio, data-split shares, correlation buckets, "
    "kill-switch percentiles, portfolio-heat range, spread/slippage/"
    "pessimistic-cost multipliers, VPS spec, capacity-utilisation worked "
    "example) and is otherwise deliberately qualitative. The qualitative "
    "rules are mandatory disciplines, not optional guidance &mdash; but they "
    "do not yield a single deterministic pass/fail number, and judgement by "
    "the operator is expected at every gate. This audit applies that "
    "judgement at every section; the verdict in &sect;11 is the result.",
    MUTED))

# ── Build PDF ────────────────────────────────────────────────────────────────
print('Building body PDF...')

# Page number footer
def draw_page_number(canvas, doc):
    canvas.saveState()
    canvas.setFont('FreeSerif', 8.5)
    canvas.setFillColor(TEXT_MUTED)
    # Right-aligned page number on every body page (cover is page 1, so body starts at page 2)
    page_num_text = f"{doc.page + 1}"
    canvas.drawRightString(A4[0] - 18*mm, 12*mm, page_num_text)
    # Left-aligned footer label
    canvas.drawString(18*mm, 12*mm, "Legend's EMA — Backtest Governance Audit")
    # Thin rule above footer
    canvas.setStrokeColor(BORDER)
    canvas.setLineWidth(0.4)
    canvas.line(18*mm, 16*mm, A4[0] - 18*mm, 16*mm)
    canvas.restoreState()

doc = TocDocTemplate(
    str(BODY_PDF),
    pagesize=A4,
    leftMargin=18*mm, rightMargin=18*mm,
    topMargin=18*mm, bottomMargin=22*mm,
    title="Legend's EMA — Backtest Governance Audit",
    author='Z.ai', creator='Z.ai',
    subject='Independent governance audit of Milkman Trades legends-ema reproduction, against Kieran Duff backtest ruleset',
)
# Add page template with footer callback — REPLACE TocDocTemplate's default
from reportlab.platypus import Frame as RLFrame
body_frame = RLFrame(18*mm, 22*mm, A4[0] - 36*mm, A4[1] - 40*mm,
                     leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0,
                     id='body_frame', showBoundary=0)
# Custom canvas that draws footer on every page (works with multiBuild)
from reportlab.pdfgen import canvas as canvasmod
class NumberedCanvas(canvasmod.Canvas):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._saved_states = []

    def showPage(self):
        self._saved_states.append(self.__dict__.copy())
        self._startPage()

    def save(self):
        n_pages = len(self._saved_states)
        for state in self._saved_states:
            self.__dict__.update(state)
            self._draw_footer(n_pages)
            super().showPage()
        super().save()

    def _draw_footer(self, n_pages):
        self.saveState()
        self.setFont('FreeSerif', 8.5)
        self.setFillColor(TEXT_MUTED)
        # Body page number — cover is page 1 (handled separately), so body starts at 2
        page_num = self._pageNumber
        self.drawRightString(A4[0] - 18*mm, 12*mm, str(page_num + 1))
        self.drawString(18*mm, 12*mm, "Legend's EMA — Backtest Governance Audit")
        self.setStrokeColor(BORDER)
        self.setLineWidth(0.4)
        self.line(18*mm, 16*mm, A4[0] - 18*mm, 16*mm)
        self.restoreState()

# Build with custom canvas for page numbers
doc.multiBuild(story, canvasmaker=NumberedCanvas)
print(f'  Body PDF: {BODY_PDF}  ({BODY_PDF.stat().st_size/1024:.0f} KB)')

# ── Merge cover + body ──────────────────────────────────────────────────────
A4_W, A4_H = 595.28, 841.89
def normalize_to_a4(page):
    """Always scale to exact A4 dimensions to avoid sub-pt mismatches."""
    page.scale_to(A4_W, A4_H)
    return page

writer = PdfWriter()
# Cover as page 1
cover_pages = PdfReader(str(COVER_PDF)).pages
for p in cover_pages:
    writer.add_page(normalize_to_a4(p))
# Body pages
for p in PdfReader(str(BODY_PDF)).pages:
    writer.add_page(normalize_to_a4(p))
writer.add_metadata({
    '/Title': "Legend's EMA — Backtest Governance Audit",
    '/Author': 'Z.ai',
    '/Creator': 'Z.ai',
    '/Subject': 'Independent governance audit of Milkman Trades legends-ema reproduction (270 NQ trades 2008-2026) against Kieran Duff backtest ruleset (24 chapters, 627-line ruleset)',
})
with open(FINAL_PDF, 'wb') as f:
    writer.write(f)

print(f'\n✓ Final PDF: {FINAL_PDF}  ({FINAL_PDF.stat().st_size/1024:.0f} KB)')
print(f'  Pages: {len(PdfReader(str(FINAL_PDF)).pages)}')
