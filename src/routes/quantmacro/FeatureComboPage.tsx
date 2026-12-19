"use client";
import { normalizeMacroDataSource } from "@/lib/quant-macro/data-source";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Play, RotateCw } from "lucide-react";
import type { FeatureComboResults } from "@/types/quant-macro";
import { cn } from "@/lib/utils";
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
} from "@/components/ui/card";
import { MacroFreshnessBadge } from "@/components/quantmacro/macro-freshness-badge";
import { Button } from "@/components/ui/button";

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

function fmtSigned(n: number | null | undefined, digits = 2): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  const sign = n > 0 ? "+" : "";
  return sign + n.toFixed(digits);
}

function sharpeColor(s: number | null | undefined): string {
  if (s === null || s === undefined || Number.isNaN(s)) return "text-muted-foreground";
  if (s > 1) return "text-positive";
  if (s < 0) return "text-negative";
  return "text-foreground";
}

function liftColor(l: number | null | undefined): string {
  if (l === null || l === undefined || Number.isNaN(l)) return "text-muted-foreground";
  if (l > 0) return "text-positive";
  if (l < 0) return "text-negative";
  return "text-foreground";
}

// Normalize features field: top_combos uses string[] (post-persist), best_per_pair uses string[]
function featureList(f: string | string[] | undefined): string[] {
  if (!f) return [];
  if (Array.isArray(f)) return f;
  return f.split("|").map((s) => s.trim()).filter(Boolean);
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

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h2 className="font-serif text-lg md:text-xl text-foreground mb-3">{children}</h2>;
}

function FeatureTag({ name }: { name: string }) {
  const short = name
    .replace("YieldSpread_Z", "YieldSprd")
    .replace("PPP_Valuation", "PPP")
    .replace("CurveSlope_Z", "CurveSlope")
    .replace("RealRate_Z", "RealRate")
    .replace("CarryRaw", "Carry")
    .replace("COT_Percentile", "COT%ile")
    .replace("Momentum_20_60", "Mom20/60")
    .replace("Seasonality", "Season");
  return (
    <span className="inline-block text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-border text-muted-foreground">
      {short}
    </span>
  );
}

// ─── Top Combo card ───────────────────────────────────────────────────
function TopComboCard({
  combo,
}: {
  combo: NonNullable<FeatureComboResults["top_combos"]>[number];
}) {
  return (
    <div
      className={cn(
        "border bg-card p-4 flex flex-col gap-2",
        combo.edge ? "border-positive/60" : "border-border"
      )}
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-serif text-base md:text-lg text-foreground">{combo.pair}</span>
        {!!combo.edge && (
          <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-positive/50 text-positive">
            ✓ Edge
          </span>
        )}
      </div>
      <p className="text-xs text-muted-foreground font-serif">{combo.combo_name}</p>
      <div className="flex flex-wrap gap-1">
        {featureList(combo.features).map((f) => (
          <FeatureTag key={f} name={f} />
        ))}
      </div>
      <p className="text-[11px] text-muted-foreground">
        {combo.method} · hold {combo.hold_days}d
      </p>
      <div className="flex items-baseline gap-2 mt-1">
        <span className={cn("font-tabular text-2xl md:text-3xl", sharpeColor(combo.sharpe))}>
          {fmt(combo.sharpe)}
        </span>
        <span className="text-[11px] text-muted-foreground">Sharpe</span>
      </div>
      <div className="flex items-baseline justify-between text-xs">
        <span className="text-muted-foreground">vs best single</span>
        <span className="font-tabular text-muted-foreground">{fmt(combo.best_single_sharpe)}</span>
      </div>
      <div className="flex items-baseline justify-between text-xs">
        <span className="text-muted-foreground">Lift</span>
        <span className={cn("font-tabular", liftColor((combo.sharpe ?? 0) - (combo.best_single_sharpe ?? 0)))}>
          {fmtSigned((combo.sharpe ?? 0) - (combo.best_single_sharpe ?? 0))}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-y-1 gap-x-3 text-xs mt-1 pt-2 border-t border-border">
        <div className="flex justify-between">
          <span className="text-muted-foreground">IC</span>
          <span className="font-tabular text-foreground">{fmt(combo.ic, 3)}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">Perm P</span>
          <span className="font-tabular text-muted-foreground">{fmt(combo.perm_p, 3)}</span>
        </div>
      </div>
    </div>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────
type Toast = { kind: "success" | "error" | "info"; message: string };

export function FeatureComboPage() {
  const [data, setData] = useState<FeatureComboResults | null>(null);
  const [dataSource, setDataSource] = useState<"sample" | "snapshot" | "live">("sample");
  const [generatedAt, setGeneratedAt] = useState<string | null>(null);
  const [loadingData, setLoadingData] = useState(true);
  const [showAllCombos, setShowAllCombos] = useState(false);
  const [running, setRunning] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);

  const loadData = useCallback(async () => {
    setLoadingData(true);
    try {
      const res = await fetch("/api/quant-macro/feature-combo", { cache: "no-store" });
      if (!res.ok) throw new Error(`API ${res.status}`);
      const json = await res.json();
      setData(json as FeatureComboResults);
      setDataSource(normalizeMacroDataSource(json._source));
      setGeneratedAt(json._generatedAt || json.timestamp || null);
    } catch (e: unknown) {
      // BATCH-QMACRO: previously fell back to bundled sample JSON; now we set
      // data to null so the empty-state Card renders.
      console.warn("Failed to load feature combo data:", e instanceof Error ? e.message : String(e));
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
      message: "Running combo backtest — this may take 1–3 minutes (requires edge backtest to have run first)...",
    });
    try {
      const res = await fetch("/api/quant-macro/run-combo", {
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
          `Combo backtest complete. ${json.totalCombos} combos, ${json.confirmedEdges} edges, ${((json.improvementRate || 0) * 100).toFixed(1)}% improvement rate.`,
      });
    } catch (e: unknown) {
      setToast({
        kind: "error",
        message: `Combo backtest failed: ${e instanceof Error ? e.message : "unknown error"}.`,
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
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">Feature Combination Backtest</h1>
        </div>
        <div className="flex flex-col items-center justify-center gap-3 border border-border bg-card py-20">
          <Loader2 size={20} className="animate-spin text-muted-foreground" aria-label="Loading" />
          <span className="text-sm text-muted-foreground">Loading feature-combo backtest…</span>
        </div>
      </div>
    );
  }

  // ── Empty state (no data yet) ──────────────────────────────────────────────
  // BATCH-QMACRO: previously fell back to bundled sample JSON; now we show an
  // empty-state Card prompting the user to run the combo backtest.
  if (data === null) {
    return (
      <div className="p-6 max-w-5xl">
        <div className="mb-6">
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">Quant Macro</p>
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">Feature Combination Backtest</h1>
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
              No feature-combo backtest results are stored yet.
              Run the combo backtest to populate this page (it requires the
              edge backtest to have run first).
            </p>
            <div className="pt-2">
              <Button
                type="button"
                onClick={handleRunBacktest}
                disabled={running}
                className="inline-flex items-center gap-1.5"
                aria-label="Run combo backtest"
              >
                {running ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
                {running ? "Running backtest…" : "Run Combo Backtest"}
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  // ── Render-time derived values (only computed when data is non-null) ──────
  const visibleCombos = showAllCombos
    ? (data.top_combos ?? [])
    : (data.top_combos ?? []).slice(0, 8);

  return (
    <div className="p-6 max-w-5xl">
      <div className="mb-6">
        <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">Quant Macro</p>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="font-serif text-2xl md:text-3xl text-foreground">Feature Combination Backtest</h1>
            <div className="flex items-center gap-2 mt-3">
              <MacroFreshnessBadge source={dataSource} at={generatedAt} />
              {loadingData && (
                <span className="inline-flex items-center gap-1 text-[10px] uppercase tracking-wider text-muted-foreground">
                  <Loader2 size={10} className="animate-spin" /> Loading…
                </span>
              )}
            </div>
            <p className="text-xs text-muted-foreground mt-2 max-w-xl">
              Walk-forward composite signal backtest. ~1032 feature combinations × regime-conditional
              (RISK_ON vs RISK_OFF) Sharpe. Lift vs best single feature.
            </p>
            <p className="text-[11px] text-muted-foreground mt-1 italic">
              Note: combo backtest requires the edge backtest to have run first (to determine the
              best single-feature Sharpe baseline per pair × hold period).
            </p>
          </div>
          <button
            type="button"
            onClick={handleRunBacktest}
            disabled={running}
            className="inline-flex items-center gap-1.5 text-xs border border-foreground bg-foreground text-background px-3 py-1.5 hover:bg-foreground/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            aria-label="Run combo backtest"
          >
            {running ? <Loader2 size={12} className="animate-spin" /> : <Play size={12} />}
            {running ? "Running backtest…" : "Run Combo Backtest"}
          </button>
        </div>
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

      {/* Header stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        <StatCard label="Total Combos" value={(data.total_combos_tested ?? 0).toLocaleString()} />
        <StatCard label="Beating Single" value={data.combos_beating_single ?? 0} />
        <StatCard label="Confirmed Edges" value={(data.confirmed_edges ?? []).length} />
        <StatCard
          label="Improvement Rate"
          value={fmtPct(data.improvement_rate, 0)}
          hint="share beating best single"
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

      {/* Best Per Pair */}
      <section className="mb-8">
        <SectionTitle>Best Per Pair</SectionTitle>
        <div className="border border-border overflow-x-auto">
          <table className="w-full text-sm whitespace-nowrap">
            <thead>
              <tr className="bg-muted/30 text-muted-foreground text-[11px] uppercase tracking-wider">
                <th className="text-left px-3 py-2 font-medium">Pair</th>
                <th className="text-left px-3 py-2 font-medium">Best Combo</th>
                <th className="text-left px-3 py-2 font-medium">Features</th>
                <th className="text-left px-3 py-2 font-medium">Method</th>
                <th className="text-right px-3 py-2 font-medium">Hold</th>
                <th className="text-right px-3 py-2 font-medium">Sharpe</th>
                <th className="text-right px-3 py-2 font-medium">Best Single</th>
                <th className="text-right px-3 py-2 font-medium">Lift</th>
                <th className="text-right px-3 py-2 font-medium">IC</th>
                <th className="text-right px-3 py-2 font-medium">Perm P</th>
                <th className="text-right px-3 py-2 font-medium">Risk-On</th>
                <th className="text-right px-3 py-2 font-medium">Risk-Off</th>
                <th className="text-center px-3 py-2 font-medium">Edge</th>
              </tr>
            </thead>
            <tbody>
              {(data.best_per_pair as unknown as any[] ?? []).map((row, i) => (
                <tr key={`${row.pair}-${i}`} className="border-t border-border hover:bg-muted/20">
                  <td className="px-3 py-2 font-serif text-foreground">{row.pair}</td>
                  <td className="px-3 py-2 text-muted-foreground text-xs font-serif">
                    {row.best_combo}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap gap-1 max-w-[200px]">
                      {featureList(row.features).map((f) => (
                        <FeatureTag key={f} name={f} />
                      ))}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-muted-foreground text-xs">{row.method}</td>
                  <td className="px-3 py-2 text-right font-tabular text-muted-foreground">
                    {row.hold_days}d
                  </td>
                  <td className={cn("px-3 py-2 text-right font-tabular", sharpeColor(row.sharpe))}>
                    {fmt(row.sharpe)}
                  </td>
                  <td className="px-3 py-2 text-right font-tabular text-muted-foreground">
                    {fmt(row.best_single_sharpe)}
                  </td>
                  <td className={cn("px-3 py-2 text-right font-tabular", liftColor(row.lift))}>
                    {fmtSigned(row.lift)}
                  </td>
                  <td className="px-3 py-2 text-right font-tabular text-foreground">
                    {fmt(row.ic, 3)}
                  </td>
                  <td className="px-3 py-2 text-right font-tabular text-muted-foreground">
                    {fmt(row.perm_p, 3)}
                  </td>
                  <td className={cn("px-3 py-2 text-right font-tabular", sharpeColor(row.sharpe_risk_on))}>
                    {fmt(row.sharpe_risk_on)}
                  </td>
                  <td className={cn("px-3 py-2 text-right font-tabular", sharpeColor(row.sharpe_risk_off))}>
                    {fmt(row.sharpe_risk_off)}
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

      {/* Top Combos */}
      <section className="mb-8">
        <div className="flex items-baseline justify-between flex-wrap gap-2 mb-3">
          <SectionTitle>Top Combos</SectionTitle>
          {(data.top_combos ?? []).length > 8 && (
            <button
              onClick={() => setShowAllCombos((v) => !v)}
              className="text-xs text-muted-foreground hover:text-foreground underline underline-offset-2"
            >
              {showAllCombos ? "Show first 8" : `Show all ${(data.top_combos ?? []).length}`}
            </button>
          )}
        </div>
        {(data.top_combos ?? []).length === 0 ? (
          <div className="border border-border bg-card p-6 text-sm text-muted-foreground">
            No combos beating the best single feature in the current dataset.
            Run the combo backtest with live FRED data to populate this list.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
            {visibleCombos.map((combo, i) => (
              <TopComboCard key={`${combo.pair}-${combo.combo_name}-${i}`} combo={combo} />
            ))}
          </div>
        )}
      </section>

      <p className="text-[11px] text-muted-foreground border-t border-border pt-3">
        Generated at {data.generated_at} · Walk-forward composite backtest
      </p>
    </div>
  );
}

export default FeatureComboPage;
