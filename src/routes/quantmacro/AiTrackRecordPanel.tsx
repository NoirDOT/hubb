"use client";

// AiTrackRecordPanel — calibration for AI briefing setups: saved setup
// cards scored against real daily closes (same outcome machinery as guided
// calls) via /api/quant-macro/ai-brief/track-record. Shows whether the
// AI's stated confidence means anything yet.

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

interface TrackResponse {
  stats: { setups: number; scored: number; unscored: number; resolved: number; hitRatePct: number | null; avgR: number | null };
  byBucket: Array<{ bucket: string; setups: number; resolved: number; hitRatePct: number | null; avgR: number | null }>;
  recent: Array<{
    date: string;
    pair: string;
    direction: string;
    confidence: number | null;
    outcome: { status: string; rMultiple: number | null; daysObserved: number };
  }>;
}

export function AiTrackRecordPanel() {
  const [data, setData] = useState<TrackResponse | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/quant-macro/ai-brief/track-record", { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        if (!cancelled) setData((await res.json()) as TrackResponse);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="border border-[var(--rule)] rounded-lg p-4 bg-[var(--paper)] mb-5">
      <span className="pepy-label">AI SETUP TRACK RECORD — SCORED AGAINST REAL PRICES</span>
      {data === null && !failed && (
        <p className="text-xs text-muted-foreground mt-2 flex items-center gap-2">
          <Loader2 size={12} className="animate-spin" /> Scoring saved AI setups…
        </p>
      )}
      {failed && <p className="text-xs text-muted-foreground mt-2">Track record unavailable right now.</p>}
      {data && (
        <>
          <p className="text-xs text-muted-foreground font-serif mt-2 leading-relaxed">
            {data.stats.setups === 0
              ? "No AI setups saved yet — generate a briefing and its setup cards will be scored here over the next 5–20 days."
              : `${data.stats.scored} setup(s) with numeric levels scored (${data.stats.unscored} without entry/stop/target — not counted, never invented). ` +
                `Resolved: ${data.stats.resolved} · hit rate ${data.stats.hitRatePct != null ? `${data.stats.hitRatePct}%` : "—"} · avg ${data.stats.avgR != null ? `${data.stats.avgR > 0 ? "+" : ""}${data.stats.avgR}R` : "—"}.`}
          </p>
          {data.byBucket.some((b) => b.setups > 0) && (
            <div className="flex flex-wrap gap-x-5 gap-y-1 text-[11px] mt-2">
              {data.byBucket.map((b) => (
                <span key={b.bucket} className="text-muted-foreground">
                  {b.bucket} conf: <span className="text-foreground font-tabular">{b.setups} setups</span>
                  {b.resolved > 0 ? ` · ${b.hitRatePct}% hit · ${b.avgR != null && b.avgR > 0 ? "+" : ""}${b.avgR}R` : " · none resolved yet"}
                </span>
              ))}
            </div>
          )}
          {data.recent.length > 0 && (
            <div className="flex flex-col gap-1 mt-3">
              {data.recent.slice(0, 6).map((r, i) => (
                <div key={i} className="flex flex-wrap items-baseline gap-x-3 text-[11px] border-b border-[var(--rule)]/60 pb-1">
                  <span className="font-tabular text-muted-foreground">{r.date}</span>
                  <span className={cn("font-medium", r.direction === "Long" ? "text-emerald-700 dark:text-emerald-400" : "text-red-600 dark:text-red-400")}>
                    {r.direction} {r.pair}
                  </span>
                  <span className="text-muted-foreground">conf {r.confidence ?? "—"}</span>
                  <span className="ml-auto font-tabular text-muted-foreground">
                    {r.outcome.status}
                    {r.outcome.rMultiple != null ? ` · ${r.outcome.rMultiple > 0 ? "+" : ""}${r.outcome.rMultiple}R` : ""}
                  </span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default AiTrackRecordPanel;
