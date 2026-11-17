"use client";

// ─── FractalRegimesPage ──────────────────────────────────────────────────────
//
// Quant Macro → "Fractal Regimes" tab.
//
// Renders the live 2-state Markov regime snapshot for 8 macro assets (SP500,
// GOLD, BTC, TLT, EURUSD, DXY, META, VIX) with:
//   • VIX regime banner (LOW_VIX / NORMAL / ELEVATED / FEAR + Santa filter)
//   • Per-asset regime cards (8 cards in a responsive grid)
//     - Bull probability + regime label + dynamic Kelly badge
//     - 90-day bull-prob sparkline
//     - Transition probabilities (bull→bear, bear→bull)
//     - Expected regime durations
//     - Latest close + date
//   • Risk profile selector (conservative / moderate / aggressive)
//   • Refresh button (POST to /api/fractal/regimes)
//
// All data is LIVE (fetched from Yahoo via the TS port of statsmodels
// MarkovRegression). No Python micro-service, no iframe, no standalone HTML.
// UI uses HUBB's Frontend onspace design language (warm cream/charcoal,
// Fraunces serif, soft curves, shadcn/ui components).

import { useState, useCallback } from "react";
import type React from "react";
import type { JSX } from "react";
import {
  Activity,
  RefreshCw,
  Loader2,
  AlertCircle,
  TrendingUp,
  TrendingDown,
  Flame,
  Sparkles,
  Calendar,
  ChevronRight,
  ExternalLink,
} from "lucide-react";
import { useQuery, useMutation, useQueryClient, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cn } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import type {
  RegimeSnapshot,
  AssetRegime,
  RiskProfile,
} from "@/lib/fractal/regimes";
import type { RegimeLabel } from "@/lib/fractal/markov";

// ─── Types ───────────────────────────────────────────────────────────────────

interface FractalApiSnapshot extends RegimeSnapshot {
  // API may return { error: string } on failure — keep this optional
  error?: string;
}

// ─── Regime styling ─────────────────────────────────────────────────────────

const REGIME_STYLES: Record<
  RegimeLabel,
  { label: string; color: string; bg: string; border: string; chip: string }
> = {
  BULL: {
    label: "Bull",
    color: "text-emerald-600 dark:text-emerald-400",
    bg: "bg-emerald-500/10",
    border: "border-emerald-500/40",
    chip: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40",
  },
  BULL_LEAN: {
    label: "Bull Lean",
    color: "text-lime-600 dark:text-lime-400",
    bg: "bg-lime-500/10",
    border: "border-lime-500/40",
    chip: "bg-lime-500/15 text-lime-700 dark:text-lime-300 border-lime-500/40",
  },
  BEAR: {
    label: "Bear",
    color: "text-destructive",
    bg: "bg-destructive/10",
    border: "border-destructive/40",
    chip: "bg-destructive/15 text-destructive border-destructive/40",
  },
  TRANSITION: {
    label: "Transition",
    color: "text-amber-600 dark:text-amber-400",
    bg: "bg-amber-500/10",
    border: "border-amber-500/40",
    chip: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40",
  },
};

const VIX_REGIME_STYLES: Record<string, { label: string; chip: string }> = {
  LOW_VIX: { label: "Low VIX — Risk-On", chip: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40" },
  NORMAL: { label: "Normal", chip: "bg-muted text-muted-foreground border-border" },
  ELEVATED: { label: "Elevated — Reduce 25%", chip: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40" },
  FEAR: { label: "Fear — Reduce 50%", chip: "bg-destructive/15 text-destructive border-destructive/40" },
  NO_DATA: { label: "No Data", chip: "bg-muted text-muted-foreground border-border" },
};

const PROFILE_LABELS: Record<RiskProfile, string> = {
  conservative: "Conservative (10% cap)",
  moderate: "Moderate (25% cap)",
  aggressive: "Aggressive (50% cap)",
};

// ─── Sparkline ──────────────────────────────────────────────────────────────

function Sparkline({
  values,
  color,
  width = 200,
  height = 32,
}: {
  values: number[];
  color: string;
  width?: number;
  height?: number;
}) {
  if (!values || values.length < 2) {
    return <div className="text-[10px] text-muted-foreground italic">no history</div>;
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const pad = 2;
  const pts = values.map((v, i) => {
    const x = pad + (i / (values.length - 1)) * (width - pad * 2);
    // Invert Y (higher prob = top) + scale 0-100 → 0..height
    const y = pad + (1 - (v - min) / range) * (height - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  // 50% threshold line for visual reference
  const thresholdY = pad + (1 - (50 - min) / range) * (height - pad * 2);
  return (
    <svg
      width="100%"
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className="rounded"
    >
      {/* 50% reference line */}
      {thresholdY > pad && thresholdY < height - pad && (
        <line
          x1={pad}
          y1={thresholdY}
          x2={width - pad}
          y2={thresholdY}
          stroke="currentColor"
          strokeWidth={0.5}
          strokeDasharray="2,2"
          className="text-muted-foreground/40"
        />
      )}
      <polyline
        points={pts.join(" ")}
        fill="none"
        stroke={color}
        strokeWidth={1.5}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

// ─── Asset Regime Card ──────────────────────────────────────────────────────

function AssetRegimeCard({ asset }: { asset: AssetRegime }) {
  const style = asset.regime ? REGIME_STYLES[asset.regime] : null;
  const isBull = asset.regime === "BULL" || asset.regime === "BULL_LEAN";

  if (asset.status !== "ok" || !style) {
    return (
      <div className={cn("rounded-lg border border-border p-4 bg-card", asset.status === "fetch_failed" && "bg-destructive/5")}>
        <div className="flex items-center justify-between mb-2">
          <div>
            <div className="font-serif font-medium text-card-foreground">{asset.asset}</div>
            <div className="text-[10px] text-muted-foreground font-tabular">{asset.yahooSymbol}</div>
          </div>
          <Badge variant="outline" className="text-[10px] text-destructive border-destructive/40">
            {asset.status === "fetch_failed" ? "fetch failed" : asset.status === "insufficient_data" ? "low data" : "fit failed"}
          </Badge>
        </div>
        {asset.latest_close != null && (
          <div className="text-xs text-muted-foreground font-tabular">
            last: {asset.latest_close.toFixed(2)} · {asset.latest_date}
          </div>
        )}
        {asset.n_obs != null && (
          <div className="text-[10px] text-muted-foreground mt-1">{asset.n_obs} returns</div>
        )}
      </div>
    );
  }

  return (
    <div className={cn("rounded-lg border bg-card p-4 transition-colors", style.border, style.bg)}>
      <div className="flex items-start justify-between mb-2">
        <div>
          <div className="font-serif font-medium text-card-foreground leading-tight">{asset.asset}</div>
          <div className="text-[10px] text-muted-foreground font-tabular">{asset.yahooSymbol}</div>
        </div>
        <Badge variant="outline" className={cn("text-[10px] font-semibold uppercase", style.chip)}>
          {style.label}
        </Badge>
      </div>

      {/* Bull probability + sparkline */}
      <div className="mb-2">
        <div className="flex items-baseline gap-1.5">
          <span className={cn("font-tabular text-2xl font-semibold", style.color)}>
            {(asset.current_bull_prob_pct ?? 0).toFixed(1)}%
          </span>
          <span className="text-[10px] text-muted-foreground">bull prob</span>
        </div>
        {asset.bull_prob_history_90d && (
          <div className="mt-1">
            <Sparkline values={asset.bull_prob_history_90d} color={style.color === "text-emerald-600 dark:text-emerald-400" ? "#10b981" : style.color === "text-destructive" ? "#ef4444" : style.color === "text-lime-600 dark:text-lime-400" ? "#84cc16" : "#f59e0b"} />
          </div>
        )}
      </div>

      {/* Dynamic Kelly */}
      <div className="grid grid-cols-2 gap-2 text-[11px] mb-2">
        <div>
          <span className="text-muted-foreground">Kelly</span>
          <div className="font-tabular font-medium text-foreground">
            {(asset.dynamic_kelly_pct ?? 0).toFixed(2)}%
          </div>
        </div>
        <div>
          <span className="text-muted-foreground">Reduction</span>
          <div className={cn("font-tabular font-medium", (asset.kelly_reduction_pct ?? 0) > 30 ? "text-destructive" : "text-foreground")}>
            -{(asset.kelly_reduction_pct ?? 0).toFixed(1)}%
          </div>
        </div>
      </div>

      {/* Transition probabilities + durations */}
      <div className="text-[10px] text-muted-foreground space-y-0.5 pt-2 border-t border-border/60">
        <div className="flex justify-between font-tabular">
          <span>Bull→Bear</span>
          <span>{(asset.p_bull_to_bear ?? 0).toFixed(2)}%</span>
        </div>
        <div className="flex justify-between font-tabular">
          <span>Bear→Bull</span>
          <span>{(asset.p_bear_to_bull ?? 0).toFixed(2)}%</span>
        </div>
        <div className="flex justify-between font-tabular">
          <span>Bull dur</span>
          <span>{(asset.bull_expected_duration_days ?? 0).toFixed(1)}d</span>
        </div>
        <div className="flex justify-between font-tabular">
          <span>Bear dur</span>
          <span>{Number.isFinite(asset.bear_expected_duration_days ?? Infinity) ? (asset.bear_expected_duration_days ?? 0).toFixed(1) + "d" : "∞"}</span>
        </div>
      </div>

      {/* Latest close */}
      <div className="flex justify-between items-center text-[10px] text-muted-foreground mt-2 pt-2 border-t border-border/60 font-tabular">
        <span>{asset.latest_close != null ? asset.latest_close.toFixed(2) : "—"}</span>
        <span className="flex items-center gap-1">
          <Calendar className="h-2.5 w-2.5" />
          {asset.latest_date ?? "—"}
        </span>
      </div>
    </div>
  );
}

// ─── VIX Regime Banner ──────────────────────────────────────────────────────

function VixRegimeBanner({ snapshot }: { snapshot: FractalApiSnapshot }) {
  const vix = snapshot.vix_regime;
  const style = VIX_REGIME_STYLES[vix.regime] ?? VIX_REGIME_STYLES.NO_DATA;

  return (
    <Card className={cn("border-l-4", vix.regime === "FEAR" ? "border-l-destructive" : vix.regime === "ELEVATED" ? "border-l-amber-500" : vix.regime === "LOW_VIX" ? "border-l-emerald-500" : "border-l-border")}>
      <CardContent className="py-4 flex items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div>
            <div className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1">
              VIX Regime
            </div>
            <div className="flex items-baseline gap-2">
              <span className="font-tabular text-3xl font-semibold text-foreground">
                {vix.vix_level != null ? vix.vix_level.toFixed(2) : "—"}
              </span>
              <Badge variant="outline" className={cn("text-[10px] font-semibold uppercase", style.chip)}>
                {vix.regime}
              </Badge>
            </div>
          </div>
        </div>
        <div className="text-right">
          <div className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1">
            Santa Filter
          </div>
          <Badge variant="outline" className={cn("text-[10px] font-semibold uppercase", vix.santa_filter_pass ? "text-emerald-600 dark:text-emerald-400 border-emerald-500/40" : "text-destructive border-destructive/40")}>
            {vix.santa_filter_pass ? "PASS" : "FAIL"}
          </Badge>
        </div>
      </CardContent>
    </Card>
  );
}

// ─── Main page ──────────────────────────────────────────────────────────────

export function FractalRegimesPageInner(): React.JSX.Element {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [profile, setProfile] = useState<RiskProfile>("moderate");

  const query = useQuery<FractalApiSnapshot>({
    queryKey: ["fractal-regimes", profile],
    queryFn: async () => {
      const res = await fetch(`/api/fractal/regimes?profile=${profile}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
    refetchInterval: 5 * 60_000, // refresh every 5 min — regimes change slowly
    staleTime: 3 * 60_000,
  });

  const refreshMutation = useMutation<FractalApiSnapshot, Error, void>({
    mutationFn: async () => {
      const res = await fetch(`/api/fractal/regimes?profile=${profile}&force=1`, {
        method: "GET",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ["fractal-regimes", profile] });
      toast({
        title: "Fractal regimes refreshed",
        description: `Fitted ${data.assets?.length ?? 0} assets in ${data.fit_duration_ms ?? 0}ms`,
      });
    },
    onError: (err) => {
      toast({
        title: "Refresh failed",
        description: err.message,
        variant: "destructive",
      });
    },
  });

  const snapshot = query.data;

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-5">
      {/* ─── Header ─────────────────────────────────────────────────────── */}
      <div>
        <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
          Quant Macro · Fractal Regimes
        </p>
        <h1 className="font-serif text-display-md text-foreground flex items-center gap-2">
          Markov Regime Probabilities
          <Sparkles className="h-5 w-5 text-primary" />
        </h1>
        <p className="text-muted-foreground text-sm mt-1 max-w-3xl">
          Live 2-state Gaussian HMM fit per asset via Yahoo Finance bars. Each
          card shows the current bull-probability, dynamic Kelly sizing, transition
          matrix, and expected regime duration. Pure-TS port of{" "}
          <code className="text-[11px] bg-muted px-1 rounded">
            statsmodels.tsa.regime_switching.MarkovRegression
          </code>
          .
        </p>
      </div>

      {/* ─── Controls row ──────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-center gap-3">
        {/* Risk profile selector */}
        <div className="flex items-center gap-1.5 rounded-lg border border-border bg-card p-1">
          <span className="text-[10px] uppercase tracking-widest text-muted-foreground px-2">
            Profile
          </span>
          {(Object.keys(PROFILE_LABELS) as RiskProfile[]).map((p) => (
            <button
              key={p}
              onClick={() => setProfile(p)}
              className={cn(
                "text-xs px-3 py-1 rounded-md transition-colors",
                profile === p
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground hover:bg-accent"
              )}
            >
              {PROFILE_LABELS[p].split(" ")[0]}
            </button>
          ))}
        </div>

        {/* Refresh button */}
        <Button
          size="sm"
          variant="outline"
          onClick={() => refreshMutation.mutate()}
          disabled={refreshMutation.isPending || query.isFetching}
          className="gap-1.5"
        >
          {refreshMutation.isPending || query.isFetching ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Fitting…
            </>
          ) : (
            <>
              <RefreshCw className="h-3.5 w-3.5" />
              Force refresh
            </>
          )}
        </Button>

        {/* Snapshot metadata */}
        {snapshot && (
          <div className="text-[10px] text-muted-foreground font-tabular">
            {snapshot.source === "cached" ? "cached" : "live"} ·{" "}
            {snapshot.date} · {snapshot.fit_duration_ms ?? 0}ms ·{" "}
            {snapshot.assets.filter((a) => a.status === "ok").length}/{snapshot.assets.length} fit
          </div>
        )}

        <div className="ml-auto">
          <a
            href="/v8-backtest-lab/v21-snapshot/dashboard.html"
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs text-primary hover:underline flex items-center gap-1"
          >
            View Python V21 snapshot
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </div>

      {/* ─── Loading state ─────────────────────────────────────────────── */}
      {query.isLoading && (
        <div className="space-y-4">
          <Skeleton className="h-20 w-full" />
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <Skeleton key={i} className="h-56 w-full" />
            ))}
          </div>
        </div>
      )}

      {/* ─── Error state ───────────────────────────────────────────────── */}
      {query.isError && !query.isLoading && (
        <Card className="border-destructive/40">
          <CardContent className="py-6">
            <div className="flex items-start gap-3 text-sm">
              <AlertCircle className="h-5 w-5 text-destructive shrink-0 mt-0.5" />
              <div className="flex-1">
                <div className="font-medium text-destructive mb-1">
                  Failed to load fractal regimes
                </div>
                <div className="text-xs text-muted-foreground">
                  {query.error?.message || "Yahoo Finance may be rate-limiting or unreachable."}
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="mt-3"
                  onClick={() => query.refetch()}
                >
                  <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
                  Retry
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* ─── Snapshot content ──────────────────────────────────────────── */}
      {snapshot && !query.isLoading && !query.isError && (
        <>
          {/* VIX regime banner */}
          <VixRegimeBanner snapshot={snapshot} />

          {/* Warnings (if any assets failed) */}
          {snapshot.warnings && snapshot.warnings.length > 0 && (
            <div className="rounded-md border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
              <div className="flex items-center gap-1.5 mb-1">
                <AlertCircle className="h-3.5 w-3.5" />
                <span className="font-medium">
                  {snapshot.warnings.length} warning{snapshot.warnings.length > 1 ? "s" : ""}
                </span>
              </div>
              <ul className="list-disc list-inside space-y-0.5 ml-1">
                {snapshot.warnings.slice(0, 5).map((w, i) => (
                  <li key={i} className="opacity-90">{w}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Regime cards grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {snapshot.assets.map((asset) => (
              <AssetRegimeCard key={asset.asset} asset={asset} />
            ))}
          </div>

          {/* Methodology footer */}
          <Card>
            <CardHeader>
              <CardTitle className="text-sm flex items-center gap-2">
                <Activity className="h-4 w-4 text-primary" />
                Methodology
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-muted-foreground space-y-2 leading-relaxed">
              <p>
                <strong className="text-foreground">Algorithm:</strong> 2-state Gaussian Hidden
                Markov Model with regime-dependent means + variances. Fit via Baum-Welch EM
                (max 200 iterations, convergence tolerance 1e-6). Pure TypeScript — no Python,
                no statsmodels, no micro-service.
              </p>
              <p>
                <strong className="text-foreground">Data:</strong> 10 years of daily OHLCV bars
                from Yahoo Finance v8 chart API (same endpoint as HUBB&apos;s existing{" "}
                <code className="bg-muted px-1 rounded text-[10px]">yfinance-live</code> module).
                Log returns computed as <code className="bg-muted px-1 rounded text-[10px]">ln(close_t / close_&#123;t-1&#125;)</code>.
              </p>
              <p>
                <strong className="text-foreground">Bull/Bear classification:</strong> Bull = regime
                with higher fitted mean return. Regime labels: BULL (&gt;60% bull prob), BULL_LEAN
                (&gt;50%), BEAR (&gt;60% bear prob), TRANSITION (else).
              </p>
              <p>
                <strong className="text-foreground">Dynamic Kelly:</strong>{" "}
                <code className="bg-muted px-1 rounded text-[10px]">
                  base × (bull_prob × 1.0 + bear_prob × 0.4)
                </code>
                , with VIX overrides (FEAR = -50%, ELEVATED = -25%). Capped at the profile base
                (conservative 10%, moderate 25%, aggressive 50%).
              </p>
              <p>
                <strong className="text-foreground">Comparison:</strong> The{" "}
                <a
                  href="/v8-backtest-lab/v21-snapshot/dashboard.html"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary hover:underline inline-flex items-center gap-0.5"
                >
                  Python V21 snapshot
                  <ExternalLink className="h-3 w-3 inline" />
                </a>{" "}
                is the original Python-generated dashboard from 2026-08-28 using{" "}
                <code className="bg-muted px-1 rounded text-[10px]">statsmodels.MarkovRegression</code>.
                Compare to verify the TS port produces equivalent regime probabilities.
              </p>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

export default FractalRegimesPage;

// ─── QueryClient bootstrap (local — QuantMacroPage doesn't wrap one) ──────
//
// Same pattern as HubPage.tsx — the parent QuantMacroPage doesn't wrap a
// QueryClientProvider, so each sub-page that uses react-query needs to bring
// its own. Lazy-initialized so we don't recreate on every render.
let _queryClient: QueryClient | null = null;
function getQueryClient(): QueryClient {
  if (!_queryClient) {
    _queryClient = new QueryClient({
      defaultOptions: {
        queries: { staleTime: 60_000, refetchOnWindowFocus: false, retry: 1 },
      },
    });
  }
  return _queryClient;
}

// Wrap the inner page with the QueryClientProvider so useQuery works.
// This is what QuantMacroPage lazy-imports as FractalRegimesPage.
export function FractalRegimesPage(props: { section?: string }) {
  return (
    <QueryClientProvider client={getQueryClient()}>
      <FractalRegimesPageInner />
    </QueryClientProvider>
  );
}

