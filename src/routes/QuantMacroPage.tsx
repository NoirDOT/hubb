"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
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
const CotPage = d(() => import("@/routes/quantmacro").then(m => ({ default: m.CotPage })));
const IntermarketPage = d(() => import("@/routes/quantmacro").then(m => ({ default: m.IntermarketPage })));
const NewsfeedPage = d(() => import("@/routes/quantmacro").then(m => ({ default: m.NewsfeedPage })));
const CalendarPage = d(() => import("@/routes/quantmacro").then(m => ({ default: m.CalendarPage })));
const EconomicDataPage = d(() => import("@/routes/quantmacro").then(m => ({ default: m.EconomicDataPage })));
const CentralBanksPage = d(() => import("@/routes/quantmacro").then(m => ({ default: m.CentralBanksPage })));
const YieldCurvePage = d(() => import("@/routes/quantmacro").then(m => ({ default: m.YieldCurvePage })));
const CountryProfilesPage = d(() => import("@/routes/quantmacro").then(m => ({ default: m.CountryProfilesPage })));
const StatementDiffPage = d(() => import("@/routes/quantmacro").then(m => ({ default: m.StatementDiffPage })));
const PairAnalysisPage = d(() => import("@/routes/quantmacro").then(m => ({ default: m.PairAnalysisPage })));
const BestPairsPage = d(() => import("@/routes/quantmacro").then(m => ({ default: m.BestPairsPage })));
const FeatureEdgePage = d(() => import("@/routes/quantmacro").then(m => ({ default: m.FeatureEdgePage })));
const BriefingsPage = d(() => import("@/routes/quantmacro/BriefingsPage").then(m => ({ default: m.BriefingsPage })));
const FractalInvestmentPage = d(() => import("@/routes/quantmacro/FractalInvestmentPage").then(m => ({ default: m.FractalInvestmentPage })));
const OnchainPanel = d(() => import("@/components/dashboard/OnchainPanel").then(m => ({ default: m.OnchainPanel })));
const SentimentPanel = d(() => import("@/components/dashboard/SentimentPanel").then(m => ({ default: m.SentimentPanel })));
const SocialSentimentPanel = d(() => import("@/routes/quantmacro/SocialSentimentPanel").then(m => ({ default: m.SocialSentimentPanel })));
const StudyGuidePage = d(() => import("@/routes/quantmacro/StudyGuidePage").then(m => ({ default: m.StudyGuidePage })));
const GuidedBriefPage = d(() => import("@/routes/quantmacro/GuidedBriefPage").then(m => ({ default: m.GuidedBriefPage })));

// ─── Section label map ──────────────────────────────────────────────────────
const SECTION_LABELS: Record<string, string> = {
  guided: "Today's Guided Brief",
  advisor: "Macro Advisor Gate",
  regime: "Regime & Sentiment",
  "currency-strength": "Currency Strength",
  cot: "COT Positioning",
  intermarket: "Intermarket",
  newsfeed: "Newsfeed",
  calendar: "Economic Calendar",
  "economic-data": "Economic Data",
  "central-banks": "Central Banks",
  "yield-curve": "Yield Curve",
  "country-profiles": "Country Profiles",
  "statement-diff": "Statement Diff",
  "best-pairs": "Best Pair Setups",
  "pair-analysis": "Pair Analysis",
  "feature-backtests": "Feature Backtests",
  "fractal-investment": "Fractal Investment",
  "ai-briefing": "AI Briefing",
  onchain: "On-Chain",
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

  // Show the macro snapshot's own time, not the time this section opened.
  const { data: macroData } = useMacroData();
  const lastUpdated = (() => {
    const raw = (macroData as any)?._generatedAt || (macroData as any)?.timestamp;
    if (!raw) return null;
    const d = new Date(raw);
    return isNaN(d.getTime()) ? null : d.toISOString();
  })();

  const sectionLabel = SECTION_LABELS[section] ?? "Quant Macro";

  function renderSection() {
    switch (section) {
      case "guided":
        return <GuidedBriefPage />;
      case "advisor":
        return <AdvisorPage />;
      case "regime":
        return <RegimePage />;
      case "currency-strength":
        return <CurrencyStrengthPage />;
      case "cot":
        return <CotPage />;
      case "intermarket":
        return <IntermarketPage />;
      case "newsfeed":
        return <NewsfeedPage />;
      case "calendar":
        return <CalendarPage />;
      case "economic-data":
        return <EconomicDataPage />;
      case "central-banks":
        return <CentralBanksPage />;
      case "yield-curve":
        return <YieldCurvePage />;
      case "country-profiles":
        return <CountryProfilesPage />;
      case "statement-diff":
        return <StatementDiffPage />;
      case "best-pairs":
        return <BestPairsPage />;
      case "pair-analysis":
        return <PairAnalysisPage />;
      case "feature-backtests":
        return <FeatureEdgePage />;
      case "ai-briefing":
        return <BriefingsPage />;
      case "fractal-investment":
        return <FractalInvestmentPage />;
      case "onchain":
        return <OnchainPanel />;
      case "sentiment":
        return (
          <>
            <SentimentPanel />
            <SocialSentimentPanel />
          </>
        );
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
          <RefreshBadge lastUpdated={lastUpdated} />
        </div>
        <div className="px-6 lg:px-10 pt-6 pb-16">{renderSection()}</div>
      </div>
    </QueryClientProvider>
  );
}

export default QuantMacroPage;
