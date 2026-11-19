"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { RefreshBadge } from "@/components/layout/RefreshBadge";

const PageFallback = (
  <div className="flex h-[50vh] w-full items-center justify-center">
    <div className="h-6 w-6 animate-spin rounded-full border-2 border-muted border-t-foreground" />
  </div>
);

const d = (factory: () => Promise<any>) =>
  dynamic(factory, { ssr: false, loading: () => PageFallback });

const DashboardPage = d(() => import("@/routes/edgelog").then(m => ({ default: m.DashboardPage })));
const TradeLogPage = d(() => import("@/routes/edgelog").then(m => ({ default: m.TradeLogPage })));
const TradeReplayPage = d(() => import("@/routes/edgelog").then(m => ({ default: m.TradeReplayPage })));
const AnalyticsPage = d(() => import("@/routes/edgelog").then(m => ({ default: m.AnalyticsPage })));
const CalendarPage = d(() => import("@/routes/edgelog").then(m => ({ default: m.CalendarPage })));
const PlaybooksPage = d(() => import("@/routes/edgelog").then(m => ({ default: m.PlaybooksPage })));
const NotesPage = d(() => import("@/routes/edgelog").then(m => ({ default: m.NotesPage })));
const ImportPage = d(() => import("@/routes/edgelog").then(m => ({ default: m.ImportPage })));
const AiCoachPage = d(() => import("@/routes/edgelog").then(m => ({ default: m.AiCoachPage })));
const ProcessJournalPage = d(() => import("@/routes/edgelog").then(m => ({ default: m.ProcessJournalPage })));
const StampCardPage = d(() => import("@/routes/edgelog").then(m => ({ default: m.StampCardPage })));
const DemonFinderPage = d(() => import("@/routes/edgelog").then(m => ({ default: m.DemonFinderPage })));
const WeekendReviewPage = d(() => import("@/routes/edgelog").then(m => ({ default: m.WeekendReviewPage })));
const NotificationSettingsPage = d(() => import("@/routes/edgelog").then(m => ({ default: m.NotificationSettingsPage })));
const PreMarketPage = d(() => import("@/routes/edgelog").then(m => ({ default: m.PreMarketPage })));
const BacktestVsLivePage = d(() => import("@/routes/edgelog").then(m => ({ default: m.BacktestVsLivePage })));
const DailySOPPage = d(() => import("@/routes/edgelog").then(m => ({ default: m.DailySOPPage })));
const AdvancedAnalyticsPage = d(() => import("@/routes/edgelog").then(m => ({ default: m.AdvancedAnalyticsPage })));

// ─── Section label map ──────────────────────────────────────────────────────
const SECTION_LABELS: Record<string, string> = {
  dashboard: "Dashboard",
  process: "Process Journal",
  "trade-log": "Trade Log",
  "trade-replay": "Trade Replay",
  analytics: "Analytics",
  calendar: "Calendar",
  playbooks: "Playbooks",
  "stamp-card": "Stamp Card",
  demons: "Demon Finder",
  notes: "Notes",
  "weekend-review": "Weekend Review",
  import: "Import",
  "ai-coach": "AI Coach",
  "pre-market": "Pre-Market Routine",
  "backtest-vs-live": "Backtest vs Live",
  "daily-sop": "Daily SOP",
  "advanced-analytics": "Advanced Analytics",
  "notify-settings": "Notifications",
};

interface EdgeLogPageProps {
  section: string;
}

export function EdgeLogPage({ section }: EdgeLogPageProps) {
  // Track when the workspace was last loaded — shown in the header as
  // "updated Xm ago" via the RefreshBadge component.
  const [lastUpdated, setLastUpdated] = useState<string>(() =>
    new Date().toISOString()
  );
  useEffect(() => {
    setLastUpdated(new Date().toISOString());
  }, [section]);

  const sectionLabel = SECTION_LABELS[section] ?? "EdgeLog";

  function renderSection() {
    switch (section) {
      case "dashboard":
        return <DashboardPage />;
      case "trade-log":
        return <TradeLogPage />;
      case "trade-replay":
        return <TradeReplayPage />;
      case "analytics":
        return <AnalyticsPage />;
      case "calendar":
        return <CalendarPage />;
      case "playbooks":
        return <PlaybooksPage />;
      case "notes":
        return <NotesPage />;
      case "import":
        return <ImportPage />;
      case "ai-coach":
        return <AiCoachPage />;
      case "process":
        return <ProcessJournalPage />;
      case "stamp-card":
        return <StampCardPage />;
      case "demons":
        return <DemonFinderPage />;
      case "weekend-review":
        return <WeekendReviewPage />;
      case "notify-settings":
        return <NotificationSettingsPage />;
      case "pre-market":
        return <PreMarketPage />;
      case "backtest-vs-live":
        return <BacktestVsLivePage />;
      case "daily-sop":
        return <DailySOPPage />;
      case "advanced-analytics":
        return <AdvancedAnalyticsPage />;
      default:
        return <DashboardPage />;
    }
  }

  return (
    <div>
      {/* Workspace header strip */}
      <div className="flex items-center justify-between gap-3 px-6 lg:px-10 pt-6 pb-3 border-b border-[var(--rule)] bg-[var(--paper)]">
        <div className="flex items-baseline gap-3 min-w-0">
          <span className="pepy-label">EdgeLog</span>
          <span className="pepy-heading-md truncate" style={{ fontSize: "18px" }}>
            {sectionLabel}
          </span>
        </div>
        <RefreshBadge lastUpdated={lastUpdated} />
      </div>
      <div className="px-6 lg:px-10 pt-6 pb-16">{renderSection()}</div>
    </div>
  );
}

export default EdgeLogPage;
