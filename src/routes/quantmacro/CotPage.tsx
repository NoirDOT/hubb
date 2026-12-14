"use client";
import { normalizeMacroDataSource } from "@/lib/quant-macro/data-source";

import { useEffect, useMemo, useState } from "react";
import { Loader2, AlertTriangle } from "lucide-react";
import {
  LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer,
  ReferenceLine,
} from "recharts";
import type { MacroData, CotDetail, CotSource } from "@/types/quant-macro";
import { CotUploadPanel } from "./CotUploadPanel";

// ─── Helpers ─────────────────────────────────────────────────────────────
function scoreClass(v: number) {
  if (v > 0) return "text-positive";
  if (v < 0) return "text-negative";
  return "text-foreground";
}

function fmt(v: number, digits = 2) {
  if (v === 0) return "0";
  return v >= 0 ? `+${v.toFixed(digits)}` : v.toFixed(digits);
}

function isUsdEmpty(c: CotDetail) {
  return (
    c.net_long_k === 0 &&
    c.lev_l === 0 &&
    c.lev_s === 0 &&
    c.net_pct === 0 &&
    c.cot_score === 0
  );
}

/** Check if all COT details are zero (data unavailable) */
function isCotDataUnavailable(cot: Record<string, CotDetail>): boolean {
  return Object.values(cot).every(
    (c) => c.net_long_k === 0 && c.lev_l === 0 && c.lev_s === 0 && c.net_pct === 0 && c.cot_score === 0,
  );
}

/** Map COT source to display label */
function cotSourceLabel(source?: CotSource | string): string {
  switch (source) {
    case "csv-file": return "CSV file";
    case "apify": return "Apify actor";
    case "cftc-api-json": return "CFTC API (JSON)";
    case "cftc-web": return "CFTC Web";
    case "cftc-api-csv": return "CFTC API (CSV)";
    case "fred-api": return "FRED API";
    case "alpha-vantage": return "Alpha Vantage";
    case "snapshot": return "JSON snapshot";
    case "cache": return "Cached";
    default: return "Unknown";
  }
}

// ─── Summary card ─────────────────────────────────────────────────────────
function SummaryCard({
  label,
  ccy,
  value,
  valueClass,
  caption,
  tint,
}: {
  label: string;
  ccy: string;
  value: string;
  valueClass?: string;
  caption: string;
  tint: "pos" | "neg" | "amber" | "muted";
}) {
  const tintBorder =
    tint === "pos"
      ? "border-emerald-500/40"
      : tint === "neg"
        ? "border-destructive/40"
        : tint === "amber"
          ? "border-amber-500/40"
          : "border-border";
  return (
    <div className={`border ${tintBorder} bg-card p-4 flex flex-col gap-1`}>
      <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
        {label}
      </p>
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-serif text-2xl text-foreground">{ccy}</span>
        <span className={`font-tabular text-lg ${valueClass ?? "text-foreground"}`}>
          {value}
        </span>
      </div>
      <p className="text-xs text-muted-foreground">{caption}</p>
    </div>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────
export function CotPage() {
  const [data, setData] = useState<MacroData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [dataSource, setDataSource] = useState<"live" | "snapshot" | "sample">("sample");
  const [cotSource, setCotSource] = useState<CotSource | undefined>(undefined);
  async function loadData() {
    setLoading(true);
    setError(false);
    try {
      const res = await fetch("/api/quant-macro/macro-data", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      setData(json as MacroData);
      setDataSource(normalizeMacroDataSource(json._source));
      setCotSource(json._cotSource as CotSource | undefined);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, []);

  const rows = useMemo(() => {
    if (!data) return [];
    const entries = Object.entries(data.cot ?? {})
      .filter(([ccy, c]) => !(ccy === "USD" && isUsdEmpty(c)))
      .map(([ccy, c]) => ({ ccy, ...c }));
    return entries.sort((a, b) => (b.cot_score ?? 0) - (a.cot_score ?? 0));
  }, [data]);

  const summary = useMemo(() => {
    if (rows.length === 0) return null;
    const mostLong = [...rows].sort((a, b) => (b.cot_score ?? 0) - (a.cot_score ?? 0))[0];
    const mostShort = [...rows].sort((a, b) => (a.cot_score ?? 0) - (b.cot_score ?? 0))[0];
    const highPct = [...rows].sort((a, b) => (b.percentile ?? 0) - (a.percentile ?? 0))[0];
    const lowPct = [...rows].sort((a, b) => (a.percentile ?? 0) - (b.percentile ?? 0))[0];
    return { mostLong, mostShort, highPct, lowPct };
  }, [rows]);

  const cotUnavailable = data
    ? isCotDataUnavailable(data.cot as unknown as Record<string, CotDetail>)
    : false;

  if (loading) {
    return (
      <div className="p-6 max-w-5xl">
        <div className="mb-6">
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
            Quant Macro
          </p>
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">
            COT Positioning
          </h1>
        </div>
        <div className="flex items-center justify-center gap-2 border border-border bg-card py-12">
          <Loader2 size={16} className="animate-spin text-muted-foreground" />
          <span className="text-sm text-muted-foreground">Loading...</span>
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="p-6 max-w-5xl">
        <div className="mb-6">
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
            Quant Macro
          </p>
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">
            COT Positioning
          </h1>
        </div>
        <div className="border border-destructive/40 bg-destructive/5 p-4 text-center">
          <p className="text-sm text-foreground mb-2">
            Failed to load data — try refreshing
          </p>
          <button
            onClick={loadData}
            className="text-xs border border-border px-3 py-1.5 text-muted-foreground hover:text-foreground hover:border-foreground transition-colors"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 max-w-5xl">
      <div className="mb-6">
        <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
          Quant Macro
        </p>
        <div className="flex items-start justify-between gap-3">
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">
            COT Positioning
          </h1>
          <div className="flex items-center gap-2 flex-shrink-0">
            {dataSource === "live" ? (
              <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-emerald-500/40 text-emerald-600 dark:text-emerald-400">
                Live data
              </span>
            ) : (
              <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-amber-500/40 text-amber-600 dark:text-amber-400">
                {dataSource === "snapshot" ? "Snapshot data" : "Sample data"}
              </span>
            )}
            {cotSource && (
              <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-border text-muted-foreground">
                Source: {cotSourceLabel(cotSource)}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* COT CSV upload panel + staleness banner */}
      <CotUploadPanel />
      {/* COT data unavailable warning */}
      {cotUnavailable && (
        <div className="border border-amber-500/40 bg-amber-500/5 p-4 mb-4 flex items-center gap-3">
          <AlertTriangle size={16} className="text-amber-600 dark:text-amber-400 flex-shrink-0" />
          <div>
            <p className="text-sm text-foreground font-medium">
              COT data unavailable
            </p>
            <p className="text-xs text-muted-foreground mt-0.5">
              All CFTC data sources failed to return positioning data. COT scores are zero —
              the macro pipeline degrades gracefully (COT is only 7.5% of composite score).
              Data typically updates every Friday.
            </p>
          </div>
        </div>
      )}

      <p className="text-sm text-muted-foreground mb-4 max-w-2xl">
        CFTC Disaggregated Leveraged Money positions, z-scored against a 2-year
        rolling history. Positive net long indicates speculative long bias; percentile
        &gt;0.90 or &lt;0.10 flags crowding.
      </p>

      {/* Summary cards */}
      {summary && !cotUnavailable && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-6">
          <SummaryCard
            label="Most long"
            ccy={summary.mostLong.ccy}
            value={fmt(summary.mostLong.cot_score ?? 0, 3)}
            valueClass="text-positive"
            caption="Highest COT score"
            tint="pos"
          />
          <SummaryCard
            label="Most short"
            ccy={summary.mostShort.ccy}
            value={fmt(summary.mostShort.cot_score ?? 0, 3)}
            valueClass="text-negative"
            caption="Lowest COT score"
            tint="neg"
          />
          <SummaryCard
            label="Crowded long"
            ccy={summary.highPct.ccy}
            value={(summary.highPct.percentile ?? 0).toFixed(2)}
            valueClass="text-amber-600 dark:text-amber-400"
            caption="Highest percentile"
            tint="amber"
          />
          <SummaryCard
            label="Crowded short"
            ccy={summary.lowPct.ccy}
            value={(summary.lowPct.percentile ?? 0).toFixed(2)}
            valueClass="text-amber-600 dark:text-amber-400"
            caption="Lowest percentile"
            tint="amber"
          />
        </div>
      )}

      {/* Table */}
      <div className="border border-border bg-card overflow-x-auto">
        <div className="grid grid-cols-[1.2fr_1fr_1fr_1fr_1fr_1fr_1fr_1.1fr] min-w-[640px] bg-muted/30 border-b border-border">
          {[
            "Currency",
            "Net Long (k)",
            "Lev Long (k)",
            "Lev Short (k)",
            "Net %",
            "COT Score",
            "Percentile",
            "Crowded",
          ].map((h) => (
            <div
              key={h}
              className="px-3 py-2 text-[10px] uppercase tracking-widest text-muted-foreground"
            >
              {h}
            </div>
          ))}
        </div>
        {rows.map((r) => (
          <div
            key={r.ccy}
            className="grid grid-cols-[1.2fr_1fr_1fr_1fr_1fr_1fr_1fr_1.1fr] min-w-[640px] border-b border-border last:border-b-0 hover:bg-muted/20"
          >
            <div className="px-3 py-2.5 font-serif text-sm text-foreground">
              {r.ccy}
            </div>
            <div
              className={`px-3 py-2.5 font-tabular text-sm ${scoreClass(r.net_long_k ?? 0)}`}
            >
              {fmt(r.net_long_k ?? 0, 1)}
            </div>
            <div className="px-3 py-2.5 font-tabular text-sm text-foreground">
              {(r.lev_l ?? 0).toFixed(1)}
            </div>
            <div className="px-3 py-2.5 font-tabular text-sm text-foreground">
              {(r.lev_s ?? 0).toFixed(1)}
            </div>
            <div
              className={`px-3 py-2.5 font-tabular text-sm ${scoreClass(r.net_pct ?? 0)}`}
            >
              {fmt(r.net_pct ?? 0, 1)}%
            </div>
            <div
              className={`px-3 py-2.5 font-tabular text-sm ${scoreClass(r.cot_score ?? 0)}`}
            >
              {fmt(r.cot_score ?? 0, 3)}
            </div>
            <div className="px-3 py-2.5 font-tabular text-sm text-foreground">
              {(r.percentile ?? 0).toFixed(2)}
            </div>
            <div className="px-3 py-2.5 text-sm">
              {r.crowded ? (
                <span className="inline-block text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-amber-500/40 text-amber-600 dark:text-amber-400">
                  ⚠ Crowded
                </span>
              ) : (
                <span className="text-muted-foreground">—</span>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* USD note */}
      {(data.cot as any)?.USD && isUsdEmpty((data.cot as any).USD) && (
        <p className="text-xs text-muted-foreground mt-3 italic">
          USD is omitted from the table — it has no standalone CFTC leveraged money
          position (USD is the quote/numeraire of the futures complex).
        </p>
      )}

      <p className="text-xs text-muted-foreground mt-3">
        Source: CFTC Disaggregated Leveraged Money positions, z-scored against 2-year
        rolling history. Last updated:{" "}
        <span className="font-tabular">{data.timestamp}</span>
      </p>

      {/* IMPROVE-2 (Task 5): COT historical line chart — net positioning history
          for the selected currency over the last 12 months. Fetches from
          /api/quant-macro/historical?type=cot&ccy=USD&months=12. */}
      <CotHistoryChart defaultCcy={rows[0]?.ccy ?? "USD"} rows={rows} />
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// CotHistoryChart — 12-month net positioning history line chart for the
// selected currency. Falls back to an empty-state message when no historical
// data is available.
// ═══════════════════════════════════════════════════════════════════════════

interface CotHistoryPoint {
  date: string;
  net_long_k: number;
  net_pct: number;
  open_interest?: number;
  long_all?: number;
  short_all?: number;
  market_name?: string;
  currency?: string;
}

interface CotHistoryResponse {
  type?: string;
  ccy?: string;
  months?: number;
  points?: CotHistoryPoint[];
  _source?: string;
  error?: string;
}

function CotHistoryChart({
  defaultCcy,
  rows,
}: {
  defaultCcy: string;
  rows: Array<{ ccy: string; cot_score?: number }>;
}) {
  const [ccy, setCcy] = useState<string>(defaultCcy);
  const [months] = useState<number>(12);

  // Build the dropdown options from the rows already on the page so the user
  // can switch between currencies that actually have COT data.
  const ccyOptions = useMemo(() => {
    const seen = new Set<string>();
    for (const r of rows) {
      if (r.ccy) seen.add(r.ccy);
    }
    const arr = Array.from(seen);
    arr.sort();
    if (arr.length === 0) arr.push(defaultCcy);
    return arr;
  }, [rows, defaultCcy]);

  useEffect(() => {
    // Keep ccy in sync with the page's table if the default changes.
    if (!ccyOptions.includes(ccy)) {
      setCcy(ccyOptions[0] ?? defaultCcy);
    }
  }, [ccyOptions, ccy, defaultCcy]);

  const [points, setPoints] = useState<CotHistoryPoint[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const url = `/api/quant-macro/historical?type=cot&ccy=${encodeURIComponent(ccy)}&months=${months}`;
        const r = await fetch(url, { cache: "no-store" });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const j = (await r.json()) as CotHistoryResponse;
        if (!cancelled) setPoints(j.points ?? []);
      } catch (e: unknown) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : "Failed to load COT history");
          setPoints([]);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [ccy, months]);

  // Format dates for the X axis (Mon-YY short form).
  const chartData = useMemo(() => {
    return points
      .map((p) => {
        const d = new Date(p.date);
        if (isNaN(d.getTime())) return null;
        const label = `${d.toLocaleString("en-US", { month: "short" })}-${String(d.getFullYear()).slice(2)}`;
        return {
          date: p.date,
          label,
          net_long_k: p.net_long_k,
          net_pct: p.net_pct,
        };
      })
      .filter((x): x is { date: string; label: string; net_long_k: number; net_pct: number } => x !== null);
  }, [points]);

  // Compute Y domain with a small pad so the line doesn't touch the edges.
  const yDomain = useMemo(() => {
    if (chartData.length === 0) return [-1, 1];
    const vals = chartData.map((d) => d.net_long_k);
    const min = Math.min(...vals, 0);
    const max = Math.max(...vals, 0);
    const pad = Math.max((max - min) * 0.08, Math.abs(max) * 0.05, 1);
    return [min - pad, max + pad];
  }, [chartData]);

  return (
    <div className="mt-6 border border-border bg-card p-5">
      <div className="flex items-start justify-between gap-3 mb-4 flex-wrap">
        <div>
          <h2 className="font-serif text-lg text-foreground">Net Positioning History · 12M</h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            CFTC Leveraged Money net long (k contracts) · last {months} months
          </p>
        </div>
        <select
          value={ccy}
          onChange={(e) => setCcy(e.target.value)}
          className="border border-border bg-card text-foreground text-xs px-2 py-1 font-tabular"
        >
          {ccyOptions.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
      </div>

      {loading && (
        <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
          <Loader2 size={14} className="animate-spin" />
          Loading COT history…
        </div>
      )}

      {!loading && (error || chartData.length === 0) && (
        <div className="border border-amber-500/40 bg-amber-500/5 p-4 text-center">
          <p className="text-sm text-foreground mb-1">
            COT history not available
          </p>
          <p className="text-xs text-muted-foreground">
            {error
              ? `Error: ${error}`
              : `Run the macro pipeline to fetch — no historical records found for ${ccy}.`}
          </p>
        </div>
      )}

      {!loading && !error && chartData.length > 0 && (
        <div className="h-[280px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={chartData} margin={{ top: 10, right: 20, bottom: 10, left: 0 }}>
              <XAxis
                dataKey="label"
                stroke="var(--text-3)"
                tick={{ fontSize: 10, fontFamily: "monospace" }}
                tickLine={false}
                axisLine={{ stroke: "var(--rule)" }}
                interval="preserveStartEnd"
                minTickGap={20}
              />
              <YAxis
                domain={yDomain}
                stroke="var(--text-3)"
                tick={{ fontSize: 10, fontFamily: "monospace" }}
                tickLine={false}
                axisLine={{ stroke: "var(--rule)" }}
                tickFormatter={(v: number) =>
                  Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)}k` : v.toFixed(0)
                }
                width={50}
              />
              <Tooltip
                contentStyle={{
                  background: "var(--bg-2)",
                  border: "1px solid var(--rule)",
                  borderRadius: 0,
                  fontSize: 11,
                  fontFamily: "monospace",
                }}
                labelStyle={{ color: "var(--text-2)" }}
                formatter={(value: number, name: string) => {
                  if (name === "net_long_k") return [`${value.toFixed(1)}k`, "Net Long"];
                  return [String(value), name];
                }}
                labelFormatter={(label: unknown, payload: ReadonlyArray<unknown> | undefined) => {
                  const firstPayload = (payload?.[0] ?? {}) as { payload?: { date?: string } };
                  const d = firstPayload?.payload?.date ?? String(label);
                  return `${String(label)} · ${d}`;
                }}
              />
              <ReferenceLine y={0} stroke="var(--text-3)" strokeWidth={0.8} />
              <Line
                type="monotone"
                dataKey="net_long_k"
                stroke="var(--positive, var(--stem))"
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
                name="net_long_k"
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}

      {!loading && !error && chartData.length > 0 && (
        <p className="text-[10px] text-muted-foreground mt-2">
          Positive values = net long positioning (speculative long bias). Negative = net short.
          Source: CFTC Disaggregated Leveraged Money, weekly observations.
        </p>
      )}
    </div>
  );
}

export default CotPage;
