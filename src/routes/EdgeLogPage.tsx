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

// ── 8 consolidated pages ──
const DailyRoutinePage = d(() => import("@/routes/edgelog").then(m => ({ default: m.DailyRoutinePage })));
const TradeLogPage = d(() => import("@/routes/edgelog").then(m => ({ default: m.TradeLogPage })));
const PlaybooksPage = d(() => import("@/routes/edgelog").then(m => ({ default: m.PlaybooksPage })));
const WeekendReviewPage = d(() => import("@/routes/edgelog").then(m => ({ default: m.WeekendReviewPage })));
const AnalyticsPage = d(() => import("@/routes/edgelog").then(m => ({ default: m.ConsolidatedAnalyticsPage })));
const NotificationSettingsPage = d(() => import("@/routes/edgelog").then(m => ({ default: m.NotificationSettingsPage })));
const ImportPage = d(() => import("@/routes/edgelog").then(m => ({ default: m.ImportPage })));
const AiCoachPage = d(() => import("@/routes/edgelog").then(m => ({ default: m.AiCoachPage })));
const RiskSettingsPage = d(() => import("@/routes/edgelog").then(m => ({ default: m.RiskSettingsPage })));
const TradeReplayPage = d(() => import("@/routes/edgelog/TradeReplayPage").then(m => ({ default: m.TradeReplayPage })));

// ─── Section label map ──────────────────────────────────────────────────────
const SECTION_LABELS: Record<string, string> = {
  "daily-routine": "Daily Routine",
  "trade-log": "Trade Log",
  playbooks: "Playbooks",
  "weekend-review": "Weekend Review",
  analytics: "Analytics",
  "notify-settings": "Notifications",
  import: "Import",
  "ai-coach": "AI Coach",
  strategy: "Playbooks",
  "trade-replay": "Trade Replay",
  risk: "Account & Risk",
  // Legacy redirects (old bookmarks still work, point to consolidated pages)
  dashboard: "Analytics",
  "pre-market": "Daily Routine",
  "daily-sop": "Daily Routine",
  process: "Trade Log",
  calendar: "Trade Log",
  notes: "Trade Log",
  "advanced-analytics": "Analytics",
  "backtest-vs-live": "Analytics",
  "stamp-card": "Analytics",
  demons: "Analytics",
};

interface EdgeLogPageProps {
  section: string;
}

export function EdgeLogPage({ section }: EdgeLogPageProps) {
  const [lastUpdated, setLastUpdated] = useState<string>(() =>
    new Date().toISOString()
  );
  useEffect(() => {
    setLastUpdated(new Date().toISOString());
  }, [section]);

  const sectionLabel = SECTION_LABELS[section] ?? "EdgeLog";

  function renderSection() {
    switch (section) {
      // ── 8 main tabs ──
      case "daily-routine":
        return <DailyRoutinePage />;
      case "trade-log":
        return <TradeLogPage />;
      case "trade-replay":
        return <TradeReplayPage />;
      case "playbooks":
        return <PlaybooksPage />;
      case "weekend-review":
        return <WeekendReviewPage />;
      case "analytics":
        return <AnalyticsPage />;
      case "notify-settings":
        return <NotificationSettingsPage />;
      case "import":
        return <ImportPage />;
      case "ai-coach":
        return <AiCoachPage />;
      // Strategy Stats moved into the playbook detail. Old links land there.
      case "strategy":
        return <PlaybooksPage />;
      case "risk":
        return <RiskSettingsPage />;
      // ── Legacy redirects (old bookmarks → consolidated pages) ──
      case "dashboard":
      case "advanced-analytics":
      case "backtest-vs-live":
      case "stamp-card":
      case "demons":
        return <AnalyticsPage />;
      case "pre-market":
      case "daily-sop":
        return <DailyRoutinePage />;
      case "process":
      case "calendar":
      case "notes":
        return <TradeLogPage />;
      default:
        return <DailyRoutinePage />;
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
