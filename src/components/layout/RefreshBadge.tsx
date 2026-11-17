"use client";

// ─────────────────────────────────────────────────────────────────────────────
// RefreshBadge — "updated Xm ago" indicator for workspace page headers.
//
// Renders a small pepy-label badge that shows how long ago the workspace's
// data was last refreshed. Auto-updates every 30 seconds so the relative time
// stays accurate without a full page reload.
//
// Usage:
//   <RefreshBadge lastUpdated={lastRefreshIso} />
//
// The `lastUpdated` prop is an ISO timestamp string. When null/empty the badge
// renders a discreet "—" placeholder so the header layout doesn't shift.
// ─────────────────────────────────────────────────────────────────────────────

import { useEffect, useState } from "react";

interface RefreshBadgeProps {
  /** ISO timestamp of the last data refresh. */
  lastUpdated: string | null;
  /** Override the 30s re-render interval (ms). Defaults to 30_000. */
  intervalMs?: number;
}

function fmtTimeAgo(iso: string): string {
  const t = new Date(iso).getTime();
  if (isNaN(t)) return "—";
  const s = Math.floor((Date.now() - t) / 1000);
  if (s < 0) return "just now";
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export function RefreshBadge({
  lastUpdated,
  intervalMs = 30_000,
}: RefreshBadgeProps) {
  // We re-render the badge on a fixed cadence so the relative-time string
  // stays current ("1m ago" → "2m ago" → …). The tick value itself isn't
  // displayed — it just forces a re-render so `fmtTimeAgo` re-runs.
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!lastUpdated) return;
    const id = setInterval(() => setTick((n) => n + 1), intervalMs);
    return () => clearInterval(id);
  }, [lastUpdated, intervalMs]);

  if (!lastUpdated) {
    return (
      <span
        className="pepy-label inline-flex items-center gap-1.5"
        style={{ opacity: 0.6 }}
        aria-label="Last refresh unknown"
        title="Last refresh unknown"
      >
        <span
          className="inline-block w-1.5 h-1.5 rounded-full"
          style={{ background: "var(--muted-fg)" }}
        />
        updated —
      </span>
    );
  }

  return (
    <span
      className="pepy-label inline-flex items-center gap-1.5"
      aria-label={`Last updated ${fmtTimeAgo(lastUpdated)}`}
      title={`Last updated ${fmtTimeAgo(lastUpdated)}`}
    >
      <span
        className="inline-block w-1.5 h-1.5 rounded-full"
        style={{
          background: "var(--stem)",
          animation: "pepy-pulse 2.4s ease-in-out infinite",
        }}
      />
      updated {fmtTimeAgo(lastUpdated)}
    </span>
  );
}

export default RefreshBadge;
