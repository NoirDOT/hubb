"use client";

import { useEffect, useState } from "react";

/**
 * RegimeShiftsPanel — last-30-days regime transition timeline, derived
 * client-side from /api/quant-macro/historical?type=regime points
 * (consecutive regime changes). Context for journal reviews: "which
 * regime was I actually trading in when I took that?"
 */

interface RegimePoint {
  date: string;
  regime: string;
  regimeLabel: string;
  vix: number | null;
  hyOas: number | null;
}

interface Shift {
  date: string;
  from: string;
  to: string;
  vix: number | null;
}

const REGIME_CLS: Record<string, string> = {
  RISK_ON: "text-emerald-600 dark:text-emerald-400",
  RISK_OFF: "text-red-500",
  TRANSITION: "text-amber-500",
  NEUTRAL: "text-muted-foreground",
};

export function RegimeShiftsPanel() {
  const [shifts, setShifts] = useState<Shift[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/quant-macro/historical?type=regime&days=30", { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const j = (await res.json()) as { points?: RegimePoint[] };
        const points = j.points ?? [];
        const out: Shift[] = [];
        for (let i = 1; i < points.length; i++) {
          if (points[i].regime !== points[i - 1].regime) {
            out.push({
              date: points[i].date,
              from: points[i - 1].regimeLabel || points[i - 1].regime,
              to: points[i].regimeLabel || points[i].regime,
              vix: points[i].vix,
            });
          }
        }
        if (!cancelled) setShifts(out.reverse());
      } catch {
        if (!cancelled) setShifts([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (shifts === null) return null;

  return (
    <div className="border border-border p-4 mb-6">
      <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-2">
        Regime shifts — last 30 days
      </p>
      {shifts.length === 0 ? (
        <p className="text-sm text-muted-foreground">No regime changes in the last 30 days.</p>
      ) : (
        <ul className="space-y-1.5">
          {shifts.map((s, i) => (
            <li key={i} className="flex items-baseline gap-2 text-sm flex-wrap">
              <span className="font-tabular text-muted-foreground w-24 shrink-0">{s.date}</span>
              <span className={`font-semibold ${REGIME_CLS[s.from] ?? ""}`}>{s.from}</span>
              <span aria-hidden>→</span>
              <span className={`font-semibold ${REGIME_CLS[s.to] ?? ""}`}>{s.to}</span>
              {s.vix != null && <span className="text-xs text-muted-foreground font-tabular">VIX {s.vix}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
