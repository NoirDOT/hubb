"use client";

import { useEffect, useState } from "react";
import { Activity } from "lucide-react";
import { useAppStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import { RefreshBadge } from "@/components/layout/RefreshBadge";

import dynamic from "next/dynamic";
import { StrategyConfigPanel } from "@/components/dashboard/StrategyConfigPanel";

const PageFallback = (
  <div className="flex h-[50vh] w-full items-center justify-center">
    <div className="h-6 w-6 animate-spin rounded-full border-2 border-muted border-t-foreground" />
  </div>
);

const d = (factory: () => Promise<any>) =>
  dynamic(factory, { ssr: false, loading: () => PageFallback });

const ResultsDashboard = d(() => import("@/components/dashboard/ResultsDashboard").then(m => ({ default: m.ResultsDashboard })));
const OptimizationPanel = d(() => import("@/components/dashboard/OptimizationPanel").then(m => ({ default: m.OptimizationPanel })));
const RobustnessPanel = d(() => import("@/components/dashboard/RobustnessPanel").then(m => ({ default: m.RobustnessPanel })));
const ValidationPanel = d(() => import("@/components/dashboard/ValidationPanel").then(m => ({ default: m.ValidationPanel })));
const VersionDiffViewer = d(() => import("@/components/dashboard/VersionDiffViewer").then(m => ({ default: m.VersionDiffViewer })));
const RiskEnginePanel = d(() => import("@/components/dashboard/RiskEnginePanel").then(m => ({ default: m.RiskEnginePanel })));
const PropFirmPanel = d(() => import("@/components/dashboard/PropFirmPanel").then(m => ({ default: m.PropFirmPanel })));
const StressTestPanel = d(() => import("@/components/dashboard/StressTestPanel").then(m => ({ default: m.StressTestPanel })));
const ReplayScrubber = d(() => import("@/components/dashboard/ReplayScrubber").then(m => ({ default: m.ReplayScrubber })));
const AttributionPanel = d(() => import("@/components/dashboard/AttributionPanel").then(m => ({ default: m.AttributionPanel })));
const RegimePanel = d(() => import("@/components/dashboard/RegimePanel").then(m => ({ default: m.RegimePanel })));
const AlertPanel = d(() => import("@/components/dashboard/AlertPanel").then(m => ({ default: m.AlertPanel })));
const TemplateLibrary = d(() => import("@/components/dashboard/TemplateLibrary").then(m => ({ default: m.TemplateLibrary })));
const PortfolioPanel = d(() => import("@/components/dashboard/PortfolioPanel").then(m => ({ default: m.PortfolioPanel })));
const TournamentPanel = d(() => import("@/components/dashboard/TournamentPanel").then(m => ({ default: m.TournamentPanel })));
const AiAgentPanel = d(() => import("@/components/dashboard/AiAgentPanel").then(m => ({ default: m.AiAgentPanel })));
const PaperTradingPanel = d(() => import("@/components/dashboard/PaperTradingPanel").then(m => ({ default: m.PaperTradingPanel })));
const AnomalyPanel = d(() => import("@/components/dashboard/AnomalyPanel").then(m => ({ default: m.AnomalyPanel })));
const ABTestPanel = d(() => import("@/components/dashboard/ABTestPanel").then(m => ({ default: m.ABTestPanel })));
const GeneticBreederPanel = d(() => import("@/components/dashboard/GeneticBreederPanel").then(m => ({ default: m.GeneticBreederPanel })));
const PdfExportPanel = d(() => import("@/components/dashboard/PdfExportPanel").then(m => ({ default: m.PdfExportPanel })));
const BotDashboardPanel = d(() => import("@/components/dashboard/BotDashboardPanel").then(m => ({ default: m.BotDashboardPanel })));
const IctScannerPage = d(() => import("@/routes/quantforge/IctScannerPage").then(m => ({ default: m.IctScannerPage })));
const PropFirmLabPage = d(() => import("@/routes/quantforge/PropFirmLabPage").then(m => ({ default: m.PropFirmLabPage })));
// ── STRATEGY BUILDER + DATA INSPECTOR ── The research/building layer
// (handbook stages 1-4) that feeds INTO the existing backtest engine (stages 5-7).
const StrategyBuilderPage = d(() => import("@/routes/quantforge/StrategyBuilderPage").then(m => ({ default: m.StrategyBuilderPage }))) as React.ComponentType<{ onNavigate?: (s: string) => void }>;
const DataInspectorComponent = d(() => import("@/routes/quantforge/DataInspector").then(m => ({ default: m.DataInspector })));
// ── MINE ── Data-mining panels (feature attribution, factor discovery, clustering)
const FeatureImportancePanel = d(() => import("@/components/dashboard/FeatureImportancePanel").then(m => ({ default: m.FeatureImportancePanel })));
const ParameterHeatmapPanel = d(() => import("@/components/dashboard/ParameterHeatmapPanel").then(m => ({ default: m.ParameterHeatmapPanel })));
const WalkForwardRetrainPanel = d(() => import("@/components/dashboard/WalkForwardRetrainPanel").then(m => ({ default: m.WalkForwardRetrainPanel })));
const FactorMiningPanel = d(() => import("@/components/dashboard/FactorMiningPanel").then(m => ({ default: m.FactorMiningPanel })));
const TradeClusteringPanel = d(() => import("@/components/dashboard/TradeClusteringPanel").then(m => ({ default: m.TradeClusteringPanel })));

// ─── Section metadata ─────────────────────────────────────────────────────
// Mirrors QSB's NAV_ITEMS + SECTION_DESCRIPTIONS (from /app/page.tsx).

interface SectionMeta {
  label: string;
  description: string;
}

const SECTION_META: Record<string, SectionMeta> = {
  "strategy-builder": {
    label: "Strategy Builder",
    description:
      "Compose a strategy from 4 components: Entry, Exit, Position Sizing, Filters. Based on the handbook's 'anatomy of a strategy' — every systematic strategy has these 4 pieces. Build it once, test it thoroughly, deploy it.",
  },
  "prop-firm-lab": {
    label: "Prop Firm Lab",
    description:
      "4-phase prop firm research bundle — 9,984 cells tested. Legends-EMA audit, combinatorial sweep, multi-TF deep-dive, risk-adjusted portfolios + MQL5 EAs. Includes the ✅ Passing Portfolio (60.3% window pass rate).",
  },
  backtest: {
    label: "Backtest",
    description:
      "Run strategy backtests with detailed performance metrics and equity curves.",
  },
  optimization: {
    label: "Optimize",
    description:
      "Grid search, random search, and Bayesian optimization for strategy parameters.",
  },
  robustness: {
    label: "Monte Carlo",
    description:
      "Monte Carlo simulation, sensitivity analysis, and edge verification. Shuffles trade order to test if your strategy survives different sequences of the same trades."
  },
  validation: {
    label: "Walk-Forward",
    description:
      "Walk-forward analysis and out-of-sample testing. Splits your data into in-sample (optimize) + out-of-sample (verify) windows. Catches overfitting — a strategy that fails walk-forward was just curve-fit."
  },
  versions: {
    label: "Versions",
    description: "Git-like version control for strategy code with diff viewer.",
  },
  risk: {
    label: "Risk Engine",
    description:
      "Pre-trade risk checks, circuit breakers, and global kill switch. Position sizing math, max-drawdown limits, and correlation-based exposure caps."
  },
  "prop-firm": {
    label: "Prop Firm Sim",
    description: "Simulate FTMO / MyForexFunds / The5ers / FundingPips prop-firm challenge rules against your strategy. Does your strategy pass the 10% target without hitting the 5% max drawdown?"
  },
  stress: {
    label: "Stress",
    description:
      "Historical crisis replay: 2008 GFC, 2020 COVID, Flash Crash scenarios.",
  },
  replay: {
    label: "Backtest Replay",
    description: "Bar-by-bar playback of backtest equity with indicators and trade decisions. Review exactly what happened at each candle to understand WHY your strategy entered/exited."
  },
  attribution: {
    label: "Attribution",
    description: "Factor decomposition and return attribution analysis.",
  },
  regime: {
    label: "Equity Regime",
    description: "HMM-based regime detection on your equity curve. Identifies whether your strategy is in a 'winning streak' or 'losing streak' regime — distinct from QuantMacro's macro regime."
  },
  alerts: {
    label: "Alerts",
    description: "Webhook, Telegram, and Discord notification setup.",
  },
  templates: {
    label: "Templates",
    description: "Pre-built strategy templates with one-click deployment.",
  },
  portfolio: {
    label: "Portfolio",
    description: "Multi-asset portfolio backtesting with correlation analysis.",
  },
  tournament: {
    label: "Tournament",
    description:
      "Champion/Challenger elimination tournaments with scoring formula.",
  },
  ai: {
    label: "AI Agent",
    description: "Generate strategy code from natural language descriptions.",
  },
  paper: {
    label: "Paper Trade",
    description: "Deploy strategies to paper trading with kill switch protection.",
  },
  bots: {
    label: "Bot Dashboard",
    description:
      "Monitor deployed trading bots with real-time equity curves, P&L, and signals.",
  },
  anomaly: {
    label: "Anomaly Detection",
    description: "Detect behavioral drift and anomalies in strategy performance. Flags when a running strategy's behavior deviates from its backtested expectations."
  },
  ab: {
    label: "Strategy A/B Test",
    description: "Statistical A/B testing between two strategy variants.",
  },
  genetic: {
    label: "Genetic Breeder",
    description: "Evolve optimal parameters using genetic algorithm breeding.",
  },
  pdf: {
    label: "Export PDF",
    description: "Generate branded PDF backtest reports for sharing.",
  },
  // ── MINE ── Data-mining panels
  "feature-importance": {
    label: "Feature Importance",
    description:
      "Correlate entry-time features (RSI, ATR, hour, day, trend, volatility, spread) with each trade's R-multiple to surface what actually drove P&L. Includes Pearson r, two-tailed p-values, and a SHAP-lite quartile spread.",
  },
  "parameter-heatmap": {
    label: "Parameter Heatmap",
    description:
      "2D grid of Sharpe ratios across two strategy parameters. Cells colored green (high) → red (low). Hover any cell for return / drawdown / trade count. Includes per-parameter sensitivity bars (potential overfit signal).",
  },
  "walk-forward-retrain": {
    label: "Walk-Forward Retrain",
    description:
      "Rolling-window analysis with per-window parameter re-optimization. For each of N windows the strategy is re-trained on the in-sample segment then tested on the immediately following out-of-sample segment. Reports IS vs OOS Sharpe and the degradation %.",
  },
  "factor-mining": {
    label: "Factor Mining",
    description:
      "Cross-asset Spearman correlation between 6 indicators (RSI, MACD, ATR/price, Bollinger width, momentum, volume ratio) and forward 1-day returns across FX majors + gold + S&P. Flags factors reaching |t|>2 (≈ p<0.05).",
  },
  "trade-clustering": {
    label: "Trade Clustering",
    description:
      "K-means clustering (k=4 default, from scratch) on trade feature vectors (R-multiple, hold time, hour, day, direction, instrument, ATR/RSI at entry). Each cluster card lists its dominant features so you can see which conditions define your best and worst setups.",
  },
  // ── UNPROVEN ── ICT Scanner (moved to end — profitability not yet proven)
  "ict-scanner": {
    label: "ICT Scanner (unproven)",
    description:
      "18-strategy ICT/SMC scanner — Asian Range Sweep, Power of 3, CISD, OB, FVG, Killzone reversals, Silver Bullet. UNPROVEN: profitability not yet validated. Pending backtest verification before promotion to the main BUILD group.",
  },
};

// Tabs where the StrategyConfigPanel is shown so users can configure
// and run a backtest. All analysis tabs now show the config panel so
// users can run/re-run backtests without navigating back to the Backtest tab.
const CONFIG_PANEL_TABS = [
  "backtest", "optimization", "robustness", "validation",
  "stress", "replay", "attribution", "regime", "risk",
  "portfolio", "prop-firm", "templates",
];

// ─── Page ────────────────────────────────────────────────────────────────

interface QuantForgePageProps {
  section: string;
}

export function QuantForgePage({ section }: QuantForgePageProps) {
  const {
    setActiveTab,
    setStrategies,
    setSymbols,
    strategies,
    selectedStrategyId,
    isRunning,
    backtestResult,
    error,
    killSwitchActive,
    pythonEngineConnected,
  } = useAppStore();

  // Track when the workspace was last loaded — shown in the header as
  // "updated Xm ago" via the RefreshBadge component.
  const [lastUpdated, setLastUpdated] = useState<string>(() =>
    new Date().toISOString()
  );

  // Reset the "last updated" marker whenever the user switches section
  // (so the badge reflects when the visible data was last refreshed).
  useEffect(() => {
    setLastUpdated(new Date().toISOString());
  }, [section]);

  // Keep the QSB store's activeTab in sync with the AppShell section prop
  // so child components that read activeTab still see the right value.
  useEffect(() => {
    setActiveTab(section);
  }, [section, setActiveTab]);

  // Fetch strategies + symbols on mount (like QSB's /app/page.tsx).
  // NOTE: we deliberately skip the Python engine health check — the
  // target's gateway exposes /api/strategies directly (no Python needed
  // for the built-in TS strategy list).
  useEffect(() => {
    let cancelled = false;
    fetch("/api/strategies")
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        if (data.strategies) setStrategies(data.strategies);
        if (data.symbols) setSymbols(data.symbols);
      })
      .catch(() => {
        // Silent — store keeps its built-in defaults so panels still render.
      });
    return () => {
      cancelled = true;
    };
  }, [setStrategies, setSymbols]);

  const meta = SECTION_META[section] ?? {
    label: "QuantForge",
    description:
      "Build, backtest, optimize, and deploy quantitative trading strategies.",
  };

  const selectedStrategy = strategies.find((s) => s.id === selectedStrategyId);

  // ICT Scanner renders its own full-page hero (different stat shape —
  // strategies / signals / killzone — so we skip the standard backtest
  // hero for that section).
  const skipHero = section === "ict-scanner";

  return (
    <div className="px-6 lg:px-10 pt-8 pb-16">
      {/* ── Hero Section ── */}
      {!skipHero && (
      <div className="lg:max-w-[75%]">
        {/* Eyebrow (matches the target's editorial pattern) */}
        <p className="text-xs text-muted-foreground uppercase tracking-widest mb-2 font-serif">
          QuantForge
        </p>

        <h1 className="pepy-heading-lg m-0 break-words">
          {meta.label}
        </h1>
        <p className="pepy-subtitle m-0 mt-3 max-w-[620px]">
          {meta.description}
        </p>

        {/* ── Stat Grid ── */}
        <div className="mt-6 grid grid-cols-2 sm:grid-cols-4 gap-x-8 gap-y-4">
          <div className="flex flex-col gap-1.5 min-w-0">
            <span className="pepy-label">Strategy</span>
            <span className="pepy-value truncate" title={selectedStrategy?.name ?? "—"}>
              {selectedStrategy?.name ?? "—"}
            </span>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="pepy-label">Total Return</span>
            <span
              className={cn(
                "pepy-value",
                backtestResult
                  ? backtestResult.metrics.totalReturn > 0
                    ? "profit-text"
                    : "loss-text"
                  : ""
              )}
            >
              {backtestResult
                ? `${backtestResult.metrics.totalReturn > 0 ? "+" : ""}${(
                    backtestResult.metrics.totalReturn * 100
                  ).toFixed(1)}%`
                : "—"}
            </span>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="pepy-label">Sharpe Ratio</span>
            <span
              className={cn(
                "pepy-value",
                backtestResult
                  ? (backtestResult.metrics.sharpeRatio ?? 0) > 1
                    ? "profit-text"
                    : "ink-text"
                  : ""
              )}
            >
              {backtestResult
                ? (backtestResult.metrics.sharpeRatio ?? 0).toFixed(2)
                : "—"}
            </span>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="pepy-label">Max Drawdown</span>
            <span
              className={cn(
                "pepy-value",
                backtestResult ? "loss-text" : ""
              )}
            >
              {backtestResult
                ? `${(backtestResult.metrics.maxDrawdown * 100).toFixed(1)}%`
                : "—"}
            </span>
          </div>
        </div>

        {/* ── Action Badges ── */}
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <RefreshBadge lastUpdated={lastUpdated} />
          {isRunning && (
            <span className="pepy-tag-blue animate-pulse">
              <Activity className="h-3 w-3" />
              Running
            </span>
          )}
          {killSwitchActive && (
            <span className="pepy-tag-red animate-pulse">HALTED</span>
          )}
          {selectedStrategyId && (
            <span className="pepy-tag-green">
              <span
                className="inline-block h-2 w-2"
                style={{ background: "var(--stem-dark)" }}
              />
              {selectedStrategy?.name ?? selectedStrategyId}
            </span>
          )}
          {backtestResult && !isRunning && (
            <span
              className={
                backtestResult.metrics.totalReturn > 0
                  ? "pepy-tag-green"
                  : "pepy-tag-red"
              }
            >
              {backtestResult.metrics.totalReturn > 0 ? "+" : ""}
              {(backtestResult.metrics.totalReturn * 100).toFixed(1)}%
            </span>
          )}
        </div>
      </div>
      )}

      {/* ── Config Panel (Core tabs only) ── */}
      {CONFIG_PANEL_TABS.includes(section) && (
        <section className="mt-8 mb-8">
          <StrategyConfigPanel />
        </section>
      )}

      {/* ── Tab Content ── */}
      <section>{renderSection(section)}</section>

      {/* ── Error Toast ── */}
      {error && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 bg-destructive text-white px-5 py-3 text-sm font-serif tracking-wide">
          {error}
        </div>
      )}
    </div>
  );
}

// ─── Section → component router ──────────────────────────────────────────

function renderSection(section: string) {
  switch (section) {
    case "prop-firm-lab":
      return <PropFirmLabPage />;
    case "backtest":
      return (
        <div className="space-y-6">
          <DataInspectorComponent />
          <ResultsDashboard />
        </div>
      );
    case "optimization":
      return <OptimizationPanel />;
    case "robustness":
      return <RobustnessPanel />;
    case "validation":
      return <ValidationPanel />;
    case "versions":
      return <VersionDiffViewer />;
    case "risk":
      return <RiskEnginePanel />;
    case "prop-firm":
      return <PropFirmPanel />;
    case "stress":
      return <StressTestPanel />;
    case "replay":
      return <ReplayScrubber />;
    case "attribution":
      return <AttributionPanel />;
    case "regime":
      return <RegimePanel />;
    case "alerts":
      return <AlertPanel />;
    case "templates":
      return <TemplateLibrary />;
    case "portfolio":
      return <PortfolioPanel />;
    case "tournament":
      return <TournamentPanel />;
    case "ai":
      return <AiAgentPanel />;
    case "paper":
      return <PaperTradingPanel />;
    case "bots":
      return <BotDashboardPanel />;
    case "anomaly":
      return <AnomalyPanel />;
    case "ab":
      return <ABTestPanel />;
    case "genetic":
      return <GeneticBreederPanel />;
    // sentiment + onchain moved to QuantMacro, datasource moved to Hub
    case "pdf":
      return <PdfExportPanel />;
    // ── MINE ── Data-mining panels
    case "feature-importance":
      return <FeatureImportancePanel />;
    case "parameter-heatmap":
      return <ParameterHeatmapPanel />;
    case "walk-forward-retrain":
      return <WalkForwardRetrainPanel />;
    case "factor-mining":
      return <FactorMiningPanel />;
    case "trade-clustering":
      return <TradeClusteringPanel />;
    // ── UNPROVEN ── ICT Scanner (moved to end — profitability not yet proven)
    case "ict-scanner":
      return <IctScannerPage />;
    // ── STRATEGY BUILDER ── Compose a strategy from 4 components
    case "strategy-builder":
      return <StrategyBuilderPage onNavigate={(s) => {
        // Navigate to the backtest tab after building — uses the same
        // window event the Hub's project nav uses.
        window.dispatchEvent(new CustomEvent("quant-hub:navigate", {
          detail: { project: "quantforge", section: s },
        }));
      }} />;
    default:
      return <ResultsDashboard />;
  }
}

export default QuantForgePage;
