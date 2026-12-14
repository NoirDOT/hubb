"use client";

// ReleaseReactionsPanel — replay-lite: what actually happened on recent
// high-impact release days (free Yahoo daily bars, computed on the fly by
// /api/quant-macro/release-reactions). Shows forecast vs actual and the
// same-day moves in the currency proxy, DXY, gold and SPX.

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

interface ReactionRow {
  date: string;
  time: string;
  currency: string;
  event: string;
  forecast: string;
  previous: string;
  actual: string;
  surpriseDiff: number;
  surprise: string;
  reactions: Array<{ label: string; ticker: string; chgPct: number | null }>;
}

export function ReleaseReactionsPanel() {
  const [rows, setRows] = useState<ReactionRow[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/quant-macro/release-reactions", { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const d = await res.json();
        if (!cancelled) setRows(Array.isArray(d.reactions) ? d.reactions : []);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="border border-border bg-card p-4 mb-4">
      <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1">Recent release reactions — what actually happened</p>
      <p className="text-[11px] text-muted-foreground mb-3">
        Same-day close-to-close moves (free daily bars) for high-impact prints in the current snapshot. A hot print that moves yields+dollar+gold together is a repricing; a spike that fades is noise.
      </p>
      {rows === null && !failed && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 size={12} className="animate-spin" /> Loading reactions…
        </div>
      )}
      {failed && <p className="text-xs text-muted-foreground">Reactions unavailable right now (price feed may be rate-limited).</p>}
      {rows !== null && rows.length === 0 && !failed && (
        <p className="text-xs text-muted-foreground">No high-impact releases with actuals in the current snapshot window.</p>
      )}
      {rows !== null && rows.length > 0 && (
        <div className="flex flex-col gap-1.5">
          {rows.map((r, i) => (
            <div key={i} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-[11px] border-b border-border/60 pb-1.5">
              <span className="font-tabular text-muted-foreground">{r.date} {r.time}</span>
              <span className="font-medium text-foreground">{r.currency} — {r.event}</span>
              <span className="font-tabular text-muted-foreground">fc {r.forecast || "—"} → act {r.actual || "—"}</span>
              <span className={cn("uppercase tracking-wider text-[9px] px-1.5 py-0.5 border", r.surprise === "hotter" ? "border-red-500/40 text-red-600 dark:text-red-400" : r.surprise === "cooler" ? "border-emerald-500/40 text-emerald-600 dark:text-emerald-400" : "border-border text-muted-foreground")}>
                {r.surprise}
              </span>
              <span className="ml-auto font-tabular text-muted-foreground">
                {r.reactions.map((x) => `${x.label} ${x.chgPct == null ? "—" : `${x.chgPct > 0 ? "+" : ""}${x.chgPct}%`}`).join(" · ")}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default ReleaseReactionsPanel;
