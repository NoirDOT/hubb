"use client";

// ═══════════════════════════════════════════════════════════════════════════
// NotificationSidebar — right-rail panel that merges RecentAlerts + DataChecks
// ═══════════════════════════════════════════════════════════════════════════
// HUB-MOCKUP-STRUCTURE-CREAM — Change 5. The old layout rendered RecentAlerts
// AND DataChecksPanel as separate panels in the main column. The mockup
// merges them into ONE panel in the right sidebar with a shared header:
//
//   ┌─ Notification · DATA CHECKS LIVE HERE ──────────┐
//   │  [timestamped feed — 5 most recent alerts]      │
//   │  09:48  ARMED  VIX > 20 — 5.10 pts away …       │
//   │  09:44  PATTERN NZD Bearish Momentum · conf 90% │
//   │  ─────────────────────────────────────         │
//   │  Data checks — 1 FAIL · 2 WARN · 1 OK          │
//   │  [FAIL] Suggested sizes fit the account        │
//   │  [WARN] Win rate is possible for the trade …   │
//   │  [OK]   Loaded data is shown                  │
//   └──────────────────────────────────────────────────┘
//
// The timestamped feed at the top is an inline implementation of
// RecentAlerts (same /api/quant-mind/notifications endpoint, same row
// layout) — inlined so we can share the outer container + header with the
// data checks block below. The data checks block reuses the extracted
// DataChecksPanel component with `variant="embedded"`.
// ═══════════════════════════════════════════════════════════════════════════

import { useQuery } from "@tanstack/react-query";
import { Bell, Loader2, AlertCircle, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";
import type { MacroData } from "@/types/quant-macro";
import { DataChecksPanel, type AiBriefSubset } from "@/routes/hub/DataChecksPanel";

// ─── Types ─────────────────────────────────────────────────────────────────

interface NotificationItem {
  id: string;
  type: string;
  title: string;
  message?: string;
  severity?: string;
  createdAt: string;
  readAt?: string | null;
}

interface NotificationsResponse {
  items: NotificationItem[];
  unreadCount: number;
  totalCount: number;
}

// Per-type color palette — uses Tailwind's primary / destructive / chart
// tokens so the pills read on both light and dark modes (although we keep
// the cream theme, the tokens still resolve to emerald / red / amber).
const NOTIF_TYPE_COLOR: Record<string, string> = {
  success: "bg-emerald-500/10 text-emerald-700 border-emerald-500/40",
  error: "bg-rose-500/10 text-rose-700 border-rose-500/40",
  warning: "bg-amber-500/10 text-amber-700 border-amber-500/40",
  alert: "bg-rose-500/10 text-rose-700 border-rose-500/40",
  info: "bg-blue-500/10 text-blue-700 border-blue-500/40",
  idea: "bg-purple-500/10 text-purple-700 border-purple-500/40",
  backtest: "bg-blue-500/10 text-blue-700 border-blue-500/40",
  macro: "bg-blue-500/10 text-blue-700 border-blue-500/40",
};

function fmtRelativeShort(iso: string): string {
  try {
    const d = new Date(iso).getTime();
    const now = Date.now();
    const diffMs = now - d;
    const diffMin = Math.round(diffMs / 60000);
    if (diffMin < 1) return "now";
    if (diffMin < 60) return `${diffMin}m`;
    const diffHr = Math.round(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h`;
    return `${Math.round(diffHr / 24)}d`;
  } catch {
    return "—";
  }
}

function fmtClock(iso: string): string {
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return "—";
    return `${d.getHours().toString().padStart(2, "0")}:${d.getMinutes().toString().padStart(2, "0")}`;
  } catch {
    return "—";
  }
}

// ─── Alerts feed (inline RecentAlerts equivalent) ──────────────────────────
// Renders the 5 most recent alerts as: clock + type pill + title. Same shape
// as the old RecentAlerts CardShell content, but unwrapped so it can live
// inside our shared NotificationSidebar container.

function AlertsFeed() {
  const q = useQuery<NotificationsResponse>({
    queryKey: ["hub", "recent-alerts"],
    queryFn: async () => {
      const res = await fetch("/api/quant-mind/notifications?limit=8");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
    refetchInterval: 60_000,
    staleTime: 30_000,
    retry: 1,
  });

  if (q.isLoading) {
    return (
      <div className="space-y-2">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="flex items-center gap-2">
            <Skeleton className="h-3 w-8" />
            <Skeleton className="h-3 w-32" />
          </div>
        ))}
      </div>
    );
  }

  if (q.isError) {
    return (
      <div className="flex items-center gap-2 text-xs text-[var(--loss)]">
        <AlertCircle size={12} className="shrink-0" />
        <span className="flex-1 truncate">{q.error?.message || "alerts fetch failed upstream"}</span>
        <button
          onClick={() => q.refetch()}
          className="shrink-0 rounded-md bg-[var(--loss-bg)] px-1.5 py-1 text-[10px] hover:opacity-80"
        >
          <RefreshCw size={9} className="inline mr-0.5" />
          Retry
        </button>
      </div>
    );
  }

  const items = q.data?.items ?? [];

  if (items.length === 0) {
    return (
      <div className="text-[11px] text-[var(--ink-2)] italic">
        No alerts yet — run a pipeline or scheduler job.
      </div>
    );
  }

  return (
    <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
      {items.slice(0, 5).map((item) => {
        const colorClass = NOTIF_TYPE_COLOR[item.type] ?? NOTIF_TYPE_COLOR.info;
        return (
          <div key={item.id} className="flex items-start gap-1.5">
            <span
              className="font-mono tabular-nums text-[10px] text-[var(--ink-2)] pt-0.5 shrink-0 w-9"
            >
              {fmtClock(item.createdAt)}
            </span>
            <span
              className={cn(
                "shrink-0 rounded px-1 py-0.5 text-[8px] font-semibold uppercase border",
                colorClass
              )}
              style={{ letterSpacing: "0.04em" }}
            >
              {item.type}
            </span>
            <span className="text-[11px] text-[var(--ink)] leading-snug min-w-0 flex-1 line-clamp-2">
              {item.title}
            </span>
          </div>
        );
      })}
    </div>
  );
}

// ─── Component ──────────────────────────────────────────────────────────────

export function NotificationSidebar({
  macro,
  brief,
}: {
  macro: (MacroData & { _source?: string }) | null;
  brief: AiBriefSubset | null;
}) {
  return (
    <div className="rounded-lg border border-[var(--rule)] bg-[var(--paper)] p-3.5 space-y-3">
      {/* Unified header */}
      <div className="flex items-baseline justify-between gap-2 flex-wrap">
        <div className="flex items-baseline gap-2">
          <Bell size={13} className="text-[var(--stem)] shrink-0" />
          <span className="pepy-label">Notification</span>
        </div>
        <span className="pepy-label" style={{ opacity: 0.6 }}>
          DATA CHECKS LIVE HERE
        </span>
      </div>

      {/* Top: timestamped alerts feed */}
      <AlertsFeed />

      {/* Divider */}
      <div className="h-px bg-[var(--rule)]" />

      {/* Bottom: data checks (embedded — no outer card, just the rows) */}
      <DataChecksPanel macro={macro} brief={brief} variant="embedded" />

      {/* Loading hint */}
      <div className="flex items-center gap-1.5 text-[10px] text-[var(--ink-2)]" style={{ opacity: 0.7 }}>
        <Loader2 size={9} className="animate-spin" />
        <span className="font-mono">auto-runs every 5 min</span>
      </div>
    </div>
  );
}

export default NotificationSidebar;
