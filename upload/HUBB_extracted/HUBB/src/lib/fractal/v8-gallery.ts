// ─── v8-gallery.ts — Catalog the V8 backtest lab results ─────────────────────
//
// The V8 Backtest Lab is a static catalog of pre-computed strategy backtests
// (BTC dominance, anchor, VIX pre-event, halving, DXY, Santa rally, composite).
// Files were copied from the user's V8_Backtest_Lab.zip into /public/v8-backtest-lab/.
//
// This module provides a typed catalog of those files for the UI to render.

import fs from "node:fs";
import path from "node:path";

// ─── Types ───────────────────────────────────────────────────────────────────

export interface V8StrategyResult {
  id: string;
  name: string;
  description: string;
  category: "seasonal" | "macro" | "structural" | "composite";
  baseDir: string;
  equityCurvePng: string;
  summaryJson: string;
  mainBacktestCsv: string;
  tradesCsvs: string[];
  extraFiles: { name: string; path: string }[];
}

export interface V8StrategySummary {
  id: string;
  name: string;
  description: string;
  category: string;
  total_return_pct?: number;
  sharpe?: number;
  max_drawdown_pct?: number;
  win_rate_pct?: number;
  total_trades?: number;
  symbols_tested?: string[];
  png_paths: { name: string; url: string }[];
  csv_paths: { name: string; url: string }[];
  json_url?: string;
  html_url?: string;
  v21_snapshot_url?: string;
}

// ─── Static catalog ──────────────────────────────────────────────────────────
//
// The strategies are well-known V8/V14/V21 research outputs. We hardcode
// the catalog so the UI doesn't need to scan the filesystem on every request.
// If you add a new strategy, add an entry here + drop the files in the right
// folder under /public/v8-backtest-lab/strategies/.

const BASE_URL = "/v8-backtest-lab";

interface CatalogEntry {
  id: string;
  name: string;
  description: string;
  category: V8StrategyResult["category"];
  baseDir: string; // relative to BASE_URL/strategies/
  equityCurvePng: string;
  summaryJson: string;
  mainBacktestCsv: string;
  tradePrefix: string; // e.g. "v8_btcd_trades_" → matches v8_btcd_trades_LTC.csv etc.
  extraFiles: { name: string; filename: string }[];
}

const CATALOG: CatalogEntry[] = [
  {
    id: "btcd",
    name: "BTC Dominance Strategy",
    description:
      "Trades altcoins based on BTC dominance regime shifts. Long alts when BTCD falls, exit when BTCD rises.",
    category: "structural",
    baseDir: "v8_btcd_strategy",
    equityCurvePng: "v8_btcd_equity_curves.png",
    summaryJson: "v8_btcd_summary.json",
    mainBacktestCsv: "v8_btcd_main_backtest.csv",
    tradePrefix: "v8_btcd_trades_",
    extraFiles: [
      { name: "Hold sweep", filename: "v8_btcd_hold_sweep.csv" },
      { name: "Threshold sweep", filename: "v8_btcd_threshold_sweep.csv" },
      { name: "Threshold sweep chart", filename: "v8_btcd_threshold_sweep.png" },
    ],
  },
  {
    id: "anchor",
    name: "Anchor Levels Strategy",
    description:
      "V7 anchor-level support/resistance strategy. Trades around key price anchors identified from ICT quarterly theory.",
    category: "structural",
    baseDir: "v8_anchor_strategy",
    equityCurvePng: "v8_anchor_equity_curves.png",
    summaryJson: "v8_anchor_summary.json",
    mainBacktestCsv: "v8_anchor_main_backtest.csv",
    tradePrefix: "v8_anchor_trades_",
    extraFiles: [],
  },
  {
    id: "vix-preevent",
    name: "VIX Pre-Event Strategy",
    description:
      "Trades the VIX spike + mean-reversion pattern around scheduled events (FOMC, CPI). Anchor + altcoin exposure.",
    category: "macro",
    baseDir: "v8_vix_preevent",
    equityCurvePng: "v8_vix_preevent_equity_curves.png",
    summaryJson: "v8_vix_preevent_summary.json",
    mainBacktestCsv: "v8_vix_preevent_main_backtest.csv",
    tradePrefix: "v8_vix_preevent_trades_",
    extraFiles: [],
  },
  {
    id: "halving",
    name: "Halving Strategy",
    description:
      "BTC halving cycle strategy. Enters 180 days pre-halving, exits at the next cycle top. V7 deep-dive variants.",
    category: "seasonal",
    baseDir: "v8_halving_strategy",
    equityCurvePng: "v8_halving_equity_curves.png",
    summaryJson: "v8_halving_summary.json",
    mainBacktestCsv: "v8_halving_main_backtest.csv",
    tradePrefix: "v8_halving_trades_",
    extraFiles: [],
  },
  {
    id: "dxy",
    name: "DXY Strategy",
    description:
      "Trades USD-sensitive pairs based on DXY regime. V7 decomposition + Santa rally overlay.",
    category: "macro",
    baseDir: "v8_dxy_strategy",
    equityCurvePng: "v8_dxy_equity_curves.png",
    summaryJson: "v8_dxy_summary.json",
    mainBacktestCsv: "v8_dxy_main_backtest.csv",
    tradePrefix: "v8_dxy_trades_",
    extraFiles: [],
  },
  {
    id: "santa",
    name: "Santa Rally Strategy",
    description:
      "Seasonal Santa rally entry (Dec 1) → exit (Feb 1). V8 variants heatmap + sensitivity sweep.",
    category: "seasonal",
    baseDir: "v8_santa_strategy",
    equityCurvePng: "v8_santa_equity_curves.png",
    summaryJson: "v8_santa_summary.json",
    mainBacktestCsv: "v8_santa_main_backtest.csv",
    tradePrefix: "v8_santa_trades_",
    extraFiles: [
      { name: "Variants heatmap", filename: "v8_santa_variants_heatmap.png" },
      { name: "Variants table", filename: "v8_santa_variants.csv" },
    ],
  },
  {
    id: "composite",
    name: "Composite Portfolio",
    description:
      "Multi-strategy portfolio combining all V8 strategies with risk parity. The blended equity curve.",
    category: "composite",
    baseDir: "v8_composite",
    equityCurvePng: "v8_composite_equity_curves.png",
    summaryJson: "v8_composite_summary.json",
    mainBacktestCsv: "v8_composite_main_backtest.csv",
    tradePrefix: "v8_composite_trades_",
    extraFiles: [],
  },
  {
    id: "altcoin-halvings",
    name: "Altcoin Halvings",
    description:
      "Per-altcoin halving cycle analysis (ETH, LTC, SOL, XRP, ADA, DOGE) — forward-test the BTC halving strategy on each.",
    category: "seasonal",
    baseDir: "v8_altcoin_halvings",
    equityCurvePng: "v8_altcoin_halvings_equity_curves.png",
    summaryJson: "v8_altcoin_halvings_summary.json",
    mainBacktestCsv: "v8_altcoin_halvings_main_backtest.csv",
    tradePrefix: "v8_altcoin_halvings_trades_",
    extraFiles: [],
  },
];

// ─── Filesystem helpers (server-side only) ──────────────────────────────────

/**
 * Scan a directory for files matching a prefix. Returns relative paths.
 */
function listFilesInDir(dirAbs: string, prefix?: string): string[] {
  try {
    if (!fs.existsSync(dirAbs)) return [];
    const entries = fs.readdirSync(dirAbs, { withFileTypes: true });
    return entries
      .filter((e) => e.isFile())
      .filter((e) => !prefix || e.name.startsWith(prefix))
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

/**
 * Read a JSON summary file. Returns null if missing or unparseable.
 */
function readSummaryJson(filePath: string): Record<string, unknown> | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, "utf-8");
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
}

// ─── Public API ──────────────────────────────────────────────────────────────

/**
 * Build the full catalog with summary stats + file URLs.
 *
 * Reads the summary JSON files from disk to populate the headline metrics
 * (total return, Sharpe, max DD, win rate). If a file is missing, the
 * strategy still appears in the catalog but with undefined metrics.
 */
export function getV8Catalog(): V8StrategySummary[] {
  const projectRoot = process.cwd();
  const strategiesRoot = path.join(projectRoot, "public", "v8-backtest-lab", "strategies");

  return CATALOG.map((entry) => {
    const dirAbs = path.join(strategiesRoot, entry.baseDir);
    const dirUrl = `${BASE_URL}/strategies/${entry.baseDir}`;

    // Read summary JSON for headline stats
    const summaryPath = path.join(dirAbs, entry.summaryJson);
    const summary = readSummaryJson(summaryPath);

    // Discover trade CSVs (prefix match)
    const tradeFiles = listFilesInDir(dirAbs, entry.tradePrefix);

    const pngPaths: { name: string; url: string }[] = [
      { name: "Equity curves", url: `${dirUrl}/${entry.equityCurvePng}` },
    ];
    for (const ef of entry.extraFiles) {
      if (ef.filename.endsWith(".png")) {
        pngPaths.push({ name: ef.name, url: `${dirUrl}/${ef.filename}` });
      }
    }

    const csvPaths: { name: string; url: string }[] = [];
    for (const tf of tradeFiles) {
      const symbol = tf.replace(entry.tradePrefix, "").replace(".csv", "");
      csvPaths.push({ name: `${symbol} trades`, url: `${dirUrl}/${tf}` });
    }
    if (entry.extraFiles.some((ef) => ef.filename.endsWith(".csv"))) {
      for (const ef of entry.extraFiles.filter((ef) => ef.filename.endsWith(".csv"))) {
        csvPaths.push({ name: ef.name, url: `${dirUrl}/${ef.filename}` });
      }
    }
    csvPaths.push({ name: "Main backtest", url: `${dirUrl}/${entry.mainBacktestCsv}` });

    // Extract headline metrics from the summary JSON.
    // The V8 summary JSONs have varying shapes — we defensively probe common keys.
    const totalReturn =
      (summary?.total_return_pct as number) ??
      (summary?.total_return as number) ??
      (summary?.totalReturn as number) ??
      (summary?.final_equity_pct as number);
    const sharpe = (summary?.sharpe as number) ?? (summary?.sharpe_ratio as number);
    const maxDd =
      (summary?.max_drawdown_pct as number) ??
      (summary?.max_drawdown as number) ??
      (summary?.maxDD as number);
    const winRate =
      (summary?.win_rate_pct as number) ??
      (summary?.win_rate as number) ??
      (summary?.winRate as number);
    const totalTrades = (summary?.total_trades as number) ?? (summary?.trades as number);
    const symbolsTested =
      (summary?.symbols as string[]) ??
      (summary?.symbols_tested as string[]);

    return {
      id: entry.id,
      name: entry.name,
      description: entry.description,
      category: entry.category,
      total_return_pct: typeof totalReturn === "number" ? totalReturn : undefined,
      sharpe: typeof sharpe === "number" ? sharpe : undefined,
      max_drawdown_pct: typeof maxDd === "number" ? maxDd : undefined,
      win_rate_pct: typeof winRate === "number" ? winRate : undefined,
      total_trades: typeof totalTrades === "number" ? totalTrades : undefined,
      symbols_tested: Array.isArray(symbolsTested) ? symbolsTested : undefined,
      png_paths: pngPaths,
      csv_paths: csvPaths,
      json_url: `${dirUrl}/${entry.summaryJson}`,
    };
  });
}

/**
 * Get one strategy's full detail.
 */
export function getV8Strategy(id: string): V8StrategySummary | null {
  return getV8Catalog().find((s) => s.id === id) ?? null;
}

/**
 * Get the dashboard HTML URL (the original V8 Backtest Lab dashboard
// generated by Python — served as a static HTML file).
 */
export function getV8DashboardHtmlUrl(): string {
  return `${BASE_URL}/html/V8_Backtest_Lab_Dashboard.html`;
}

/**
 * Get the V15 methodology extras (Hurst filter, fractal Kelly, power law).
 */
export function getV15MethodologyExtras(): {
  name: string;
  category: string;
  png_url?: string;
  csv_url?: string;
}[] {
  const root = path.join(process.cwd(), "public", "v8-backtest-lab", "v15-methodology");
  const url = `${BASE_URL}/v15-methodology`;
  const out: { name: string; category: string; png_url?: string; csv_url?: string }[] = [];

  const dirs = [
    { dir: "v14_fractal_kelly_leverage", name: "Fractal Kelly Leverage", category: "kelly" },
    { dir: "v14_hurst_filter", name: "Hurst Filter", category: "filter" },
    { dir: "v14_power_law_portfolio", name: "Power Law Portfolio", category: "portfolio" },
    { dir: "v14_holder_correlation", name: "Holder Correlation", category: "structural" },
    { dir: "v14_forward_test", name: "Forward Test", category: "validation" },
  ];

  for (const d of dirs) {
    const dirAbs = path.join(root, d.dir);
    const files = listFilesInDir(dirAbs);
    const png = files.find((f) => f.endsWith(".png"));
    const csv = files.find((f) => f.endsWith(".csv"));
    out.push({
      name: d.name,
      category: d.category,
      png_url: png ? `${url}/${d.dir}/${png}` : undefined,
      csv_url: csv ? `${url}/${d.dir}/${csv}` : undefined,
    });
  }

  return out;
}

/**
 * Get the V21 snapshot — the original Python-generated dashboard.html
 * + signals.json from 2026-08-28. Served as static files so the user
 * can compare the TS port against the Python source.
 */
export function getV21Snapshot(): { dashboard_html: string; signals_json: string; signals_csv: string } {
  return {
    dashboard_html: `${BASE_URL}/v21-snapshot/dashboard.html`,
    signals_json: `${BASE_URL}/v21-snapshot/2026-08-28_signals.json`,
    signals_csv: `${BASE_URL}/v21-snapshot/2026-08-28_regimes.csv`,
  };
}

