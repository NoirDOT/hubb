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

const FeedPage = d(() => import("@/routes/quantmind/FeedPage").then(m => ({ default: m.FeedPage })));
const IdeasPage = d(() => import("@/routes/quantmind/IdeasPage").then(m => ({ default: m.IdeasPage })));
const PapersPage = d(() => import("@/routes/quantmind/PapersPage").then(m => ({ default: m.PapersPage })));
const ReportsPage = d(() => import("@/routes/quantmind/ReportsPage").then(m => ({ default: m.ReportsPage })));
const AnalyticsPage = d(() => import("@/routes/quantmind/AnalyticsPage").then(m => ({ default: m.AnalyticsPage })));
const SourcesPage = d(() => import("@/routes/quantmind/SourcesPage").then(m => ({ default: m.SourcesPage })));
const SchedulerPage = d(() => import("@/routes/quantmind/SchedulerPage").then(m => ({ default: m.SchedulerPage })));
const NotificationsPage = d(() => import("@/routes/quantmind/NotificationsPage").then(m => ({ default: m.NotificationsPage })));
const HypothesisGraphPage = d(() => import("@/routes/quantmind/HypothesisGraphPage").then(m => ({ default: m.HypothesisGraphPage })));
// BATCH-QMIND: dead-end stub pages (issues / entities / concepts) deleted.

// ─── Section label map ──────────────────────────────────────────────────────
// Used by the workspace header strip so the RefreshBadge has context.
const SECTION_LABELS: Record<string, string> = {
  feed: "Knowledge Feed",
  ideas: "Trading Ideas",
  papers: "Papers",
  reports: "Reports",
  analytics: "Analytics",
  sources: "Sources",
  "hypothesis-graph": "Hypothesis Graph",
};

interface QuantMindPageProps {
  section: string;
}

export function QuantMindPage({ section }: QuantMindPageProps) {
  // Track when the workspace was last loaded — shown in the header as
  // "updated Xm ago" via the RefreshBadge component.
  const [lastUpdated, setLastUpdated] = useState<string>(() =>
    new Date().toISOString()
  );
  useEffect(() => {
    setLastUpdated(new Date().toISOString());
  }, [section]);

  const sectionLabel = SECTION_LABELS[section] ?? "Quant Mind";

  function renderSection() {
    switch (section) {
      case "feed":
        return <FeedPage />;
      case "ideas":
        return <IdeasPage />;
      case "papers":
        return <PapersPage />;
      case "reports":
        return <ReportsPage />;
      case "analytics":
        return <AnalyticsPage />;
      case "sources":
        return <SourcesPage />;
      case "scheduler":
        return <SchedulerPage />;
      case "notifications":
        return <NotificationsPage />;
      case "hypothesis-graph":
        return <HypothesisGraphPage />;
      default:
        return <FeedPage />;
    }
  }

  return (
    <div>
      {/* Workspace header strip */}
      <div className="flex items-center justify-between gap-3 px-6 lg:px-10 pt-6 pb-3 border-b border-[var(--rule)] bg-[var(--paper)]">
        <div className="flex items-baseline gap-3 min-w-0">
          <span className="pepy-label">Quant Mind</span>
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

export default QuantMindPage;
