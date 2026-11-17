// ─── v2-year-round-gallery.ts — Year-Round Investment Framework v2 catalog ──
//
// Companion to v8-gallery.ts. The YearRound v2 bundle is a rebuild of the
// same 6 base strategies (Anchor Gold, Santa Rally, BTC Halving, BTC.D→ETH,
// DXY Q1, VIX Pre-Event) with:
//   • Friction costs per asset class
//   • 6 portfolio variations (A1/A2/B1/B2/C1/C2) × 3 account types
//   • Walk-forward IS/OOS, Monte Carlo, parameter plateau governance
//   • Fractal Kelly sizing, regime filter, holding-period sweep
//   • 3 MQL5 EAs (EqualWeight / SeasonalRotation / RiskParity)
//   • Daily signal generator
//
// Static reference data lives in /public/v8-backtest-lab/v2-year-round/.
// This module exposes typed catalogs for the UI to render.
//
// All reads are server-side (fs + path). The UI calls getV2YearRoundCatalog()
// via the /api/fractal/v2-year-round endpoint (to be added) or directly
// imports the static catalog (preferred — no API needed for static data).

import fs from "node:fs";
import path from "node:path";

// ─── Types ───────────────────────────────────────────────────────────────────

export interface V2StrategyMetrics {
  trades: number;
  total_return_pct: number;
  sharpe: number;
  max_drawdown_pct?: number;
  win_rate_pct?: number;
  profit_factor?: number;
  avg_hold_days?: number;
  symbols_tested?: string[];
}

export interface V2StrategyEntry {
  id: string; // "Anchor_Gold" | "Santa_Rally" | etc.
  name: string; // "Anchor Gold"
  description: string;
  category: "seasonal" | "macro" | "structural" | "volatility";
  metrics: V2StrategyMetrics | null;
}

export interface V2PortfolioMetrics {
  total_return_pct: number;
  cagr_pct?: number;
  max_dd_pct: number;
  sharpe: number;
  pf?: number;
  n_trades: number;
  win_rate_pct?: number;
  years?: number;
}

export interface V2PortfolioGates {
  max_dd?: { value: number; limit: number; pass: boolean | string };
  daily_dd?: { value: number; limit: number; pass: boolean | string };
  trades_per_week?: { value: number; limit: number; pass: boolean | string };
  thirty_day_pass?: { value: number; limit: number; pass: boolean | string };
}

export interface V2PortfolioEntry {
  /** "A1_equal_weight__prop_firm" etc. — the raw key from portfolio_results.json */
  id: string;
  /** "A1 Equal-Weight" — human label for the variation */
  variation: "A1" | "A2" | "B1" | "B2" | "C1" | "C2";
  variationLabel: string;
  /** "prop_firm" | "personal_swing" | "long_term_wealth" */
  accountType: "prop_firm" | "personal_swing" | "long_term_wealth";
  accountLabel: string;
  metrics: V2PortfolioMetrics | null;
  gates: V2PortfolioGates | null;
  overall_pass: boolean;
  /** Recommended EA file (if any) for this variation */
  eaFile?: string;
}

export interface V2ChartEntry {
  id: string;
  name: string;
  description: string;
  category: "equity" | "risk" | "governance" | "sizing";
  url: string;
}

export interface V2YearRoundCatalog {
  strategies: V2StrategyEntry[];
  portfolios: V2PortfolioEntry[];
  charts: V2ChartEntry[];
  signals: {
    date: string;
    csvUrl: string;
    jsonUrl: string;
  } | null;
  report: {
    pdfUrl: string;
    pages: number;
    title: string;
  };
  eas: { name: string; file: string; description: string; url: string }[];
  dashboard: { url: string } | null;
  readme: { url: string } | null;
}

// ─── Static catalog metadata ────────────────────────────────────────────────

const BASE_URL = "/v8-backtest-lab/v2-year-round";

const STRATEGY_META: Array<
  Pick<V2StrategyEntry, "id" | "name" | "description" | "category">
> = [
  {
    id: "Anchor_Gold",
    name: "Anchor Gold",
    description:
      "Long GOLD during safe-haven macro regime windows. Tested on 57 round-trip trades 2013-2026.",
    category: "macro",
  },
  {
    id: "Santa_Rally",
    name: "Santa Rally",
    description:
      "Seasonal entry Dec 1 → exit Feb 1 on equity indices + BTC. 48 trades, +84% net.",
    category: "seasonal",
  },
  {
    id: "BTC_Halving",
    name: "BTC Halving",
    description:
      "Cycle entry 180 days pre-halving, exit at next cycle top. 3 trades, +94% net.",
    category: "seasonal",
  },
  {
    id: "BTCD_to_ETH",
    name: "BTC.D → ETH",
    description:
      "Long ETH when BTC dominance falls below regime threshold. 10 trades, +57% net.",
    category: "structural",
  },
  {
    id: "DXY_Q1",
    name: "DXY Q1",
    description:
      "USD-sensitive pairs traded in Q1 only (seasonal USD strength). 16 trades, +1.4% net.",
    category: "macro",
  },
  {
    id: "VIX_PreEvent",
    name: "VIX Pre-Event",
    description:
      "VIX spike + mean-reversion around scheduled events (FOMC, CPI). 134 trades, +113% net.",
    category: "volatility",
  },
];

const CHART_META: Array<
  Pick<V2ChartEntry, "id" | "name" | "description" | "category"> & { filename: string }
> = [
  { id: "strategy-equity", name: "Strategy Equity Curves", description: "Per-strategy equity curves (6 strategies)", category: "equity", filename: "01_strategy_equity.png" },
  { id: "portfolio-equity", name: "Portfolio Equity", description: "Blended portfolio equity by variation (A1/A2/B1/B2/C1/C2)", category: "equity", filename: "02_portfolio_equity.png" },
  { id: "drawdown", name: "Drawdown", description: "Underwater curve — max DD + recovery periods", category: "risk", filename: "03_drawdown.png" },
  { id: "yearly-heatmap", name: "Yearly Heatmap", description: "Annual returns per strategy × year", category: "equity", filename: "04_yearly_heatmap.png" },
  { id: "holding-period", name: "Holding Period Sweep", description: "Return vs holding days — optimal exit window", category: "governance", filename: "05_holding_period.png" },
  { id: "regime-filter", name: "Regime Filter", description: "Performance with/without macro regime gate", category: "governance", filename: "06_regime_filter.png" },
  { id: "fractal-kelly", name: "Fractal Kelly Sizing", description: "Position-size leverage sweep (0.25× → 1× → 2× Kelly)", category: "sizing", filename: "07_fractal_kelly.png" },
  { id: "monte-carlo", name: "Monte Carlo", description: "1,000 path simulation — 5th/50th/95th percentile equity", category: "governance", filename: "08_monte_carlo.png" },
  { id: "walkforward", name: "Walk-Forward", description: "IS/OOS walk-forward — overfitting check", category: "governance", filename: "09_walkforward.png" },
  { id: "trade-calendar", name: "Trade Calendar", description: "Trade entry dates across the year — seasonality visualization", category: "equity", filename: "10_trade_calendar.png" },
  { id: "account-gates", name: "Account Gates", description: "Pass/fail matrix vs prop firm + personal + long-term gates", category: "risk", filename: "11_account_gates.png" },
  { id: "risk-scatter", name: "Risk Scatter", description: "Return vs max DD — efficient frontier by variation", category: "risk", filename: "12_risk_scatter.png" },
];

const EA_META: Array<{ name: string; file: string; description: string }> = [
  {
    name: "ZAI_YearRound_SeasonalRotation",
    file: "ZAI_YearRound_SeasonalRotation.mq5",
    description: "B1 variation (recommended for personal swing). Allocates by seasonal cycle.",
  },
  {
    name: "ZAI_YearRound_RiskParity",
    file: "ZAI_YearRound_RiskParity.mq5",
    description: "C1 variation (recommended for long-term wealth). Risk-parity sizing, passes 12% gate.",
  },
  {
    name: "ZAI_YearRound_EqualWeight",
    file: "ZAI_YearRound_EqualWeight.mq5",
    description: "A1 variation (aggressive, research only). Equal-weight allocation.",
  },
];

// ─── Helpers ─────────────────────────────────────────────────────────────────

function readJsonFile<T>(filePath: string): T | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, "utf-8");
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function listFilesInDir(dirAbs: string, suffix?: string): string[] {
  try {
    if (!fs.existsSync(dirAbs)) return [];
    const entries = fs.readdirSync(dirAbs, { withFileTypes: true });
    return entries
      .filter((e) => e.isFile())
      .filter((e) => !suffix || e.name.endsWith(suffix))
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

// ─── Public API ──────────────────────────────────────────────────────────────

interface StrategyResultsJson {
  [strategyId: string]: {
    trades: Array<Record<string, unknown>>;
    metrics?: Record<string, number>;
  };
}

interface PortfolioResultsJson {
  portfolios: {
    [portfolioId: string]: {
      metrics: Record<string, number>;
      daily_dd_pct?: number;
      trades_per_week?: number;
      thirty_day_pass_pct?: number;
      gates?: V2PortfolioGates;
      overall_pass?: boolean;
    };
  };
  holding_period_sweep?: unknown;
  regime_filter_test?: unknown;
  fractal_kelly_test?: unknown;
}

const VARIATION_LABELS: Record<string, V2PortfolioEntry["variation"]> = {
  A1_equal_weight: "A1",
  A2_equal_weight_mf: "A2",
  B1_seasonal_rotation: "B1",
  B2_seasonal_rotation_mf: "B2",
  C1_risk_parity: "C1",
  C2_risk_parity_mf: "C2",
};

const VARIATION_FULL_LABELS: Record<string, string> = {
  A1: "A1 — Equal-Weight",
  A2: "A2 — Equal-Weight + Money Flow",
  B1: "B1 — Seasonal Rotation",
  B2: "B2 — Seasonal Rotation + Money Flow",
  C1: "C1 — Risk-Parity",
  C2: "C2 — Risk-Parity + Money Flow",
};

const ACCOUNT_LABELS: Record<string, string> = {
  prop_firm: "Prop Firm ($100k, 8% DD gate)",
  personal_swing: "Personal Swing",
  long_term_wealth: "Long-Term Wealth",
};

const EA_BY_VARIATION: Record<string, string> = {
  A1: "ZAI_YearRound_EqualWeight.mq5",
  A2: "ZAI_YearRound_EqualWeight.mq5",
  B1: "ZAI_YearRound_SeasonalRotation.mq5",
  B2: "ZAI_YearRound_SeasonalRotation.mq5",
  C1: "ZAI_YearRound_RiskParity.mq5",
  C2: "ZAI_YearRound_RiskParity.mq5",
};

/**
 * Build the full V2 Year-Round catalog by reading the static JSON files
 * from /public/v8-backtest-lab/v2-year-round/data/.
 *
 * Server-side only (uses fs). The UI page calls this via the
 * /api/fractal/v2-year-round/route.ts endpoint, OR the page can import
 * the static parts directly for SSR.
 */
export function getV2YearRoundCatalog(): V2YearRoundCatalog {
  const projectRoot = process.cwd();
  const dataDir = path.join(projectRoot, "public", "v8-backtest-lab", "v2-year-round", "data");
  const chartsDir = path.join(projectRoot, "public", "v8-backtest-lab", "v2-year-round", "charts");
  const signalsDir = path.join(projectRoot, "public", "v8-backtest-lab", "v2-year-round", "signals");
  const easDir = path.join(projectRoot, "public", "v8-backtest-lab", "v2-year-round", "eas");

  // ── Strategies ──
  const strategyJson = readJsonFile<StrategyResultsJson>(
    path.join(dataDir, "strategy_results.json")
  );
  const strategies: V2StrategyEntry[] = STRATEGY_META.map((meta) => {
    const raw = strategyJson?.[meta.id];
    const metrics = raw?.metrics;
    return {
      ...meta,
      metrics: metrics
        ? {
            trades: metrics.n_trades ?? metrics.trades ?? (raw?.trades?.length ?? 0),
            total_return_pct: metrics.total_return_pct ?? metrics.gross_return_pct ?? 0,
            sharpe: metrics.sharpe ?? 0,
            max_drawdown_pct: metrics.max_drawdown_pct ?? metrics.max_dd_pct,
            win_rate_pct: metrics.win_rate_pct,
            profit_factor: metrics.pf ?? metrics.profit_factor,
            avg_hold_days: metrics.avg_hold_days,
            symbols_tested: Array.isArray(metrics.symbols_tested)
              ? (metrics.symbols_tested as string[])
              : undefined,
          }
        : null,
    };
  });

  // ── Portfolios ──
  const portfolioJson = readJsonFile<PortfolioResultsJson>(
    path.join(dataDir, "portfolio_results.json")
  );
  const portfolios: V2PortfolioEntry[] = [];
  if (portfolioJson?.portfolios) {
    for (const [id, p] of Object.entries(portfolioJson.portfolios)) {
      const [variationKey, accountKey] = id.split("__");
      const variation = VARIATION_LABELS[variationKey];
      if (!variation) continue;
      const accountType = accountKey as V2PortfolioEntry["accountType"];
      if (!ACCOUNT_LABELS[accountType]) continue;
      const m = p.metrics;
      portfolios.push({
        id,
        variation,
        variationLabel: VARIATION_FULL_LABELS[variation] ?? variation,
        accountType,
        accountLabel: ACCOUNT_LABELS[accountType],
        metrics: m
          ? {
              total_return_pct: m.total_return_pct ?? 0,
              cagr_pct: m.cagr_pct,
              max_dd_pct: m.max_dd_pct ?? 0,
              sharpe: m.sharpe ?? 0,
              pf: m.pf,
              n_trades: m.n_trades ?? 0,
              win_rate_pct: m.win_rate_pct,
              years: m.years,
            }
          : null,
        gates: p.gates ?? null,
        overall_pass: Boolean(p.overall_pass),
        eaFile: EA_BY_VARIATION[variation],
      });
    }
  }

  // ── Charts ──
  const charts: V2ChartEntry[] = CHART_META.map((c) => ({
    id: c.id,
    name: c.name,
    description: c.description,
    category: c.category,
    url: `${BASE_URL}/charts/${c.filename}`,
  }));

  // ── Signals (latest date) ──
  const signalFiles = listFilesInDir(signalsDir, ".json");
  let signals: V2YearRoundCatalog["signals"] = null;
  if (signalFiles.length > 0) {
    const latest = signalFiles[signalFiles.length - 1]; // sorted ascending
    const date = latest.replace(/_signals\.json$/, "");
    signals = {
      date,
      csvUrl: `${BASE_URL}/signals/${date}_signals.csv`,
      jsonUrl: `${BASE_URL}/signals/${date}_signals.json`,
    };
  }

  // ── EAs ──
  const eas = EA_META.map((ea) => ({
    name: ea.name,
    file: ea.file,
    description: ea.description,
    url: `${BASE_URL}/eas/${ea.file}`,
  }));

  // ── Dashboard ──
  const dashboardHtmlExists = fs.existsSync(
    path.join(projectRoot, "public", "v8-backtest-lab", "v2-year-round", "eas", "dashboard", "dashboard.html")
  );

  return {
    strategies,
    portfolios,
    charts,
    signals,
    report: {
      pdfUrl: `${BASE_URL}/reports/Year_Round_Investment_Framework_v2.pdf`,
      pages: 36,
      title: "Year-Round Investment Framework v2",
    },
    eas,
    dashboard: dashboardHtmlExists
      ? { url: `${BASE_URL}/eas/dashboard/dashboard.html` }
      : null,
    readme: { url: `${BASE_URL}/README.md` },
  };
}
