"use client";
import { normalizeMacroDataSource } from "@/lib/quant-macro/data-source";

import { useCallback, useEffect, useState } from "react";
import dynamic from "next/dynamic";

const FeatureComboPage = dynamic(
  () => import("./FeatureComboPage").then((m) => m.FeatureComboPage),
  { ssr: false },
);
import { Loader2, Play, RotateCw } from "lucide-react";
import type { FeatureEdgeResults } from "@/types/quant-macro";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
} from "@/components/ui/card";
import { MacroFreshnessBadge } from "@/components/quantmacro/macro-freshness-badge";

// BATCH-QMACRO: sample-data fallback removed — page now shows an empty-state
// Card when the API returns no data instead of rendering fabricated sample data.

// ─── Number formatting helpers ─────────────────────────────────────────
function fmt(n: number | null | undefined, digits = 2): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  return n.toFixed(digits);
}

function fmtPct(n: number | null | undefined, digits = 1): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  return (n * 100).toFixed(digits) + "%";
}

function sharpeColor(s: number | null | undefined): string {
  if (s === null || s === undefined || Number.isNaN(s)) return "text-muted-foreground";
  if (s > 1) return "text-positive";
  if (s < 0) return "text-negative";
  return "text-foreground";
}

function permPColor(p: number | null | undefined): string {
  if (p === null || p === undefined || Number.isNaN(p)) return "text-muted-foreground";
  if (p < 0.05) return "text-positive";
  return "text-muted-foreground";
}

// ─── Stat card ─────────────────────────────────────────────────────────
function StatCard({
  label,
  value,
  hint,
}: {
  label: string;
  value: string | number;
  hint?: string;
}) {
  return (
    <div className="border border-border bg-card p-4">
      <p className="text-[10px] uppercase tracking-widest text-muted-foreground">{label}</p>
      <p className="font-serif text-2xl md:text-3xl text-foreground mt-1 font-tabular">{value}</p>
      {hint && <p className="text-[11px] text-muted-foreground mt-1">{hint}</p>}
    </div>
  );
}

// ─── Section header ────────────────────────────────────────────────────
function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="font-serif text-lg md:text-xl text-foreground mb-3">{children}</h2>
  );
}

// ─── Top Edge card ─────────────────────────────────────────────────────
function TopEdgeCard({
  edge,
}: {
  edge: NonNullable<FeatureEdgeResults["top_edges"]>[number];
}) {
  return (
    <div className="border border-positive/60 bg-card p-4 flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-serif text-base md:text-lg text-foreground">{edge.pair}</span>
        <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-positive/50 text-positive">
          ✓ Edge
        </span>
      </div>
      <p className="text-xs text-muted-foreground">
        {edge.feature} · hold {edge.hold_days}d
      </p>
      <div className="flex items-baseline gap-2 mt-1">
        <span className={cn("font-tabular text-2xl md:text-3xl", sharpeColor(edge.sharpe))}>
          {fmt(edge.sharpe)}
        </span>
        <span className="text-[11px] text-muted-foreground">Sharpe</span>
      </div>
      <div className="grid grid-cols-2 gap-y-1 gap-x-3 text-xs mt-1">
        <div className="flex justify-between">
          <span className="text-muted-foreground">Win Rate</span>
          <span className="font-tabular text-foreground">{fmtPct(edge.win_rate)}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">IC</span>
          <span className="font-tabular text-foreground">{fmt(edge.ic, 3)}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">Perm P</span>
          <span className={cn("font-tabular", permPColor(edge.perm_p))}>{fmt(edge.perm_p, 3)}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">CAGR</span>
          <span className="font-tabular text-foreground">{fmtPct(edge.cagr)}</span>
        </div>
        <div className="flex justify-between col-span-2">
          <span className="text-muted-foreground">Max Drawdown</span>
          <span className="font-tabular text-negative">{fmtPct(edge.max_dd)}</span>
        </div>
      </div>
    </div>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────
type Toast = { kind: "success" | "error" | "info"; message: string };

export function FeatureEdgePage() {
  const [data, setData] = useState<FeatureEdgeResults | null>(null);
  const [dataSource, setDataSource] = useState<"sample" | "snapshot" | "live">("sample");
  const [generatedAt, setGeneratedAt] = useState<string | null>(null);
  const [loadingData, setLoadingData] = useState(true);
  const [featureFilter, setFeatureFilter] = useState<string>("all");
  const [showFullSummary, setShowFullSummary] = useState(false);
  const [running, setRunning] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [tab, setTab] = useState<"edge" | "combo">("edge");

  const loadData = useCallback(async () => {
    setLoadingData(true);
    try {
      const res = await fetch("/api/quant-macro/feature-edge", { cache: "no-store" });
      if (!res.ok) throw new Error(`API ${res.status}`);
      const json = await res.json();
      setData(json as FeatureEdgeResults);
      setDataSource(normalizeMacroDataSource(json._source));
      setGeneratedAt(json._generatedAt || json.timestamp || null);
    } catch (e: unknown) {
      // BATCH-QMACRO: previously fell back to bundled sample JSON; now we set
      // data to null so the empty-state Card renders.
      console.warn("Failed to load feature edge data:", e instanceof Error ? e.message : String(e));
      setData(null);
      setDataSource("sample");
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 8000);
    return () => clearTimeout(t);
  }, [toast]);

  async function handleRunBacktest() {
    setRunning(true);
    setToast({
      kind: "info",
      message: "Running edge backtest — this may take 2–5 minutes...",
    });
    try {
      const res = await fetch("/api/quant-macro/run-edge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `Backtest failed (HTTP ${res.status})`);
      }
      await loadData();
      setToast({
        kind: "success",
        message:
          json.message ||
          `Edge backtest complete. ${json.totalTests} tests, ${json.edgeCount} edges.`,
      });
    } catch (e: unknown) {
      setToast({
        kind: "error",
        message: `Edge backtest failed: ${e instanceof Error ? e.message : "unknown error"}.`,
      });
    } finally {
      setRunning(false);
    }
  }

  // ── Loading state ───────────────────────────────────────────────────────────
  if (loadingData) {
    return (
      <div className="p-6 max-w-5xl">
        <div className="mb-6">
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">Quant Macro</p>
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">Feature Edge Backtest</h1>
        </div>
        <div className="flex flex-col items-center justify-center gap-3 border border-border bg-card py-20">
          <Loader2 size={20} className="animate-spin text-muted-foreground" aria-label="Loading" />
          <span className="text-sm text-muted-foreground">Loading feature-edge backtest…</span>
        </div>
      </div>
    );
  }

  // ── Empty state (no data yet) ──────────────────────────────────────────────
  // BATCH-QMACRO: previously fell back to bundled sample JSON; now we show an
  // empty-state Card prompting the user to run the edge backtest.
  if (data === null) {
    return (
      <div className="p-6 max-w-5xl">
        <div className="mb-6">
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">Quant Macro</p>
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">Feature Edge Backtest</h1>
        </div>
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
        <Card>
          <CardHeader>
            <CardTitle>No data yet</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground space-y-3">
            <p>
              No feature-edge backtest results are stored yet.
            </p>
            <p>
              Click below to run the edge backtest and populate this page.
              The backtest covers 352 permutations (8 features × 11 pairs × 4
              holding windows) and typically takes ~40 seconds once started.
            </p>
            <div className="pt-2">
              <Button
                type="button"
                onClick={handleRunBacktest}
                disabled={running}
                className="inline-flex items-center gap-1.5"
                aria-label="Run edge backtest"
              >
                {running ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
                {running ? "Running backtest…" : "Run Edge Backtest"}
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  // ── Render-time derived values (only computed when data is non-null) ──────
  // Distinct feature list for the filter chips
  const summaryRows = (data.summary as unknown as any[]) ?? [];
  const features = Array.from(new Set(summaryRows.map((s) => s.feature)));
  const filteredSummary =
    featureFilter === "all"
      ? summaryRows
      : summaryRows.filter((s) => s.feature === featureFilter);

  return (
    <div className="p-6 max-w-5xl">
      <div className="mb-6">
        <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">Quant Macro</p>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="font-serif text-2xl md:text-3xl text-foreground">Feature Edge Backtest</h1>
            <div className="flex items-center gap-2 mt-3">
              <MacroFreshnessBadge source={dataSource} at={generatedAt} />
              {loadingData && (
                <span className="inline-flex items-center gap-1 text-[10px] uppercase tracking-wider text-muted-foreground">
                  <Loader2 size={10} className="animate-spin" /> Loading…
                </span>
              )}
            </div>
            <p className="text-xs text-muted-foreground mt-2 max-w-xl">
              Walk-forward backtest of 8 quant signals × 11 FX pairs × 4 holding windows.
              Sharpe &gt; 0.3 with permutation p &lt; 0.05 = confirmed edge.
            </p>
          </div>
          <button
            type="button"
            onClick={handleRunBacktest}
            disabled={running}
            className="inline-flex items-center gap-1.5 text-xs border border-foreground bg-foreground text-background px-3 py-1.5 hover:bg-foreground/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            aria-label="Run edge backtest"
          >
            {running ? <Loader2 size={12} className="animate-spin" /> : <Play size={12} />}
            {running ? "Running backtest…" : "Run Edge Backtest"}
          </button>
        </div>
      </div>

      {/* Tabs: single-feature edges vs combinations (combos build on edge results) */}
      <div className="flex gap-2 mb-4">
        <button
          type="button"
          onClick={() => setTab("edge")}
          className={cn("text-xs uppercase tracking-wider px-3 py-1.5 border", tab === "edge" ? "border-foreground bg-foreground text-background" : "border-border text-muted-foreground hover:text-foreground")}
        >
          Single features
        </button>
        <button
          type="button"
          onClick={() => setTab("combo")}
          className={cn("text-xs uppercase tracking-wider px-3 py-1.5 border", tab === "combo" ? "border-foreground bg-foreground text-background" : "border-border text-muted-foreground hover:text-foreground")}
        >
          Combinations
        </button>
      </div>

      {tab === "combo" ? (
        <FeatureComboPage />
      ) : (
      <>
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

      {/* Header stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        <StatCard label="Total Tests" value={data.total_tests ?? 0} />
        <StatCard label="Pairs Tested" value={data.pairs_tested ?? 0} />
        <StatCard label="Features Tested" value={data.features_tested ?? 0} />
        <StatCard
          label="Edge Count"
          value={data.edge_count ?? 0}
          hint="perm p < 0.05 & sharpe > 0.3"
        />
      </div>
      <p className="text-[11px] text-muted-foreground -mt-4 mb-6">
        Generated at {data.generated_at}
        <button
          type="button"
          onClick={loadData}
          disabled={loadingData}
          className="ml-3 inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground underline underline-offset-2 disabled:opacity-50"
        >
          <RotateCw size={10} className={loadingData ? "animate-spin" : ""} />
          Refresh
        </button>
      </p>

      {/* Top Edges */}
      <section className="mb-8">
        <SectionTitle>Top Edges</SectionTitle>
        {(data.top_edges ?? []).length === 0 ? (
          <div className="border border-border bg-card p-6 text-sm text-muted-foreground">
            No confirmed edges (Sharpe &gt; 0.3 AND perm_p &lt; 0.05) in the current dataset.
            Run the backtest with live FRED data to populate this list.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
            {(data.top_edges ?? []).map((edge, i) => (
              <TopEdgeCard key={`${edge.pair}-${edge.feature}-${i}`} edge={edge} />
            ))}
          </div>
        )}
      </section>

      {/* Best Per Pair */}
      <section className="mb-8">
        <SectionTitle>Best Per Pair</SectionTitle>
        <div className="border border-border overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-muted/30 text-muted-foreground text-[11px] uppercase tracking-wider">
                <th className="text-left px-3 py-2 font-medium">Pair</th>
                <th className="text-left px-3 py-2 font-medium">Feature</th>
                <th className="text-right px-3 py-2 font-medium">Sharpe</th>
                <th className="text-right px-3 py-2 font-medium">Win Rate</th>
                <th className="text-right px-3 py-2 font-medium">IC</th>
                <th className="text-right px-3 py-2 font-medium">Perm P</th>
                <th className="text-right px-3 py-2 font-medium">CAGR</th>
                <th className="text-right px-3 py-2 font-medium">Max Drawdown</th>
                <th className="text-center px-3 py-2 font-medium">Edge</th>
              </tr>
            </thead>
            <tbody>
              {(data.best_per_pair as unknown as any[] ?? []).map((row, i) => (
                <tr
                  key={`${row.pair}-${i}`}
                  className="border-t border-border hover:bg-muted/20"
                >
                  <td className="px-3 py-2 font-serif text-foreground">{row.pair}</td>
                  <td className="px-3 py-2 text-muted-foreground text-xs">{row.feature}</td>
                  <td className={cn("px-3 py-2 text-right font-tabular", sharpeColor(row.sharpe))}>
                    {fmt(row.sharpe)}
                  </td>
                  <td className="px-3 py-2 text-right font-tabular text-foreground">
                    {fmtPct(row.win_rate)}
                  </td>
                  <td className="px-3 py-2 text-right font-tabular text-foreground">
                    {fmt(row.ic, 3)}
                  </td>
                  <td className={cn("px-3 py-2 text-right font-tabular", permPColor(row.perm_p))}>
                    {fmt(row.perm_p, 3)}
                  </td>
                  <td className="px-3 py-2 text-right font-tabular text-foreground">
                    {fmtPct(row.cagr)}
                  </td>
                  <td className="px-3 py-2 text-right font-tabular text-negative">
                    {fmtPct(row.max_dd)}
                  </td>
                  <td className="px-3 py-2 text-center">
                    {row.edge ? (
                      <span className="inline-block text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-positive/50 text-positive">
                        ✓ Edge
                      </span>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Full Summary */}
      <section className="mb-8">
        <div className="flex items-baseline justify-between flex-wrap gap-2 mb-3">
          <SectionTitle>Full Summary</SectionTitle>
          <button
            onClick={() => setShowFullSummary((v) => !v)}
            className="text-xs text-muted-foreground hover:text-foreground underline underline-offset-2"
          >
            {showFullSummary ? "Collapse" : "Expand"} ({summaryRows.length} rows)
          </button>
        </div>

        {/* Feature filter chips */}
        <div className="flex flex-wrap gap-1.5 mb-3">
          <button
            onClick={() => setFeatureFilter("all")}
            className={cn(
              "text-[11px] uppercase tracking-wider px-2 py-1 border",
              featureFilter === "all"
                ? "border-foreground bg-foreground text-background"
                : "border-border text-muted-foreground hover:text-foreground"
            )}
          >
            All
          </button>
          {features.map((f) => (
            <button
              key={f}
              onClick={() => setFeatureFilter(f)}
              className={cn(
                "text-[11px] uppercase tracking-wider px-2 py-1 border",
                featureFilter === f
                  ? "border-foreground bg-foreground text-background"
                  : "border-border text-muted-foreground hover:text-foreground"
              )}
            >
              {f}
            </button>
          ))}
        </div>

        <div
          className={cn(
            "border border-border overflow-x-auto",
            showFullSummary ? "max-h-96 overflow-y-auto" : "max-h-64 overflow-y-auto"
          )}
        >
          <table className="w-full text-sm">
            <thead className="sticky top-0">
              <tr className="bg-muted/30 text-muted-foreground text-[11px] uppercase tracking-wider">
                <th className="text-left px-3 py-2 font-medium">Feature</th>
                <th className="text-right px-3 py-2 font-medium">Hold</th>
                <th className="text-right px-3 py-2 font-medium">Pairs w/ Edge</th>
                <th className="text-right px-3 py-2 font-medium">Mean Sharpe</th>
                <th className="text-right px-3 py-2 font-medium">Mean Win</th>
                <th className="text-right px-3 py-2 font-medium">Mean IC</th>
                <th className="text-right px-3 py-2 font-medium">Mean Perm P</th>
                <th className="text-right px-3 py-2 font-medium">Mean CAGR</th>
                <th className="text-right px-3 py-2 font-medium">% Sig</th>
                <th className="text-right px-3 py-2 font-medium">Edge Rate</th>
              </tr>
            </thead>
            <tbody>
              {filteredSummary.map((row, i) => (
                <tr
                  key={`${row.feature}-${row.hold_days}-${i}`}
                  className="border-t border-border hover:bg-muted/20"
                >
                  <td className="px-3 py-2 text-foreground text-xs">{row.feature}</td>
                  <td className="px-3 py-2 text-right font-tabular text-muted-foreground">
                    {row.hold_days}d
                  </td>
                  <td className="px-3 py-2 text-right font-tabular text-foreground">
                    {row.pairs_with_edge}/{row.pairs_tested}
                  </td>
                  <td className={cn("px-3 py-2 text-right font-tabular", sharpeColor(row.mean_sharpe))}>
                    {fmt(row.mean_sharpe)}
                  </td>
                  <td className="px-3 py-2 text-right font-tabular text-foreground">
                    {fmtPct(row.mean_win_rate)}
                  </td>
                  <td className="px-3 py-2 text-right font-tabular text-foreground">
                    {fmt(row.mean_ic, 3)}
                  </td>
                  <td className={cn("px-3 py-2 text-right font-tabular", permPColor(row.mean_perm_p))}>
                    {fmt(row.mean_perm_p, 3)}
                  </td>
                  <td className="px-3 py-2 text-right font-tabular text-foreground">
                    {fmtPct(row.mean_cagr)}
                  </td>
                  <td className="px-3 py-2 text-right font-tabular text-muted-foreground">
                    {fmtPct(row.pct_significant, 0)}
                  </td>
                  <td className="px-3 py-2 text-right font-tabular text-muted-foreground">
                    {fmtPct(row.edge_rate, 0)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <p className="text-[11px] text-muted-foreground border-t border-border pt-3">
        Generated at {data.generated_at} · Walk-forward backtest (signal lagged 1d, no lookahead)
      </p>
      </>
      )}
    </div>
  );
}

export default FeatureEdgePage;
