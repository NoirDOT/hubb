"use client";

import { useEffect, useState } from "react";
import { Loader2, RefreshCw, ChevronDown, ChevronRight, Play } from "lucide-react";
import { cn } from "@/lib/utils";
import type { QmReport, IdeaType } from "@/types/quant-mind";

// ─── Color map (must match IdeasPage) ───────────────────────────────────────
const IDEA_TYPE_COLOR: Record<string, string> = {
  strategy_hypothesis: "border-emerald-500/40 text-emerald-600 dark:text-emerald-400",
  market_anomaly: "border-amber-500/40 text-amber-600 dark:text-amber-400",
  factor_signal: "border-violet-500/40 text-violet-600 dark:text-violet-400",
  risk_model: "border-rose-500/40 text-rose-600 dark:text-rose-400",
  execution_algo: "border-sky-500/40 text-sky-600 dark:text-sky-400",
  market_structure: "border-foreground/40 text-foreground",
  general_insight: "border-border text-muted-foreground",
};

const IDEA_TYPE_LABEL: Record<string, string> = {
  strategy_hypothesis: "Strategy Hypothesis",
  market_anomaly: "Market Anomaly",
  factor_signal: "Factor Signal",
  risk_model: "Risk Model",
  execution_algo: "Execution Algo",
  market_structure: "Market Structure",
  general_insight: "General Insight",
};

function fmtDate(iso: string): string {
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    return d.toISOString().slice(0, 19).replace("T", " ");
  } catch {
    return iso;
  }
}

// ─── Report card ────────────────────────────────────────────────────────────
function ReportCard({ report }: { report: QmReport }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="border border-border bg-card">
      {/* Header row */}
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full px-4 py-3 flex items-center justify-between gap-3 hover:bg-muted/20 transition-colors text-left"
      >
        <div className="flex items-center gap-3 min-w-0">
          {expanded ? (
            <ChevronDown size={14} className="text-muted-foreground shrink-0" />
          ) : (
            <ChevronRight size={14} className="text-muted-foreground shrink-0" />
          )}
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground font-serif truncate">
              {report.report_id}
            </p>
            <p className="text-[11px] text-muted-foreground">
              Period: <span className="font-tabular">{report.period_covered}</span>
            </p>
          </div>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-[11px] text-muted-foreground font-tabular">
            {fmtDate(report.generated_at ?? "")}
          </p>
        </div>
      </button>

      {/* Always-visible stat row */}
      <div className="px-4 pb-3 grid grid-cols-3 gap-2">
        <StatBox label="Sources" value={report.total_sources ?? 0} />
        <StatBox label="Articles" value={report.total_articles ?? 0} />
        <StatBox label="Ideas" value={report.total_ideas ?? 0} />
      </div>

      {/* Expanded body */}
      {expanded && (
        <div className="border-t border-border px-4 py-4 space-y-4">
          {/* Summary */}
          <div>
            <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1.5">
              Summary
            </p>
            <p className="text-xs text-muted-foreground leading-relaxed whitespace-pre-line">
              {report.summary}
            </p>
          </div>

          {/* Top ideas */}
          {(report.top_ideas ?? []).length > 0 && (
            <div>
              <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-2">
                Top Ideas
              </p>
              <ol className="space-y-2">
                {(report.top_ideas ?? []).map((idea, i) => {
                  const it = idea as { title?: string; idea_type?: string; source_title?: string; confidence?: number };
                  return (
                  <li
                    key={i}
                    className="flex items-start gap-3 border border-border bg-background px-3 py-2"
                  >
                    <span className="text-xs font-tabular text-muted-foreground mt-0.5 shrink-0">
                      {(i + 1).toString().padStart(2, "0")}
                    </span>
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-medium text-foreground leading-snug">
                        {it.title}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                        <span
                          className={cn(
                            "text-[10px] uppercase tracking-wider px-1.5 py-0.5 border",
                            IDEA_TYPE_COLOR[it.idea_type ?? ""]
                          )}
                        >
                          {IDEA_TYPE_LABEL[it.idea_type ?? ""]}
                        </span>
                        <span className="text-[10px] text-muted-foreground">
                          From:{" "}
                          <span className="text-foreground">{it.source_title}</span>
                        </span>
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <span className="font-serif text-sm font-tabular text-foreground">
                        {Math.round((it.confidence ?? 0) * 100)}%
                      </span>
                    </div>
                  </li>
                  );
                })}
              </ol>
            </div>
          )}

          {/* Recommendations */}
          {(report.recommendations ?? []).length > 0 && (
            <div>
              <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-2">
                Recommendations
              </p>
              <ul className="space-y-1.5">
                {(report.recommendations ?? []).map((rec, i) => (
                  <li
                    key={i}
                    className="text-xs text-foreground leading-relaxed flex gap-2"
                  >
                    <span className="text-muted-foreground mt-0.5">·</span>
                    <span>{rec}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function StatBox({ label, value }: { label: string; value: number }) {
  return (
    <div className="border border-border bg-background px-3 py-2">
      <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-0.5">
        {label}
      </p>
      <p className="font-serif text-lg font-tabular text-foreground">
        {value.toLocaleString()}
      </p>
    </div>
  );
}

// ─── Page ───────────────────────────────────────────────────────────────────
interface ReportsResponse {
  reports: QmReport[];
  total: number;
  _source: "sample" | "live";
}

export function ReportsPage() {
  const [reports, setReports] = useState<QmReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dataSource, setDataSource] = useState<"sample" | "live" | null>(null);
  const [generating, setGenerating] = useState(false);
  const [toast, setToast] = useState<{
    kind: "success" | "error" | "info";
    message: string;
  } | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/quant-mind/reports");
      if (!res.ok) throw new Error(`API ${res.status}`);
      const data: ReportsResponse = await res.json();
      setReports(data.reports || []);
      setDataSource(data._source || "sample");
    } catch (e: unknown) {
      setError((e instanceof Error ? e.message : String(e)) || "Failed to load reports");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  // Auto-dismiss toast after 8s
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 8000);
    return () => clearTimeout(t);
  }, [toast]);

  async function handleGenerate() {
    setGenerating(true);
    setToast({
      kind: "info",
      message: "Running pipeline — this may take up to 2 minutes...",
    });
    try {
      const res = await fetch("/api/quant-mind/run-pipeline", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `Pipeline failed (HTTP ${res.status})`);
      }
      // Refresh reports list to reflect the new report
      await load();
      setToast({
        kind: "success",
        message:
          data.message ||
          `Pipeline complete. Report ${data.reportId ?? ""} generated.`,
      });
    } catch (e: unknown) {
      setToast({
        kind: "error",
        message: `Pipeline failed: ${(e instanceof Error ? e.message : String(e)) || "unknown error"}.`,
      });
    } finally {
      setGenerating(false);
    }
  }

  return (
    <div className="p-6 max-w-4xl">
      {/* Header */}
      <div className="mb-6">
        <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
          Quant Mind
        </p>
        <h1 className="font-serif text-display-md text-foreground">Research Reports</h1>
        <p className="text-muted-foreground text-sm mt-1">
          Aggregated briefs from crawler runs with top ideas and recommendations
        </p>
      </div>

      {/* Toast */}
      {toast && (
        <div
          role="status"
          className={cn(
            "mb-4 px-4 py-3 border text-sm flex items-start gap-2",
            toast.kind === "success" &&
              "border-emerald-500/40 bg-emerald-500/5 text-emerald-700 dark:text-emerald-300",
            toast.kind === "error" &&
              "border-rose-500/40 bg-rose-500/5 text-rose-700 dark:text-rose-300",
            toast.kind === "info" &&
              "border-amber-500/40 bg-amber-500/5 text-amber-700 dark:text-amber-300"
          )}
        >
          <span className="flex-1">{toast.message}</span>
          <button
            type="button"
            aria-label="Dismiss"
            onClick={() => setToast(null)}
            className="text-xs uppercase tracking-wider hover:opacity-70"
          >
            ✕
          </button>
        </div>
      )}

      {/* Controls */}
      <div className="flex items-center justify-between mb-4">
        <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
          Reports · <span className="font-tabular">{reports.length}</span>
        </p>
        <div className="flex items-center gap-2">
          {dataSource === "sample" && (
            <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-amber-500/40 text-amber-600 dark:text-amber-400">
              Sample data
            </span>
          )}
          {dataSource === "live" && (
            <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-emerald-500/40 text-emerald-600 dark:text-emerald-400">
              Live data
            </span>
          )}
          <button
            onClick={handleGenerate}
            disabled={generating}
            className="inline-flex items-center gap-1.5 text-xs border border-foreground bg-foreground text-background px-3 py-1.5 hover:bg-foreground/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Play size={12} className={cn(generating ? "animate-spin" : "")} />
            {generating ? "Generating..." : "Generate Report"}
          </button>
        </div>
      </div>

      {/* Loading */}
      {loading && (
        <div className="flex items-center justify-center gap-2 border border-border bg-card py-12">
          <Loader2 size={16} className="animate-spin text-muted-foreground" />
          <span className="text-sm text-muted-foreground">Loading...</span>
        </div>
      )}

      {/* Error */}
      {error && !loading && (
        <div className="border border-destructive/40 bg-destructive/5 p-4 text-center">
          <p className="text-sm text-foreground mb-2">
            Failed to load data — try refreshing
          </p>
          <button
            onClick={load}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-foreground text-foreground text-xs hover:bg-foreground hover:text-background transition-colors"
          >
            <RefreshCw size={12} />
            Retry
          </button>
        </div>
      )}

      {/* List */}
      {!loading && !error && (
        <div className="space-y-3">
          {reports.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center border border-border bg-card py-10">
              No reports available.
            </p>
          ) : (
            reports.map((r) => <ReportCard key={r.report_id} report={r} />)
          )}
        </div>
      )}
    </div>
  );
}

export default ReportsPage;
