"use client";
import { useQuery } from "@tanstack/react-query";
import { Loader2, TrendingUp, TrendingDown } from "lucide-react";
import { cn } from "@/lib/utils";

interface YieldPoint {
  maturity: string;
  yield: number | null;
  prev_yield: number | null;
  change: number | null;
}

interface YieldCurveData {
  date: string;
  curve: YieldPoint[];
  spread_2y10y: number | null;
  spread_3m10y: number | null;
  spread_2y30y: number | null;
  is_inverted: boolean;
  history: Array<{ date: string; spread_2y10y: number | null; spread_3m10y: number | null }>;
  keyMissing?: boolean;
  error?: string;
}

function SpreadCard({ label, value, inverted }: { label: string; value: number | null; inverted?: boolean }) {
  const v = value != null ? value.toFixed(2) : "—";
  const color = value == null ? "text-muted-foreground" : value < 0 ? "text-red-600 dark:text-red-400" : "text-emerald-700 dark:text-emerald-400";
  return (
    <div className="border bg-card p-4">
      <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">{label}</div>
      <div className={cn("font-tabular text-2xl font-bold", color)}>{v} pp</div>
      {inverted && value != null && value < 0 && (
        <div className="text-[10px] text-red-600 dark:text-red-400 mt-1">Inverted</div>
      )}
    </div>
  );
}

export function YieldCurvePage() {
  const { data, isLoading, error } = useQuery<YieldCurveData>({
    queryKey: ["yield-curve"],
    queryFn: async () => {
      const res = await fetch("/api/quant-macro/yield-curve");
      if (!res.ok) throw new Error("Failed to fetch yield curve");
      return res.json();
    },
    staleTime: 15 * 60 * 1000,
  });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center gap-2 py-12">
        <Loader2 size={16} className="animate-spin text-muted-foreground" />
        <span className="text-sm text-muted-foreground">Loading yield curve...</span>
      </div>
    );
  }

  if (data?.keyMissing) {
    return (
      <div className="border border-amber-500/40 bg-amber-500/5 p-4 text-center">
        <p className="text-sm text-foreground mb-2">FRED_API_KEY is not set</p>
        <p className="text-xs text-muted-foreground">
          Get a free key at fred.stlouisfed.org/docs/api/api_key.html and add it to your secrets.
        </p>
      </div>
    );
  }

  if (error || !data || data.error) {
    return (
      <div className="border border-destructive/40 bg-destructive/5 p-4 text-center">
        <p className="text-sm text-foreground mb-2">Failed to load yield curve</p>
        <p className="text-xs text-muted-foreground">{data?.error || "Unknown error"}</p>
      </div>
    );
  }

  const max = Math.max(...data.curve.map((p) => p.yield ?? 0));
  const min = Math.min(...data.curve.map((p) => p.yield ?? 0));

  return (
    <div className="p-6 max-w-5xl">
      <div className="mb-6">
        <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">Quant Macro</p>
        <h1 className="font-serif text-2xl md:text-3xl text-foreground">Yield Curve</h1>
        <p className="text-xs text-muted-foreground mt-1">US Treasury constant maturity rates · {data.date}</p>
      </div>

      {/* Spread cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-6">
        <SpreadCard label="2Y / 10Y" value={data.spread_2y10y} inverted />
        <SpreadCard label="3M / 10Y" value={data.spread_3m10y} />
        <SpreadCard label="2Y / 30Y" value={data.spread_2y30y} />
      </div>

      {data.is_inverted && (
        <div className="border border-red-500/40 bg-red-500/5 p-3 mb-6 text-sm text-red-700 dark:text-red-400">
          Yield curve inverted: 2Y yield is above 10Y. This signals recession risk.
        </div>
      )}

      {/* Curve table */}
      <div className="border bg-card overflow-hidden mb-6">
        <div className="px-4 py-3 border-b border-border">
          <h2 className="text-sm font-medium text-foreground">Curve snapshot</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground">
                <th className="text-left px-4 py-2">Maturity</th>
                <th className="text-right px-4 py-2">Yield %</th>
                <th className="text-right px-4 py-2">Prev %</th>
                <th className="text-right px-4 py-2">Change</th>
              </tr>
            </thead>
            <tbody>
              {data.curve.map((p) => (
                <tr key={p.maturity} className="border-b border-border/50">
                  <td className="px-4 py-2 font-medium text-foreground">{p.maturity}</td>
                  <td className="px-4 py-2 text-right font-tabular text-foreground">
                    {p.yield != null ? p.yield.toFixed(2) : "—"}
                  </td>
                  <td className="px-4 py-2 text-right font-tabular text-muted-foreground">
                    {p.prev_yield != null ? p.prev_yield.toFixed(2) : "—"}
                  </td>
                  <td
                    className={cn(
                      "px-4 py-2 text-right font-tabular",
                      p.change == null
                        ? "text-muted-foreground"
                        : p.change > 0
                          ? "text-emerald-700 dark:text-emerald-400"
                          : p.change < 0
                            ? "text-red-600 dark:text-red-400"
                            : "text-muted-foreground"
                    )}
                  >
                    {p.change != null ? (p.change > 0 ? "+" : "") + p.change.toFixed(2) : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Simple bar chart of the curve */}
      <div className="border bg-card p-4 mb-6">
        <h2 className="text-sm font-medium text-foreground mb-3">Curve shape</h2>
        <div className="flex items-end gap-1 h-40">
          {data.curve.map((p) => {
            const h = p.yield != null && max > min ? ((p.yield - min) / (max - min)) * 100 : 50;
            return (
              <div key={p.maturity} className="flex-1 flex flex-col items-center gap-1">
                <div
                  className="w-full bg-sky-500/70 rounded-t"
                  style={{ height: `${Math.max(h, 4)}%` }}
                />
                <span className="text-[9px] text-muted-foreground">{p.maturity}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* 90-day spread history */}
      {data.history.length > 0 && (
        <div className="border bg-card p-4">
          <h2 className="text-sm font-medium text-foreground mb-3">90-day spread history</h2>
          <div className="text-xs text-muted-foreground mb-2">
            Last {data.history.length} trading days · 2Y/10Y (blue) · 3M/10Y (amber)
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground">
                  <th className="text-left px-2 py-1">Date</th>
                  <th className="text-right px-2 py-1">2Y/10Y</th>
                  <th className="text-right px-2 py-1">3M/10Y</th>
                </tr>
              </thead>
              <tbody>
                {data.history.slice(-30).map((h) => (
                  <tr key={h.date} className="border-b border-border/50">
                    <td className="px-2 py-1 text-muted-foreground">{h.date}</td>
                    <td className={cn("px-2 py-1 text-right font-tabular", h.spread_2y10y != null && h.spread_2y10y < 0 ? "text-red-600 dark:text-red-400" : "text-foreground")}>
                      {h.spread_2y10y != null ? h.spread_2y10y.toFixed(2) : "—"}
                    </td>
                    <td className={cn("px-2 py-1 text-right font-tabular", h.spread_3m10y != null && h.spread_3m10y < 0 ? "text-red-600 dark:text-red-400" : "text-foreground")}>
                      {h.spread_3m10y != null ? h.spread_3m10y.toFixed(2) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

export default YieldCurvePage;
