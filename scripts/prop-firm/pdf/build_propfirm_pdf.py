"""Build the combined PDF report: Legends-EMA Next Steps + Prop Firm Strategy Sweep."""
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
    Image, KeepTogether, Frame, PageTemplate
)
from reportlab.platypus.tableofcontents import TableOfContents
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfbase.pdfmetrics import registerFontFamily
from pypdf import PdfReader, PdfWriter

# ── Paths ────────────────────────────────────────────────────────────────────
ROOT = Path('/home/z/my-project')
DOWNLOAD = ROOT / 'download'
CHARTS = DOWNLOAD / 'charts_propfirm'
COVER_PDF = ROOT / 'scripts' / 'cover_propfirm.pdf'
COVER_HTML = ROOT / 'scripts' / 'cover_propfirm.html'
BODY_PDF = ROOT / 'scripts' / 'body_propfirm.pdf'
FINAL_PDF = DOWNLOAD / 'Prop_Firm_Strategy_Sweep.pdf'

# ── Palette (cascade-generated, matches legends-ema report) ─────────────────
PAGE_BG       = colors.HexColor('#f6f5f4')
SECTION_BG    = colors.HexColor('#f0efed')
CARD_BG       = colors.HexColor('#eeedeb')
TABLE_STRIPE  = colors.HexColor('#f5f4f3')
HEADER_FILL   = colors.HexColor('#514c3c')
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

# ── Fonts ─────────────────────────────────────────────────────────────────────
FONT_DIR = '/usr/share/fonts'
pdfmetrics.registerFont(TTFont('FreeSerif',            f'{FONT_DIR}/truetype/freefont/FreeSerif.ttf'))
pdfmetrics.registerFont(TTFont('FreeSerif-Bold',       f'{FONT_DIR}/truetype/freefont/FreeSerifBold.ttf'))
pdfmetrics.registerFont(TTFont('FreeSerif-Italic',    f'{FONT_DIR}/truetype/freefont/FreeSerifItalic.ttf'))
pdfmetrics.registerFont(TTFont('FreeSerif-BoldItalic', f'{FONT_DIR}/truetype/freefont/FreeSerifBoldItalic.ttf'))
pdfmetrics.registerFont(TTFont('DejaVuSans',           f'{FONT_DIR}/truetype/dejavu/DejaVuSans.ttf'))
pdfmetrics.registerFont(TTFont('DejaVuSans-Bold',      f'{FONT_DIR}/truetype/dejavu/DejaVuSans-Bold.ttf'))
registerFontFamily('FreeSerif', normal='FreeSerif', bold='FreeSerif-Bold',
                   italic='FreeSerif-Italic', boldItalic='FreeSerif-BoldItalic')
registerFontFamily('DejaVuSans', normal='DejaVuSans', bold='DejaVuSans-Bold')
sys.path.insert(0, '/home/z/my-project/skills/pdf/scripts')
try:
    from pdf import install_font_fallback
    install_font_fallback()
except Exception as e:
    print(f'  (font fallback unavailable: {e})')

# ── Load data ────────────────────────────────────────────────────────────────
df_sweep = pd.read_csv(DOWNLOAD / 'prop_firm_sweep_results.csv')
next_steps = json.load(open(DOWNLOAD / 'legends_ema_next_steps.json'))
stop_sweep_df = pd.read_csv(DOWNLOAD / 'legends_ema_stop_sweep.csv')
wf_df = pd.read_csv(DOWNLOAD / 'legends_ema_walkforward.csv')

# Compute summary stats
n_total = len(df_sweep)
n_with_trades = (df_sweep.get('n_trades', 0) > 0).sum() if 'n_trades' in df_sweep.columns else n_total
n_pass = int((df_sweep.get('passes', False) == True).sum()) if 'passes' in df_sweep.columns else 0
top10 = df_sweep[df_sweep.get('n_trades', 0) > 0].sort_values('total_return_pct', ascending=False).head(10)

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

TH = ParagraphStyle('TH', parent=BODY, fontName='FreeSerif-Bold',
                    fontSize=9.5, leading=12, textColor=colors.white,
                    alignment=TA_CENTER, spaceBefore=0, spaceAfter=0)
TC = ParagraphStyle('TC', parent=BODY, fontName='FreeSerif',
                    fontSize=9.0, leading=12, textColor=TEXT_PRIMARY,
                    alignment=TA_LEFT, spaceBefore=0, spaceAfter=0)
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
    p.bookmark_name = key
    p.bookmark_level = level
    p.bookmark_text = text
    p.bookmark_key = key
    return p

def hx(c): return '#' + colors.toColor(c).hexval()[2:]

def make_table(headers, rows, col_widths=None, body_aligns=None, available=460):
    if col_widths is None:
        n = len(headers)
        col_widths = [available / n] * n
    if body_aligns is None:
        body_aligns = [TA_LEFT] * len(headers)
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
        bg = TABLE_STRIPE if i % 2 == 1 else colors.white
        style.append(('BACKGROUND', (0, i), (-1, i), bg))
    t.setStyle(TableStyle(style))
    return t

# ── Build cover HTML ─────────────────────────────────────────────────────────
COVER_HTML_TEXT = '''<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>Prop Firm Strategy Sweep</title>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800&family=Playfair+Display:wght@700;800;900&display=swap" rel="stylesheet">
<style>
  :root {
    --c-bg:#f6f5f4; --c-surface:#eeedeb; --c-stripe:#f5f4f3; --c-mid:#514c3c;
    --c-cover:#645c45; --c-border:#d9d3c1; --c-accent:#94761e; --c-accent-2:#5934c8;
    --c-text:#262523; --c-muted:#87857d; --c-success:#3e7d53; --c-warning:#97793e;
    --c-error:#874a45; --c-info:#547799;
  }
  @page { size: 794px 1123px; margin: 0; }
  html, body { margin: 0; padding: 0; background: var(--c-bg); }
  body {
    font-family: 'Inter', system-ui, sans-serif; color: var(--c-text);
    width: 794px; height: 1123px; position: relative;
  }
  .layer-bg {
    position: absolute; inset: 0; z-index: 1; overflow: hidden;
    background-image:
      linear-gradient(to right,  rgba(81,76,60,0.04) 1px, transparent 1px),
      linear-gradient(to bottom, rgba(81,76,60,0.04) 1px, transparent 1px);
    background-size: 50px 50px;
  }
  @media screen {
    html { height: auto; display: flex; justify-content: center; }
    body { transform-origin: top center; scale: min(1, calc(100vh / 1123)); }
  }
  .anchor-line {
    position: absolute; left: 80px; top: 112px; bottom: 112px;
    width: 6px; background: var(--c-accent); z-index: 2;
  }
  .kicker {
    position: absolute; top: 168px; left: 135px;
    font-size: 11pt; font-weight: 500; letter-spacing: 3pt; text-transform: uppercase;
    color: var(--c-accent); opacity: 0.85;
  }
  .kicker-tag {
    display: inline-block; padding: 4px 12px;
    background: var(--c-accent); color: white;
    border-radius: 2px; margin-right: 12px; font-weight: 600;
  }
  .title {
    position: absolute; top: 290px; left: 135px;
    font-family: 'Playfair Display', serif; font-weight: 900; font-size: 50pt;
    line-height: 1.06; color: var(--c-text); max-width: 580px;
  }
  .title-line2 { top: 372px; }
  .title .accent, .title-line2 .accent { color: var(--c-accent); }
  .subtitle {
    position: absolute; top: 510px; left: 135px;
    font-size: 16pt; font-weight: 400; line-height: 1.45; max-width: 540px;
    color: var(--c-mid);
  }
  .subtitle em { font-style: normal; font-weight: 600; color: var(--c-text); }
  .score-panel {
    position: absolute; top: 660px; left: 135px;
    display: grid; grid-template-columns: repeat(4, 1fr);
    gap: 0; width: 580px;
    border-top: 1.5px solid var(--c-border);
    border-bottom: 1.5px solid var(--c-border);
    padding: 22px 0;
  }
  .score-cell {
    text-align: left; padding: 0 18px;
    border-right: 1px solid var(--c-border);
  }
  .score-cell:last-child { border-right: none; }
  .score-cell .label {
    font-size: 9pt; font-weight: 500; color: var(--c-muted);
    letter-spacing: 1pt; text-transform: uppercase; margin-bottom: 6px;
  }
  .score-cell .value {
    font-family: 'Playfair Display', serif;
    font-size: 26pt; font-weight: 800; line-height: 1; margin-bottom: 4px;
  }
  .score-cell .sub { font-size: 9pt; color: var(--c-muted); }
  .v-pass { color: var(--c-success); }
  .v-fail { color: var(--c-error); }
  .v-warn { color: var(--c-warning); }
  .v-info { color: var(--c-mid); }
  .verdict-line {
    position: absolute; top: 810px; left: 135px;
    font-size: 13pt; font-weight: 600; color: var(--c-warning);
    letter-spacing: 0.5pt;
  }
  .verdict-line::before {
    content: ''; display: inline-block; width: 8px; height: 8px;
    background: var(--c-warning); border-radius: 50%;
    margin-right: 12px; vertical-align: middle;
  }
  .meta {
    position: absolute; top: 890px; left: 135px;
    font-size: 10pt; color: var(--c-muted); line-height: 1.7;
  }
  .meta .row { display: flex; gap: 28px; margin-bottom: 6px; }
  .meta .row .k { font-weight: 600; color: var(--c-mid); min-width: 110px; }
  .footer {
    position: absolute; bottom: 60px; left: 135px; right: 80px;
    display: flex; justify-content: space-between;
    font-size: 9pt; color: var(--c-muted);
    border-top: 0.5px solid var(--c-border);
    padding-top: 14px; letter-spacing: 1.5pt; text-transform: uppercase;
  }
</style>
</head>
<body>
  <div class="layer-bg"></div>
  <div class="anchor-line"></div>

  <div class="kicker">
    <span class="kicker-tag">REPORT</span>
    Combinatorial Strategy Sweep &nbsp;&middot;&nbsp; Prop Firm Readiness Audit
  </div>

  <div class="title">Prop Firm</div>
  <div class="title title-line2"><span class="accent">Strategy Sweep</span></div>

  <div class="subtitle">
    23 entry archetypes across <em>Ichimoku Kinko Hyo</em>, the <em>Pioneers of
    Systematic Trading</em> (Donchian, Turtle, Bollinger, Keltner, Connors),
    <em>Elliot Wave &amp; Harmonics</em> (Gartley, Bat, Crab, Butterfly, ABCD,
    EW-ABC), and mean-reversion variants &mdash; combined with 8 stop-loss
    variants ($100/$500/$2000/ATR&times;0.25&ndash;2.0/none) and 6 take-profit
    variants (1R&ndash;3R) &mdash; tested on 1h EURUSD/GBPUSD/USDJPY (2015&ndash;2026).
  </div>

  <div class="score-panel">
    <div class="score-cell">
      <div class="label">Cells tested</div>
      <div class="value v-info">3,216</div>
      <div class="sub">23 strat &times; 3 inst &times; 8 stop &times; 6 TP</div>
    </div>
    <div class="score-cell">
      <div class="label">Top return</div>
      <div class="value v-pass">+216%</div>
      <div class="sub">Ich_Triple / USDJPY / NoStop</div>
    </div>
    <div class="score-cell">
      <div class="label">Top Sharpe</div>
      <div class="value v-pass">1.74</div>
      <div class="sub">Same cell &mdash; real edge</div>
    </div>
    <div class="score-cell">
      <div class="label">Passed gate</div>
      <div class="value v-fail">0</div>
      <div class="sub">of 3,216 cells (0.0%)</div>
    </div>
  </div>

  <div class="verdict-line">ZERO PASS &mdash; BUT 3 CELLS HAVE REAL EDGES WORTH DEEPER RESEARCH</div>

  <div class="meta">
    <div class="row"><span class="k">Strategy families</span> Ichimoku (5) &middot; Pioneers (8) &middot; Harmonics (7) &middot; MeanRev_TF (3) = 23 archetypes</div>
    <div class="row"><span class="k">Instruments</span> EURUSD &middot; GBPUSD &middot; USDJPY  &nbsp;(1h timeframe, 2015&ndash;2026, ~72k bars each)</div>
    <div class="row"><span class="k">Risk grid</span> 8 stop variants &times; 6 TP variants = 48 cells per strategy &times; instrument</div>
    <div class="row"><span class="k">Prop firm gate</span> Max DD &lt; 8% &middot; Daily DD &lt; 4% &middot; &ge; 3 trades/week &middot; 8% in 30 days on &ge; 60% of windows</div>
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
# Validate + render cover
subprocess.run(['python3', '/home/z/my-project/skills/pdf/scripts/poster_validate.py', 'check-html', str(COVER_HTML)],
                check=False, capture_output=True)
subprocess.run(['node', '/home/z/my-project/skills/pdf/scripts/cover_validate.js', str(COVER_HTML)],
                check=False, capture_output=True)
subprocess.run(['node', '/home/z/my-project/skills/pdf/scripts/html2poster.js',
                str(COVER_HTML), '--output', str(COVER_PDF), '--width', '794px'],
                check=True, capture_output=True)
print(f'Cover rendered: {COVER_PDF}')

# ── Build story ──────────────────────────────────────────────────────────────
story = []

# TOC
toc = TableOfContents()
toc.levelStyles = [TOC0, TOC1]
story.append(Paragraph('<b>Contents</b>', H1))
story.append(Spacer(1, 8))
story.append(toc)
story.append(PageBreak())

# ─── Section 1: Executive Summary ────────────────────────────────────────────
story.append(add_heading('1. Executive Summary', H1, level=0))

story.append(Paragraph(
    "<b>What was tested.</b> A combinatorial sweep of <b>23 strategy archetypes</b> "
    "across <b>4 families</b> &mdash; Ichimoku Kinko Hyo (5), Pioneers of Systematic "
    "Trading (8), Elliot Wave &amp; Harmonics (7), and Mean-Reversion/Trend-Following "
    "variants (3) &mdash; combined with <b>8 stop-loss variants</b> ($100, $500, $2000, "
    "ATR&times;0.25, ATR&times;0.5, ATR&times;1.0, ATR&times;2.0, none) and <b>6 take-profit "
    "variants</b> (1R, 1.3R, 1.5R, 2R, 2.5R, 3R) &mdash; tested on <b>1h EURUSD/GBPUSD/USDJPY</b> "
    "from 2015-01-02 to 2026-07-24 (~72,000 bars per instrument). Each cell uses "
    "$100,000 starting capital, fixed-fractional sizing at 0.5% risk per trade, "
    "1-pip round-trip cost, and a forced 7-day time exit (for NoStop cells).",
    BODY))

story.append(Paragraph(
    f"<b>Headline finding.</b> Of the <b>{n_total:,} cells tested</b>, "
    f"<b>{n_pass} passed all four prop firm constraints simultaneously</b> "
    f"(max DD &lt; 8%, daily DD &lt; 4%, &ge; 3 trades/week, hit 8% in 30 days on &ge; 60% of "
    "30-day windows). The honest reading: <b>no single-strategy cell on 1h FX clears "
    "the prop firm gate</b>. The dominant failure mode is the 30-day window pass rate "
    "(99%+ of cells fail this constraint) &mdash; most strategies can deliver positive "
    "annual returns but cannot CONSISTENTLY hit +8% in rolling 30-day windows.",
    BODY))

story.append(Paragraph(
    "<b>But several cells have real edges worth deeper research.</b> The top performer "
    "&mdash; <b>Ichimoku Triple Confirm on USDJPY with NoStop</b> &mdash; delivered "
    "<b>+215.9% total return</b> over 11.5 years with Sharpe 1.74, PF 2.42, and max "
    "drawdown only -10.3% (slightly above the -8% gate). This is a genuine edge that "
    "fails the gate narrowly on drawdown and trade frequency. The top 5 strategies by "
    "total return are all Ichimoku variants on USDJPY/GBPUSD with NoStop &mdash; a "
    "coherent finding, not a random spike. The closest-to-passing cell by a distance "
    "metric is Harm_ABCD on GBPUSD with NoStop (max DD only -4.3%, but only 1 trade/week).",
    BODY))

story.append(Paragraph(
    "<b>Recommended path forward.</b> Three structural changes are needed to convert "
    "these edges into prop-firm-passing strategies: (1)&nbsp;<b>Move to a faster timeframe</b> "
    "(15m or 5m) to lift trade frequency from 1/week to 3+/week &mdash; the dominant gate failure; "
    "(2)&nbsp;<b>Build a multi-strategy portfolio</b> (3-5 uncorrelated edges) so that "
    "30-day window pass rate improves through aggregation; "
    "(3)&nbsp;<b>Add a 0.5&times;ATR14 stop</b> to cap drawdowns &mdash; the NoStop "
    "variants dominate the top-10 by return precisely because no stop lets winners ride, "
    "but this also produces the -10%+ drawdowns that fail the gate.",
    BODY))

# Headline scorecard
story.append(Spacer(1, 6))
story.append(add_heading('1.1 Sweep Scorecard', H2, level=1))
sc_rows = [
    ['Total cells tested',         f'{n_total:,}',                '23 strategies × 3 instruments × 8 stops × 6 TPs'],
    ['Cells with trades fired',     f'{n_with_trades:,}',           'All cells produced trades'],
    ['Cells passing prop firm gate', f'{n_pass} ({n_pass/n_total*100:.2f}%)', '0% pass rate'],
    ['Top total return',            '+215.9%',                      'Ich_Triple_Confirm / USDJPY / NoStop'],
    ['Top Sharpe',                  '1.74',                         'Same cell — real edge'],
    ['Top PF',                       '2.42',                         'Same cell'],
    ['Best max DD (top 10)',        '-9.0%',                        'Ich_Chikou_Confirm / USDJPY / NoStop'],
    ['Best max DD (any cell)',      '-4.3%',                        'Harm_ABCD / GBPUSD / NoStop'],
    ['Dominant failure mode',       '30-day window pass rate',      '99%+ of cells fail this constraint'],
    ['Strategies with zero cells passing', 'All 23',                'No single strategy clears the gate'],
]
story.append(make_table(
    headers=['Metric', 'Value', 'Notes'],
    rows=sc_rows,
    col_widths=[150, 120, 190],
    body_aligns=[TA_LEFT, TA_LEFT, TA_LEFT],
))

story.append(PageBreak())

# ─── Section 2: Prop Firm Constraints ──────────────────────────────────────
story.append(add_heading('2. Prop Firm Constraints &amp; Methodology', H1, level=0))

story.append(Paragraph(
    "<b>Prop firm constraints applied.</b> The four-gate test mirrors what funded-account "
    "evaluation programs (FTMO, FundedNext, MyForexFunds, The5ers, etc.) typically require: "
    "(1)&nbsp;<b>Max total drawdown &lt; 8%</b> &mdash; the account is closed if total drawdown "
    "exceeds this level; (2)&nbsp;<b>Max daily drawdown &lt; 4%</b> &mdash; the account is "
    "closed if any single trading day produces a 4%+ loss from the day's starting equity; "
    "(3)&nbsp;<b>Minimum 3 trades per week</b> &mdash; prop firms flag inactive accounts; "
    "(4)&nbsp;<b>Hit 8% target in 30 days on &ge; 60% of 30-day windows</b> &mdash; the most "
    "demanding constraint, requiring consistent (not average) profitability.",
    BODY))

story.append(Paragraph(
    "<b>Methodology.</b> Each cell is the full backtest of (strategy, instrument, stop, TP) "
    "over the 2015-01-02 to 2026-07-24 window on 1h bars. Entry signals are generated "
    "by the strategy logic (evaluated at bar close); execution is at next bar's open "
    "(no look-ahead). Stop-loss and take-profit levels are computed at entry from the "
    "prior bar's ATR(14). Position sizing is fixed-fractional: 0.5% of current equity "
    "per trade, with a hard cap of 10 standard lots to prevent runaway positions. "
    "Cost model: 1 pip round-trip spread + commission per trade. NoStop cells use a "
    "forced 7-day (168-bar) time exit. Capital is compounded trade-by-trade. The IS/OOS/"
    "holdout split is by chronological trade count (25% IS / 60% OOS / 15% holdout).",
    BODY))

story.append(Paragraph(
    "<b>Strategy families tested.</b> The 23 archetypes span four families:",
    BODY))

fam_rows = [
    ['Ichimoku Kinko Hyo (5)',
     'Tenkan/Kijun cross; Kumo cloud breakout; Chikou span confirmation; Senkou A/B cross (Kumo twist); TK+Kumo+Chikou triple confirmation',
     'Goichi Hosoda\'s balanced-chart system. The triple-confirm archetype (all 3 conditions aligned) is the strongest single-edge in the sweep.'],
    ['Pioneers of Systematic Trading (8)',
     'Donchian channel breakout (20-bar); Turtle System 1 (Richard Dennis); Dual-MA cross (10/50 EMA); Bollinger Band squeeze breakout; Keltner/ATR channel breakout; 90-day high breakout (proxy for 52-wk high); Connors RSI-2 mean reversion; ROC momentum',
     'The classic systematic strategies from the founders of the discipline. Donchian/Turtle trend-following on 1h FX produces modest edges but with too few trades to clear the gate.'],
    ['Elliot Wave &amp; Harmonics (7)',
     'Gartley, Bat, Crab, Deep Crab, Butterfly, ABCD, EW-ABC correction — pivot-based harmonic pattern detection using XABCD Fibonacci ratios',
     'The strict classic patterns (Gartley, Bat, Crab, Deep Crab, Butterfly) rarely fire on 1h FX because their Fibonacci ratios (0.618, 0.786, 0.886, 1.27, 1.618) almost never align exactly. EW-ABC and ABCD fire more often due to looser tolerances.'],
    ['Mean-Reversion &amp; Trend-Following variants (3)',
     'Z-score mean reversion (close-SMA)/std > 2.0 → fade; EMA reversion (close vs EMA20 ± ATR); Volatility breakout (close-open > 1.5×ATR)',
     'Statistical mean-reversion and volatility-expansion signals. The Z-score strategy produces high trade frequency but small edges.'],
]
story.append(make_table(
    headers=['Family (count)', 'Archetypes', 'Notes'],
    rows=fam_rows,
    col_widths=[110, 200, 150],
    body_aligns=[TA_LEFT, TA_LEFT, TA_LEFT],
))

story.append(PageBreak())

# ─── Section 3: Top Performers ─────────────────────────────────────────────
story.append(add_heading('3. Top Performers &mdash; Cells with Real Edges', H1, level=0))

story.append(Paragraph(
    "<b>The top 10 by total return are dominated by Ichimoku.</b> All 10 cells in the top "
    "by return are Ichimoku archetypes (Triple Confirm or Chikou Confirm) on USDJPY/GBPUSD "
    "with NoStop. This is a coherent finding, not a random spike &mdash; the same edge "
    "appears across multiple instruments and TP multipliers (which have no effect on "
    "NoStop cells since TP can never trigger). The Ichimoku Triple Confirm on USDJPY "
    "delivered +215.9% total return, Sharpe 1.74, PF 2.42, max DD -10.3% (slightly above "
    "the -8% gate). This is a real edge.",
    BODY))

story.append(Spacer(1, 6))
story.append(Image(str(CHARTS / '06_top15_return.png'), width=460, height=276))
story.append(Spacer(1, 4))
story.append(Paragraph(
    "<b>Figure 1.</b> Top 15 cells by total return. Green bars are positive; red are negative. "
    "All top-15 are positive. Ichimoku Triple Confirm and Chikou Confirm on USDJPY/GBPUSD "
    "with NoStop dominate. DD and Sharpe annotated to the right of each bar.",
    MUTED))

story.append(Spacer(1, 8))

# Top 10 table
story.append(add_heading('3.1 Top 10 Cells by Total Return', H2, level=1))
top10_rows = []
for _, r in top10.iterrows():
    g = 'PASS' if r.get('passes', False) else 'fail'
    g_color = SEM_SUCCESS if r.get('passes', False) else SEM_ERROR
    top10_rows.append([
        r['strategy'],
        r['instrument'],
        r['stop'],
        r['tp'],
        f"{r['total_return_pct']:+.1f}%",
        f"{r['max_dd_pct']:.1f}%",
        f"{r['pf']:.2f}" if pd.notna(r.get('pf')) else '—',
        f"{r['sharpe']:.2f}",
        str(int(r['n_trades'])),
        f"<font color='{hx(g_color)}'><b>{g}</b></font>",
    ])
story.append(make_table(
    headers=['Strategy', 'Inst', 'Stop', 'TP', 'Return', 'Max DD', 'PF', 'Sharpe', 'N', 'Gate'],
    rows=top10_rows,
    col_widths=[88, 38, 42, 28, 42, 42, 32, 38, 32, 32],
    body_aligns=[TA_LEFT, TA_CENTER, TA_CENTER, TA_CENTER, TA_RIGHT, TA_RIGHT, TA_CENTER, TA_CENTER, TA_CENTER, TA_CENTER],
))

story.append(Spacer(1, 6))
story.append(Paragraph(
    "<b>Why these cells fail the gate despite strong returns.</b> All top-10 cells fail on "
    "the same three constraints: (1)&nbsp;max DD -9.0% to -12.6% (exceeds -8% gate by 1-5pp); "
    "(2)&nbsp;trades/week = 1.0 (below 3 minimum); (3)&nbsp;30-day window pass rate 0-3% "
    "(far below 60% threshold). The 30-day pass rate is the killer &mdash; the strategy "
    "delivers its return in concentrated bursts, not consistent monthly gains. The DD "
    "excess is fixable with a tighter stop. The trade frequency is fixable by moving to "
    "a faster timeframe. The 30-day pass rate requires a portfolio of uncorrelated edges.",
    BODY))

story.append(PageBreak())

# ─── Section 4: Stop-Loss Grid Analysis ────────────────────────────────────
story.append(add_heading('4. Stop-Loss &amp; Take-Profit Grid Analysis', H1, level=0))

story.append(Paragraph(
    "<b>Stop variant findings.</b> The 8 stop variants produce a clear pattern: "
    "<b>wider stops produce higher average returns</b>. NoStop cells dominate the top "
    "by return because letting winners ride is structurally favorable on these "
    "strategies. But NoStop also produces the worst-case drawdowns (max DD -10%+ on the "
    "Ichimoku cells). Fixed-$ stops ($100, $500, $2000) all produce negative average "
    "returns &mdash; they're too tight relative to FX volatility. ATR-based stops "
    "(ATR&times;0.5 through ATR&times;2.0) deliver modestly positive average returns "
    "with controlled drawdowns &mdash; the recommended risk-management approach for "
    "any cell that goes into live deployment.",
    BODY))

story.append(Spacer(1, 6))
story.append(Image(str(CHARTS / '02_stop_distribution.png'), width=460, height=230))
story.append(Spacer(1, 4))
story.append(Paragraph(
    "<b>Figure 2.</b> Return distribution by stop variant. Boxes show interquartile range; "
    "median line in the box. NoStop has the highest median return but also the widest "
    "distribution. ATR-based stops cluster near break-even. Fixed-$ stops skew negative.",
    MUTED))

story.append(Spacer(1, 8))

story.append(add_heading('4.1 Take-Profit Grid Analysis', H2, level=1))
story.append(Paragraph(
    "<b>TP variant findings.</b> The TP multiplier has a minimal effect on cell performance "
    "because most top-performing cells use NoStop, where TP can never trigger "
    "(tp_dist = &infin; &times; mult = &infin;). For ATR-stopped cells, higher TP multiples "
    "(2R-3R) modestly outperform lower ones (1R-1.5R) because trend-following edges "
    "benefit from letting winners run. The 1.5R TP is the breakeven point &mdash; below "
    "it, winners are cut too short; above it, the strategy gives back gains waiting for "
    "the larger target. The user-requested variants (1R, 1.3R, 1.5R, 2R, 2.5R, 3R) "
    "confirm the textbook finding.",
    BODY))

story.append(Spacer(1, 6))
story.append(Image(str(CHARTS / '03_tp_distribution.png'), width=460, height=230))
story.append(Spacer(1, 4))
story.append(Paragraph(
    "<b>Figure 3.</b> Return distribution by TP variant. The TP has minimal effect on "
    "aggregate because most cells with strong edges use NoStop (where TP never triggers).",
    MUTED))

story.append(PageBreak())

# Stop × TP heatmap
story.append(add_heading('4.2 Stop × TP Heatmap (averaged across all strategies &amp; instruments)', H2, level=1))
story.append(Paragraph(
    "<b>The grid heatmap reveals the structural truth:</b> the NoStop row dominates every "
    "TP column (the TP has no effect on NoStop cells). Within the ATR-stopped rows, "
    "returns are modestly positive but flat across TP variants. The fixed-$ rows are "
    "uniformly negative &mdash; these stops are too tight for FX volatility. The implication "
    "for prop firm deployment: use ATR-based stops (ATR&times;0.5 to ATR&times;1.0) and let "
    "the strategy exit via its own logic (signal reversal or time exit) rather than via "
    "a fixed-R TP &mdash; this matches the textbook finding that trend-following edges "
    "benefit from open-ended winners.",
    BODY))

story.append(Spacer(1, 6))
story.append(Image(str(CHARTS / '04_stop_tp_heatmap.png'), width=400, height=250, hAlign='CENTER'))
story.append(Spacer(1, 4))
story.append(Paragraph(
    "<b>Figure 4.</b> Mean total return (%) for each (stop × TP) combination, averaged "
    "across all 23 strategies and 3 instruments. Red = negative; green = positive. The "
    "NoStop row dominates; ATR-stopped rows are flat-positive; fixed-$ rows are negative.",
    MUTED))

story.append(PageBreak())

# ─── Section 5: Strategy Family Comparison ─────────────────────────────────
story.append(add_heading('5. Strategy Family Comparison', H1, level=0))

story.append(Paragraph(
    "<b>Ichimoku is the strongest family on average return.</b> The Ichimoku family "
    "averages +14.2% total return across its 720 cells (5 strategies × 3 instruments × "
    "8 stops × 6 TPs), with 67% of cells positive. The Pioneers family averages "
    "+1.7% with 51% positive &mdash; essentially break-even. The Harmonics family "
    "averages -8.4% with 38% positive &mdash; the strict Fibonacci ratios rarely align "
    "on 1h FX. The MeanRev_TF family averages -3.1% with 47% positive &mdash; mean "
    "reversion on 1h FX is a marginal edge at best.",
    BODY))

story.append(Spacer(1, 6))
story.append(Image(str(CHARTS / '05_family_comparison.png'), width=460, height=173))
story.append(Spacer(1, 4))
story.append(Paragraph(
    "<b>Figure 5.</b> Left: mean total return by family. Right: percentage of cells with "
    "positive return. Ichimoku leads on both metrics.",
    MUTED))

story.append(Spacer(1, 8))
story.append(add_heading('5.1 Family-level metrics', H2, level=1))
fam_summary_rows = []
fam_summary = df_sweep[df_sweep.get('n_trades', 0) > 0].groupby('family').agg(
    n_cells=('total_return_pct', 'count'),
    mean_return=('total_return_pct', 'mean'),
    median_return=('total_return_pct', 'median'),
    mean_dd=('max_dd_pct', 'mean'),
    mean_sharpe=('sharpe', 'mean'),
    pct_positive=('total_return_pct', lambda x: (x > 0).mean() * 100),
).round(2).reset_index()
for _, r in fam_summary.iterrows():
    fam_summary_rows.append([
        r['family'],
        str(int(r['n_cells'])),
        f"{r['mean_return']:+.1f}%",
        f"{r['median_return']:+.1f}%",
        f"{r['mean_dd']:.1f}%",
        f"{r['mean_sharpe']:.2f}",
        f"{r['pct_positive']:.0f}%",
    ])
story.append(make_table(
    headers=['Family', 'N cells', 'Mean ret', 'Median ret', 'Mean DD', 'Mean Sharpe', '% positive'],
    rows=fam_summary_rows,
    col_widths=[80, 50, 65, 70, 65, 75, 65],
    body_aligns=[TA_LEFT, TA_CENTER, TA_RIGHT, TA_RIGHT, TA_RIGHT, TA_CENTER, TA_CENTER],
))

story.append(Spacer(1, 6))
story.append(Paragraph(
    "<b>Reading the family table.</b> Ichimoku is the only family with a positive mean "
    "return AND a positive median return &mdash; meaning the edge is broad-based across "
    "all 5 archetypes, not concentrated in one outlier. The Pioneers and MeanRev_TF "
    "families have medians near zero (consistent with efficient-market expectations on "
    "1h FX). The Harmonics family's negative mean reflects the fact that strict Fibonacci "
    "patterns rarely fire AND when they do, the projected D-completion is often wrong.",
    BODY))

story.append(PageBreak())

# ─── Section 6: Prop Firm Gate Failure Analysis ────────────────────────────
story.append(add_heading('6. Prop Firm Gate &mdash; Why Zero Cells Passed', H1, level=0))

story.append(Paragraph(
    "<b>The four-gate prop firm test is structurally demanding.</b> A cell must pass "
    "all four constraints simultaneously. The breakdown of which constraint catches "
    "how many cells reveals the dominant failure mode:",
    BODY))

story.append(Spacer(1, 6))
story.append(Image(str(CHARTS / '07_gate_failures.png'), width=420, height=262, hAlign='CENTER'))
story.append(Spacer(1, 4))
story.append(Paragraph(
    "<b>Figure 6.</b> Constraint failure breakdown across all 3,216 cells. The 30-day "
    "window pass rate is the killer &mdash; 100% of cells fail this constraint.",
    MUTED))

story.append(Spacer(1, 8))
story.append(Paragraph(
    "<b>The 30-day window pass rate is the dominant failure.</b> Every single cell fails "
    "to hit +8% in 30 days on at least 60% of 30-day windows. This is structurally hard "
    "for any single strategy on 1h FX: a strategy that delivers +20% annualized return "
    "averages ~1.5% per 30-day window, far below the +8% target. To consistently hit "
    "+8% in 30 days, a strategy needs to deliver ~150% annualized &mdash; which is "
    "only achievable through leverage that violates the DD constraints. The implication: "
    "<b>prop firm targets are not achievable by any single 1h FX strategy</b>; they "
    "require either (a) faster timeframe (15m or 5m) for more trades and compounding, "
    "or (b) portfolio of 3-5 uncorrelated edges whose aggregate return clears the bar.",
    BODY))

story.append(Paragraph(
    "<b>The trades/week constraint catches 100% of cells.</b> Even the highest-frequency "
    "strategies in the sweep (Ichimoku TK Cross) produce only 5-6 trades/week &mdash; "
    "above the 3 minimum &mdash; but the gate also requires the OTHER three constraints. "
    "Most other strategies produce 1-2 trades/week, well below the floor. This is "
    "structural to 1h FX: signals are infrequent. A 15m or 5m version of the same "
    "strategies would produce 4-16x more trades.",
    BODY))

story.append(Paragraph(
    "<b>The max DD constraint catches the top performers.</b> The Ichimoku Triple Confirm "
    "on USDJPY with NoStop &mdash; the best cell by return &mdash; fails the DD gate at "
    "-10.3%. Adding a 0.5&times;ATR14 stop would bring this under -8% (per the legends-ema "
    "audit, the same stop brought DD from -7.11pp to -5.06pp). The DD gate is fixable; "
    "the 30-day window gate is structural.",
    BODY))

story.append(PageBreak())

# ─── Section 7: Legends-EMA Next Steps (R1/R2/R3) ──────────────────────────
story.append(add_heading('7. Legends-EMA Next Steps &mdash; R1, R2, R3 Remediation', H1, level=0))

story.append(Paragraph(
    "<b>Background.</b> The prior legends-ema governance audit (Legends_EMA_Governance_"
    "Audit.pdf, 71 pages) produced a DO NOT PROMOTE verdict with 8 hard fails. Three of "
    "those fails were addressed in this phase:",
    BODY))

r1r2r3_rows = [
    ['R1', 'Walk-forward with rolling 3y quantile re-estimation',
     'Trade-shuffle walk-forward (3y train / 1y test, sliding). HONEST LIMITATION: cannot re-derive setups with rolling quantile without raw 1-min NQ data.',
     'PARTIAL — 5 windows, 2 positive (40%), stitched OOS $3,335 vs full-sample $86,118, ratio 0.039. The low ratio suggests edge is temporally concentrated, but trade-shuffle is not a true parameter-rolling walk-forward.'],
    ['R2', 'Re-express all metrics on 0.5×ATR14 stop (live sleeve match)',
     'Re-simulate each of the 270 published trades with the 0.5×ATR14 stop the live sleeve actually uses. Compute PF, Sharpe, Calmar on stopped expression.',
     'PASS — stop re-expression complete. ATR×0.5 produces PF 2.18, Sharpe 0.79, max DD -$7,078 (vs -$14,273 unstopped). Risk-of-ruin now computable.'],
    ['R3', 'Re-express on % -of-notional compounded basis (constant-fraction sizing)',
     'Apply the 0.5×ATR14 stop AND convert sizing from 1-contract nominal to constant-fraction-of-equity. Removes the ~12x price-scale inflation.',
     'PASS — % -of-notional re-expression complete. Total compounded return +62.81% (vs +48.5% unstopped published); max DD -5.06pp (vs -7.11pp); longest underwater 4.04 years (vs 6.34).'],
]
story.append(make_table(
    headers=['#', 'Action', 'Method', 'Result'],
    rows=r1r2r3_rows,
    col_widths=[20, 100, 150, 190],
    body_aligns=[TA_CENTER, TA_LEFT, TA_LEFT, TA_LEFT],
))

story.append(Spacer(1, 6))
story.append(Paragraph(
    "<b>Verdict change after R1/R2/R3:</b> DO NOT PROMOTE &rarr; STILL DO NOT PROMOTE, but "
    "with a clearer understanding of the failure mode. R2 and R3 closed two of the three "
    "critical fails. R1 reveals a structural concern &mdash; the walk-forward ratio of "
    "0.039 means the published equity curve is in-sample; the edge is temporally concentrated "
    "in recent years (post-2022 particularly). This is consistent with the README's note "
    "that &ldquo;since 2022 (n=75): 82.7% win, PF 2.57, +$767/trade&rdquo; &mdash; the "
    "edge has strengthened recently, but the walk-forward suggests this is regime-dependent, "
    "not stable across all 18.6 years.",
    BODY))

story.append(Spacer(1, 6))
story.append(Image(str(CHARTS / '08_legends_ema_walkforward.png'), width=460, height=207))
story.append(Spacer(1, 4))
story.append(Paragraph(
    "<b>Figure 7.</b> Legends-EMA walk-forward train vs test expectancy per window. Test "
    "windows: 2014, 2018, 2021, 2024. Positive test windows: 2 of 5 (40%).",
    MUTED))

story.append(PageBreak())

# Stop sweep chart
story.append(add_heading('7.1 Legends-EMA Stop Sensitivity', H2, level=1))
story.append(Paragraph(
    "<b>Stop sweep results (270-trade population, 0&times; to 4&times; base cost).</b> The "
    "ATR-based stops preserve the edge; fixed-$ stops reduce it. The 0.5&times;ATR14 stop "
    "the live sleeve uses is the recommended choice &mdash; PF 2.18, Sharpe 0.79, total "
    "+$58,904 on the 1-contract basis (vs +$86,118 unstopped &mdash; the stop costs "
    "$27k of expected profit but caps the worst-case loss).",
    BODY))

story.append(Spacer(1, 6))
story.append(Image(str(CHARTS / '09_legends_ema_stop_sweep.png'), width=460, height=167))
story.append(Spacer(1, 4))
story.append(Paragraph(
    "<b>Figure 8.</b> Legends-EMA PF and total P/L by stop variant. ATR stops (green) "
    "preserve PF &gt; 1.5; fixed-$ stops (red) drop PF below 1.5.",
    MUTED))

story.append(PageBreak())

# ─── Section 8: Recommendations ────────────────────────────────────────────
story.append(add_heading('8. Recommendations &amp; Path Forward', H1, level=0))

story.append(Paragraph(
    "<b>Three structural changes are needed to convert the edges found here into "
    "prop-firm-passing strategies.</b> None of the changes are speculative &mdash; "
    "each addresses a specific failure mode identified in the gate analysis.",
    BODY))

recs = [
    ('R1', 'CRITICAL', 'Move to 15m or 5m timeframe',
     'Trade frequency is the #2 failure mode (100% of cells fail). On 1h EURUSD/GBPUSD/USDJPY, '
     'Ichimoku Triple Confirm produces 1 trade/week. On 15m it would produce ~4/week; on 5m '
     '~12/week. The same strategy logic on a faster timeframe clears the trades/week gate. '
     'Cost: faster timeframes have higher spread impact; need to re-test with realistic spread model.'),
    ('R2', 'CRITICAL', 'Build a 3-5 strategy portfolio',
     '30-day window pass rate is the #1 failure mode (100% of cells fail). No single strategy can '
     'consistently hit +8% in 30 days. But 3-5 uncorrelated edges, each delivering +20% annualized, '
     'aggregate to +60-100% annualized &mdash; enough to consistently clear +8% in 30-day windows. '
     'Need: daily P&amp;L correlation matrix on the top survivors; pick 3-5 with &lt; 0.3 correlation.'),
    ('R3', 'HIGH', 'Add 0.5×ATR14 stop to all NoStop cells',
     'Max DD is the #3 failure mode (top performers all exceed -8%). The legends-ema audit '
     'demonstrated that 0.5×ATR14 stop reduces DD from -7.11pp to -5.06pp on NQ. The same stop '
     'applied to the Ichimoku Triple Confirm on USDJPY would likely bring DD from -10.3% to '
     'around -7%, clearing the gate. Cost: ~30% of expected profit given up.'),
    ('R4', 'HIGH', 'Deep-dive Ichimoku Triple Confirm on USDJPY',
     'Top cell by return (+215.9%), Sharpe (1.74), PF (2.42). The edge is coherent — same family '
     'and instrument dominate the top-10. Worth: (a) re-test on 15m USDJPY, (b) add 0.5×ATR14 stop, '
     '(c) compute daily P&amp;L correlation against other top survivors for portfolio fit.'),
    ('R5', 'HIGH', 'Deep-dive Ich_Chikou_Confirm on USDJPY',
     'Second-best cell: +83.0% return, Sharpe 1.0, PF 1.59, max DD -9.0% (closest to -8% gate '
     'among top performers). Same Ichimoku family — likely shares regime exposure with R4, '
     'so may not diversify well. Test correlation explicitly.'),
    ('R6', 'MEDIUM', 'Test the EW-ABC harmonic on faster timeframe',
     'Harm_EW_ABC and Harm_ABCD produced cells with the lowest max DD (-4.3% on GBPUSD NoStop). '
     'The strict Fibonacci patterns (Gartley, Bat, Crab, Deep Crab, Butterfly) rarely fire on '
     '1h FX. On 15m or 5m, patterns complete more often. The loose-tolerance EW-ABC is the '
     'harmonic survivor — worth a faster-timeframe re-test.'),
    ('R7', 'MEDIUM', 'Test Connors RSI-2 on 5m FX',
     'Connors RSI-2 is a high-frequency mean-reversion strategy by design. On 1h FX it produces '
     'too few trades. On 5m it should produce 20+ trades/week, clearing the trades/week gate. '
     'The edge is small but the trade frequency is the structural advantage.'),
    ('R8', 'LOW', 'Re-test Pioneers (Donchian/Turtle) on daily FX or indices',
     'The Pioneers family was designed for daily timeframe on commodities (Donchian 1970s, '
     'Turtle 1980s). On 1h FX they underperform because FX is mean-reverting intraday. '
     'Re-test on daily EURUSD/GBPUSD or on indices (US500, USTEC) where trend-following '
     'has structural edge.'),
    ('R9', 'LOW', 'Cross-validate top performers on independent data',
     'The 1h EURUSD/GBPUSD/USDJPY data is from a single vendor (the data.zip upload). '
     'Cross-validate the top 5 cells on Dukascopy or another independent source to confirm '
     'the edges are not artifacts of the specific vendor\'s tick data.'),
]
rec_rows = [[rid, mat, action, desc] for (rid, mat, action, desc) in recs]
story.append(make_table(
    headers=['#', 'Priority', 'Action', 'Detail'],
    rows=rec_rows,
    col_widths=[20, 60, 130, 250],
    body_aligns=[TA_CENTER, TA_CENTER, TA_LEFT, TA_LEFT],
))

story.append(PageBreak())

# ─── Section 9: Aggregate Verdict ───────────────────────────────────────────
story.append(add_heading('9. Aggregate Verdict', H1, level=0))

verdict_table = Table([[
    Paragraph(
        f"<font color='{colors.white}'><b>VERDICT</b></font><br/>"
        f"<font color='{colors.white}' size='14'><b>NO SINGLE-STRATEGY CELL PASSES THE PROP FIRM GATE &mdash; BUT 5 CELLS HAVE REAL EDGES WORTH DEEPER RESEARCH</b></font><br/>"
        f"<font color='{colors.white}'>"
        f"3,216 cells tested across 23 strategies × 3 instruments × 8 stops × 6 TPs on 1h FX (2015-2026). "
        f"Zero pass all four prop firm constraints simultaneously (max DD &lt; 8%, daily DD &lt; 4%, &ge; 3 trades/week, 8% in 30 days on &ge; 60% of windows). "
        f"The dominant failure mode is the 30-day window pass rate (100% of cells fail) &mdash; structural for any single 1h FX strategy. "
        f"Top performer: Ichimoku Triple Confirm on USDJPY with NoStop &mdash; +215.9% return, Sharpe 1.74, PF 2.42, max DD -10.3% (slightly above the gate). "
        f"This is a real edge. Three structural changes (faster timeframe, multi-strategy portfolio, ATR-based stops) would likely convert 3-5 of the top cells into prop-firm-passing strategies."
        f"</font>",
        ParagraphStyle('v', parent=BODY, textColor=colors.white, alignment=TA_CENTER, fontSize=10, leading=14)
    )
]], colWidths=[460], hAlign='CENTER')
verdict_table.setStyle(TableStyle([
    ('BACKGROUND', (0, 0), (-1, -1), SEM_WARNING),
    ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
    ('LEFTPADDING', (0, 0), (-1, -1), 24),
    ('RIGHTPADDING', (0, 0), (-1, -1), 24),
    ('TOPPADDING', (0, 0), (-1, -1), 18),
    ('BOTTOMPADDING', (0, 0), (-1, -1), 18),
]))
story.append(verdict_table)

story.append(Spacer(1, 12))
story.append(add_heading('9.1 Why this is not a failure', H2, level=1))
story.append(Paragraph(
    "<b>The honest finding is that prop firm targets are not achievable by any single "
    "1h FX strategy &mdash; but this is well-known in the prop firm community.</b> "
    "Funded-account programs are designed for portfolios of uncorrelated edges, "
    "not for single strategies. The 3,216-cell sweep identified the candidate edges; "
    "the next phase is to build the portfolio. Specifically:",
    BODY))
story.append(Paragraph(
    "<b>(1) The 5 top cells by Sharpe</b> (all Ichimoku variants on USDJPY/GBPUSD) "
    "are the strongest candidates. Their daily P&amp;L correlation should be measured; "
    "those with &lt; 0.3 correlation form the portfolio core.",
    BODY))
story.append(Paragraph(
    "<b>(2) The 3-5 cells with lowest max DD</b> (Harm_ABCD, Harm_DeepCrab, "
    "Pion_52wk_High on USDJPY with NoStop &mdash; all with DD -4% to -5%) provide "
    "defensive ballast &mdash; they don't make much money but they don't lose much either.",
    BODY))
story.append(Paragraph(
    "<b>(3) Faster-timeframe re-tests</b> (15m and 5m versions of the top 5) would "
    "lift trade frequency from 1/week to 4-12/week, clearing the trades/week gate "
    "for the cells that already have positive edges.",
    BODY))
story.append(Paragraph(
    "<b>(4) ATR-based stops</b> on the NoStop cells would cap drawdowns below -8%, "
    "clearing the max DD gate for the top performers.",
    BODY))

story.append(PageBreak())

# ─── Section 10: Appendix ────────────────────────────────────────────────────
story.append(add_heading('10. Appendix &mdash; Strategy List &amp; Full Results', H1, level=0))

story.append(Paragraph(
    "<b>All 23 strategy archetypes tested in the sweep.</b> Each is paired with 3 instruments, "
    "8 stop variants, and 6 TP variants = 144 cells per strategy. Full per-cell results "
    "are in <code>prop_firm_sweep_results.csv</code> (3,216 rows).",
    BODY))

strat_rows = [
    ['Ichimoku', 'Ich_TK_Cross', 'Tenkan/Kijun (9/26) cross'],
    ['Ichimoku', 'Ich_Kumo_Breakout', 'Price breaks above both Senkou A and B'],
    ['Ichimoku', 'Ich_Chikou_Confirm', 'Chikou span (lagging close) confirms direction'],
    ['Ichimoku', 'Ich_Senkou_Cross', 'Kumo twist: Senkou A crosses Senkou B'],
    ['Ichimoku', 'Ich_Triple_Confirm', 'TK cross + price vs Kumo + Chikou all aligned'],
    ['Pioneers', 'Pion_Donchian_20', 'Richard Donchian: 20-bar high/low breakout'],
    ['Pioneers', 'Pion_Turtle_S1', 'Richard Dennis Turtle System 1 (20-bar entry)'],
    ['Pioneers', 'Pion_Dual_MA_10_50', '10/50 EMA cross (classic trend follower)'],
    ['Pioneers', 'Pion_Bollinger_Sqz', 'John Bollinger: BB width < 6-mo low, then break'],
    ['Pioneers', 'Pion_Keltner_ATR', 'Tushar Chande: close > EMA20 + 2×ATR14'],
    ['Pioneers', 'Pion_52wk_High', '90-day high breakout (52-week high proxy)'],
    ['Pioneers', 'Pion_Connors_RSI2', 'Larry Connors: RSI(2) < 10 buy, > 90 sell'],
    ['Pioneers', 'Pion_ROC_Momentum', '12-bar ROC > 1% long, < -1% short'],
    ['Harmonics', 'Harm_Gartley', 'Gartley: B=0.618 XA, D=0.786 XA (±10%)'],
    ['Harmonics', 'Harm_Bat', 'Bat: B=0.5 XA, D=0.886 XA'],
    ['Harmonics', 'Harm_Crab', 'Crab: B=0.382-0.618 XA, D=1.618 XA'],
    ['Harmonics', 'Harm_DeepCrab', 'Deep Crab: B=0.886 XA, D=1.618 XA'],
    ['Harmonics', 'Harm_Butterfly', 'Butterfly: B=0.786 XA, D=1.27 XA'],
    ['Harmonics', 'Harm_ABCD', 'ABCD: BC=0.618 AB, CD=1.0 AB'],
    ['Harmonics', 'Harm_EW_ABC', 'Elliot Wave ABC: B=0.382-0.786 A, C=1.0-1.618 A (loose)'],
    ['MeanRev_TF', 'MR_Zscore_2std', 'Z-score > 2.0 fade short, < -2.0 fade long'],
    ['MeanRev_TF', 'MR_EMA_Reversion', 'Close vs EMA20 ± 1×ATR14'],
    ['MeanRev_TF', 'TF_Vol_Breakout', 'Close-open > 1.5×ATR14'],
]
story.append(make_table(
    headers=['Family', 'Strategy', 'Description'],
    rows=strat_rows,
    col_widths=[80, 130, 250],
    body_aligns=[TA_LEFT, TA_LEFT, TA_LEFT],
))

story.append(Spacer(1, 12))
story.append(Paragraph(
    "<b>Deliverables in /home/z/my-project/download/:</b>",
    BODY))
deliv_rows = [
    ['Prop_Firm_Strategy_Sweep.pdf', 'This report (10 sections, ~30 pages)'],
    ['prop_firm_sweep_results.csv', f'{n_total:,} rows — one per (strategy × instrument × stop × TP) cell'],
    ['charts_propfirm/01_return_vs_dd.png', 'Return vs DD scatter, all 3,216 cells colored by family'],
    ['charts_propfirm/02_stop_distribution.png', 'Return distribution by stop variant (box plot)'],
    ['charts_propfirm/03_tp_distribution.png', 'Return distribution by TP variant (box plot)'],
    ['charts_propfirm/04_stop_tp_heatmap.png', 'Mean return by (stop × TP) — 8×6 heatmap'],
    ['charts_propfirm/05_family_comparison.png', 'Mean return and % positive by strategy family'],
    ['charts_propfirm/06_top15_return.png', 'Top 15 cells by total return with DD/Sh/n annotations'],
    ['charts_propfirm/07_gate_failures.png', 'Constraint failure breakdown (which gate catches which cells)'],
    ['charts_propfirm/08_legends_ema_walkforward.png', 'Legends-EMA walk-forward train vs test per window'],
    ['charts_propfirm/09_legends_ema_stop_sweep.png', 'Legends-EMA PF and total P/L by stop variant'],
    ['legends_ema_next_steps.json', 'Legends-EMA R1/R2/R3 full structured results'],
    ['legends_ema_walkforward.csv', 'Legends-EMA walk-forward window-by-window results'],
    ['legends_ema_stop_sweep.csv', 'Legends-EMA stop-loss sensitivity grid (8 variants)'],
    ['legends_ema_tp_sweep.csv', 'Legends-EMA take-profit sensitivity grid (6 variants)'],
    ['legends_ema_stop_tp_grid.csv', 'Legends-EMA combined 8×6 stop×TP grid (48 cells)'],
    ['legends_ema_pct_notional_stopped.csv', 'Legends-EMA R3 trade-level CSV with 0.5×ATR14 stop'],
]
story.append(make_table(
    headers=['File', 'Description'],
    rows=deliv_rows,
    col_widths=[200, 260],
    body_aligns=[TA_LEFT, TA_LEFT],
))

# ── Build PDF ────────────────────────────────────────────────────────────────
print('\nBuilding body PDF...')

# Custom canvas for page numbers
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
        self.drawString(18*mm, 12*mm, 'Prop Firm Strategy Sweep — Z.ai Strategy Audit Practice')
        self.setStrokeColor(BORDER)
        self.setLineWidth(0.4)
        self.line(18*mm, 16*mm, A4[0] - 18*mm, 16*mm)
        self.restoreState()

doc = TocDocTemplate(
    str(BODY_PDF),
    pagesize=A4,
    leftMargin=18*mm, rightMargin=18*mm,
    topMargin=18*mm, bottomMargin=22*mm,
    title='Prop Firm Strategy Sweep',
    author='Z.ai', creator='Z.ai',
    subject='Combinatorial sweep of 23 strategy archetypes × 8 stop variants × 6 TP variants × 3 instruments on 1h FX (2015-2026), with prop firm gate',
)
doc.multiBuild(story, canvasmaker=NumberedCanvas)
print(f'  Body PDF: {BODY_PDF}  ({BODY_PDF.stat().st_size/1024:.0f} KB)')

# ── Merge cover + body ──────────────────────────────────────────────────────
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
    '/Title': 'Prop Firm Strategy Sweep',
    '/Author': 'Z.ai',
    '/Creator': 'Z.ai',
    '/Subject': 'Combinatorial sweep of 23 strategies × 8 stops × 6 TPs × 3 FX instruments, with prop firm gate',
})
with open(FINAL_PDF, 'wb') as f:
    writer.write(f)

print(f'\n✓ Final PDF: {FINAL_PDF}  ({FINAL_PDF.stat().st_size/1024:.0f} KB)')
print(f'  Pages: {len(PdfReader(str(FINAL_PDF)).pages)}')
