"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { RefreshBadge } from "@/components/layout/RefreshBadge";
import { useMacroData } from "@/lib/quant-macro/use-macro-data";

const PageFallback = (
  <div className="flex h-[50vh] w-full items-center justify-center">
    <div className="h-6 w-6 animate-spin rounded-full border-2 border-muted border-t-foreground" />
  </div>
);

const d = (factory: () => Promise<any>) =>
  dynamic(factory, { ssr: false, loading: () => PageFallback });

const RegimePage = d(() => import("@/routes/quantmacro").then(m => ({ default: m.RegimePage })));
const AdvisorPage = d(() => import("@/routes/quantmacro").then(m => ({ default: m.AdvisorPage })));
const CurrencyStrengthPage = d(() => import("@/routes/quantmacro").then(m => ({ default: m.CurrencyStrengthPage })));
const SectorRotationPage = d(() => import("@/routes/quantmacro").then(m => ({ default: m.SectorRotationPage })));
const SectorBacktestPage = d(() => import("@/routes/quantmacro").then(m => ({ default: m.SectorBacktestPage })));
const CotPage = d(() => import("@/routes/quantmacro").then(m => ({ default: m.CotPage })));
const NewsfeedPage = d(() => import("@/routes/quantmacro").then(m => ({ default: m.NewsfeedPage })));
const CalendarPage = d(() => import("@/routes/quantmacro").then(m => ({ default: m.CalendarPage })));
const EconomicDataPage = d(() => import("@/routes/quantmacro").then(m => ({ default: m.EconomicDataPage })));
const CentralBanksPage = d(() => import("@/routes/quantmacro").then(m => ({ default: m.CentralBanksPage })));
const ProjectionsPage = d(() => import("@/routes/quantmacro").then(m => ({ default: m.ProjectionsPage })));
const OnchainPanel = d(() => import("@/components/dashboard/OnchainPanel").then(m => ({ default: m.OnchainPanel })));
const SentimentPage = d(() => import("@/routes/quantmacro/SentimentPage").then(m => ({ default: m.SentimentPage })));
const StudyGuidePage = d(() => import("@/routes/quantmacro/StudyGuidePage").then(m => ({ default: m.StudyGuidePage })));
const GuidedBriefPage = d(() => import("@/routes/quantmacro/GuidedBriefPage").then(m => ({ default: m.GuidedBriefPage })));
const FxModelsPage = d(() => import("@/routes/quantmacro/FxModelsPage").then(m => ({ default: m.FxModelsPage })));

// ─── Section label map ──────────────────────────────────────────────────────
const SECTION_LABELS: Record<string, string> = {
  guided: "Today's Guided Brief",
  advisor: "Macro Advisor Gate",
  "fx-models": "FX Models",
  regime: "Regime & Sentiment",
  "currency-strength": "Currency Strength",
  "sector-rotation": "Sector Rotation",
  "sector-backtest": "Sector Backtest",
  cot: "COT Positioning",
  newsfeed: "Newsfeed",
  calendar: "Economic Calendar",
  "economic-data": "Economic Data",
  "central-banks": "Central Banks",
  projections: "Official Projections",
  "fractal-investment": "Sector Rotation",
  onchain: "Crypto Market Data",
  sentiment: "Sentiment",
  "study-guide": "Macro Study Guide",
};

// ─── QueryClient singleton (survives HMR) ───────────────────────────────────
let _qc: QueryClient | null = null;
function getQueryClient() {
  if (!_qc) {
    _qc = new QueryClient({
      defaultOptions: {
        queries: { staleTime: 60_000, refetchOnWindowFocus: false, retry: 1 },
      },
    });
  }
  return _qc;
}

interface QuantMacroPageProps {
  section: string;
}

export function QuantMacroPage({ section }: QuantMacroPageProps) {
  const qc = getQueryClient();
  const [pipeRunning, setPipeRunning] = useState(false);
  const [pipeMsg, setPipeMsg] = useState<{ kind: "ok" | "err" | "info"; text: string } | null>(null);

  // Show the macro snapshot's own time, not the time this section opened.
  const { data: macroData } = useMacroData();
  const lastUpdated = (() => {
    const raw = (macroData as any)?._generatedAt || (macroData as any)?.timestamp;
    if (!raw) return null;
    const d = new Date(raw);
    return isNaN(d.getTime()) ? null : d.toISOString();
  })();

  const sectionLabel = SECTION_LABELS[section] ?? "Quant Macro";

  async function runPipeline() {
    if (pipeRunning) return;
    setPipeRunning(true);
    setPipeMsg({ kind: "info", text: "Running the macro pipeline. This can take 30–60 seconds." });
    try {
      const res = await fetch("/api/quant-macro/run-macro", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.ok) {
        throw new Error(j?.error || `HTTP ${res.status}`);
      }
      await qc.invalidateQueries();
      setPipeMsg({ kind: "ok", text: j.message || "Macro pipeline complete." });
    } catch (e: unknown) {
      setPipeMsg({
        kind: "err",
        text: `Pipeline failed: ${e instanceof Error ? e.message : "unknown error"}`,
      });
    } finally {
      setPipeRunning(false);
    }
  }

  function renderSection() {
    switch (section) {
      case "guided":
        return <GuidedBriefPage />;
      case "advisor":
        return <AdvisorPage />;
      case "fx-models":
        return <FxModelsPage />;
      case "regime":
        return <RegimePage />;
      case "currency-strength":
        return <CurrencyStrengthPage />;
      case "sector-rotation":
        return <SectorRotationPage />;
      case "sector-backtest":
        return <SectorBacktestPage />;
      case "cot":
        return <CotPage />;
      case "newsfeed":
        return <NewsfeedPage />;
      case "calendar":
        return <CalendarPage />;
      case "economic-data":
        return <EconomicDataPage />;
      case "central-banks":
        return <CentralBanksPage />;
      case "projections":
        return <ProjectionsPage />;
      // Daily Brief and AI Briefing were removed from the nav. Today's Guide
      // is the only brief. Old links land on it.
      case "daily-brief":
      case "ai-briefing":
        return <GuidedBriefPage />;      // Fractal Investment was removed from the nav. Old links land on the
      // sector-rotation panel (the live relative-strength view).
      case "fractal-investment":
        return <SectorRotationPage />;
      case "onchain":
        return <OnchainPanel />;
      case "sentiment":
        return <SentimentPage />;
      case "study-guide":
        return <StudyGuidePage />;
      default:
        return <RegimePage />;
    }
  }

  return (
    <QueryClientProvider client={qc}>
      <div>
        {/* Workspace header strip */}
        <div className="flex items-center justify-between gap-3 px-6 lg:px-10 pt-6 pb-3 border-b border-[var(--rule)] bg-[var(--paper)]">
          <div className="flex items-baseline gap-3 min-w-0">
            <span className="pepy-label">Quant Macro</span>
            <span className="pepy-heading-md truncate" style={{ fontSize: "18px" }}>
              {sectionLabel}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={runPipeline}
              disabled={pipeRunning}
              className="inline-flex items-center gap-1.5 text-xs border border-foreground bg-foreground text-background px-3 py-1.5 hover:bg-foreground/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              aria-label="Run macro pipeline"
            >
              <RefreshCw size={12} className={pipeRunning ? "animate-spin" : ""} />
              {pipeRunning ? "Running pipeline…" : "Run Macro Pipeline"}
            </button>
            <RefreshBadge lastUpdated={lastUpdated} />
          </div>
        </div>
        {pipeMsg && (
          <div
            role="status"
            className={`mx-6 lg:mx-10 mt-4 px-4 py-2 border text-xs ${
              pipeMsg.kind === "ok"
                ? "border-emerald-500/40 bg-emerald-500/5 text-emerald-700 dark:text-emerald-300"
                : pipeMsg.kind === "err"
                  ? "border-rose-500/40 bg-rose-500/5 text-rose-700 dark:text-rose-300"
                  : "border-amber-500/40 bg-amber-500/5 text-amber-700 dark:text-amber-300"
            }`}
          >
            {pipeMsg.text}
          </div>
        )}
        <div className="px-6 lg:px-10 pt-6 pb-16">{renderSection()}</div>
      </div>
    </QueryClientProvider>
  );
}

export default QuantMacroPage;
