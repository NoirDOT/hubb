"use client";

// ═══════════════════════════════════════════════════════════════════════════
// RegimeTimeline — thin horizontal strip showing the regime history over
// the last 30 days, placed below the AssetBiasStrip on the Hub.
// ═══════════════════════════════════════════════════════════════════════════
//
// Each day is a small colored block (height ~24px):
//   • RISK_ON     → emerald green
//   • TRANSITION  → amber/orange
//   • RISK_OFF    → red
//   • NEUTRAL     → gray
//
// Fetches from /api/quant-macro/historical?days=30 (the route returns a
// `points: [{ date, regime, ... }]` array when called with `days` or
// `type=regime`). When the API returns no data, falls back to a thin gray
// bar with the caption "No regime history yet".
//
// Hover any block to see the date + regime label + VIX/HY-OAS values.
// ═══════════════════════════════════════════════════════════════════════════

import { useQuery } from "@tanstack/react-query";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

// ─── Types ────────────────────────────────────────────────────────────────

type Regime = "RISK_ON" | "TRANSITION" | "RISK_OFF" | "NEUTRAL";

interface RegimePoint {
  date: string; // YYYY-MM-DD
  regime: Regime;
  regimeLabel?: string;
  vix?: number | null;
  hyOas?: number | null;
}

interface RegimeHistoryResponse {
  type?: string;
  days?: number;
  points?: RegimePoint[];
  _source?: string;
  error?: string;
}

// ─── Color map ────────────────────────────────────────────────────────────

const REGIME_COLOR: Record<Regime, string> = {
  RISK_ON: "var(--stem)",
  TRANSITION: "var(--copper)",
  RISK_OFF: "var(--loss)",
  NEUTRAL: "var(--ink-2)",
};

const REGIME_LABEL_PRETTY: Record<Regime, string> = {
  RISK_ON: "Risk-On",
  TRANSITION: "Transition",
  RISK_OFF: "Risk-Off",
  NEUTRAL: "Neutral",
};

// ─── Component ─────────────────────────────────────────────────────────────

export function RegimeTimeline({ days = 30 }: { days?: number }) {
  const q = useQuery<RegimeHistoryResponse>({
    queryKey: ["hub", "regime-timeline", days],
    queryFn: async () => {
      const r = await fetch(`/api/quant-macro/historical?days=${days}`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    },
    staleTime: 5 * 60_000,
    refetchInterval: 5 * 60_000,
    retry: 1,
  });

  if (q.isLoading) {
    return (
      <div className="space-y-1.5">
        <Skeleton className="h-3 w-40" />
        <Skeleton className="h-6 w-full rounded-md" />
      </div>
    );
  }

  const points = q.data?.points ?? [];

  // ─── Empty state ──────────────────────────────────────────────────────
  if (q.isError || points.length === 0) {
    return (
      <div className="space-y-1.5">
        <div className="flex items-baseline justify-between">
          <span className="pepy-label">Regime timeline · 30d</span>
          <span className="pepy-label" style={{ opacity: 0.6 }}>
            no history
          </span>
        </div>
        <div
          className="flex h-6 w-full rounded-md border border-[var(--rule)] bg-[var(--rule)]/40 items-center justify-center"
          title="No regime history yet"
        >
          <span className="text-[10px] text-[var(--ink-2)] font-serif italic">
            No regime history yet
          </span>
        </div>
      </div>
    );
  }

  // ─── Filled strip ─────────────────────────────────────────────────────
  // Pad the strip to exactly `days` blocks so the width is stable when the
  // history has fewer entries (early in a deployment). Missing days fill
  // with NEUTRAL.
  const padded: RegimePoint[] = [];
  const byDate = new Map(points.map((p) => [p.date, p]));
  const today = new Date();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(
      today.getUTCFullYear(),
      today.getUTCMonth(),
      today.getUTCDate() - i,
    ));
    const iso = d.toISOString().slice(0, 10);
    padded.push(
      byDate.get(iso) ?? { date: iso, regime: "NEUTRAL" as Regime }
    );
  }

  // Build a short legend summary: how many days in each regime.
  const counts: Record<Regime, number> = {
    RISK_ON: 0,
    TRANSITION: 0,
    RISK_OFF: 0,
    NEUTRAL: 0,
  };
  for (const p of padded) counts[p.regime]++;

  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between flex-wrap gap-2">
        <span className="pepy-label">Regime timeline · 30d</span>
        <div className="flex items-center gap-2 text-[10px] font-mono">
          {(["RISK_ON", "TRANSITION", "RISK_OFF", "NEUTRAL"] as Regime[]).map((r) => (
            <span
              key={r}
              className="inline-flex items-center gap-1 text-[var(--ink-2)]"
              title={`${REGIME_LABEL_PRETTY[r]} — ${counts[r]} day${counts[r] === 1 ? "" : "s"}`}
            >
              <span
                className="inline-block w-2 h-2 rounded-sm"
                style={{ background: REGIME_COLOR[r] }}
              />
              {counts[r]}
            </span>
          ))}
        </div>
      </div>
      <div
        className="flex h-6 w-full gap-[1px] rounded-md overflow-hidden border border-[var(--rule)]"
        role="img"
        aria-label="Regime history for the last 30 days"
      >
        {padded.map((p, i) => (
          <div
            key={i}
            className="flex-1 min-w-0 transition-colors"
            style={{ background: REGIME_COLOR[p.regime], opacity: p.regime === "NEUTRAL" ? 0.35 : 0.85 }}
            title={`${p.date} · ${REGIME_LABEL_PRETTY[p.regime]}${p.regimeLabel && p.regimeLabel !== p.regime ? ` (${p.regimeLabel})` : ""}${p.vix != null ? ` · VIX ${p.vix.toFixed(1)}` : ""}${p.hyOas != null ? ` · HY OAS ${p.hyOas.toFixed(2)}%` : ""}`}
          />
        ))}
      </div>
      <div className="flex items-baseline justify-between text-[10px] text-[var(--ink-2)] font-serif italic">
        <span>{padded[0]?.date} → {padded[padded.length - 1]?.date}</span>
        <span className="opacity-70">from QuantMacro snapshot history</span>
      </div>
    </div>
  );
}

export default RegimeTimeline;
