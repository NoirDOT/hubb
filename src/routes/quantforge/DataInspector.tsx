"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Database, AlertTriangle, CheckCircle, Loader2, Eye } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/lib/store";

// ════════════════════════════════════════════════════════════════════════
// DataInspector — pre-backtest data quality panel.
//
// Based on the handbook's "Data: the part nobody warns you about" chapter.
// Shows bar count, date range, gaps, outliers, + a preview of the first/last
// 20 bars BEFORE the user commits to a backtest. Makes the data pipeline
// transparent instead of a black box.
// ════════════════════════════════════════════════════════════════════════

interface DataInspectResult {
  symbol: string;
  timeframe: string;
  source: string;
  barCount: number;
  firstBar: string | null;
  lastBar: string | null;
  gaps: Array<{ expectedAt: string; reason: string }>;
  outliers: Array<{ barIndex: number; date: string; range: number; stddev: number }>;
  splitAdjusted: boolean | null;
  survivorshipBias: string | null;
  previewFirst: Array<{ date: string; open: number; high: number; low: number; close: number; volume: number }>;
  previewLast: Array<{ date: string; open: number; high: number; low: number; close: number; volume: number }>;
}

export function DataInspector() {
  const {
    selectedSymbol,
    selectedTimeframe,
    startDate,
    endDate,
    dataSourceMode,
  } = useAppStore();

  const [showPreview, setShowPreview] = useState<"first" | "last" | null>(null);

  const inspectQ = useQuery<DataInspectResult>({
    queryKey: ["quantforge", "data-inspect", selectedSymbol, selectedTimeframe, startDate, endDate, dataSourceMode],
    queryFn: async () => {
      const res = await fetch("/api/backtest/data-inspect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol: selectedSymbol,
          timeframe: selectedTimeframe,
          startDate,
          endDate,
          dataSource: dataSourceMode,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        throw new Error(err.error || `HTTP ${res.status}`);
      }
      return res.json();
    },
    enabled: false, // only fetch on explicit button click
    staleTime: 60_000,
  });

  const handleInspect = () => {
    inspectQ.refetch();
  };

  const data = inspectQ.data;
  const isLoading = inspectQ.isLoading || inspectQ.isFetching;
  const error = inspectQ.error;

  return (
    <div className="rounded-lg border border-[var(--rule)] bg-[var(--paper)] p-4 space-y-3">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Database size={16} className="text-[var(--stem)]" />
          <span className="pepy-label">Data Inspector</span>
        </div>
        <button
          onClick={handleInspect}
          disabled={isLoading}
          className={cn("pepy-btn-outline", isLoading && "opacity-60 cursor-not-allowed")}
          style={{ height: "1.75rem", fontSize: 11 }}
        >
          {isLoading ? <Loader2 size={11} className="animate-spin" /> : <Eye size={11} />}
          {isLoading ? "Inspecting..." : "Inspect Data"}
        </button>
      </div>

      {/* Config summary */}
      <div className="text-[10px] font-mono text-muted-foreground">
        {selectedSymbol} · {selectedTimeframe} · {dataSourceMode} · {startDate} → {endDate}
      </div>

      {/* Error */}
      {error && (
        <div className="rounded-md border border-[var(--loss)]/40 bg-[var(--red-soft)]/20 p-3 text-xs text-[var(--loss)]">
          <AlertTriangle size={12} className="inline mr-1" />
          {error instanceof Error ? error.message : "Failed to inspect data"}
        </div>
      )}

      {/* Results */}
      {data && (
        <div className="space-y-3">
          {/* Summary stats */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <StatCard label="Bars" value={data.barCount.toLocaleString()} tone={data.barCount > 200 ? "good" : "warn"} />
            <StatCard label="Source" value={data.source} tone="neutral" />
            <StatCard label="Gaps" value={String(data.gaps.length)} tone={data.gaps.length === 0 ? "good" : "warn"} />
            <StatCard label="Outliers" value={String(data.outliers.length)} tone={data.outliers.length === 0 ? "good" : "warn"} />
          </div>

          {/* Date range */}
          <div className="text-[11px] font-mono text-muted-foreground">
            {data.firstBar ? `First: ${data.firstBar}` : "First: —"} {" · "}
            {data.lastBar ? `Last: ${data.lastBar}` : "Last: —"}
            {data.splitAdjusted !== null && (
              <>
                {" · "}
                Split-adjusted: {data.splitAdjusted ? "Yes" : "No"}
              </>
            )}
            {data.survivorshipBias && (
              <>
                {" · "}
                {data.survivorshipBias}
              </>
            )}
          </div>

          {/* Gaps detail */}
          {data.gaps.length > 0 && (
            <div className="rounded-md border border-[var(--copper)]/30 bg-[var(--paper-2)]/40 p-3 space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--copper)]">
                <AlertTriangle size={12} />
                {data.gaps.length} gap(s) detected
              </div>
              <div className="max-h-32 overflow-y-auto space-y-0.5">
                {data.gaps.slice(0, 20).map((g, i) => (
                  <div key={i} className="text-[10px] font-mono text-muted-foreground">
                    {g.expectedAt} — {g.reason}
                  </div>
                ))}
                {data.gaps.length > 20 && (
                  <div className="text-[10px] text-muted-foreground/60">...and {data.gaps.length - 20} more</div>
                )}
              </div>
            </div>
          )}

          {/* Outliers detail */}
          {data.outliers.length > 0 && (
            <div className="rounded-md border border-[var(--loss)]/30 bg-[var(--red-soft)]/10 p-3 space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--loss)]">
                <AlertTriangle size={12} />
                {data.outliers.length} outlier(s) ({">"}5σ range)
              </div>
              <div className="max-h-32 overflow-y-auto space-y-0.5">
                {data.outliers.slice(0, 10).map((o, i) => (
                  <div key={i} className="text-[10px] font-mono text-muted-foreground">
                    Bar #{o.barIndex} ({o.date}) — range: {o.range.toFixed(4)} ({o.stddev.toFixed(1)}σ)
                  </div>
                ))}
                {data.outliers.length > 10 && (
                  <div className="text-[10px] text-muted-foreground/60">...and {data.outliers.length - 10} more</div>
                )}
              </div>
            </div>
          )}

          {/* No issues badge */}
          {data.gaps.length === 0 && data.outliers.length === 0 && (
            <div className="flex items-center gap-1.5 text-xs text-[var(--stem)]">
              <CheckCircle size={12} />
              No data quality issues detected. Data looks clean.
            </div>
          )}

          {/* Preview toggles */}
          <div className="flex items-center gap-2 pt-1">
            <button
              onClick={() => setShowPreview(showPreview === "first" ? null : "first")}
              className={cn("pepy-tag-blue", showPreview === "first" && "opacity-100")}
              style={{ fontSize: 10, cursor: "pointer" }}
            >
              {showPreview === "first" ? "Hide" : "Preview"} first 20 bars
            </button>
            <button
              onClick={() => setShowPreview(showPreview === "last" ? null : "last")}
              className={cn("pepy-tag-blue", showPreview === "last" && "opacity-100")}
              style={{ fontSize: 10, cursor: "pointer" }}
            >
              {showPreview === "last" ? "Hide" : "Preview"} last 20 bars
            </button>
          </div>

          {/* Preview table */}
          {showPreview && data && (
            <div className="rounded-md border border-[var(--rule)]/40 overflow-hidden">
              <table className="w-full text-[10px] font-mono">
                <thead className="bg-[var(--paper-2)]">
                  <tr className="text-left text-muted-foreground">
                    <th className="px-2 py-1">Date</th>
                    <th className="px-2 py-1 text-right">Open</th>
                    <th className="px-2 py-1 text-right">High</th>
                    <th className="px-2 py-1 text-right">Low</th>
                    <th className="px-2 py-1 text-right">Close</th>
                    <th className="px-2 py-1 text-right">Volume</th>
                  </tr>
                </thead>
                <tbody>
                  {(showPreview === "first" ? data.previewFirst : data.previewLast).map((bar, i) => (
                    <tr key={i} className="border-t border-[var(--rule)]/20">
                      <td className="px-2 py-1 text-muted-foreground">{bar.date}</td>
                      <td className="px-2 py-1 text-right">{bar.open.toFixed(4)}</td>
                      <td className="px-2 py-1 text-right">{bar.high.toFixed(4)}</td>
                      <td className="px-2 py-1 text-right">{bar.low.toFixed(4)}</td>
                      <td className="px-2 py-1 text-right font-semibold">{bar.close.toFixed(4)}</td>
                      <td className="px-2 py-1 text-right text-muted-foreground">{bar.volume.toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Not yet inspected */}
      {!data && !error && !isLoading && (
        <div className="text-center py-4 text-xs text-muted-foreground font-serif">
          Click "Inspect Data" to check quality before backtesting.
        </div>
      )}
    </div>
  );
}

function StatCard({ label, value, tone }: { label: string; value: string; tone: "good" | "warn" | "neutral" }) {
  const colors = {
    good: "text-[var(--stem)]",
    warn: "text-[var(--copper)]",
    neutral: "text-foreground",
  };
  return (
    <div className="rounded-md border border-[var(--rule)]/40 bg-[var(--paper-2)]/30 p-2 text-center">
      <div className="pepy-label" style={{ fontSize: 9 }}>{label}</div>
      <div className={cn("font-mono font-bold", colors[tone])} style={{ fontSize: 14 }}>{value}</div>
    </div>
  );
}

export default DataInspector;
