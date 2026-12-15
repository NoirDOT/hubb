"use client";

/**
 * MacroFreshnessBadge — unified data-source/freshness label for Quant Macro
 * pages. Replaces the per-page live/snapshot/sample ternaries so every page
 * answers the same question the same way: is this live, how old is it, and
 * should I trust it?
 *
 *  - live     → emerald "Live · updated Xm ago"
 *  - snapshot → sky ≤36h, red >36h "Snapshot · Dec 10 · 4d old"
 *  - sample   → red "Sample data — not live"
 *  - unknown  → muted "Source unknown"
 */

export type MacroFreshnessSource = "live" | "snapshot" | "sample" | string | null | undefined;

function parseTs(at?: string | null): number | null {
  if (!at) return null;
  const ms = new Date(at.replace(" ", "T").replace(" UTC", "Z")).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function relativeAge(ms: number, now: number): string {
  const diff = now - ms;
  if (diff < 60_000) return "just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return `${Math.floor(diff / 86_400_000)}d ago`;
}

export function MacroFreshnessBadge({
  source,
  at,
}: {
  source: MacroFreshnessSource;
  at?: string | null;
}) {
  const now = Date.now();
  const tsMs = parseTs(at);
  const ageMs = tsMs != null ? now - tsMs : null;
  const stale = ageMs != null && ageMs > 36 * 3_600_000;
  const dateLabel = tsMs != null ? new Date(tsMs).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : null;

  let cls: string;
  let label: string;
  if (source === "live") {
    cls = "border-emerald-500/40 text-emerald-600 dark:text-emerald-400";
    label = tsMs != null ? `Live · updated ${relativeAge(tsMs, now)}` : "Live data";
  } else if (source === "snapshot") {
    cls = stale
      ? "border-red-500/40 text-red-600 dark:text-red-400"
      : "border-sky-500/40 text-sky-600 dark:text-sky-400";
    label = dateLabel
      ? `Snapshot · ${dateLabel}${ageMs != null ? ` · ${relativeAge(tsMs as number, now)}` : ""}${stale ? " · stale" : ""}`
      : "Snapshot data";
  } else if (source === "sample") {
    cls = "border-red-500/40 text-red-600 dark:text-red-400";
    label = "Sample data — not live";
  } else {
    cls = "border-border text-muted-foreground";
    label = "Source unknown";
  }

  return (
    <span
      className={`inline-block text-[10px] uppercase tracking-wider px-1.5 py-0.5 border ${cls}`}
      title={at ? `Data snapshot: ${at}` : undefined}
    >
      {label}
    </span>
  );
}
