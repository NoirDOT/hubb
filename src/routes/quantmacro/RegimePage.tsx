"use client";
import { normalizeMacroDataSource } from "@/lib/quant-macro/data-source";
import { MacroFreshnessBadge } from "@/components/quantmacro/macro-freshness-badge";
import { RegimeShiftsPanel } from "@/components/quantmacro/regime-shifts-panel";

import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
} from "@/components/ui/card";
import type {
  MacroData,
  Regime,
  RiskSentiment,
} from "@/types/quant-macro";

// BATCH-QMACRO: sample-data fallback removed — page now shows an empty-state
// Card when the API returns no data instead of rendering fabricated sample data.

// ─── Regime banner helpers ───────────────────────────────────────────────
const regimeStyles: Record<
  string,
  { container: string; label: string; dot: string }
> = {
  RISK_ON: {
    container: "bg-emerald-50 dark:bg-emerald-950/30 border-emerald-500/40",
    label: "text-emerald-700 dark:text-emerald-400",
    dot: "bg-emerald-500",
  },
  NEUTRAL: {
    container: "bg-muted/40 border-border",
    label: "text-muted-foreground",
    dot: "bg-muted-foreground",
  },
  RISK_OFF: {
    container: "bg-red-50 dark:bg-red-950/30 border-destructive/40",
    label: "text-destructive dark:text-red-400",
    dot: "bg-destructive",
  },
};

function Stat({
  label,
  value,
  suffix = "",
  colored = false,
}: {
  label: string;
  value: number;
  suffix?: string;
  colored?: boolean;
}) {
  const isNeg = value < 0;
  const isPos = value > 0;
  const valueClass = colored
    ? isNeg
      ? "text-negative"
      : isPos
        ? "text-positive"
        : "text-foreground"
    : "text-foreground";
  return (
    <div className="border border-border bg-card p-3">
      <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1">
        {label}
      </p>
      <p className={`font-tabular text-lg ${valueClass}`}>
        {value >= 0 && colored ? "+" : ""}
        {value.toFixed(2)}
        <span className="text-xs text-muted-foreground ml-0.5">{suffix}</span>
      </p>
    </div>
  );
}

// ─── Fear & Greed gauge (custom SVG) ─────────────────────────────────────
const GAUGE_CX = 150;
const GAUGE_CY = 140;
const GAUGE_R = 110;

function polar(cx: number, cy: number, r: number, angleDeg: number) {
  const a = (angleDeg * Math.PI) / 180;
  return { x: cx + r * Math.cos(a), y: cy - r * Math.sin(a) };
}

function arcPath(cx: number, cy: number, r: number, fromAngle: number, toAngle: number) {
  const start = polar(cx, cy, r, fromAngle);
  const end = polar(cx, cy, r, toAngle);
  const largeArc = Math.abs(toAngle - fromAngle) > 180 ? 1 : 0;
  return `M ${start.x} ${start.y} A ${r} ${r} 0 ${largeArc} 1 ${end.x} ${end.y}`;
}

// value -> angle (0 maps to 180° on left, 100 maps to 0° on right)
const valueToAngle = (v: number) => 180 - (Math.min(100, Math.max(0, v)) / 100) * 180;

// arc color zones (by value range)
const ZONES: { from: number; to: number; color: string }[] = [
  { from: 0, to: 25, color: "hsl(0, 72%, 51%)" },
  { from: 25, to: 45, color: "hsl(25, 85%, 55%)" },
  { from: 45, to: 55, color: "hsl(50, 85%, 50%)" },
  { from: 55, to: 75, color: "hsl(100, 60%, 45%)" },
  { from: 75, to: 100, color: "hsl(161, 91%, 30%)" },
];

function FearGreedGauge({ value, label }: { value: number; label: string }) {
  const v = Math.min(100, Math.max(0, value));
  const needleAngle = valueToAngle(v);
  const needleEnd = polar(GAUGE_CX, GAUGE_CY, GAUGE_R - 14, needleAngle);
  const needleBase1 = polar(GAUGE_CX, GAUGE_CY, 8, needleAngle + 90);
  const needleBase2 = polar(GAUGE_CX, GAUGE_CY, 8, needleAngle - 90);
  const needlePath = `M ${needleBase1.x} ${needleBase1.y} L ${needleEnd.x} ${needleEnd.y} L ${needleBase2.x} ${needleBase2.y} Z`;

  return (
    <div className="flex flex-col items-center">
      <svg viewBox="0 0 300 170" className="w-full max-w-[300px]">
        {/* color zone arcs */}
        {ZONES.map((z) => (
          <path
            key={z.from}
            d={arcPath(GAUGE_CX, GAUGE_CY, GAUGE_R, valueToAngle(z.from), valueToAngle(z.to))}
            fill="none"
            stroke={z.color}
            strokeWidth={18}
            strokeLinecap="butt"
          />
        ))}
        {/* tick marks at 0, 25, 50, 75, 100 */}
        {[0, 25, 50, 75, 100].map((tick) => {
          const outer = polar(GAUGE_CX, GAUGE_CY, GAUGE_R + 6, valueToAngle(tick));
          const inner = polar(GAUGE_CX, GAUGE_CY, GAUGE_R - 6, valueToAngle(tick));
          return (
            <line
              key={tick}
              x1={outer.x}
              y1={outer.y}
              x2={inner.x}
              y2={inner.y}
              stroke="hsl(var(--foreground))"
              strokeWidth={1}
              opacity={0.4}
            />
          );
        })}
        {/* tick labels */}
        {[0, 25, 50, 75, 100].map((tick) => {
          const p = polar(GAUGE_CX, GAUGE_CY, GAUGE_R + 18, valueToAngle(tick));
          return (
            <text
              key={tick}
              x={p.x}
              y={p.y}
              fill="hsl(var(--muted-foreground))"
              fontSize={9}
              textAnchor="middle"
              dominantBaseline="middle"
            >
              {tick}
            </text>
          );
        })}
        {/* needle */}
        <path d={needlePath} fill="hsl(var(--foreground))" />
        <circle cx={GAUGE_CX} cy={GAUGE_CY} r={6} fill="hsl(var(--foreground))" />
      </svg>
      <div className="text-center -mt-4">
        <p className="font-serif font-tabular text-4xl text-foreground">{v}</p>
        <p className="text-xs uppercase tracking-widest text-muted-foreground mt-1">
          {label}
        </p>
      </div>
    </div>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────
type Toast = { kind: "success" | "error" | "info"; message: string };

// Human-readable relative time for a timestamp — "just now", "5m ago",
// "2h ago", "3d ago". Used to show how stale the macro snapshot is.
function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 60_000) return "just now";
  const m = Math.floor(diff / 60_000);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return `${d}d ago`;
}

export function RegimePage() {
  const [data, setData] = useState<MacroData | null>(null);
  const [dataSource, setDataSource] = useState<"sample" | "snapshot" | "live">("sample");
  const [generatedAt, setGeneratedAt] = useState<string | null>(null);
  const [loadingSnapshot, setLoadingSnapshot] = useState(true);
  const [running, setRunning] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);

  const loadSnapshot = useCallback(async () => {
    setLoadingSnapshot(true);
    try {
      const res = await fetch("/api/quant-macro/macro-data", { cache: "no-store" });
      if (!res.ok) throw new Error(`API ${res.status}`);
      const json = await res.json();
      setData(json as unknown as MacroData);
      setDataSource(normalizeMacroDataSource(json._source));
      setGeneratedAt(json._generatedAt || json.timestamp || null);
    } catch (e: unknown) {
      console.warn("Failed to load macro snapshot:", e instanceof Error ? e.message : String(e));
      setData(null);
      setDataSource("sample");
      setGeneratedAt(null);
    } finally {
      setLoadingSnapshot(false);
    }
  }, []);

  useEffect(() => {
    loadSnapshot();
  }, [loadSnapshot]);

  // Auto-dismiss toast after 8s
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 8000);
    return () => clearTimeout(t);
  }, [toast]);

  async function handleRunMacro() {
    setRunning(true);
    setToast({
      kind: "info",
      message: "Running macro pipeline — this may take 30–60 seconds...",
    });
    try {
      const res = await fetch("/api/quant-macro/run-macro", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `Pipeline failed (HTTP ${res.status})`);
      }
      // Refresh the snapshot from the GET endpoint
      await loadSnapshot();
      setToast({
        kind: "success",
        message:
          json.message ||
          `Macro pipeline complete. Regime: ${json.regime ?? "—"}.`,
      });
    } catch (e: unknown) {
      setToast({
        kind: "error",
        message: `Pipeline failed: ${e instanceof Error ? e.message : "unknown error"}.`,
      });
    } finally {
      setRunning(false);
    }
  }

  // ── Loading state ───────────────────────────────────────────────────────────
  if (loadingSnapshot) {
    return (
      <div className="p-6 max-w-5xl">
        <div className="mb-6">
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
            Quant Macro
          </p>
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">
            Regime &amp; Risk Sentiment
          </h1>
        </div>
        <div className="flex flex-col items-center justify-center gap-3 border border-border bg-card py-20">
          <Loader2 size={20} className="animate-spin text-muted-foreground" aria-label="Loading" />
          <span className="text-sm text-muted-foreground">Loading regime snapshot…</span>
        </div>
      </div>
    );
  }

  // ── Empty state (no data yet) ──────────────────────────────────────────────
  // BATCH-QMACRO: previously fell back to bundled sample JSON; now we show an
  // empty-state Card prompting the user to run the macro pipeline.
  if (data === null) {
    return (
      <div className="p-6 max-w-5xl">
        <div className="mb-6">
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
            Quant Macro
          </p>
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">
            Regime &amp; Risk Sentiment
          </h1>
        </div>
        <Card>
          <CardHeader>
            <CardTitle>No data yet</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground space-y-2">
            <p>
              No macro snapshot is available. The macro-data API returned no
              rows (HTTP 404).
            </p>
            <p>
              Run the macro pipeline to populate the dashboard:{" "}
              <code className="font-serif text-foreground">
                POST /api/quant-macro/run-macro
              </code>{" "}
              (or use the “Run Macro Pipeline” button after data is loaded).
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  // ── Render-time derived values (only computed when data is non-null) ──────
  const regime = (data.regime ?? {}) as Regime;
  const riskSentiment = (data.risk_sentiment ?? {}) as RiskSentiment;
  const regimeStyle = regimeStyles[String(regime.regime_label ?? "")] ?? regimeStyles.NEUTRAL;
  const bullishFactorsRows = Array.isArray(riskSentiment.bullish_factors) ? riskSentiment.bullish_factors : [];
  const bearishFactorRows = Array.isArray(riskSentiment.bearish_factors) ? riskSentiment.bearish_factors : [];
  const fgRaw = (riskSentiment.fear_greed as any)?.value;
  const fgValue = typeof fgRaw === "number" && Number.isFinite(fgRaw) ? fgRaw : null;
  const fgLabel = String((riskSentiment.fear_greed as any)?.label ?? "");
  const cryptoFg = (riskSentiment as any)?.crypto_fear_greed as
    | { value: number; label: string; asof: string }
    | null
    | undefined;

  return (
    <div className="p-6 max-w-5xl">
      {/* Header */}
      <div className="mb-6">
        <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
          Quant Macro
        </p>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="font-serif text-2xl md:text-3xl text-foreground">
              Regime &amp; Risk Sentiment
            </h1>
            <div className="flex items-center gap-2 mt-3 mb-1">
              <MacroFreshnessBadge source={dataSource} at={generatedAt} />
              {loadingSnapshot && (
                <span className="inline-flex items-center gap-1 text-[10px] uppercase tracking-wider text-muted-foreground">
                  <Loader2 size={10} className="animate-spin" /> Loading…
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={handleRunMacro}
            disabled={running}
            className="inline-flex items-center gap-1.5 text-xs border border-foreground bg-foreground text-background px-3 py-1.5 hover:bg-foreground/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            aria-label="Run macro pipeline"
          >
            <RefreshCw size={12} className={cn(running && "animate-spin")} />
            {running ? "Running pipeline…" : "Run Macro Pipeline"}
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

      {/* Regime banner card */}
      <div className={`border p-5 mb-6 ${regimeStyle.container}`}>
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-5">
          <div className="flex items-center gap-3">
            <span className={`inline-block w-2.5 h-2.5 ${regimeStyle.dot}`} />
            <div>
              <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1">
                Current regime
              </p>
              <h2 className={`font-serif text-2xl md:text-3xl ${regimeStyle.label}`}>
                {String(regime.regime_label ?? "").replace("_", " ")}
              </h2>
            </div>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 md:gap-3 md:min-w-[480px]">
            <Stat label="VIX" value={regime.vix ?? 0} />
            <Stat label="HY Spread" value={regime.hy_oas ?? 0} suffix="%" />
            <Stat label="S&P 500 %" value={regime.spx_chg ?? 0} suffix="%" colored />
            <Stat label="Gold %chg" value={regime.gold_chg ?? 0} suffix="%" colored />
          </div>
        </div>
        {regime.p_risk_off != null && (
          <div className="mt-4">
            <div className="flex items-baseline justify-between mb-1">
              <span className="text-[10px] uppercase tracking-widest text-muted-foreground">
                Markov-switching risk-off probability
              </span>
              <span className="font-tabular text-xs text-foreground">{Math.round(regime.p_risk_off * 100)}%</span>
            </div>
            <div className="h-2 rounded-full bg-[var(--rule)]/30 overflow-hidden">
              <div
                className="h-full rounded-full transition-all"
                style={{ width: `${Math.round(regime.p_risk_off * 100)}%`, background: "hsl(0, 72%, 51%)" }}
              />
            </div>
            <p className="text-[10px] text-muted-foreground mt-1">
              Two-state model on S&amp;P 500 daily returns — a probability, not a label. Older snapshots predate this field.
            </p>
          </div>
        )}
      </div>

      {/* Equity risk-appetite proxy + canonical Crypto Fear & Greed */}
      <div className="border border-border bg-card p-6 mb-6">
        <div className="flex flex-col md:flex-row md:items-center gap-6">
          <div className="md:w-1/2">
            <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-2">
              Risk appetite proxy (VIX + S&amp;P 500)
            </p>
            {fgValue != null ? (
              <FearGreedGauge value={fgValue} label={fgLabel} />
            ) : (
              <p className="text-sm text-muted-foreground">Risk appetite proxy is not in this snapshot.</p>
            )}
            <p className="mt-3 text-xs text-muted-foreground">
              Homemade equity gauge: VIX level + 4-session S&amp;P 500 change.
              This is <span className="font-medium text-foreground">not</span> the canonical
              Fear &amp; Greed Index — a calm VIX during an equity rally prints “greed” here
              even when crypto reads fear. The canonical index is below.
            </p>
            <div className="mt-4 border-t border-border pt-3">
              <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1">
                Crypto Fear &amp; Greed Index (canonical)
              </p>
              {cryptoFg ? (
                <p className="text-sm">
                  <span className="font-medium">{cryptoFg.value} — {cryptoFg.label}</span>
                  <span className="text-muted-foreground"> · {cryptoFg.asof} · alternative.me</span>
                </p>
              ) : (
                <p className="text-sm text-muted-foreground">Unavailable in this snapshot.</p>
              )}
            </div>
          </div>
          <div className="md:w-1/2 md:border-l md:border-border md:pl-6">
            <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-3">
              Gauge scale
            </p>
            <ul className="space-y-2 text-sm">
              <li className="flex items-center gap-2">
                <span className="inline-block w-3 h-3" style={{ background: "hsl(0, 72%, 51%)" }} />
                <span className="text-muted-foreground">0–25 · Extreme Fear</span>
              </li>
              <li className="flex items-center gap-2">
                <span className="inline-block w-3 h-3" style={{ background: "hsl(25, 85%, 55%)" }} />
                <span className="text-muted-foreground">25–45 · Fear</span>
              </li>
              <li className="flex items-center gap-2">
                <span className="inline-block w-3 h-3" style={{ background: "hsl(50, 85%, 50%)" }} />
                <span className="text-muted-foreground">45–55 · Neutral</span>
              </li>
              <li className="flex items-center gap-2">
                <span className="inline-block w-3 h-3" style={{ background: "hsl(100, 60%, 45%)" }} />
                <span className="text-muted-foreground">55–75 · Greed</span>
              </li>
              <li className="flex items-center gap-2">
                <span className="inline-block w-3 h-3" style={{ background: "hsl(161, 91%, 30%)" }} />
                <span className="text-muted-foreground">75–100 · Extreme Greed</span>
              </li>
            </ul>
          </div>
        </div>
      </div>

      {/* Bullish / Bearish factor columns */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-0 border border-border mb-6">
        <div className="p-5 border-b sm:border-b-0 sm:border-r border-border bg-emerald-50/40 dark:bg-emerald-950/20">
          <div className="flex items-center gap-2 mb-3">
            <span className="text-positive">▲</span>
            <h3 className="font-serif text-lg text-foreground">Bullish Factors</h3>
            <span className="ml-auto font-tabular text-xs text-muted-foreground">
              {bullishFactorsRows.length}
            </span>
          </div>
          <ul className="space-y-2.5">
            {bullishFactorsRows.map((f, i) => (
              <li key={i} className="flex gap-2 text-sm">
                <span className="text-positive mt-0.5">▲</span>
                <span className="text-foreground/90">{f.text}</span>
              </li>
            ))}
            {bullishFactorsRows.length === 0 && (
              <li className="text-sm text-muted-foreground">No bullish factors flagged.</li>
            )}
          </ul>
        </div>
        <div className="p-5 bg-red-50/40 dark:bg-red-950/20">
          <div className="flex items-center gap-2 mb-3">
            <span className="text-negative">▼</span>
            <h3 className="font-serif text-lg text-foreground">Bearish Factors</h3>
            <span className="ml-auto font-tabular text-xs text-muted-foreground">
              {bearishFactorRows.length}
            </span>
          </div>
          <ul className="space-y-2.5">
            {bearishFactorRows.map((f, i) => (
              <li key={i} className="flex gap-2 text-sm">
                <span className="text-negative mt-0.5">▼</span>
                <span className="text-foreground/90">{f.text}</span>
              </li>
            ))}
            {bearishFactorRows.length === 0 && (
              <li className="text-sm text-muted-foreground">No bearish factors flagged.</li>
            )}
          </ul>
        </div>
      </div>

      <RegimeShiftsPanel />

      <p className="text-xs text-muted-foreground">
        {dataSource === "sample" ? "Simulated " : dataSource === "snapshot" ? "Snapshot " : "Live "}data ·{" "}
        generated {generatedAt ? new Date(generatedAt).toLocaleString() : data.timestamp ?? "—"}
        {generatedAt && ` · ${timeAgo(generatedAt)}`}
      </p>
    </div>
  );
}

export default RegimePage;
