// ============================================================
// Quant Hub – Backtest Report Generator
// Ported from python-engine/app/engine/report.py
//
// Python's version uses ReportLab to assemble a PDF one-pager with
// strategy overview, performance metrics, trade statistics,
// attribution, and validation gauntlet sections. No TS PDF lib
// is installed in the target project, so this module returns a
// STRUCTURED JSON document capturing every section the PDF would
// contain. Callers can either:
//
//   (a) consume the structured JSON directly, or
//   (b) hand `generateReportHTML()` to the pdf skill (Playwright
//       snapshot / puppeteer) to render a printable PDF.
//
// Mirrors python-engine `generate_backtest_report` signature and
// output structure (sections + colors + labels).
// ============================================================

// ── Brand colors (ported verbatim from report.py) ────────────

export const REPORT_COLORS = {
  STEM: '#10b981',
  INK: '#1a1a1a',
  RULE: '#333333',
  PROFIT: '#1f5b40',
  LOSS: '#b91c1c',
  PAPER: '#f5f5f5',
  MUTED: '#888888',
} as const;

// ── Section types ───────────────────────────────────────────

export interface ReportHeader {
  brand: string;
  subtitle: string;
  generated_at: string;
}

export interface StrategyOverviewSection {
  strategy: string;
  symbol: string;
  period: string;
  initial_capital: number;
}

export interface PerformanceMetricPair {
  metric: string;
  value: string;
  metric_alt: string;
  value_alt: string;
}

export interface PerformanceMetricsSection {
  rows: PerformanceMetricPair[];
  total_return_pct: number;
  return_is_positive: boolean;
}

export interface TradeStatisticsSection {
  long_trades: number;
  short_trades: number;
  avg_win: number;
  avg_loss: number;
  max_consecutive_wins: number;
  max_consecutive_losses: number;
}

export interface AttributionSection {
  factors: { factor: string; contribution: number }[];
}

export interface ValidationSection {
  stages: { name: string; passed: boolean; score: number }[];
}

export interface ReportFooter {
  generated_at: string;
  author: string;
}

export interface ReportData {
  header: ReportHeader;
  strategy_overview: StrategyOverviewSection;
  performance_metrics: PerformanceMetricsSection;
  trade_statistics: TradeStatisticsSection;
  attribution: AttributionSection | null;
  validation: ValidationSection | null;
  footer: ReportFooter;
  /** Equity curve points (date + equity + drawdown). Used for chart rendering. */
  equity_curve: { date: string; equity: number; drawdown: number; drawdownPct?: number }[];
  /** Raw trade list (entry/exit dates + prices + P&L). */
  trades: Array<Record<string, unknown>>;
  /** Raw metrics dict (passed through from caller — for downstream consumers). */
  metrics: Record<string, unknown>;
  brand_colors: typeof REPORT_COLORS;
}

// ── Helpers: read metric fields (support both snake_case + camelCase) ──

function num(v: unknown, fallback = 0): number {
  if (v === null || v === undefined) return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function str(v: unknown, fallback = ''): string {
  if (v === null || v === undefined) return fallback;
  return String(v);
}

/**
 * Read a metric value trying camelCase first, then snake_case.
 * The client (PdfExportPanel) sends TS BacktestMetrics (camelCase),
 * but Python callers may still send snake_case — accept both.
 */
function pick(
  metrics: Record<string, unknown>,
  ...keys: string[]
): unknown {
  for (const k of keys) {
    if (k in metrics && metrics[k] !== undefined && metrics[k] !== null) {
      return metrics[k];
    }
  }
  return undefined;
}

function pickNum(metrics: Record<string, unknown>, fallback: number, ...keys: string[]): number {
  return num(pick(metrics, ...keys), fallback);
}

// ── Main report builder ─────────────────────────────────────

export interface GenerateReportInput {
  strategy_name?: string;
  symbol?: string;
  metrics?: Record<string, unknown>;
  equity_curve?: Array<Record<string, unknown>>;
  trades?: Array<Record<string, unknown>>;
  attribution?: Record<string, unknown> | null;
  validation?: Record<string, unknown> | null;
  author?: string;
  /** Optional start/end dates — defaults pulled from metrics if absent. */
  start_date?: string;
  end_date?: string;
}

/**
 * Generate a structured report for a backtest result.
 *
 * Mirrors python-engine `generate_backtest_report` — same sections,
 * same field labels, same color palette — but returns a JSON object
 * instead of PDF bytes. PDF binary generation can be layered on later
 * via the pdf skill (Playwright snapshot) by passing the result to
 * `generateReportHTML()`.
 *
 * @returns {ReportData} structured report
 */
export function generateReport(input: GenerateReportInput): ReportData {
  const {
    strategy_name: strategyName = 'Unknown',
    symbol = 'SPY',
    metrics = {},
    equity_curve: equityCurve = [],
    trades = [],
    attribution = null,
    validation = null,
    author = 'Quant Hub',
  } = input;

  const generatedAt = new Date();
  const generatedAtISO = generatedAt.toISOString();
  const generatedAtDisplay = generatedAt.toLocaleString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
  const generatedAtShort = generatedAt.toISOString().slice(0, 16).replace('T', ' ');

  // ── Header ────────────────────────────────────────────────
  const header: ReportHeader = {
    brand: 'Quant Hub',
    subtitle: `Strategy Backtest Report — ${generatedAtDisplay}`,
    generated_at: generatedAtISO,
  };

  // ── Strategy Overview ─────────────────────────────────────
  const startDate = str(
    input.start_date ?? pick(metrics, 'start_date', 'startDate'),
    'N/A',
  );
  const endDate = str(
    input.end_date ?? pick(metrics, 'end_date', 'endDate'),
    'N/A',
  );
  const initialCapital = pickNum(metrics, 100000, 'initial_capital', 'initialCapital');

  const strategyOverview: StrategyOverviewSection = {
    strategy: strategyName,
    symbol,
    period: `${startDate} — ${endDate}`,
    initial_capital: initialCapital,
  };

  // ── Performance Metrics ────────────────────────────────────
  // Python stored total_return_pct as percentage points (e.g. 12.34).
  // TS BacktestMetrics.totalReturn is a fraction (0.1234) — multiply by 100.
  // Support both shapes (caller may have already converted).
  const totalReturnRaw = pick(metrics, 'total_return_pct', 'totalReturn');
  const totalReturnPct =
    Math.abs(num(totalReturnRaw)) <= 1
      ? num(totalReturnRaw) * 100 // fraction → pct
      : num(totalReturnRaw); // already pct

  // Sharpe, Sortino, Calmar, Recovery Factor — ratios, no scaling
  const sharpe = pickNum(metrics, 0, 'sharpe_ratio', 'sharpeRatio');
  const sortino = pickNum(metrics, 0, 'sortino_ratio', 'sortinoRatio');
  const calmar = pickNum(metrics, 0, 'calmar_ratio', 'calmarRatio');
  const recovery = pickNum(metrics, 0, 'recovery_factor', 'recoveryFactor');
  const profitFactor = pickNum(metrics, 0, 'profit_factor', 'profitFactor');
  const totalTrades = pickNum(metrics, 0, 'total_trades', 'totalTrades');
  const avgTradeRaw = pick(metrics, 'avg_trade', 'avgTrade');
  // Avg trade is in $ (currency), not pct — no scaling
  const avgTrade = num(avgTradeRaw);

  // Max DD — Python stored as pct points (5.0); TS fraction (0.05) → ×100
  const maxDdRaw = pick(metrics, 'max_drawdown_pct', 'maxDrawdown');
  const maxDd =
    Math.abs(num(maxDdRaw)) <= 1 ? num(maxDdRaw) * 100 : num(maxDdRaw);

  // Win rate — Python pct points (55.0); TS fraction (0.55) → ×100
  const winRateRaw = pick(metrics, 'win_rate', 'winRate');
  const winRate =
    Math.abs(num(winRateRaw)) <= 1 ? num(winRateRaw) * 100 : num(winRateRaw);

  const perfRows: PerformanceMetricPair[] = [
    {
      metric: 'Total Return',
      value: `${totalReturnPct >= 0 ? '+' : ''}${totalReturnPct.toFixed(2)}%`,
      metric_alt: 'Sharpe Ratio',
      value_alt: sharpe.toFixed(2),
    },
    {
      metric: 'Max Drawdown',
      value: `${maxDd.toFixed(2)}%`,
      metric_alt: 'Sortino Ratio',
      value_alt: sortino.toFixed(2),
    },
    {
      metric: 'Win Rate',
      value: `${winRate.toFixed(1)}%`,
      metric_alt: 'Profit Factor',
      value_alt: profitFactor.toFixed(2),
    },
    {
      metric: 'Total Trades',
      value: `${totalTrades}`,
      metric_alt: 'Avg Trade',
      value_alt: `$${avgTrade.toFixed(2)}`,
    },
    {
      metric: 'Calmar Ratio',
      value: calmar.toFixed(2),
      metric_alt: 'Recovery Factor',
      value_alt: recovery.toFixed(2),
    },
  ];

  const performanceMetrics: PerformanceMetricsSection = {
    rows: perfRows,
    total_return_pct: totalReturnPct,
    return_is_positive: totalReturnPct > 0,
  };

  // ── Trade Statistics ───────────────────────────────────────
  const longTrades = pickNum(metrics, 0, 'long_trades', 'longTrades');
  const shortTrades = pickNum(metrics, 0, 'short_trades', 'shortTrades');
  const avgWin = pickNum(metrics, 0, 'avg_win', 'avgWin');
  const avgLoss = pickNum(metrics, 0, 'avg_loss', 'avgLoss');
  const maxConsecWins = pickNum(
    metrics,
    0,
    'max_consecutive_wins',
    'maxConsecutiveWins',
  );
  const maxConsecLosses = pickNum(
    metrics,
    0,
    'max_consecutive_losses',
    'maxConsecutiveLosses',
  );

  const tradeStatistics: TradeStatisticsSection = {
    long_trades: longTrades,
    short_trades: shortTrades,
    avg_win: avgWin,
    avg_loss: avgLoss,
    max_consecutive_wins: maxConsecWins,
    max_consecutive_losses: maxConsecLosses,
  };

  // ── Attribution (optional) ────────────────────────────────
  let attributionSection: AttributionSection | null = null;
  if (attribution && typeof attribution === 'object') {
    const factorsRaw = pick(attribution, 'factors') as
      | Array<Record<string, unknown>>
      | Record<string, number>
      | undefined;

    if (Array.isArray(factorsRaw)) {
      attributionSection = {
        factors: factorsRaw.map((f) => ({
          factor: str(
            pick(f, 'name') ?? pick(f, 'factor'),
            'Unknown',
          )
            .replace(/_/g, ' ')
            .replace(/\b\w/g, (c) => c.toUpperCase()),
          contribution: num(pick(f, 'contribution', 'value'), 0),
        })),
      };
    } else if (factorsRaw && typeof factorsRaw === 'object') {
      attributionSection = {
        factors: Object.entries(factorsRaw).map(([k, v]) => ({
          factor: k.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
          contribution: num(v, 0),
        })),
      };
    }
  }

  // ── Validation Gauntlet (optional) ────────────────────────
  let validationSection: ValidationSection | null = null;
  if (validation && typeof validation === 'object') {
    const stagesRaw = pick(validation, 'stages') as
      | Array<Record<string, unknown>>
      | undefined;

    if (Array.isArray(stagesRaw)) {
      validationSection = {
        stages: stagesRaw.map((s) => ({
          name: str(pick(s, 'name', 'title'), '—'),
          passed: Boolean(pick(s, 'passed', 'status') === 'pass' || pick(s, 'passed')),
          score: num(pick(s, 'score'), 0),
        })),
      };
    }
  }

  // ── Footer ────────────────────────────────────────────────
  const footer: ReportFooter = {
    generated_at: generatedAtShort,
    author,
  };

  // ── Equity curve passthrough ──────────────────────────────
  const equityCurveNormalized = equityCurve.map((pt) => ({
    date: str(pick(pt, 'date'), ''),
    equity: num(pick(pt, 'equity'), 0),
    drawdown: num(pick(pt, 'drawdown'), 0),
    drawdownPct: num(pick(pt, 'drawdownPct', 'drawdown_pct'), 0),
  }));

  return {
    header,
    strategy_overview: strategyOverview,
    performance_metrics: performanceMetrics,
    trade_statistics: tradeStatistics,
    attribution: attributionSection,
    validation: validationSection,
    footer,
    equity_curve: equityCurveNormalized,
    trades,
    metrics,
    brand_colors: REPORT_COLORS,
  };
}

// ── HTML rendering (optional helper — for future PDF generation) ──

/**
 * Render the structured report as a printable HTML string.
 *
 * Mirrors the section layout from python-engine `generate_backtest_report`
 * (header → strategy overview → metrics → trades → attribution →
 * validation → footer). The HTML can be fed to the pdf skill's
 * Playwright snapshot pipeline to produce a PDF binary.
 */
export function generateReportHTML(input: GenerateReportInput): string {
  const r = generateReport(input);
  const c = r.brand_colors;
  const returnColor = r.performance_metrics.return_is_positive ? c.PROFIT : c.LOSS;

  const fmtMoney = (v: number) =>
    `$${v.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;

  // Strategy overview rows
  const overviewRows = [
    ['Strategy', r.strategy_overview.strategy],
    ['Symbol', r.strategy_overview.symbol],
    ['Period', r.strategy_overview.period],
    ['Initial Capital', fmtMoney(r.strategy_overview.initial_capital)],
  ]
    .map(
      ([k, v]) =>
        `<tr><td class="label">${k}</td><td class="value">${v}</td></tr>`,
    )
    .join('');

  // Performance metrics rows
  const metricRows = r.performance_metrics.rows
    .map(
      (row) =>
        `<tr><td class="label">${row.metric}</td><td class="value">${
          row.metric === 'Total Return'
            ? `<span style="color:${returnColor}">${row.value}</span>`
            : row.value
        }</td><td class="label">${row.metric_alt}</td><td class="value">${row.value_alt}</td></tr>`,
    )
    .join('');

  // Trade stats rows
  const ts = r.trade_statistics;
  const tradeRows = [
    ['Long', String(ts.long_trades), `$${ts.avg_win.toFixed(2)}`],
    ['Short', String(ts.short_trades), `$${ts.avg_loss.toFixed(2)}`],
    ['Consec. Wins', String(ts.max_consecutive_wins), ''],
    ['Consec. Losses', String(ts.max_consecutive_losses), ''],
  ]
    .map(
      ([a, b, c2]) =>
        `<tr><td class="label">${a}</td><td>${b}</td><td>${c2}</td></tr>`,
    )
    .join('');

  // Attribution section (optional)
  const attributionHTML = r.attribution
    ? `<h2 class="section">Performance Attribution</h2>
       <table class="grid">
         <thead><tr><th class="label">Factor</th><th class="label">Contribution</th></tr></thead>
         <tbody>
           ${r.attribution.factors
             .map(
               (f) =>
                 `<tr><td>${f.factor}</td><td>$${f.contribution.toFixed(2)}</td></tr>`,
             )
             .join('')}
         </tbody>
       </table>`
    : '';

  // Validation section (optional)
  const validationHTML = r.validation
    ? `<h2 class="section">Validation Gauntlet</h2>
       <table class="grid">
         <thead><tr><th class="label">Stage</th><th class="label">Result</th><th class="label">Score</th></tr></thead>
         <tbody>
           ${r.validation.stages
             .map(
               (s) =>
                 `<tr><td>${s.name}</td><td style="color:${
                   s.passed ? c.PROFIT : c.LOSS
                 }">${s.passed ? 'PASS' : 'FAIL'}</td><td>${Math.round(s.score)}</td></tr>`,
             )
             .join('')}
         </tbody>
       </table>`
    : '';

  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Quant Hub Backtest Report</title>
<style>
  @page { size: letter; margin: 0.75in; }
  body { font-family: Helvetica, Arial, sans-serif; color: ${c.INK}; margin: 0; padding: 0; }
  h1 { font-size: 24px; font-weight: bold; margin: 0 0 4px 0; }
  .subtitle { font-size: 10px; color: ${c.MUTED}; margin-bottom: 20px; }
  h2.section { font-size: 12px; font-weight: bold; color: ${c.STEM}; margin: 16px 0 8px 0; }
  table { border-collapse: collapse; width: 100%; }
  td, th { padding: 4px 6px; font-size: 9px; }
  .label { color: ${c.MUTED}; font-weight: bold; }
  .value { color: ${c.INK}; }
  .grid td, .grid th { border: 0.5px solid ${c.RULE}; }
  .grid thead { background: #f0f0f0; }
  .footer { margin-top: 30px; font-size: 7px; color: ${c.MUTED}; }
</style></head>
<body>
  <h1>Quant Hub</h1>
  <div class="subtitle">${r.header.subtitle}</div>

  <h2 class="section">Strategy Overview</h2>
  <table>
    <tbody>${overviewRows}</tbody>
  </table>

  <h2 class="section">Performance Metrics</h2>
  <table class="grid">
    <thead><tr><th class="label">Metric</th><th class="label">Value</th><th class="label">Metric</th><th class="label">Value</th></tr></thead>
    <tbody>${metricRows}</tbody>
  </table>

  <h2 class="section">Trade Statistics</h2>
  <table class="grid">
    <thead><tr><th class="label">Direction</th><th class="label">Count</th><th class="label">Avg P&amp;L</th></tr></thead>
    <tbody>${tradeRows}</tbody>
  </table>

  ${attributionHTML}
  ${validationHTML}

  <div class="footer">Generated by Quant Hub — ${r.footer.generated_at} | ${r.footer.author}</div>
</body></html>`;
}
