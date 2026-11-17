"use client";

// ─── A/B Prompt Variant Comparison page ─────────────────────────────────────
//
// Surfaces the `QmAiBriefing.promptVariant` + `userRating` columns that
// Task 1 added to the schema but never wired to a UI. The page lets the
// user run all three variants (concise / balanced / detailed) on the same
// macro snapshot in parallel, compare the briefings side-by-side, rate
// each one, and see how the variants have performed historically.
//
// Three sections:
//   1. Run side-by-side  — lens + question + "Run all 3 variants" button.
//                          Fires three POST /api/quant-macro/ai-brief calls
//                          in parallel (one per variant) and shows per-variant
//                          loading state.
//   2. Side-by-side      — 3-column comparison: regime label + confidence,
//                          briefing markdown, setup count, token estimate,
//                          per-column 5-star rating widget (PATCHes the row).
//   3. Performance       — aggregation table (count / avg rating / avg conf /
//                          avg setups per variant), an SVG bar chart of avg
//                          user rating, and a "best variant so far" callout.
//
// The aggregation data comes from GET /api/quant-macro/ai-brief/variants,
// which calls `aggregateBriefingsByVariant()` — a single findMany + reduce
// over the lightweight columns (no LLM, no joins).

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Loader2,
  Sparkles,
  Star,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  Columns,
  Trophy,
  RotateCcw,
  ExternalLink,
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import ReactMarkdown from "react-markdown";

// ─── Types (mirror the API + persist layer shapes) ──────────────────────────

type LensId =
  | "general"
  | "risk"
  | "carry"
  | "commodity"
  | "em"
  | "positioning";

type PromptVariant = "concise" | "balanced" | "detailed";

interface LensDef {
  id: LensId;
  label: string;
  blurb: string;
}

const LENSES: LensDef[] = [
  { id: "general", label: "General Macro", blurb: "Full-spectrum macro read." },
  { id: "risk", label: "Risk On/Off", blurb: "Regime & tripwires." },
  { id: "carry", label: "Carry & Rates", blurb: "Rate differentials, CB bias." },
  { id: "commodity", label: "Commodity Bloc", blurb: "AUD/CAD/NZD/NOK vs commodities." },
  { id: "em", label: "Emerging Markets", blurb: "EM FX stress, USD, flows." },
  { id: "positioning", label: "Positioning & COT", blurb: "CFTC extremes, squeeze risk." },
];

const VARIANT_DEFS: {
  id: PromptVariant;
  label: string;
  blurb: string;
  accent: string;
}[] = [
  {
    id: "concise",
    label: "Concise",
    blurb: "Terse bullets. Skim-friendly.",
    accent: "border-amber-500/50",
  },
  {
    id: "balanced",
    label: "Balanced",
    blurb: "Default synthesis. Sectioned.",
    accent: "border-primary/50",
  },
  {
    id: "detailed",
    label: "Detailed",
    blurb: "Long-form, citations.",
    accent: "border-emerald-500/50",
  },
];

interface RegimeClassification {
  primary: string;
  secondary: string;
  confidence: number;
  narrative: string;
}

interface BriefingResult {
  id: string | null;
  lens: LensId;
  question: string;
  dataSource: "live" | "sample";
  snapshotAt: string;
  regime: RegimeClassification;
  setups: unknown[] | { pair: string }[];
  briefing: string;
  modelUsed: string;
  totalMs?: number;
  promptVariant?: PromptVariant;
  totalTokens?: number;
}

interface VariantRunState {
  loading: boolean;
  error: string | null;
  result: BriefingResult | null;
  rating: number | null;
  ratingSaving: boolean;
}

type VariantRunMap = Record<PromptVariant, VariantRunState>;

interface VariantAggregationRow {
  promptVariant: string;
  count: number;
  ratedCount: number;
  avgUserRating: number | null;
  avgRegimeConfidence: number | null;
  avgSetupsExtracted: number | null;
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function regimeColor(label: string): string {
  if (label === "RISK_ON") return "text-positive";
  if (label === "RISK_OFF") return "text-negative";
  if (label === "TRANSITION") return "text-amber-500";
  return "text-foreground";
}

function confidenceColor(c: number): string {
  if (c >= 70) return "text-positive";
  if (c >= 45) return "text-amber-500";
  return "text-negative";
}

const INITIAL_RUN_STATE: VariantRunState = {
  loading: false,
  error: null,
  result: null,
  rating: null,
  ratingSaving: false,
};

function makeInitialRunMap(): VariantRunMap {
  return {
    concise: { ...INITIAL_RUN_STATE },
    balanced: { ...INITIAL_RUN_STATE },
    detailed: { ...INITIAL_RUN_STATE },
  };
}

// ─── Markdown component map (mirrors AiAnalysisPage styling) ────────────────

const mdComponents = {
  h1: ({ children }: any) => (
    <h3 className="font-serif text-base text-foreground mt-4 mb-2 first:mt-0">{children}</h3>
  ),
  h2: ({ children }: any) => (
    <h3 className="font-serif text-base text-foreground mt-4 mb-2 first:mt-0">{children}</h3>
  ),
  h3: ({ children }: any) => (
    <h4 className="font-serif text-sm text-foreground mt-3 mb-1.5 first:mt-0">{children}</h4>
  ),
  p: ({ children }: any) => (
    <p className="text-[13px] text-foreground leading-relaxed mb-2.5">{children}</p>
  ),
  ul: ({ children }: any) => (
    <ul className="text-[13px] text-foreground space-y-1 mb-2.5 list-disc list-inside">{children}</ul>
  ),
  ol: ({ children }: any) => (
    <ol className="text-[13px] text-foreground space-y-1 mb-2.5 list-decimal list-inside">{children}</ol>
  ),
  li: ({ children }: any) => <li className="text-foreground leading-relaxed">{children}</li>,
  strong: ({ children }: any) => (
    <strong className="font-semibold text-foreground">{children}</strong>
  ),
  em: ({ children }: any) => <em className="text-muted-foreground">{children}</em>,
  code: ({ children }: any) => (
    <code className="font-serif text-[11px] bg-muted/60 px-1 py-0.5 text-foreground">{children}</code>
  ),
  blockquote: ({ children }: any) => (
    <blockquote className="border-l-2 border-primary pl-3 italic text-muted-foreground mb-2.5">
      {children}
    </blockquote>
  ),
  hr: () => <hr className="border-border my-3" />,
  a: ({ children, href }: any) => (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="text-primary underline underline-offset-2"
    >
      {children}
    </a>
  ),
};

// ─── 5-star rating widget ───────────────────────────────────────────────────

function StarRating({
  value,
  onChange,
  disabled,
  size = 16,
}: {
  value: number | null;
  onChange: (n: number | null) => void;
  disabled?: boolean;
  size?: number;
}) {
  return (
    <div className="flex items-center gap-1">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          onClick={() => onChange(n)}
          disabled={disabled}
          className="p-0.5 disabled:opacity-60"
          title={`${n} star${n > 1 ? "s" : ""}`}
          aria-label={`Rate ${n} star${n > 1 ? "s" : ""}`}
        >
          <Star
            size={size}
            className={cn(
              "transition-colors",
              value != null && n <= value
                ? "fill-amber-400 text-amber-400"
                : "text-muted-foreground hover:text-amber-400"
            )}
          />
        </button>
      ))}
      {value != null && (
        <button
          type="button"
          onClick={() => onChange(null)}
          disabled={disabled}
          className="text-[11px] text-muted-foreground hover:text-foreground underline underline-offset-2 ml-1"
        >
          clear
        </button>
      )}
    </div>
  );
}

// ─── Per-variant column in the side-by-side comparison ──────────────────────

function VariantColumn({
  variant,
  state,
  onRate,
}: {
  variant: (typeof VARIANT_DEFS)[number];
  state: VariantRunState;
  onRate: (rating: number | null) => void;
}) {
  const { loading, error, result, rating, ratingSaving } = state;

  return (
    <div
      className={cn(
        "flex flex-col border bg-card",
        variant.accent,
        "min-w-0"
      )}
    >
      {/* column header */}
      <div className="px-3 py-2.5 border-b border-border bg-background/50">
        <div className="flex items-center gap-2">
          <span className="font-serif text-base text-foreground">
            {variant.label}
          </span>
          <code className="font-serif text-[10px] text-muted-foreground bg-muted/60 px-1 py-0.5">
            {variant.id}
          </code>
        </div>
        <p className="text-[10px] text-muted-foreground mt-0.5">{variant.blurb}</p>
      </div>

      {/* body */}
      <div className="p-3 flex-1 flex flex-col gap-3">
        {loading && (
          <div className="flex flex-col items-center justify-center py-10 text-center gap-2">
            <Loader2 size={18} className="animate-spin text-muted-foreground" />
            <p className="text-[11px] text-muted-foreground">
              Running multi-pass pipeline…
            </p>
            <p className="text-[10px] text-muted-foreground/70">
              Pattern discovery → regime → validation → synthesis. ~20-40s.
            </p>
          </div>
        )}

        {!loading && error && (
          <div className="border border-destructive/40 bg-destructive/5 p-3 text-center">
            <AlertTriangle
              size={14}
              className="text-destructive mx-auto mb-1.5"
            />
            <p className="text-[11px] text-foreground font-medium mb-0.5">
              Pipeline failed
            </p>
            <p className="text-[10px] text-muted-foreground break-words">
              {error}
            </p>
          </div>
        )}

        {!loading && !error && !result && (
          <div className="flex flex-col items-center justify-center py-10 text-center gap-1.5">
            <Sparkles
              size={16}
              className="text-muted-foreground/60"
            />
            <p className="text-[11px] text-muted-foreground">
              No run yet for this variant.
            </p>
            <p className="text-[10px] text-muted-foreground/70">
              Hit &ldquo;Run all 3 variants&rdquo; above.
            </p>
          </div>
        )}

        {!loading && !error && result && (
          <>
            {/* regime + confidence */}
            <div className="border border-border bg-background/40 p-2.5">
              <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1">
                Regime
              </p>
              <div className="flex items-baseline justify-between gap-2">
                <span
                  className={cn(
                    "font-serif text-base",
                    regimeColor(result.regime.primary)
                  )}
                >
                  {result.regime.primary}
                </span>
                <span className="text-right">
                  <span className="text-[9px] uppercase tracking-widest text-muted-foreground">
                    Conf
                  </span>
                  <span
                    className={cn(
                      "font-serif text-sm ml-1",
                      confidenceColor(result.regime.confidence)
                    )}
                  >
                    {result.regime.confidence}
                  </span>
                </span>
              </div>
              {result.regime.secondary && (
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  {result.regime.secondary}
                </p>
              )}
            </div>

            {/* briefing markdown */}
            <div className="border border-border bg-background/40 p-3 flex-1 min-h-0 overflow-y-auto max-h-[460px]">
              <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1.5">
                Briefing
              </p>
              {result.briefing ? (
                <div className="prose-onspace max-w-none">
                  <ReactMarkdown components={mdComponents}>
                    {result.briefing}
                  </ReactMarkdown>
                </div>
              ) : (
                <p className="text-[11px] text-muted-foreground italic">
                  (no briefing text)
                </p>
              )}
            </div>

            {/* metrics row */}
            <div className="grid grid-cols-3 gap-2">
              <div className="border border-border bg-background/40 p-2 text-center">
                <p className="text-[9px] uppercase tracking-widest text-muted-foreground">
                  Setups
                </p>
                <p className="font-serif text-sm text-foreground">
                  {Array.isArray(result.setups) ? result.setups.length : 0}
                </p>
              </div>
              <div className="border border-border bg-background/40 p-2 text-center">
                <p className="text-[9px] uppercase tracking-widest text-muted-foreground">
                  Tokens
                </p>
                <p className="font-serif text-sm text-foreground">
                  {result.totalTokens != null
                    ? result.totalTokens.toLocaleString()
                    : "—"}
                </p>
              </div>
              <div className="border border-border bg-background/40 p-2 text-center">
                <p className="text-[9px] uppercase tracking-widest text-muted-foreground">
                  Time
                </p>
                <p className="font-serif text-sm text-foreground">
                  {result.totalMs != null ? `${(result.totalMs / 1000).toFixed(1)}s` : "—"}
                </p>
              </div>
            </div>

            {/* rating */}
            <div className="border border-border bg-background/40 p-2.5">
              <div className="flex items-center gap-2 flex-wrap">
                <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
                  Rate this
                </p>
                <StarRating
                  value={rating}
                  onChange={onRate}
                  disabled={ratingSaving || !result.id}
                  size={14}
                />
                {ratingSaving && (
                  <Loader2
                    size={11}
                    className="animate-spin text-muted-foreground"
                  />
                )}
                {!result.id && (
                  <span className="text-[10px] text-muted-foreground italic ml-auto">
                    not saved
                  </span>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ─── Aggregation table ──────────────────────────────────────────────────────

function fmtNum(n: number | null | undefined, digits = 2): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  return n.toFixed(digits);
}

function VariantTable({ rows }: { rows: VariantAggregationRow[] }) {
  if (rows.length === 0) {
    return (
      <div className="border border-dashed border-border bg-card/50 p-6 text-center">
        <p className="text-xs text-muted-foreground">
          No briefings persisted yet. Run a side-by-side comparison to start
          collecting data.
        </p>
      </div>
    );
  }
  return (
    <div className="border border-border bg-card overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-background/50 border-b border-border">
          <tr>
            <th className="text-left px-3 py-2 text-[10px] uppercase tracking-widest text-muted-foreground font-medium">
              Variant
            </th>
            <th className="text-right px-3 py-2 text-[10px] uppercase tracking-widest text-muted-foreground font-medium">
              Count
            </th>
            <th className="text-right px-3 py-2 text-[10px] uppercase tracking-widest text-muted-foreground font-medium">
              Rated
            </th>
            <th className="text-right px-3 py-2 text-[10px] uppercase tracking-widest text-muted-foreground font-medium">
              Avg ★
            </th>
            <th className="text-right px-3 py-2 text-[10px] uppercase tracking-widest text-muted-foreground font-medium">
              Avg Conf
            </th>
            <th className="text-right px-3 py-2 text-[10px] uppercase tracking-widest text-muted-foreground font-medium">
              Avg Setups
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((r) => (
            <tr key={r.promptVariant} className="hover:bg-foreground/4">
              <td className="px-3 py-2">
                <code className="font-serif text-xs text-foreground bg-muted/60 px-1.5 py-0.5">
                  {r.promptVariant}
                </code>
              </td>
              <td className="px-3 py-2 text-right font-serif text-foreground">
                {r.count}
              </td>
              <td className="px-3 py-2 text-right font-serif text-muted-foreground">
                {r.ratedCount}
              </td>
              <td
                className={cn(
                  "px-3 py-2 text-right font-serif",
                  r.avgUserRating != null
                    ? "text-amber-500"
                    : "text-muted-foreground"
                )}
              >
                {fmtNum(r.avgUserRating)}
              </td>
              <td className="px-3 py-2 text-right font-serif text-foreground">
                {fmtNum(r.avgRegimeConfidence, 0)}
              </td>
              <td className="px-3 py-2 text-right font-serif text-foreground">
                {fmtNum(r.avgSetupsExtracted, 1)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ─── SVG bar chart of avg user rating per variant ───────────────────────────

function RatingBarChart({ rows }: { rows: VariantAggregationRow[] }) {
  // Filter to the 3 known variants, in fixed display order.
  const order: PromptVariant[] = ["concise", "balanced", "detailed"];
  const known = order
    .map((v) => rows.find((r) => r.promptVariant === v))
    .filter((r): r is VariantAggregationRow => !!r);

  if (known.length === 0 || known.every((r) => r.avgUserRating == null)) {
    return (
      <div className="border border-dashed border-border bg-card/50 p-6 text-center">
        <p className="text-xs text-muted-foreground">
          Rate a few briefings to populate the avg-rating chart.
        </p>
      </div>
    );
  }

  const W = 360;
  const H = 160;
  const padX = 36;
  const padY = 24;
  const innerW = W - padX * 2;
  const innerH = H - padY * 2;
  const barW = innerW / known.length - 12;
  const maxRating = 5;

  const ticks = [0, 1, 2, 3, 4, 5];
  const y = (val: number) => padY + innerH - (val / maxRating) * innerH;

  return (
    <div className="border border-border bg-card p-4">
      <p className="text-[11px] uppercase tracking-widest text-muted-foreground mb-3">
        Avg user rating (1-5)
      </p>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-auto max-w-[420px]"
        role="img"
        aria-label="Bar chart of average user rating per prompt variant"
      >
        {/* y-axis grid lines */}
        {ticks.map((t) => (
          <g key={t}>
            <line
              x1={padX}
              x2={W - padX}
              y1={y(t)}
              y2={y(t)}
              stroke="currentColor"
              strokeOpacity={0.1}
              strokeWidth={1}
            />
            <text
              x={padX - 6}
              y={y(t) + 3}
              textAnchor="end"
              fontSize={9}
              fill="currentColor"
              fillOpacity={0.5}
              fontFamily="monospace"
            >
              {t.toFixed(0)}
            </text>
          </g>
        ))}
        {/* bars */}
        {known.map((r, i) => {
          const val = r.avgUserRating ?? 0;
          const barH = (val / maxRating) * innerH;
          const x = padX + i * (barW + 12) + 6;
          const barY = padY + innerH - barH;
          const hasRating = r.avgUserRating != null;
          return (
            <g key={r.promptVariant}>
              <rect
                x={x}
                y={barY}
                width={barW}
                height={Math.max(0, barH)}
                fill={hasRating ? "currentColor" : "transparent"}
                stroke="currentColor"
                strokeOpacity={hasRating ? 0 : 0.4}
                strokeWidth={1}
                className={hasRating ? "text-primary" : "text-muted-foreground"}
                fillOpacity={hasRating ? 0.7 : 0}
              />
              {hasRating && (
                <text
                  x={x + barW / 2}
                  y={barY - 4}
                  textAnchor="middle"
                  fontSize={10}
                  fill="currentColor"
                  className="text-foreground"
                  fontFamily="monospace"
                >
                  {val.toFixed(2)}
                </text>
              )}
              <text
                x={x + barW / 2}
                y={H - padY + 14}
                textAnchor="middle"
                fontSize={10}
                fill="currentColor"
                fillOpacity={0.7}
                fontFamily="monospace"
              >
                {r.promptVariant.slice(0, 8)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

// ─── Best variant callout ───────────────────────────────────────────────────

function BestVariantCallout({ rows }: { rows: VariantAggregationRow[] }) {
  // Pick the variant with the highest avg user rating, requiring at least
  // 2 rated briefings to avoid declaring a winner off a single data point.
  const eligible = rows.filter(
    (r) =>
      r.avgUserRating != null &&
      r.ratedCount >= 2 &&
      r.promptVariant !== "(unset)"
  );
  if (eligible.length === 0) {
    return (
      <div className="border border-border bg-card p-4">
        <div className="flex items-center gap-2 mb-1">
          <Trophy size={14} className="text-muted-foreground/60" />
          <p className="text-[11px] uppercase tracking-widest text-muted-foreground">
            Best variant so far
          </p>
        </div>
        <p className="text-sm text-muted-foreground">
          Not enough rated briefings yet — rate at least 2 briefings per
          variant (across any variants you like) to declare a winner.
        </p>
      </div>
    );
  }
  const best = eligible.reduce((a, b) =>
    (b.avgUserRating ?? 0) > (a.avgUserRating ?? 0) ? b : a
  );
  return (
    <div className="border border-amber-500/40 bg-amber-500/5 p-4">
      <div className="flex items-center gap-2 mb-1">
        <Trophy size={14} className="text-amber-500" />
        <p className="text-[11px] uppercase tracking-widest text-amber-600 dark:text-amber-400">
          Best variant so far
        </p>
      </div>
      <p className="text-sm text-foreground">
        <code className="font-serif text-xs bg-muted/60 px-1.5 py-0.5 mr-1">
          {best.promptVariant}
        </code>
        with an average rating of{" "}
        <span className="font-serif text-amber-500">
          {best.avgUserRating?.toFixed(2)}
        </span>
        {" ★ "}across{" "}
        <span className="font-serif">{best.ratedCount}</span> rated briefing
        {best.ratedCount === 1 ? "" : "s"} (out of{" "}
        <span className="font-serif">{best.count}</span> total).
      </p>
    </div>
  );
}

// ─── Page ───────────────────────────────────────────────────────────────────

export function VariantsPage() {
  const { toast } = useToast();

  const [lens, setLens] = useState<LensId>("general");
  const [question, setQuestion] = useState("");
  const [runMap, setRunMap] = useState<VariantRunMap>(makeInitialRunMap);
  const [runningAny, setRunningAny] = useState(false);

  const [agg, setAgg] = useState<VariantAggregationRow[]>([]);
  const [aggLoading, setAggLoading] = useState(false);
  const [aggError, setAggError] = useState<string | null>(null);
  const [aggRefreshKey, setAggRefreshKey] = useState(0);

  const runIdRef = useRef(0);

  // ─── Load aggregation ─────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    setAggLoading(true);
    setAggError(null);
    fetch("/api/quant-macro/ai-brief/variants", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (cancelled) return;
        setAgg(json.items ?? []);
      })
      .catch((e: any) => {
        if (cancelled) return;
        setAggError(e instanceof Error ? e.message : "failed to load aggregation");
      })
      .finally(() => {
        if (!cancelled) setAggLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [aggRefreshKey]);

  // ─── Run a single variant ─────────────────────────────────────────────
  async function runOneVariant(variant: PromptVariant, runId: number) {
    setRunMap((prev) => ({
      ...prev,
      [variant]: {
        ...prev[variant],
        loading: true,
        error: null,
        result: null,
        rating: null,
      },
    }));
    try {
      const res = await fetch("/api/quant-macro/ai-brief", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lens,
          question: question.trim() || undefined,
          promptVariant: variant,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error || `API ${res.status}`);
      }
      if (runId !== runIdRef.current) return; // stale
      setRunMap((prev) => ({
        ...prev,
        [variant]: {
          ...prev[variant],
          loading: false,
          error: null,
          result: json as BriefingResult,
          rating: null,
        },
      }));
    } catch (e: unknown) {
      if (runId !== runIdRef.current) return;
      setRunMap((prev) => ({
        ...prev,
        [variant]: {
          ...prev[variant],
          loading: false,
          error: e instanceof Error ? e.message : "Pipeline failed",
          result: null,
          rating: null,
        },
      }));
    }
  }

  // ─── Run all 3 variants in parallel ───────────────────────────────────
  async function runAll() {
    if (runningAny) return;
    runIdRef.current += 1;
    const runId = runIdRef.current;
    setRunningAny(true);
    setRunMap(makeInitialRunMap());
    try {
      await Promise.allSettled([
        runOneVariant("concise", runId),
        runOneVariant("balanced", runId),
        runOneVariant("detailed", runId),
      ]);
    } finally {
      if (runId === runIdRef.current) {
        setRunningAny(false);
        // Refresh aggregation after the runs settle so any newly-rated
        // briefings show up in the table.
        setAggRefreshKey((k) => k + 1);
      }
    }
  }

  // ─── Rate a briefing (PATCH /api/quant-macro/ai-brief/[id]) ──────────
  async function rateVariant(variant: PromptVariant, rating: number | null) {
    const cur = runMap[variant];
    if (!cur.result?.id) return;
    // Optimistic update
    setRunMap((prev) => ({
      ...prev,
      [variant]: { ...prev[variant], rating, ratingSaving: true },
    }));
    try {
      const res = await fetch(
        `/api/quant-macro/ai-brief/${cur.result.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ rating }),
        }
      );
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j?.error || `HTTP ${res.status}`);
      }
      toast({
        title: "Rating saved",
        description: (
          <span>
            <code className="font-serif">{variant}</code> ·{" "}
            {rating == null ? "cleared" : `${rating}★`}
          </span>
        ),
        duration: 2500,
      });
      // Refresh aggregation so the avg rating updates.
      setAggRefreshKey((k) => k + 1);
    } catch (e: unknown) {
      toast({
        title: "Rating failed",
        description: e instanceof Error ? e.message : "Network error",
        variant: "destructive",
        duration: 4000,
      });
      // Roll back
      setRunMap((prev) => ({
        ...prev,
        [variant]: { ...prev[variant], rating: cur.rating },
      }));
    } finally {
      setRunMap((prev) => ({
        ...prev,
        [variant]: { ...prev[variant], ratingSaving: false },
      }));
    }
  }

  // ─── Aggregate stats ──────────────────────────────────────────────────
  const totalRated = useMemo(
    () => agg.reduce((s, r) => s + r.ratedCount, 0),
    [agg]
  );
  const totalBriefings = useMemo(
    () => agg.reduce((s, r) => s + r.count, 0),
    [agg]
  );

  // ─── Render ───────────────────────────────────────────────────────────
  return (
    <div className="p-6 max-w-7xl">
      {/* header */}
      <div className="mb-6">
        <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
          Quant Macro
        </p>
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <h1 className="font-serif text-2xl md:text-3xl text-foreground">
              A/B Prompt Variants
            </h1>
            <p className="text-sm text-muted-foreground mt-2 max-w-2xl">
              Run the multi-pass pipeline with three different synthesis
              prompt styles in parallel, compare them side-by-side, rate
              each one, and watch which variant wins over time.
            </p>
          </div>
          <div className="flex items-center gap-2 text-[10px] uppercase tracking-wider">
            <span className="px-1.5 py-0.5 border border-border text-muted-foreground">
              {totalBriefings} briefings
            </span>
            <span className="px-1.5 py-0.5 border border-border text-muted-foreground">
              {totalRated} rated
            </span>
          </div>
        </div>
      </div>

      {/* ── Section 1: Run side-by-side ── */}
      <section className="mb-6">
        <div className="border border-border bg-card p-4 md:p-5">
          <div className="flex items-center gap-2 mb-4">
            <Columns size={14} className="text-muted-foreground" />
            <h2 className="font-serif text-base text-foreground">
              Run side-by-side
            </h2>
            <span className="text-[10px] uppercase tracking-wider text-muted-foreground ml-auto">
              3 parallel pipeline runs
            </span>
          </div>

          {/* lens selector */}
          <div className="mb-4">
            <label className="block text-[11px] uppercase tracking-widest text-muted-foreground mb-2">
              Analysis lens
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {LENSES.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => setLens(l.id)}
                  disabled={runningAny}
                  className={cn(
                    "text-left px-3 py-2 border transition-colors",
                    lens === l.id
                      ? "border-primary bg-primary/5"
                      : "border-border hover:border-foreground/40",
                    runningAny && "opacity-60 cursor-not-allowed"
                  )}
                >
                  <p className="text-xs font-medium text-foreground">
                    {l.label}
                  </p>
                  <p className="text-[10px] text-muted-foreground mt-0.5">
                    {l.blurb}
                  </p>
                </button>
              ))}
            </div>
          </div>

          {/* question */}
          <div className="mb-4">
            <label className="block text-[11px] uppercase tracking-widest text-muted-foreground mb-2">
              Optional focus / question
            </label>
            <textarea
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              rows={2}
              placeholder="e.g. Focus on JPY pairs, or What's the best risk-off setup?"
              className="w-full border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary resize-y"
              disabled={runningAny}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  runAll();
                }
              }}
            />
          </div>

          {/* run button */}
          <div className="flex items-center gap-3 flex-wrap">
            <button
              type="button"
              onClick={runAll}
              disabled={runningAny}
              className={cn(
                "inline-flex items-center gap-2 px-4 py-2 border text-sm font-medium",
                runningAny
                  ? "border-border text-muted-foreground cursor-wait"
                  : "border-primary bg-primary text-primary-foreground hover:opacity-90"
              )}
            >
              {runningAny ? (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  Running 3 variants…
                </>
              ) : (
                <>
                  <Sparkles size={14} />
                  Run all 3 variants
                </>
              )}
            </button>
            {!runningAny && (
              <span className="text-[11px] text-muted-foreground">
                ⌘/Ctrl + Enter to run
              </span>
            )}
            {!runningAny &&
              (runMap.concise.result ||
                runMap.balanced.result ||
                runMap.detailed.result) && (
                <button
                  type="button"
                  onClick={() => setRunMap(makeInitialRunMap())}
                  className="inline-flex items-center gap-1.5 px-3 py-2 border border-border text-xs text-muted-foreground hover:text-foreground hover:border-foreground transition-colors"
                  title="Clear results"
                >
                  <RotateCcw size={12} />
                  Clear
                </button>
              )}
          </div>
        </div>
      </section>

      {/* ── Section 2: Side-by-side comparison ── */}
      <section className="mb-6">
        <div className="flex items-center gap-2 mb-3">
          <Columns size={14} className="text-muted-foreground" />
          <h2 className="font-serif text-base text-foreground">
            Side-by-side comparison
          </h2>
          <span className="text-[10px] uppercase tracking-wider text-muted-foreground ml-auto">
            concise · balanced · detailed
          </span>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
          {VARIANT_DEFS.map((v) => (
            <VariantColumn
              key={v.id}
              variant={v}
              state={runMap[v.id]}
              onRate={(rating) => rateVariant(v.id, rating)}
            />
          ))}
        </div>
        <p className="text-[10px] text-muted-foreground mt-2">
          Tokens are a best-effort heuristic (~4 chars/token) since Gemini&apos;s
          usageMetadata isn&apos;t surfaced by the shared client. Time is the
          full pipeline wall-clock. Ratings PATCH the underlying briefing row.
        </p>
      </section>

      {/* ── Section 3: Variant performance over time ── */}
      <section className="mb-6">
        <div className="flex items-center gap-2 mb-3">
          <Trophy size={14} className="text-muted-foreground" />
          <h2 className="font-serif text-base text-foreground">
            Variant performance over time
          </h2>
          <button
            type="button"
            onClick={() => setAggRefreshKey((k) => k + 1)}
            disabled={aggLoading}
            className="ml-auto text-muted-foreground hover:text-foreground disabled:opacity-50"
            title="Refresh aggregation"
          >
            <RefreshCw
              size={12}
              className={aggLoading ? "animate-spin" : ""}
            />
          </button>
        </div>

        {aggError && (
          <div className="border border-destructive/40 bg-destructive/5 p-3 mb-3 flex items-start gap-2">
            <AlertTriangle
              size={14}
              className="text-destructive mt-0.5 shrink-0"
            />
            <p className="text-xs text-foreground">{aggError}</p>
          </div>
        )}

        <div className="grid lg:grid-cols-2 gap-3 mb-3">
          <VariantTable rows={agg} />
          <RatingBarChart rows={agg} />
        </div>

        <BestVariantCallout rows={agg} />

        <p className="text-[10px] text-muted-foreground mt-3">
          Aggregation pulls every persisted briefing, buckets by{" "}
          <code className="font-serif bg-muted/60 px-1">promptVariant</code>,
          and computes the means. Rows without a{" "}
          <code className="font-serif bg-muted/60 px-1">promptVariant</code>{" "}
          (legacy rows from before the A/B loop shipped) bucket as{" "}
          <code className="font-serif bg-muted/60 px-1">(unset)</code> so they
          don&apos;t contaminate the three real variants.
        </p>
      </section>

      {/* ── Footer note ── */}
      <p className="text-[11px] text-muted-foreground border-t border-border pt-3 flex items-center gap-1.5">
        <CheckCircle2 size={11} className="text-positive" />
        A/B learning loop is live — your ratings train the comparison.
        <a
          href="https://aistudio.google.com/app/apikey"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-0.5 text-primary underline underline-offset-2 ml-auto"
        >
          Gemini key
          <ExternalLink size={10} />
        </a>
      </p>
    </div>
  );
}

export default VariantsPage;
