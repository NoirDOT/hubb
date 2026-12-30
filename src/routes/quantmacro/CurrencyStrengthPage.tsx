"use client";
import { useMacroData } from "@/lib/quant-macro/use-macro-data";
import { MacroFreshnessBadge } from "@/components/quantmacro/macro-freshness-badge";
import { CompositeSparklines } from "@/components/quantmacro/composite-sparklines";

import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import type { MacroData, PillarAttribution } from "@/types/quant-macro";

// ─── Pillar colors (chart series tokens) ─────────────────────────────────
// Liquidity is not modelled: no live liquidity series exists for all 8
// currencies, so the pillar was always 0 and has been removed.
const PILLARS = ["Monetary", "Inflation", "Growth", "Sentiment"] as const;
type Pillar = (typeof PILLARS)[number];

const PILLAR_BG: Record<Pillar, string> = {
  Monetary: "bg-chart-1",
  Inflation: "bg-chart-2",
  Growth: "bg-chart-3",
  Sentiment: "bg-chart-5",
};

const PILLAR_SWATCH: Record<Pillar, string> = {
  Monetary: "bg-chart-1",
  Inflation: "bg-chart-2",
  Growth: "bg-chart-3",
  Sentiment: "bg-chart-5",
};

// ─── Helpers ─────────────────────────────────────────────────────────────
function scoreClass(v: number) {
  if (v > 0) return "text-positive";
  if (v < 0) return "text-negative";
  return "text-foreground";
}

function fmt(v: number, digits = 3) {
  return v >= 0 ? `+${v.toFixed(digits)}` : v.toFixed(digits);
}

// ─── Stacked pillar bar ──────────────────────────────────────────────────
function PillarBar({ attribution }: { attribution: PillarAttribution }) {
  const total =
    PILLARS.reduce((s, p) => s + Math.abs(attribution[p]), 0) || 1;
  return (
    <div className="flex h-2.5 w-full border border-border overflow-hidden">
      {PILLARS.map((p) => {
        const v = attribution[p];
        const width = (Math.abs(v) / total) * 100;
        if (width === 0) return null;
        return (
          <div
            key={p}
            className={`${PILLAR_BG[p]} ${v < 0 ? "opacity-40" : ""}`}
            style={{ width: `${width}%` }}
            title={`${p}: ${v.toFixed(3)}`}
          />
        );
      })}
    </div>
  );
}

// ─── Currency card ───────────────────────────────────────────────────────
function CurrencyCard({
  ccy,
  score,
  attribution,
  rank,
}: {
  ccy: string;
  score: number;
  attribution: PillarAttribution;
  rank: number;
}) {
  return (
    <div className="border border-border bg-card p-4 flex flex-col gap-3">
      <div className="flex items-baseline justify-between">
        <div className="flex items-baseline gap-2">
          <span className="text-[10px] font-tabular text-muted-foreground">
            #{rank}
          </span>
          <h3 className="font-serif text-2xl text-foreground">{ccy}</h3>
        </div>
        <span className={`font-tabular text-xl ${scoreClass(score)}`}>
          {fmt(score)}
        </span>
      </div>
      <PillarBar attribution={attribution} />
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-muted-foreground">
        {PILLARS.map((p) => (
          <span key={p} className="font-tabular">
            <span className="inline-block w-2 h-2 mr-1 align-middle">
              <span
                className={`block w-full h-full ${PILLAR_SWATCH[p]} ${
                  attribution[p] < 0 ? "opacity-40" : ""
                }`}
              />
            </span>
            {p.slice(0, 4)} {fmt(attribution[p], 2)}
          </span>
        ))}
      </div>
    </div>
  );
}

// ─── Filter chip ─────────────────────────────────────────────────────────
function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`text-xs uppercase tracking-wider px-3 py-1 border transition-colors ${
        active
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border bg-card text-muted-foreground hover:text-foreground hover:border-foreground/40"
      }`}
    >
      {children}
    </button>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────
export function CurrencyStrengthPage() {
  const [filter, setFilter] = useState<"all" | "strongest" | "weakest">("all");
  const [snapshot, setSnapshot] = useState<Record<string, number> | null>(null);
  const [spot, setSpot] = useState<Array<{ currency: string; change1dPct: number | null; change1wPct: number | null; coverage: number }>>([]);
  const [spotAt, setSpotAt] = useState<string | null>(null);
  useEffect(() => {
    try { const raw = localStorage.getItem("currency-strength-snapshot"); if (raw) setSnapshot(JSON.parse(raw)); } catch {}
    fetch("/api/quant-macro/currency-strength", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (Array.isArray(j?.rows)) {
          setSpot(j.rows);
          setSpotAt(j.generatedAt ?? null);
        }
      })
      .catch(() => {});
  }, []);

  const { data, loading: macroLoading, error: macroError, source: dataSource, refetch } = useMacroData();
  const loading = macroLoading && !data;
  const error = macroError != null;

  const ranked = useMemo(() => {
    if (!data) return [];
    const composite = (data.composite ?? {}) as unknown as Record<string, number>;
    const attribution = (data.attribution ?? {}) as unknown as Record<string, Record<string, number> | undefined>;
    const entries = Object.entries(composite).map(([ccy, rawScore]) => {
      const score = Number.isFinite(Number(rawScore)) ? Number(rawScore) : 0;
      const rawAttr = attribution[ccy] ?? {};
      return {
        ccy,
        score,
        attribution: {
          Monetary: Number(rawAttr.Monetary) || 0,
          Inflation: Number(rawAttr.Inflation) || 0,
          Growth: Number(rawAttr.Growth) || 0,
          Sentiment: Number(rawAttr.Sentiment) || 0,
        } as unknown as PillarAttribution,
      };
    });
    return entries.sort((a, b) => b.score - a.score);
  }, [data]);

  if (loading) {
    return (
      <div className="p-6 max-w-5xl">
        <div className="mb-6">
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
            Quant Macro
          </p>
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">
            Currency Strength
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
            Currency Strength
          </h1>
        </div>
        <div className="border border-destructive/40 bg-destructive/5 p-4 text-center">
          <p className="text-sm text-foreground mb-2">
            Failed to load data — try refreshing
          </p>
          <button
            onClick={() => refetch()}
            className="text-xs border border-border px-3 py-1.5 text-muted-foreground hover:text-foreground hover:border-foreground transition-colors"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  const strongest = ranked.slice(0, 3);
  const weakest = ranked.slice(-3).reverse();

  const cardList =
    filter === "strongest"
      ? strongest
      : filter === "weakest"
        ? weakest
        : [...strongest, ...weakest];

  return (
    <div className="p-6 max-w-5xl">
      <div className="mb-6">
        <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
          Quant Macro
        </p>
        <div className="flex items-start justify-between gap-3">
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">
            Currency Strength
          </h1>
          <MacroFreshnessBadge source={dataSource} at={(data as any)?._generatedAt || (data as any)?.timestamp} />
        </div>
      </div>

      <CompositeSparklines />

      {spot.length > 0 && (
        <div className="border border-border bg-card p-4 mb-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1">
            <h2 className="font-serif text-lg text-foreground">Spot strength (stored daily bars)</h2>
            {spotAt && (
              <span className="text-[10px] text-muted-foreground">
                Read {new Date(spotAt).toLocaleString()}
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground mb-3 max-w-3xl">
            Price-based: the average signed move of each currency against the other 7 G8
            currencies, from stored daily closes of the 28 crosses. Coverage shows how many
            of the 7 crosses had bars. Freshness follows the last daily price sync.
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {[...spot]
              .sort((a, b) => (b.change1dPct ?? -99) - (a.change1dPct ?? -99))
              .map((r) => (
                <div key={r.currency} className="border border-border p-2.5">
                  <div className="flex items-baseline justify-between">
                    <span className="font-bold text-sm">{r.currency}</span>
                    <span className="text-[10px] text-muted-foreground">{r.coverage}/7 pairs</span>
                  </div>
                  <div className="mt-1 flex items-baseline gap-3 font-tabular text-xs">
                    <span className={(r.change1dPct ?? 0) >= 0 ? "text-positive" : "text-negative"}>
                      1D {r.change1dPct == null ? "—" : `${r.change1dPct >= 0 ? "+" : ""}${r.change1dPct.toFixed(2)}%`}
                    </span>
                    <span className={(r.change1wPct ?? 0) >= 0 ? "text-positive" : "text-negative"}>
                      1W {r.change1wPct == null ? "—" : `${r.change1wPct >= 0 ? "+" : ""}${r.change1wPct.toFixed(2)}%`}
                    </span>
                  </div>
                </div>
              ))}
          </div>
        </div>
      )}

      <p className="text-xs text-muted-foreground mb-3 max-w-3xl">
        The ranking below is the macro 4-pillar composite (monetary, inflation, growth,
        sentiment). It is a macro score, not spot price strength.
      </p>

      {/* Filter chips */}
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <Chip active={filter === "all"} onClick={() => setFilter("all")}>
          All
        </Chip>
        <Chip active={filter === "strongest"} onClick={() => setFilter("strongest")}>
          Strongest
        </Chip>
        <Chip active={filter === "weakest"} onClick={() => setFilter("weakest")}>
          Weakest
        </Chip>
        <span className="text-xs text-muted-foreground ml-auto">
          {filter === "strongest"
            ? "Top 3 by composite"
            : filter === "weakest"
              ? "Bottom 3 by composite"
              : "Top 3 + bottom 3"}
        </span>
      </div>

      {/* Currency cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 mb-6">
        {cardList.map((c, i) => (
          <CurrencyCard
            key={c.ccy}
            ccy={c.ccy}
            score={c.score}
            attribution={c.attribution}
            rank={filter === "weakest" ? ranked.length - i : i + 1}
          />
        ))}
      </div>

      {/* Pillar legend */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mb-4 text-xs text-muted-foreground">
        <span className="uppercase tracking-widest">Pillars:</span>
        {PILLARS.map((p) => (
          <span key={p} className="flex items-center gap-1.5">
            <span className={`inline-block w-3 h-3 ${PILLAR_SWATCH[p]}`} />
            {p}
          </span>
        ))}
      </div>

      {/* Snapshot + diff */}
      <div className="flex items-center gap-2 mb-4">
        <button onClick={() => { const snap = Object.fromEntries(ranked.map((c) => [c.ccy, c.score])); localStorage.setItem("currency-strength-snapshot", JSON.stringify(snap)); setSnapshot(snap); }} className="text-xs border border-border px-3 py-1.5 text-muted-foreground hover:text-foreground hover:border-foreground transition-colors">
          Save snapshot
        </button>
        {snapshot && (
          <span className="text-xs text-muted-foreground">
            {Object.entries(snapshot).filter(([ccy, v]) => { const cur = ranked.find((r) => r.ccy === ccy)?.score; return cur != null && Math.abs(cur - v) > 0.05; }).length} currencies changed since snapshot
          </span>
        )}
      </div>

      {/* Full rankings table */}
      <div className="border border-border bg-card">
        <div className="grid grid-cols-8 bg-muted/30 border-b border-border">
          <div className="px-3 py-2 text-[10px] uppercase tracking-widest text-muted-foreground">
            Currency
          </div>
          <div className="px-3 py-2 text-[10px] uppercase tracking-widest text-muted-foreground">
            Composite
          </div>
          {PILLARS.map((p) => (
            <div
              key={p}
              className="px-3 py-2 text-[10px] uppercase tracking-widest text-muted-foreground"
            >
              {p.slice(0, 4)}
            </div>
          ))}
        </div>
        {ranked.map((c) => (
          <div
            key={c.ccy}
            className="grid grid-cols-8 border-b border-border last:border-b-0 hover:bg-muted/20"
          >
            <div className="px-3 py-2.5 font-serif text-sm text-foreground">
              {c.ccy}
            </div>
            <div
              className={`px-3 py-2.5 font-tabular text-sm ${scoreClass(c.score)}`}
            >
              {fmt(c.score)}
            </div>
            {PILLARS.map((p) => (
              <div
                key={p}
                className={`px-3 py-2.5 font-tabular text-sm ${scoreClass(
                  c.attribution[p],
                )}`}
              >
                {fmt(c.attribution[p], 2)}
              </div>
            ))}
          </div>
        ))}
      </div>

      <p className="text-xs text-muted-foreground mt-3">
        Composite = 0.33·Monetary + 0.26·Inflation + 0.24·Growth + 0.18·Sentiment
        (no liquidity pillar — no live source). Last updated:{" "}
        <span className="font-tabular">{data.timestamp}</span>
      </p>
    </div>
  );
}

export default CurrencyStrengthPage;
