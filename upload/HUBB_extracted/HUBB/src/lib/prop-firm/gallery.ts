// ─── prop-firm-gallery.ts — Prop Firm Strategy Bundle catalog ───────────────
//
// Catalogs the 4-phase prop firm research bundle:
//   • Phase 1: Legends-EMA governance audit (Raschke 15m EMA20 reversion)
//   • Phase 2: 3,216-cell combinatorial sweep (23 strategies × 3 FX × 8 stops × 6 TPs)
//   • Phase 3: 6,528-cell multi-timeframe sweep (5m-1d, 4h+1d deep dives)
//   • Phase 4: Risk-adjusted portfolio construction + MQL5 EA generation
//   • HORC + ChartFanatics-HMM audits (failed — kept for reference)
//   • Passing Portfolio: the final 5-instrument config that passes the gate
//
// Static reference data lives in /public/prop-firm-lab/. This module exposes
// a typed catalog for the UI to render. All reads are server-side (fs + path).

import fs from "node:fs";
import path from "node:path";

// ─── Types ───────────────────────────────────────────────────────────────────

export interface PropFirmStrategyMetrics {
  total_return_pct?: number;
  max_dd_pct?: number;
  daily_dd_pct?: number;
  sharpe?: number;
  n_trades?: number;
  win_pct?: number;
  pf?: number;
  trades_per_week?: number;
  window_pass_rate_pct?: number;
  passes_prop_firm_gate?: boolean;
}

export interface PropFirmPhaseEntry {
  id: string;
  name: string;
  phase: "phase1" | "phase2" | "phase3" | "phase4" | "phase5" | "audit";
  description: string;
  status: "pass" | "fail" | "partial" | "reference";
  metrics: PropFirmStrategyMetrics | null;
  dataDir?: string;
  dataFiles: { name: string; filename: string }[];
  chartDir?: string;
  reportPdf?: string;
  eaFiles?: { name: string; filename: string; description: string }[];
  components?: { name: string; strategy: string; instrument: string; timeframe: string; weight_pct?: number }[];
}

export interface PropFirmCatalog {
  phases: PropFirmPhaseEntry[];
  reports: { name: string; filename: string; pages?: number }[];
  eas: { name: string; filename: string; description: string; category: "passing" | "phase4" | "reference" }[];
  pythonScripts: { name: string; path: string; description: string }[];
  totalCellsTested: number;
  passingPortfolio: PropFirmStrategyMetrics | null;
}

// ─── Static catalog metadata ────────────────────────────────────────────────

const BASE_URL = "/prop-firm-lab";

interface PhaseMeta {
  id: string;
  name: string;
  phase: PropFirmPhaseEntry["phase"];
  description: string;
  status: PropFirmPhaseEntry["status"];
  dataDir?: string;
  dataFiles: { name: string; filename: string }[];
  chartDir?: string;
  reportPdf?: string;
  eaFiles?: { name: string; filename: string; description: string }[];
  metricsJsonPath?: string;
  metricsJsonKey?: string | null;
}

const PHASE_META: PhaseMeta[] = [
  {
    id: "phase1-legends-ema",
    name: "Legends-EMA Governance Audit",
    phase: "phase1",
    description:
      "Raschke's 15m EMA20 next-day reversion edge on NQ futures. 270 trades, 70.7% win rate, Sharpe 0.82. Failed governance audit (t-stat 3.5 but concentration + fat-tail risk).",
    status: "fail",
    dataDir: "phase1_legends_ema",
    dataFiles: [
      { name: "Audit JSON", filename: "legends_ema_audit.json" },
      { name: "Next steps", filename: "legends_ema_next_steps.json" },
      { name: "Walk-forward", filename: "legends_ema_walkforward.csv" },
      { name: "Stop sweep", filename: "legends_ema_stop_sweep.csv" },
      { name: "TP sweep", filename: "legends_ema_tp_sweep.csv" },
      { name: "Stop×TP grid", filename: "legends_ema_stop_tp_grid.csv" },
      { name: "Pct notional stopped", filename: "legends_ema_pct_notional_stopped.csv" },
      { name: "Yearly breakdown", filename: "legends_ema_yearly.csv" },
      { name: "Three-segment test", filename: "legends_ema_three_segment.csv" },
      { name: "Stress trades", filename: "legends_ema_stress_trades.csv" },
      { name: "Monte Carlo paths", filename: "legends_ema_mc_paths.csv" },
    ],
    chartDir: "phase1_legends_ema",
    reportPdf: "Legends_EMA_Governance_Audit.pdf",
    metricsJsonPath: "legends_ema_audit.json",
    metricsJsonKey: "headline",
  },
  {
    id: "phase2-sweep",
    name: "Combinatorial Prop Firm Sweep",
    phase: "phase2",
    description:
      "23 strategy archetypes × 3 FX instruments × 8 stops × 6 TPs = 3,216 cells on 1h FX. Identifies which strategy archetype × instrument × stop × TP combos survive.",
    status: "reference",
    dataDir: "phase2_propfirm_sweep",
    dataFiles: [
      { name: "Sweep results (3,216 cells)", filename: "prop_firm_sweep_results.csv" },
    ],
    chartDir: "phase2_propfirm",
    reportPdf: "Prop_Firm_Strategy_Sweep.pdf",
  },
  {
    id: "phase3-multitf-sweep",
    name: "Multi-Timeframe Deep-Dive",
    phase: "phase3",
    description:
      "5 timeframes (5m to 1d) + 6,528 cells on 4h and 1d. Top survivors get deep-dive parameter sweeps + correlation matrix for portfolio construction.",
    status: "reference",
    dataFiles: [],
    reportPdf: "Multi_Timeframe_Strategy_Sweep.pdf",
  },
  {
    id: "phase4-portfolio",
    name: "Phase 4 — 3-Strategy Portfolio",
    phase: "phase4",
    description:
      "Risk-adjusted portfolio: Ich_Triple_Confirm (GBPUSD 1h) + Ich_Chikou_Confirm (USDJPY 1h) + Pion_52wk_High (USDJPY 1d). +535% return, -3.1% max DD, Sharpe 4.51.",
    status: "partial",
    dataDir: "phase4_portfolio",
    dataFiles: [
      { name: "Final portfolio (signal exit)", filename: "phase4c_portfolio_signal_exit.json" },
      { name: "Trades (1,424)", filename: "phase4c_portfolio_trades.csv" },
      { name: "Risk-adjusted portfolio", filename: "phase4_risk_adjusted_portfolio.json" },
      { name: "Portfolio trades", filename: "phase4_portfolio_trades.csv" },
      { name: "Exit logic results", filename: "phase4b_exit_logic_results.csv" },
      { name: "Exit logic summary", filename: "phase4b_exit_logic_summary.json" },
    ],
    reportPdf: "Phase4_Portfolio_MQL5.pdf",
    eaFiles: [
      { name: "Ich_Triple_Confirm", filename: "Ich_Triple_Confirm.mq5", description: "GBPUSD 1h — best edge #1" },
      { name: "Ich_Chikou_Confirm", filename: "Ich_Chikou_Confirm.mq5", description: "USDJPY 1h — best edge #2" },
      { name: "Pion_52wk_High", filename: "Pion_52wk_High.mq5", description: "USDJPY 1d — best edge #3" },
      { name: "Prop_Firm_Portfolio", filename: "Prop_Firm_Portfolio.mq5", description: "Master EA combining all 3" },
    ],
    metricsJsonPath: "phase4c_portfolio_signal_exit.json",
    metricsJsonKey: "portfolio_summary",
  },
  {
    id: "phase5-portfolio",
    name: "Phase 5 — 5-Strategy Portfolio",
    phase: "phase5",
    description:
      "Expanded 5-strategy portfolio with signal-based exit. +314% return, -1.9% max DD, Sharpe 4.1, 9,094 trades. Lower return but smoother equity.",
    status: "partial",
    dataDir: "phase5_portfolio",
    dataFiles: [
      { name: "5-strategy portfolio", filename: "phase5_5strategy_portfolio.json" },
      { name: "Trades (9,094)", filename: "phase5_5strategy_portfolio_trades.csv" },
      { name: "Mixed exit portfolio", filename: "phase5b_5strategy_mixed_exit.json" },
      { name: "Mixed exit trades", filename: "phase5b_5strategy_mixed_exit_trades.csv" },
    ],
    eaFiles: [
      { name: "Prop_Firm_Portfolio_5", filename: "Prop_Firm_Portfolio_5.mq5", description: "Master EA — 5-strategy version" },
    ],
    metricsJsonPath: "phase5_5strategy_portfolio.json",
    metricsJsonKey: "portfolio_summary",
  },
  {
    id: "horc-audit",
    name: "HORC Strategy Audit",
    phase: "audit",
    description:
      "Hendray Open Range Concept (London session ORB). 12,725 trades across EURUSD/GBPUSD/USDJPY. Failed: -38% return, -46% max DD, Sharpe -0.57. Kept for reference.",
    status: "fail",
    dataDir: "horc_audit",
    dataFiles: [
      { name: "Audit JSON", filename: "horc_strategy_audit.json" },
      { name: "Trades (12,725)", filename: "horc_strategy_trades.csv" },
    ],
    reportPdf: "HORC_Strategy_Audit.pdf",
    metricsJsonPath: "horc_strategy_audit.json",
    metricsJsonKey: "portfolio_summary",
  },
  {
    id: "chartfanatics-hmm-audit",
    name: "ChartFanatics HMM Audit",
    phase: "audit",
    description:
      "Hidden Markov Model strategy from ChartFanatics YouTube channel. Multi-instrument portfolio audit. Failed governance; kept for reference.",
    status: "fail",
    dataDir: "chartfanatics_hmm_audit",
    dataFiles: [
      { name: "HMM strategy audit", filename: "hmm_strategy_audit.json" },
      { name: "ChartFanatics audit", filename: "chartfanatics_strategy_audit.json" },
      { name: "All-18 audit", filename: "chartfanatics_all18_audit.json" },
      { name: "All-instruments sweep", filename: "all_instruments_sweep.json" },
      { name: "4-strategy final portfolio", filename: "portfolio_4strategy_final.json" },
      { name: "4-strategy trades", filename: "portfolio_4strategy_trades.csv" },
      { name: "Multi-instrument portfolio", filename: "multi_instrument_portfolio.json" },
      { name: "Best multi-instrument trades", filename: "best_multi_instrument_portfolio_trades.csv" },
      { name: "M15 USDJPY results", filename: "m15_usdjpy_results.json" },
      { name: "M15 USDJPY trades", filename: "m15_usdjpy_portfolio_trades.csv" },
      { name: "Expanded portfolio results", filename: "expanded_portfolio_results.json" },
    ],
    reportPdf: "ChartFanatics_HMM_Strategy_Audit.pdf",
  },
  {
    id: "passing-portfolio",
    name: "✅ Passing Portfolio (Final)",
    phase: "phase4",
    description:
      "The final 5-instrument portfolio that actually passes the prop firm gate: BTCUSD, ETHUSD, XAUUSD, EURUSD, USDJPY. +1,340% return, -4.5% max DD, 60.3% window pass rate. Risk $820/trade, ATR trail 5×.",
    status: "pass",
    dataDir: "passing_portfolio",
    dataFiles: [
      { name: "Config", filename: "PASSING_portfolio_config.json" },
      { name: "Trades", filename: "PASSING_portfolio_trades.csv" },
      { name: "15-instrument trades", filename: "portfolio_15inst_trades.csv" },
      { name: "20-instrument trades", filename: "portfolio_20inst_trades.csv" },
      { name: "25-instrument trades", filename: "portfolio_25inst_trades.csv" },
      { name: "29-instrument trades", filename: "portfolio_29inst_trades.csv" },
    ],
    eaFiles: [
      { name: "Prop_Firm_Passing_Portfolio", filename: "Prop_Firm_Passing_Portfolio.mq5", description: "The final passing EA — deploy this one" },
    ],
    metricsJsonPath: "PASSING_portfolio_config.json",
    metricsJsonKey: null,
  },
];

const REPORTS = [
  { name: "Legends-EMA Governance Audit", filename: "Legends_EMA_Governance_Audit.pdf", pages: 71 },
  { name: "Prop Firm Strategy Sweep", filename: "Prop_Firm_Strategy_Sweep.pdf", pages: 17 },
  { name: "Multi-Timeframe Strategy Sweep", filename: "Multi_Timeframe_Strategy_Sweep.pdf", pages: 15 },
  { name: "Phase 4 Portfolio + MQL5", filename: "Phase4_Portfolio_MQL5.pdf", pages: 20 },
  { name: "HORC Strategy Audit", filename: "HORC_Strategy_Audit.pdf", pages: 25 },
  { name: "ChartFanatics HMM Audit", filename: "ChartFanatics_HMM_Strategy_Audit.pdf", pages: 30 },
];

function discoverEas(easDir: string): PropFirmCatalog["eas"] {
  const eas: PropFirmCatalog["eas"] = [];
  try {
    if (!fs.existsSync(easDir)) return eas;
    const files = fs.readdirSync(easDir, { withFileTypes: true });
    for (const f of files) {
      if (!f.isFile() || !f.name.endsWith(".mq5")) continue;
      let category: PropFirmCatalog["eas"][number]["category"] = "reference";
      let description = "";
      if (f.name === "Prop_Firm_Passing_Portfolio.mq5") {
        category = "passing";
        description = "✅ The final passing portfolio EA — deploy this one";
      } else if (f.name.startsWith("Prop_Firm_Portfolio")) {
        category = "phase4";
        description = "Phase 4/5 master portfolio EA";
      } else if (f.name === "Ich_Triple_Confirm.mq5") {
        category = "phase4";
        description = "GBPUSD 1h — best edge #1";
      } else if (f.name === "Ich_Chikou_Confirm.mq5") {
        category = "phase4";
        description = "USDJPY 1h — best edge #2";
      } else if (f.name === "Pion_52wk_High.mq5") {
        category = "phase4";
        description = "USDJPY 1d — best edge #3";
      } else if (f.name === "ZAI_EA_Template.mq5") {
        description = "Template — start here for new EAs";
      } else if (f.name === "Bollinger_Squeeze.mq5") {
        description = "Bollinger squeeze breakout — reference";
      } else if (f.name === "Connors_RSI2.mq5") {
        description = "Connors RSI(2) mean-reversion — reference";
      } else {
        description = "Reference EA";
      }
      eas.push({ name: f.name.replace(/\.mq5$/, ""), filename: f.name, description, category });
    }
  } catch {
    // ignore
  }
  const order = { passing: 0, phase4: 1, reference: 2 };
  eas.sort((a, b) => order[a.category] - order[b.category]);
  return eas;
}

function readJsonFile<T>(filePath: string): T | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, "utf-8");
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function getPropFirmCatalog(): PropFirmCatalog {
  const projectRoot = process.cwd();
  const dataRoot = path.join(projectRoot, "public", "prop-firm-lab", "data");
  const easDir = path.join(projectRoot, "public", "prop-firm-lab", "eas");

  const phases: PropFirmPhaseEntry[] = PHASE_META.map((meta) => {
    // Phase 3 has no dataDir (data wasn't shipped with the bundle — only the PDF report).
    // Guard against undefined dataDir so path.join doesn't throw.
    const dirAbs = meta.dataDir ? path.join(dataRoot, meta.dataDir) : "";

    let metrics: PropFirmStrategyMetrics | null = null;
    if (meta.metricsJsonPath) {
      const jsonPath = path.join(dirAbs, meta.metricsJsonPath);
      const raw = readJsonFile<Record<string, unknown>>(jsonPath);
      if (raw) {
        const src = meta.metricsJsonKey ? (raw[meta.metricsJsonKey] as Record<string, unknown>) : raw;
        if (src && typeof src === "object") {
          metrics = {
            total_return_pct: src.total_return_pct as number | undefined,
            max_dd_pct: src.max_dd_pct as number | undefined,
            daily_dd_pct: src.daily_dd_pct as number | undefined,
            sharpe: src.sharpe as number | undefined,
            n_trades: src.n_trades as number | undefined,
            win_pct: src.win_pct as number | undefined,
            pf: src.pf as number | undefined,
            trades_per_week: src.trades_per_week as number | undefined,
            window_pass_rate_pct: src.window_pass_rate_pct as number | undefined,
            passes_prop_firm_gate: src.passes_prop_firm_gate as boolean | undefined,
          };
        }
      }
    }

    let components: PropFirmPhaseEntry["components"] | undefined;
    if (meta.metricsJsonPath && meta.metricsJsonKey === "portfolio_summary") {
      const jsonPath = path.join(dirAbs, meta.metricsJsonPath);
      const raw = readJsonFile<Record<string, unknown>>(jsonPath);
      const summary = raw?.portfolio_summary as { components?: Array<Record<string, unknown>> } | undefined;
      if (summary?.components && Array.isArray(summary.components)) {
        components = summary.components.map((c) => ({
          name: String(c.name ?? ""),
          strategy: String(c.strategy ?? ""),
          instrument: String(c.instrument ?? ""),
          timeframe: String(c.timeframe ?? ""),
          weight_pct: c.weight_pct as number | undefined,
        }));
      }
    }

    return {
      id: meta.id,
      name: meta.name,
      phase: meta.phase,
      description: meta.description,
      status: meta.status,
      metrics,
      dataDir: meta.dataDir,
      dataFiles: meta.dataFiles,
      chartDir: meta.chartDir,
      reportPdf: meta.reportPdf,
      eaFiles: meta.eaFiles,
      components,
    };
  });

  const eas = discoverEas(easDir);

  const passingPhase = phases.find((p) => p.id === "passing-portfolio");
  const passingPortfolio = passingPhase?.metrics ?? null;

  const pythonScripts = [
    { name: "prop_firm_engine.py", path: "engine/prop_firm_engine.py", description: "23 strategy archetypes + indicators + gate logic" },
    { name: "sim_vectorized.py", path: "engine/sim_vectorized.py", description: "Vectorized trade simulator (60× speedup)" },
    { name: "phase4b_exit_logic.py", path: "engine/phase4b_exit_logic.py", description: "Signal-based exit simulator" },
    { name: "prop_firm_runner.py", path: "sweep/prop_firm_runner.py", description: "Phase 2: 1h FX sweep (3,216 cells)" },
    { name: "multitf_sweep.py", path: "sweep/multitf_sweep.py", description: "Phase 3: 4h + 1d sweep (6,528 cells)" },
    { name: "deepdive_top_survivor.py", path: "sweep/deepdive_top_survivor.py", description: "Phase 3: 5-TF deep-dive on top survivor" },
    { name: "governance_audit.py", path: "analysis/governance_audit.py", description: "Phase 1 Legends-EMA audit framework" },
    { name: "phase4_portfolio.py", path: "analysis/phase4_portfolio.py", description: "Phase 4 risk-adjusted portfolio construction" },
    { name: "phase5_5strategy_portfolio.py", path: "analysis/phase5_5strategy_portfolio.py", description: "Phase 5 expanded 5-strategy portfolio" },
    { name: "horc_strategy_audit.py", path: "analysis/horc_strategy_audit.py", description: "HORC strategy audit" },
    { name: "chartfanatics_audit.py", path: "analysis/chartfanatics_audit.py", description: "ChartFanatics HMM audit" },
  ];

  return {
    phases,
    reports: REPORTS,
    eas,
    pythonScripts,
    totalCellsTested: 9984,
    passingPortfolio,
  };
}

export { BASE_URL as PROP_FIRM_BASE_URL };
