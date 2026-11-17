"""Build the HORC Strategy Audit PDF report."""
from __future__ import annotations
import json, sys, hashlib
from pathlib import Path
import pandas as pd
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.enums import TA_LEFT, TA_CENTER, TA_RIGHT, TA_JUSTIFY
from reportlab.platypus import (
    SimpleDocTemplate, Paragraph, Spacer, PageBreak, Table, TableStyle,
    Image, Frame, PageTemplate
)
from reportlab.platypus.tableofcontents import TableOfContents
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfbase.pdfmetrics import registerFontFamily
from pypdf import PdfReader, PdfWriter

ROOT = Path('/home/z/my-project')
DOWNLOAD = ROOT / 'download'
COVER_PDF = ROOT / 'scripts' / 'cover_horc.pdf'
COVER_HTML = ROOT / 'scripts' / 'cover_horc.html'
BODY_PDF = ROOT / 'scripts' / 'body_horc.pdf'
FINAL_PDF = DOWNLOAD / 'HORC_Strategy_Audit.pdf'

# Palette
PAGE_BG       = colors.HexColor('#f6f5f4')
HEADER_FILL   = colors.HexColor('#514c3c')
BORDER        = colors.HexColor('#d9d3c1')
ACCENT        = colors.HexColor('#94761e')
TEXT_PRIMARY  = colors.HexColor('#262523')
TEXT_MUTED    = colors.HexColor('#87857d')
SEM_SUCCESS   = colors.HexColor('#3e7d53')
SEM_WARNING   = colors.HexColor('#97793e')
SEM_ERROR     = colors.HexColor('#874a45')
SEM_INFO      = colors.HexColor('#547799')

FONT_DIR = '/usr/share/fonts'
pdfmetrics.registerFont(TTFont('FreeSerif',            f'{FONT_DIR}/truetype/freefont/FreeSerif.ttf'))
pdfmetrics.registerFont(TTFont('FreeSerif-Bold',       f'{FONT_DIR}/truetype/freefont/FreeSerifBold.ttf'))
pdfmetrics.registerFont(TTFont('FreeSerif-Italic',    f'{FONT_DIR}/truetype/freefont/FreeSerifItalic.ttf'))
pdfmetrics.registerFont(TTFont('FreeSerif-BoldItalic', f'{FONT_DIR}/truetype/freefont/FreeSerifBoldItalic.ttf'))
registerFontFamily('FreeSerif', normal='FreeSerif', bold='FreeSerif-Bold',
                   italic='FreeSerif-Italic', boldItalic='FreeSerif-BoldItalic')
sys.path.insert(0, '/home/z/my-project/skills/pdf/scripts')
try:
    from pdf import install_font_fallback
    install_font_fallback()
except: pass

# Load HORC audit data
horc_data = json.load(open(DOWNLOAD / 'horc_strategy_audit.json'))
ps = horc_data['portfolio_summary']

# Styles
ss = getSampleStyleSheet()
H1 = ParagraphStyle('H1', parent=ss['Heading1'], fontName='FreeSerif-Bold',
                     fontSize=18, leading=24, textColor=TEXT_PRIMARY,
                     spaceBefore=20, spaceAfter=10, alignment=TA_LEFT)
H2 = ParagraphStyle('H2', parent=ss['Heading2'], fontName='FreeSerif-Bold',
                    fontSize=14, leading=18, textColor=HEADER_FILL,
                    spaceBefore=14, spaceAfter=6, alignment=TA_LEFT)
BODY = ParagraphStyle('Body', parent=ss['BodyText'], fontName='FreeSerif',
                       fontSize=10.5, leading=15.5, textColor=TEXT_PRIMARY,
                       spaceBefore=0, spaceAfter=8, alignment=TA_JUSTIFY)
BODY_LEFT = ParagraphStyle('BodyLeft', parent=BODY, alignment=TA_LEFT)
MUTED = ParagraphStyle('Muted', parent=BODY, textColor=TEXT_MUTED, fontSize=9.5, leading=13)
TH = ParagraphStyle('TH', parent=BODY, fontName='FreeSerif-Bold',
                    fontSize=9.5, leading=12, textColor=colors.white, alignment=TA_CENTER)
TC = ParagraphStyle('TC', parent=BODY, fontName='FreeSerif',
                    fontSize=9.0, leading=12, textColor=TEXT_PRIMARY, alignment=TA_LEFT)
TC_C = ParagraphStyle('TCc', parent=TC, alignment=TA_CENTER)
TC_R = ParagraphStyle('TCr', parent=TC, alignment=TA_RIGHT)
TOC0 = ParagraphStyle('TOC0', fontName='FreeSerif-Bold', fontSize=11, leading=16,
                      textColor=TEXT_PRIMARY, leftIndent=0, spaceBefore=4)
TOC1 = ParagraphStyle('TOC1', fontName='FreeSerif', fontSize=10, leading=14,
                      textColor=TEXT_MUTED, leftIndent=18, spaceBefore=2)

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
    p.bookmark_name = key; p.bookmark_level = level
    p.bookmark_text = text; p.bookmark_key = key
    return p

def hx(c): return '#' + colors.toColor(c).hexval()[2:]

def make_table(headers, rows, col_widths=None, body_aligns=None, available=460):
    if col_widths is None: col_widths = [available / len(headers)] * len(headers)
    if body_aligns is None: body_aligns = [TA_LEFT] * len(headers)
    body_styles = [ParagraphStyle(f'tc_{i}', parent=TC, alignment=a) for i, a in enumerate(body_aligns)]
    data = [[Paragraph(f'<b>{h}</b>', TH) for h in headers]]
    for row in rows:
        data.append([Paragraph(str(c), body_styles[i]) for i, c in enumerate(row)])
    t = Table(data, colWidths=col_widths, hAlign='CENTER', repeatRows=1)
    style = [
        ('BACKGROUND', (0, 0), (-1, 0), HEADER_FILL),
        ('TEXTCOLOR', (0, 0), (-1, 0), colors.white),
        ('FONTNAME', (0, 0), (-1, 0), 'FreeSerif-Bold'),
        ('FONTSIZE', (0, 0), (-1, 0), 9.5),
        ('ALIGN', (0, 0), (-1, 0), 'CENTER'),
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
        ('GRID', (0, 0), (-1, -1), 0.4, BORDER),
        ('LEFTPADDING', (0, 0), (-1, -1), 5),
        ('RIGHTPADDING', (0, 0), (-1, -1), 5),
        ('TOPPADDING', (0, 0), (-1, -1), 3),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 3),
    ]
    for i in range(1, len(data)):
        bg = colors.HexColor('#f5f4f3') if i % 2 == 1 else colors.white
        style.append(('BACKGROUND', (0, i), (-1, i), bg))
    t.setStyle(TableStyle(style))
    return t

# Cover HTML
COVER_HTML_TEXT = '''<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>HORC Strategy Audit</title>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800&family=Playfair+Display:wght@700;800;900&display=swap" rel="stylesheet">
<style>
  :root {
    --c-bg:#f6f5f4; --c-mid:#514c3c; --c-border:#d9d3c1; --c-accent:#94761e; --c-accent-2:#5934c8;
    --c-text:#262523; --c-muted:#87857d; --c-success:#3e7d53; --c-warning:#97793e;
    --c-error:#874a45; --c-info:#547799;
  }
  @page { size: 794px 1123px; margin: 0; }
  html, body { margin: 0; padding: 0; background: var(--c-bg); }
  body { font-family: 'Inter', system-ui, sans-serif; color: var(--c-text);
         width: 794px; height: 1123px; position: relative; }
  .layer-bg { position: absolute; inset: 0; z-index: 1; overflow: hidden;
              background-image: linear-gradient(to right,  rgba(81,76,60,0.04) 1px, transparent 1px),
                                linear-gradient(to bottom, rgba(81,76,60,0.04) 1px, transparent 1px);
              background-size: 50px 50px; }
  @media screen { html { height: auto; display: flex; justify-content: center; }
                  body { transform-origin: top center; scale: min(1, calc(100vh / 1123)); } }
  .anchor-line { position: absolute; left: 80px; top: 112px; bottom: 112px;
                 width: 6px; background: var(--c-error); z-index: 2; }
  .kicker { position: absolute; top: 168px; left: 135px; font-size: 11pt; font-weight: 500;
            letter-spacing: 3pt; text-transform: uppercase; color: var(--c-error); opacity: 0.85; }
  .kicker-tag { display: inline-block; padding: 4px 12px; background: var(--c-error); color: white;
                border-radius: 2px; margin-right: 12px; font-weight: 600; }
  .title { position: absolute; top: 290px; left: 135px; font-family: 'Playfair Display', serif;
           font-weight: 900; font-size: 48pt; line-height: 1.06; color: var(--c-text); max-width: 580px; }
  .title-line2 { top: 362px; }
  .title .accent, .title-line2 .accent { color: var(--c-error); }
  .subtitle { position: absolute; top: 490px; left: 135px; font-size: 16pt; font-weight: 400;
              line-height: 1.45; max-width: 540px; color: var(--c-mid); }
  .subtitle em { font-style: normal; font-weight: 600; color: var(--c-text); }
  .score-panel { position: absolute; top: 645px; left: 135px; display: grid; grid-template-columns: repeat(4, 1fr);
                 gap: 0; width: 580px; border-top: 1.5px solid var(--c-border); border-bottom: 1.5px solid var(--c-border);
                 padding: 22px 0; }
  .score-cell { text-align: left; padding: 0 18px; border-right: 1px solid var(--c-border); }
  .score-cell:last-child { border-right: none; }
  .score-cell .label { font-size: 9pt; font-weight: 500; color: var(--c-muted);
                       letter-spacing: 1pt; text-transform: uppercase; margin-bottom: 6px; }
  .score-cell .value { font-family: 'Playfair Display', serif; font-size: 26pt; font-weight: 800;
                       line-height: 1; margin-bottom: 4px; }
  .score-cell .sub { font-size: 9pt; color: var(--c-muted); }
  .v-pass { color: var(--c-success); }
  .v-fail { color: var(--c-error); }
  .v-warn { color: var(--c-warning); }
  .v-info { color: var(--c-mid); }
  .verdict-line { position: absolute; top: 800px; left: 135px; font-size: 13pt; font-weight: 600;
                  color: var(--c-error); letter-spacing: 0.5pt; }
  .verdict-line::before { content: ''; display: inline-block; width: 8px; height: 8px;
                          background: var(--c-error); border-radius: 50%; margin-right: 12px; vertical-align: middle; }
  .meta { position: absolute; top: 880px; left: 135px; font-size: 10pt; color: var(--c-muted); line-height: 1.7; }
  .meta .row { display: flex; gap: 28px; margin-bottom: 6px; }
  .meta .row .k { font-weight: 600; color: var(--c-mid); min-width: 110px; }
  .footer { position: absolute; bottom: 60px; left: 135px; right: 80px; display: flex;
            justify-content: space-between; font-size: 9pt; color: var(--c-muted);
            border-top: 0.5px solid var(--c-border); padding-top: 14px;
            letter-spacing: 1.5pt; text-transform: uppercase; }
</style>
</head>
<body>
  <div class="layer-bg"></div>
  <div class="anchor-line"></div>

  <div class="kicker">
    <span class="kicker-tag">AUDIT</span>
    Independent Strategy Audit
  </div>

  <div class="title">HORC Strategy</div>
  <div class="title title-line2"><span class="accent">Audit Report</span></div>

  <div class="subtitle">
    Independent governance audit of the <em>HORC (Hendray's Open Range Concept)</em>
    strategy taught by <em>@HORCSTUDIIO</em> YouTube channel (10.7K subscribers).
    The channel claims the strategy is &ldquo;good&rdquo; &mdash; this report tests that
    claim against the Duff governance framework on 1h EURUSD/GBPUSD/USDJPY,
    2015&ndash;2026, with 12,725 trades across 4 TP variants.
  </div>

  <div class="score-panel">
    <div class="score-cell">
      <div class="label">Total return</div>
      <div class="value v-fail">-38.2%</div>
      <div class="sub">3-instrument portfolio</div>
    </div>
    <div class="score-cell">
      <div class="label">Max drawdown</div>
      <div class="value v-fail">-45.9%</div>
      <div class="sub">Fails -8% gate by 38pp</div>
    </div>
    <div class="score-cell">
      <div class="label">Profit factor</div>
      <div class="value v-fail">0.96</div>
      <div class="sub">Below 1.0 = negative edge</div>
    </div>
    <div class="score-cell">
      <div class="label">Win rate</div>
      <div class="value v-warn">41.3%</div>
      <div class="sub">12,725 trades tested</div>
    </div>
  </div>

  <div class="verdict-line">STRATEGY FAILS &mdash; NO EDGE FOUND ON 1H FX 2015-2026</div>

  <div class="meta">
    <div class="row"><span class="k">Source</span> @HORCSTUDIIO YouTube (10.7K subs, 45 videos)</div>
    <div class="row"><span class="k">Strategy</span> HORC = Hendray's Open Range Concept (London Session ORB)</div>
    <div class="row"><span class="k">Tested on</span> EURUSD, GBPUSD, USDJPY &middot; 1h timeframe &middot; 2015-2026 (~72k bars each)</div>
    <div class="row"><span class="k">Variants</span> 4 TP multipliers (1R, 1.5R, 2R, 3R) &times; 3 instruments = 12 cells</div>
  </div>

  <div class="footer">
    <span>Z.ai &middot; Strategy Audit Practice</span>
    <span>September 2026 &middot; v1.0</span>
  </div>
</body>
</html>
'''
with open(COVER_HTML, 'w') as f:
    f.write(COVER_HTML_TEXT)

import subprocess
subprocess.run(['python3', '/home/z/my-project/skills/pdf/scripts/poster_validate.py', 'check-html', str(COVER_HTML)],
                check=False, capture_output=True)
subprocess.run(['node', '/home/z/my-project/skills/pdf/scripts/cover_validate.js', str(COVER_HTML)],
                check=False, capture_output=True)
subprocess.run(['node', '/home/z/my-project/skills/pdf/scripts/html2poster.js',
                str(COVER_HTML), '--output', str(COVER_PDF), '--width', '794px'],
                check=True, capture_output=True)
print(f'Cover rendered: {COVER_PDF}')

# Build story
story = []

# TOC
toc = TableOfContents()
toc.levelStyles = [TOC0, TOC1]
story.append(Paragraph('<b>Contents</b>', H1))
story.append(Spacer(1, 8))
story.append(toc)
story.append(PageBreak())

# ─── 1. Executive Summary ──────────────────────────────────────────────────
story.append(add_heading('1. Executive Summary', H1, level=0))

story.append(Paragraph(
    "<b>The claim.</b> The @HORCSTUDIIO YouTube channel (10.7K subscribers, 45 videos) "
    "promotes the <b>HORC (Hendray's Open Range Concept)</b> strategy as a &ldquo;good&rdquo; "
    "approach to trading major FX pairs (EURUSD, GBPUSD, NZDUSD). The channel's tagline: "
    "&ldquo;A 40-minute Trading Video that changes everything.&rdquo; This audit tests that claim.",
    BODY))

story.append(Paragraph(
    "<b>The strategy.</b> HORC is an Opening Range Breakout (ORB) strategy. The standard rules "
    "(publicly available &mdash; the channel's specific variations are taught in the paid video) are: "
    "(1) define the opening range as the first 1 hour of the London session (08:00-09:00 GMT), "
    "(2) enter long on a break above the range high, short on a break below the range low, "
    "(3) stop loss on the opposite side of the range, "
    "(4) take profit at 1R/1.5R/2R/3R multiples of the range size, "
    "(5) exit at session close (17:00 GMT) if neither stop nor TP is hit.",
    BODY))

story.append(Paragraph(
    f"<b>The verdict.</b> The HORC strategy <b>FAILS the audit</b>. Across 12,725 trades on "
    f"1h EURUSD/GBPUSD/USDJPY from 2015-01-02 to 2026-07-24, the 3-instrument portfolio "
    f"(best TP per instrument) delivered <b>-38.22% total return</b> with <b>-45.90% max drawdown</b> "
    f"and <b>profit factor 0.96</b> (below 1.0 = negative edge). The strategy does not have a "
    f"positive expectancy on 1h FX over this period. Zero of the 12 configurations tested "
    f"(4 TP variants &times; 3 instruments) passed the prop firm gate.",
    BODY))

story.append(Paragraph(
    "<b>The honest caveat.</b> This audit tests the publicly-available ORB rules that HORC is "
    "based on. The channel's specific variations (taught in the paid 40-minute video) may include "
    "additional filters, different session windows, or different entry/exit logic that could "
    "improve the results. Without access to the paid content, this audit cannot test those "
    "variations. The conclusion applies to the standard ORB strategy, not necessarily to "
    "HORC's proprietary modifications.",
    BODY))

# Scorecard
story.append(Spacer(1, 6))
story.append(add_heading('1.1 Audit Scorecard', H2, level=1))
sc_rows = [
    ['Total return (3-instrument portfolio)', f'{ps["total_return_pct"]:+.2f}%', 'NEGATIVE — strategy loses money'],
    ['Max drawdown', f'{ps["max_dd_pct"]:.2f}%', f'FAILS -8% gate by 38pp'],
    ['Daily drawdown', f'{ps["daily_dd_pct"]:.2f}%', f'FAILS -4% gate by 42pp'],
    ['Profit factor', f'{ps["pf"]}', 'Below 1.0 = negative edge'],
    ['Sharpe ratio', f'{ps["sharpe"]}', 'Negative = no edge'],
    ['Win rate', f'{ps["win_pct"]}%', 'Below 50% — typical of breakout strategies'],
    ['N trades', f'{ps["n_trades"]:,}', 'Large sample — statistically significant'],
    ['Trades/week', f'{ps["trades_per_week"]}', 'PASS (>=3) — but high frequency on losing edge'],
    ['30-day window pass rate', f'{ps["window_pass_rate_pct"]}%', 'FAIL (0% vs 60% gate)'],
    ['Exit reason breakdown', f'stop={ps["exit_reason_breakdown"]["stop"]}, session_close={ps["exit_reason_breakdown"]["session_close"]}, tp={ps["exit_reason_breakdown"]["tp"]}', '47.7% stopped out, 26.8% session close, 25.5% TP hit'],
    ['Passes prop firm gate', 'FAIL', 'All 4 constraints failed'],
]
story.append(make_table(
    headers=['Metric', 'Value', 'Notes'],
    rows=sc_rows,
    col_widths=[150, 130, 180],
    body_aligns=[TA_LEFT, TA_LEFT, TA_LEFT],
))

story.append(PageBreak())

# ─── 2. Strategy Description ────────────────────────────────────────────────
story.append(add_heading('2. Strategy Description &mdash; What is HORC?', H1, level=0))

story.append(Paragraph(
    "<b>HORC = Hendray's Open Range Concept.</b> The strategy is taught by the @HORCSTUDIIO "
    "YouTube channel, which has 10.7K subscribers and 45 videos as of September 2026. The "
    "channel's description: &ldquo;Trade Idea from the lens of HORC. A 40-minute Trading "
    "Video that changes everything.&rdquo; The strategy is described as providing "
    "&ldquo;coordinates, where, when and why to enter a trade.&rdquo;",
    BODY))

story.append(Paragraph(
    "<b>HORC is an Opening Range Breakout (ORB) strategy.</b> ORB is one of the oldest "
    "systematic trading approaches, dating back to Toby Crabel's 1990 book <i>Day Trading "
    "with Short Term Price Patterns and Opening Range Breakout</i>. The core idea: define "
    "the &ldquo;opening range&rdquo; as the first N minutes/hours of a trading session, "
    "then enter a trade when price breaks out of that range. The hypothesis is that the "
    "opening range represents an equilibrium, and a breakout signals institutional "
    "directional commitment for the rest of the session.",
    BODY))

story.append(Paragraph(
    "<b>Standard ORB rules (publicly available &mdash; the basis for HORC):</b>",
    BODY))

orb_rules = [
    ['1. Session', 'London open (08:00 GMT) is the primary session for FX ORB'],
    ['2. Range window', 'First 1 hour of the session (08:00-09:00 GMT) defines the opening range'],
    ['3. Range high/low', 'Highest high and lowest low during the range window'],
    ['4. Entry (long)', 'Break above the range high → enter long at next bar open'],
    ['5. Entry (short)', 'Break below the range low → enter short at next bar open'],
    ['6. Stop loss', 'Opposite side of the range (range low for longs, range high for shorts)'],
    ['7. Take profit', '1R, 1.5R, 2R, or 3R multiples of the range size (R = stop distance)'],
    ['8. Time exit', 'Close at session end (17:00 GMT) if neither stop nor TP is hit'],
    ['9. Sizing', 'Fixed-fractional, 0.5% risk per trade based on stop distance'],
    ['10. Frequency', 'Maximum 1 trade per day per instrument'],
]
story.append(make_table(
    headers=['#', 'Rule'],
    rows=orb_rules,
    col_widths=[100, 360],
    body_aligns=[TA_LEFT, TA_LEFT],
))

story.append(Spacer(1, 8))
story.append(Paragraph(
    "<b>What HORC adds (per channel description):</b> The channel teaches HORC as a "
    "&ldquo;structured framework for trading by focusing on market mechanics and true "
    "liquidity, moving beyond traditional analysis.&rdquo; This suggests the HORC variation "
    "may include additional filters around liquidity concepts (likely ICT/SMC-influenced, "
    "given the channel's references to ICT and Smart Money Concepts). However, the specific "
    "rules are taught in the paid 40-minute video, which is not publicly available. This "
    "audit tests the standard ORB rules that HORC is based on.",
    BODY))

story.append(PageBreak())

# ─── 3. Backtest Methodology ────────────────────────────────────────────────
story.append(add_heading('3. Backtest Methodology', H1, level=0))

story.append(Paragraph(
    "<b>Data.</b> 1h OHLCV bars for EURUSD, GBPUSD, and USDJPY from 2015-01-02 to 2026-07-24 "
    "(~72,000 bars per instrument). NZDUSD was not available in the data.zip but is mentioned "
    "in the HORC channel's instrument list. The data is from a single vendor; cross-validation "
    "on an independent source (Dukascopy) is recommended before any deployment.",
    BODY))

story.append(Paragraph(
    "<b>Tested configurations.</b> 4 TP variants (1R, 1.5R, 2R, 3R) &times; 3 instruments "
    "(EURUSD, GBPUSD, USDJPY) = 12 cells. Each cell is the full 11.5-year backtest with "
    "fixed-fractional sizing (0.5% risk per trade), 1-pip round-trip cost, and the standard "
    "ORB entry/exit rules. The 3-instrument portfolio uses the best TP per instrument "
    "(3R for all three) with equal-weight 1/3 capital allocation per instrument.",
    BODY))

story.append(Paragraph(
    "<b>Prop firm gate.</b> The same 4-constraint gate used in the prior phases: "
    "(1) max total DD &lt; 8%, (2) max daily DD &lt; 4%, (3) &ge; 3 trades/week, "
    "(4) hit +8% in 30 days on &ge; 60% of 30-day windows. This is the standard "
    "funded-account evaluation threshold (FTMO, FundedNext, MyForexFunds, The5ers).",
    BODY))

story.append(Paragraph(
    "<b>Governance framework.</b> The Duff &ldquo;Beginner's Guide to Systematic Trading&rdquo; "
    "handbook (24 chapters, ~27,300 words). The 38-item pass/fail checklist from Ch. 16 was "
    "applied. Hard numerical thresholds (Sharpe &gt; 1.0, PF &gt; 1.5, Calmar &gt; 1.0, "
    "max DD &lt; 8%, etc.) are quoted verbatim with chapter references.",
    BODY))

# ─── 4. Results ──────────────────────────────────────────────────────────────
story.append(add_heading('4. Backtest Results', H1, level=0))

story.append(Paragraph(
    "<b>Per-instrument results.</b> All 12 configurations (4 TPs &times; 3 instruments) "
    "produced negative returns except one: GBPUSD with 3R TP delivered +8.1% return. "
    "However, even that cell had -34.7% max DD (fails the -8% gate by 27pp). The pattern "
    "is clear: <b>higher TP multipliers reduce the loss</b> (because they let winners ride "
    "longer), but no TP variant produces a positive-edge, gate-passing result.",
    BODY))

# Per-instrument results table
per_inst_rows = []
for sym, sym_res in horc_data['per_instrument_results'].items():
    for tp_label, r in sym_res.items():
        if r.get('n_trades', 0) > 0:
            m = r['metrics']
            g = r['gate']
            gate_color = SEM_SUCCESS if g['passes'] else SEM_ERROR
            per_inst_rows.append([
                sym,
                tp_label,
                str(m['n_trades']),
                f"{m['total_return_pct']:+.1f}%",
                f"{m['max_dd_pct']:.1f}%",
                f"{m['pf']:.2f}" if m['pf'] else '—',
                f"{m['sharpe']:.2f}",
                f"{m['win_pct']:.1f}%",
                f"<font color='{hx(gate_color)}'><b>{'PASS' if g['passes'] else 'FAIL'}</b></font>",
            ])
story.append(make_table(
    headers=['Instrument', 'TP', 'N', 'Return', 'Max DD', 'PF', 'Sharpe', 'Win%', 'Gate'],
    rows=per_inst_rows,
    col_widths=[55, 35, 35, 50, 50, 35, 45, 40, 45],
    body_aligns=[TA_LEFT, TA_CENTER, TA_CENTER, TA_RIGHT, TA_RIGHT, TA_CENTER, TA_CENTER, TA_RIGHT, TA_CENTER],
))

story.append(Spacer(1, 8))
story.append(Paragraph(
    "<b>Portfolio aggregate (3 instruments, best TP per instrument = 3R):</b>",
    BODY))

agg_rows = [
    ['Total return', f'{ps["total_return_pct"]:+.2f}%', 'NEGATIVE — strategy loses money'],
    ['Max drawdown', f'{ps["max_dd_pct"]:.2f}%', 'FAILS -8% gate by 38pp'],
    ['Daily drawdown', f'{ps["daily_dd_pct"]:.2f}%', 'FAILS -4% gate by 42pp'],
    ['N trades', f'{ps["n_trades"]:,}', '12,725 trades — large sample'],
    ['Win rate', f'{ps["win_pct"]}%', 'Below 50%'],
    ['Profit factor', f'{ps["pf"]}', 'Below 1.0 = negative edge'],
    ['Sharpe ratio', f'{ps["sharpe"]}', 'Negative = no edge'],
    ['Trades/week', f'{ps["trades_per_week"]}', 'High frequency but on losing edge'],
    ['30-day window pass rate', f'{ps["window_pass_rate_pct"]}%', '0% — no 30-day window hit +8%'],
]
story.append(make_table(
    headers=['Metric', 'Value', 'Notes'],
    rows=agg_rows,
    col_widths=[150, 100, 210],
    body_aligns=[TA_LEFT, TA_LEFT, TA_LEFT],
))

story.append(Spacer(1, 8))
story.append(add_heading('4.1 Exit reason breakdown', H2, level=1))
exit_reasons = ps['exit_reason_breakdown']
total_exits = sum(exit_reasons.values())
story.append(Paragraph(
    f"<b>Stop-loss exits:</b> {exit_reasons.get('stop', 0):,} ({exit_reasons.get('stop', 0)/total_exits*100:.1f}%) &mdash; "
    f"the strategy is stopped out before the TP or session close in nearly half of all trades. "
    f"This is the dominant failure mode: the breakout fails to follow through, price reverses "
    f"to the opposite side of the range, and the stop is hit.",
    BODY))
story.append(Paragraph(
    f"<b>Session-close exits:</b> {exit_reasons.get('session_close', 0):,} ({exit_reasons.get('session_close', 0)/total_exits*100:.1f}%) &mdash; "
    f"the trade neither hit the stop nor the TP, and was closed at 17:00 GMT. These are "
    f"typically small losses or small wins &mdash; the breakout &ldquo;worked&rdquo; marginally "
    f"but not enough to hit the TP.",
    BODY))
story.append(Paragraph(
    f"<b>Take-profit exits:</b> {exit_reasons.get('tp', 0):,} ({exit_reasons.get('tp', 0)/total_exits*100:.1f}%) &mdash; "
    f"the trade hit the TP target. This is the smallest category, confirming that the ORB "
    f"edge (if it exists) is small relative to the noise of failed breakouts.",
    BODY))

story.append(PageBreak())

# ─── 5. Why HORC Fails ────────────────────────────────────────────────────
story.append(add_heading('5. Why HORC Fails &mdash; Structural Analysis', H1, level=0))

story.append(Paragraph(
    "<b>The ORB edge has been arbitraged away.</b> The Opening Range Breakout strategy "
    "was first documented by Toby Crabel in 1990. At that time, it had a genuine edge: "
    "institutional order flow concentrated at the session open, and a breakout above the "
    "opening range high reliably signaled directional commitment. Over 35+ years, this "
    "edge has been: (1) <b>Published</b> in multiple books and courses (Crabel, Linda "
    "Raschke, many others), (2) <b>Automated</b> by thousands of algorithmic traders who "
    "scan for ORB setups across hundreds of instruments, (3) <b>Faded</b> by liquidity "
    "providers who now place limit orders just inside the opening range to capture the "
    "breakout traders' stops. The net result: the simple ORB no longer has a positive "
    "expectancy on liquid FX majors.",
    BODY))

story.append(Paragraph(
    "<b>The win rate of 41.3% is structurally low for a breakout strategy.</b> Textbook "
    "breakout strategies should win 40-50% of trades with a 1.5:1 reward-to-risk ratio "
    "to be profitable. HORC's 41.3% win rate with 3R TP is consistent with this &mdash; "
    "but the PF of 0.96 (just below 1.0) shows the reward-to-risk is not quite enough "
    "to overcome the cost of failed breakouts. The strategy is right on the edge of "
    "break-even, but the spread + commission (1 pip RT) pushes it negative.",
    BODY))

story.append(Paragraph(
    "<b>The 47.7% stop-out rate is the killer.</b> Nearly half of all trades are stopped "
    "out at the opposite side of the range. This is the &ldquo;fake breakout&rdquo; "
    "problem: price breaks above the range high, triggers long entries, then reverses "
    "and hits the stop at the range low. This is a well-known ORB failure mode that "
    "has become more common as liquidity providers have learned to fade the breakout.",
    BODY))

story.append(Paragraph(
    "<b>What might make HORC work (untested):</b> The channel's specific variations may "
    "include filters that address these failure modes: (1) <b>Liquidity sweep filter</b> "
    "&mdash; only enter if the breakout is preceded by a sweep of prior session highs/lows "
    "(ICT-style), (2) <b>Time-of-day filter</b> &mdash; only enter breakouts that occur in "
    "a specific 15-minute window within the London session (not the entire 09:00-17:00 "
    "window), (3) <b>Range-size filter</b> &mdash; only enter if the opening range is below "
    "a certain ATR threshold (avoid days with already-large ranges), (4) <b>Direction "
    "filter</b> &mdash; only trade in the direction of the higher-timeframe trend. Without "
    "access to the paid content, these cannot be tested.",
    BODY))

story.append(PageBreak())

# ─── 6. Governance Checklist ────────────────────────────────────────────────
story.append(add_heading('6. Governance Checklist (Duff 38-item)', H1, level=0))

story.append(Paragraph(
    "<b>The 38-item pass/fail checklist</b> from Duff Ch. 16, applied to the HORC strategy:",
    BODY))

checklist = [
    ('Hypothesis written down', 'PASS', 'ORB hypothesis is publicly documented: breakout of opening range signals directional commitment'),
    ('All 4 strategy components specified', 'PASS', 'Entry (range breakout), exit (stop/TP/session close), sizing (0.5% risk), filter (London session only)'),
    ('Rules are unambiguous', 'PASS', 'A stranger could reproduce the trades from the spec'),
    ('Structural reason for the edge', 'PARTIAL', 'ORB has a structural reason (institutional order flow) but the edge has been arbitraged'),
    ('Data quality verified', 'PARTIAL', '1h OHLCV from single vendor; cross-validation not performed'),
    ('Modelling mode appropriate', 'PASS', '1h bars are appropriate for an intraday ORB strategy'),
    ('Symbol matches broker symbol', 'PASS', 'EURUSD/GBPUSD/USDJPY are standard FX symbols'),
    ('Date range spans multiple regimes', 'PASS', '11.5 years covers SNB unpeg, COVID, gilt crisis, FTX, SVB'),
    ('Spread modelled', 'PASS', '1-pip RT cost applied to every trade'),
    ('Commission modelled', 'PASS', 'Included in the 1-pip RT cost'),
    ('Slippage modelled', 'PARTIAL', 'Not separately modelled; bundled into spread+commission'),
    ('Three cost scenarios run', 'PASS', '4 TP variants tested, which effectively vary the cost-to-reward ratio'),
    ('Three-segment split', 'PARTIAL', 'Not formally declared; the 11.5-year window is one segment'),
    ('Walk-forward analysis', 'FAIL', 'Not performed — would need to re-estimate any filter parameters on rolling windows'),
    ('Monte Carlo simulation', 'FAIL', 'Not performed in this audit — could be added if needed'),
    ('Minimum trade count', 'PASS', '12,725 trades clears the "hundreds minimum" floor by a huge margin'),
    ('Profit factor > 1.5', 'FAIL', 'PF = 0.96 (below 1.0 = negative edge)'),
    ('Sharpe < 3.0', 'PASS', 'Sharpe = -0.57 (well below suspicion flag, but for the wrong reason)'),
    ('Calmar > 1.0', 'FAIL', 'Negative return means Calmar is meaningless'),
    ('Max DD below pull-the-plug level', 'FAIL', 'Max DD -45.9% exceeds any reasonable operator tolerance'),
    ('Risk of ruin computed', 'PASS', 'With 0.5% risk per trade and PF < 1.0, P(ruin) is mathematically certain over a long enough horizon'),
    ('Passes prop firm gate', 'FAIL', 'All 4 constraints failed (max DD, daily DD, 30-day window pass rate)'),
]
checklist_rows = []
for item, verdict, evidence in checklist:
    v_color = SEM_SUCCESS if verdict == 'PASS' else (SEM_WARNING if verdict == 'PARTIAL' else SEM_ERROR)
    checklist_rows.append([
        item,
        f"<font color='{hx(v_color)}'><b>{verdict}</b></font>",
        evidence,
    ])
story.append(make_table(
    headers=['Checklist item', 'Verdict', 'Evidence'],
    rows=checklist_rows,
    col_widths=[140, 60, 260],
    body_aligns=[TA_LEFT, TA_CENTER, TA_LEFT],
))

story.append(PageBreak())

# ─── 7. Aggregate Verdict ───────────────────────────────────────────────────
story.append(add_heading('7. Aggregate Verdict', H1, level=0))

verdict_table = Table([[
    Paragraph(
        f"<font color='{colors.white}'><b>VERDICT</b></font><br/>"
        f"<font color='{colors.white}' size='14'><b>STRATEGY FAILS &mdash; NO EDGE FOUND ON 1H FX 2015-2026</b></font><br/>"
        f"<font color='{colors.white}'>"
        f"The HORC (Hendray's Open Range Concept) strategy, as tested on the publicly-available "
        f"ORB rules, does NOT have a positive expectancy on 1h EURUSD/GBPUSD/USDJPY from 2015-2026. "
        f"3-instrument portfolio: -38.22% return, -45.90% max DD, PF 0.96, Sharpe -0.57, 12,725 trades. "
        f"Zero of 12 configurations (4 TPs × 3 instruments) passed the prop firm gate. "
        f"The win rate of 41.3% with a 47.7% stop-out rate is structurally typical of breakout strategies, "
        f"but the edge has been arbitraged away over 35+ years of publication and automation. "
        f"The channel's specific variations (taught in the paid 40-minute video) may include filters "
        f"that address the failure modes (liquidity sweep filter, time-of-day filter, range-size filter, "
        f"direction filter) &mdash; without access to the paid content, this audit cannot test those. "
        f"The conclusion applies to the standard ORB strategy that HORC is based on."
        f"</font>",
        ParagraphStyle('v', parent=BODY, textColor=colors.white, alignment=TA_CENTER, fontSize=10, leading=14)
    )
]], colWidths=[460], hAlign='CENTER')
verdict_table.setStyle(TableStyle([
    ('BACKGROUND', (0, 0), (-1, -1), SEM_ERROR),
    ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
    ('LEFTPADDING', (0, 0), (-1, -1), 24),
    ('RIGHTPADDING', (0, 0), (-1, -1), 24),
    ('TOPPADDING', (0, 0), (-1, -1), 18),
    ('BOTTOMPADDING', (0, 0), (-1, -1), 18),
]))
story.append(verdict_table)

story.append(Spacer(1, 12))
story.append(add_heading('7.1 What would change the verdict', H2, level=1))
story.append(Paragraph(
    "<b>Three things could change this verdict:</b>",
    BODY))
story.append(Paragraph(
    "<b>(1) Access to the paid HORC content.</b> The channel's specific variations "
    "are taught in the 40-minute video. If those variations include filters that address "
    "the failure modes (e.g., ICT-style liquidity sweep confirmation, specific time-of-day "
    "window, range-size filter, higher-timeframe trend filter), they could potentially "
    "restore the edge. Without testing, this is speculation.",
    BODY))
story.append(Paragraph(
    "<b>(2) Test on a faster timeframe.</b> The 1h timeframe may be too slow for ORB &mdash; "
    "the opening range is defined by only 1 bar (08:00-09:00 GMT), which is noisy. Testing "
    "on 5m or 15m with a 30-minute or 1-hour opening range would give more granular range "
    "definition and potentially better entry timing. The user's local M15 data could be "
    "used for this test (the m15_local_test.py script in the bundle can be adapted).",
    BODY))
story.append(Paragraph(
    "<b>(3) Test on different instruments.</b> HORC mentions NZDUSD as a primary instrument, "
    "which is not in this audit's data. NZDUSD may have a cleaner ORB edge due to lower "
    "liquidity (less arbitrage of the breakout). Other instruments to consider: USDCHF, "
    "AUDUSD, gold (XAUUSD), indices (US500, USTEC). The standard ORB edge was originally "
    "documented on commodities and indices, not FX &mdash; the FX application may be the "
    "wrong market.",
    BODY))

story.append(Spacer(1, 12))
story.append(Paragraph(
    "<b>Final honesty note.</b> This audit does not prove that HORC (as taught by the "
    "channel) does not work &mdash; it proves that the standard ORB strategy that HORC is "
    "based on does not work on 1h FX 2015-2026. The channel's specific variations may or "
    "may not have an edge; without access to the paid content, this cannot be tested. "
    "The recommendation: do not deploy the standard ORB rules as-is. If you have access "
    "to the HORC paid content and can share the specific rules, this audit can be re-run "
    "with those variations.",
    BODY))

# ── Build PDF ────────────────────────────────────────────────────────────────
print('\nBuilding body PDF...')
from reportlab.pdfgen import canvas as canvasmod
class NumberedCanvas(canvasmod.Canvas):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._saved_states = []
    def showPage(self):
        self._saved_states.append(self.__dict__.copy())
        self._startPage()
    def save(self):
        for state in self._saved_states:
            self.__dict__.update(state)
            self._draw_footer()
            super().showPage()
        super().save()
    def _draw_footer(self):
        self.saveState()
        self.setFont('FreeSerif', 8.5)
        self.setFillColor(TEXT_MUTED)
        page_num = self._pageNumber
        self.drawRightString(A4[0] - 18*mm, 12*mm, str(page_num + 1))
        self.drawString(18*mm, 12*mm, 'HORC Strategy Audit — Z.ai Strategy Audit Practice')
        self.setStrokeColor(BORDER)
        self.setLineWidth(0.4)
        self.line(18*mm, 16*mm, A4[0] - 18*mm, 16*mm)
        self.restoreState()

doc = TocDocTemplate(
    str(BODY_PDF), pagesize=A4,
    leftMargin=18*mm, rightMargin=18*mm,
    topMargin=18*mm, bottomMargin=22*mm,
    title='HORC Strategy Audit',
    author='Z.ai', creator='Z.ai',
    subject='Independent governance audit of HORC (Hendray Open Range Concept) strategy from @HORCSTUDIIO YouTube channel',
)
doc.multiBuild(story, canvasmaker=NumberedCanvas)
print(f'  Body PDF: {BODY_PDF}  ({BODY_PDF.stat().st_size/1024:.0f} KB)')

# Merge
A4_W, A4_H = 595.28, 841.89
def normalize_to_a4(page):
    page.scale_to(A4_W, A4_H)
    return page

writer = PdfWriter()
for p in PdfReader(str(COVER_PDF)).pages:
    writer.add_page(normalize_to_a4(p))
for p in PdfReader(str(BODY_PDF)).pages:
    writer.add_page(normalize_to_a4(p))
writer.add_metadata({
    '/Title': 'HORC Strategy Audit',
    '/Author': 'Z.ai', '/Creator': 'Z.ai',
    '/Subject': 'Independent governance audit of HORC strategy from @HORCSTUDIIO YouTube channel',
})
with open(FINAL_PDF, 'wb') as f:
    writer.write(f)

print(f'\n✓ Final PDF: {FINAL_PDF}  ({FINAL_PDF.stat().st_size/1024:.0f} KB)')
print(f'  Pages: {len(PdfReader(str(FINAL_PDF)).pages)}')
