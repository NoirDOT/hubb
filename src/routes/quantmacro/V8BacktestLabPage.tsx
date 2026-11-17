"use client";

// ─── V8BacktestLabPage ──────────────────────────────────────────────────────
//
// Quant Macro → "V8 Backtest Lab" tab.
//
// Gallery of the pre-computed V8 strategy backtest results (BTC dominance,
// anchor, VIX pre-event, halving, DXY, Santa rally, composite). Each
// strategy card shows:
//   • Equity curve PNG (clickable to enlarge)
//   • Headline metrics (total return, Sharpe, max DD, win rate)
//   • Symbols tested
//   • Direct links to trade CSVs + summary JSON
//
// Plus a sidebar with V15 methodology extras (Hurst filter, fractal Kelly
// leverage, power law portfolio) and a link to the original V21 Python
// dashboard.html for comparison.

import { useQuery, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  FlaskConical,
  ExternalLink,
  Loader2,
  AlertCircle,
  TrendingUp,
  TrendingDown,
  FileText,
  Download,
  Layers,
} from "lucide-react";
import type React from "react";
import type { JSX } from "react";
import { cn } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

// ─── Types ───────────────────────────────────────────────────────────────────

interface V8StrategySummary {
  id: string;
  name: string;
  description: string;
  category: "seasonal" | "macro" | "structural" | "composite";
  total_return_pct?: number;
  sharpe?: number;
  max_drawdown_pct?: number;
  win_rate_pct?: number;
  total_trades?: number;
  symbols_tested?: string[];
  png_paths: { name: string; url: string }[];
  csv_paths: { name: string; url: string }[];
  json_url?: string;
}

interface V15MethodologyExtra {
  name: string;
  category: string;
  png_url?: string;
  csv_url?: string;
}

interface V21SnapshotUrls {
  dashboard_html: string;
  signals_json: string;
  signals_csv: string;
}

interface CatalogResponse {
  strategies: V8StrategySummary[];
  dashboard_html: string;
  v21_snapshot: V21SnapshotUrls;
  v15_methodology?: V15MethodologyExtra[];
  error?: string;
}

// ─── Constants ──────────────────────────────────────────────────────────────

const CATEGORY_LABELS: Record<V8StrategySummary["category"], string> = {
  seasonal: "Seasonal",
  macro: "Macro",
  structural: "Structural",
  composite: "Composite",
};

const CATEGORY_COLORS: Record<V8StrategySummary["category"], string> = {
  seasonal: "text-violet-600 dark:text-violet-400 border-violet-500/40 bg-violet-500/10",
  macro: "text-sky-600 dark:text-sky-400 border-sky-500/40 bg-sky-500/10",
  structural: "text-amber-600 dark:text-amber-400 border-amber-500/40 bg-amber-500/10",
  composite: "text-emerald-600 dark:text-emerald-400 border-emerald-500/40 bg-emerald-500/10",
};

// ─── Metric component ──────────────────────────────────────────────────────

function Metric({
  label,
  value,
  suffix = "",
  positive,
  negative,
}: {
  label: string;
  value: number | undefined;
  suffix?: string;
  positive?: boolean;
  negative?: boolean;
}) {
  if (value == null || !Number.isFinite(value)) {
    return (
      <div className="text-xs">
        <div className="text-muted-foreground uppercase tracking-widest text-[9px]">
          {label}
        </div>
        <div className="font-tabular text-sm text-muted-foreground">—</div>
      </div>
    );
  }
  const colorClass = positive
    ? "text-emerald-600 dark:text-emerald-400"
    : negative
    ? "text-destructive"
    : "text-foreground";
  return (
    <div className="text-xs">
      <div className="text-muted-foreground uppercase tracking-widest text-[9px]">
        {label}
      </div>
      <div className={cn("font-tabular text-sm font-semibold", colorClass)}>
        {value >= 0 && positive ? "+" : ""}
        {value.toFixed(2)}
        <span className="text-[10px] text-muted-foreground ml-0.5">{suffix}</span>
      </div>
    </div>
  );
}

// ─── Strategy card ─────────────────────────────────────────────────────────

function StrategyCard({ strategy }: { strategy: V8StrategySummary }) {
  const equityPng = strategy.png_paths.find((p) => p.name.toLowerCase().includes("equity"));
  const isPositiveReturn = (strategy.total_return_pct ?? 0) >= 0;

  return (
    <Card className="overflow-hidden flex flex-col">
      <CardHeader className="pb-2">
        <div className="flex items-start justify-between gap-2">
          <div className="flex-1 min-w-0">
            <CardTitle className="font-serif text-sm leading-tight">
              {strategy.name}
            </CardTitle>
            <CardDescription className="text-[11px] mt-1 leading-relaxed">
              {strategy.description}
            </CardDescription>
          </div>
          <Badge
            variant="outline"
            className={cn("text-[9px] uppercase font-semibold shrink-0", CATEGORY_COLORS[strategy.category])}
          >
            {CATEGORY_LABELS[strategy.category]}
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="flex-1 flex flex-col gap-3">
        {/* Equity curve image */}
        {equityPng && (
          <a
            href={equityPng.url}
            target="_blank"
            rel="noopener noreferrer"
            className="block rounded-md overflow-hidden border border-border hover:border-primary/50 transition-colors"
          >
            <img
              src={equityPng.url}
              alt={`${strategy.name} equity curve`}
              className="w-full h-32 object-cover hover:scale-105 transition-transform"
              loading="lazy"
            />
          </a>
        )}

        {/* Headline metrics */}
        <div className="grid grid-cols-2 gap-2">
          <Metric
            label="Total Return"
            value={strategy.total_return_pct}
            suffix="%"
            positive={isPositiveReturn}
            negative={!isPositiveReturn}
          />
          <Metric label="Sharpe" value={strategy.sharpe} />
          <Metric
            label="Max DD"
            value={strategy.max_drawdown_pct}
            suffix="%"
            negative
          />
          <Metric label="Win Rate" value={strategy.win_rate_pct} suffix="%" />
        </div>

        {/* Symbols tested */}
        {strategy.symbols_tested && strategy.symbols_tested.length > 0 && (
          <div className="text-[10px] text-muted-foreground">
            <span className="uppercase tracking-widest">Symbols:</span>{" "}
            <span className="font-tabular">{strategy.symbols_tested.join(", ")}</span>
          </div>
        )}

        {/* File links */}
        <div className="flex flex-wrap gap-1.5 mt-auto pt-2 border-t border-border/60">
          {strategy.csv_paths.slice(0, 4).map((csv, i) => (
            <a
              key={i}
              href={csv.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded border border-border text-muted-foreground hover:text-foreground hover:border-primary/40 transition-colors"
              title={csv.name}
            >
              <Download className="h-2.5 w-2.5" />
              {csv.name}
            </a>
          ))}
          {strategy.csv_paths.length > 4 && (
            <span className="text-[10px] text-muted-foreground px-1.5 py-0.5">
              +{strategy.csv_paths.length - 4} more
            </span>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

// ─── Main page ──────────────────────────────────────────────────────────────

export function V8BacktestLabPageInner(): React.JSX.Element {
  const query = useQuery<CatalogResponse>({
    queryKey: ["v8-backtest-lab"],
    queryFn: async () => {
      const res = await fetch("/api/fractal/v8-backtest-lab?include=v15");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
    staleTime: 60 * 60_000, // static catalog — 1h stale time
  });

  if (query.isLoading) {
    return (
      <div className="p-6 max-w-7xl mx-auto space-y-4">
        <Skeleton className="h-12 w-3/4" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-72 w-full" />
          ))}
        </div>
      </div>
    );
  }

  if (query.isError) {
    return (
      <div className="p-6 max-w-7xl mx-auto">
        <Card className="border-destructive/40">
          <CardContent className="py-6">
            <div className="flex items-center gap-3 text-sm text-destructive">
              <AlertCircle className="h-5 w-5 shrink-0" />
              <div>
                <div className="font-medium">Failed to load V8 catalog</div>
                <div className="text-xs mt-1 opacity-80">
                  {query.error?.message}
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  const data = query.data;
  if (!data) return <div />;

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-5">
      {/* ─── Header ─────────────────────────────────────────────────────── */}
      <div>
        <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
          Quant Macro · V8 Backtest Lab
        </p>
        <h1 className="font-serif text-display-md text-foreground flex items-center gap-2">
          Strategy Backtest Gallery
          <FlaskConical className="h-5 w-5 text-primary" />
        </h1>
        <p className="text-muted-foreground text-sm mt-1 max-w-3xl">
          Pre-computed V8 strategy backtests across seasonal (Santa rally, halving),
          macro (DXY, VIX pre-event), and structural (BTC dominance, anchor levels)
          categories. Each result includes the equity curve, trade CSVs, and summary
          JSON. The composite portfolio blends all strategies with risk parity.
        </p>
      </div>

      {/* ─── Top controls ──────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          asChild
        >
          <a href={data.dashboard_html} target="_blank" rel="noopener noreferrer">
            <ExternalLink className="h-3.5 w-3.5 mr-1.5" />
            Original V8 Dashboard (HTML)
          </a>
        </Button>
        <Button
          size="sm"
          variant="outline"
          asChild
        >
          <a href={data.v21_snapshot.dashboard_html} target="_blank" rel="noopener noreferrer">
            <Layers className="h-3.5 w-3.5 mr-1.5" />
            V21 Python Snapshot
          </a>
        </Button>
        <Button
          size="sm"
          variant="outline"
          asChild
        >
          <a href={data.v21_snapshot.signals_json} target="_blank" rel="noopener noreferrer">
            <FileText className="h-3.5 w-3.5 mr-1.5" />
            V21 Signals JSON
          </a>
        </Button>
        <span className="text-[10px] text-muted-foreground ml-auto">
          {data.strategies.length} strategies · static catalog
        </span>
      </div>

      {/* ─── Strategy grid ─────────────────────────────────────────────── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {data.strategies.map((s) => (
          <StrategyCard key={s.id} strategy={s} />
        ))}
      </div>

      {/* ─── V15 Methodology extras ────────────────────────────────────── */}
      {data.v15_methodology && data.v15_methodology.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm flex items-center gap-2">
              <Layers className="h-4 w-4 text-primary" />
              V15 Methodology Extras
            </CardTitle>
            <CardDescription className="text-xs">
              V14 frontier analysis — Hurst filter, fractal Kelly leverage, power-law
              portfolio optimization. Used to validate the V8 strategies.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {data.v15_methodology.map((extra, i) => (
                <div
                  key={i}
                  className="border border-border rounded-lg p-3 bg-muted/30"
                >
                  <div className="font-medium text-sm text-foreground mb-1">
                    {extra.name}
                  </div>
                  <Badge variant="outline" className="text-[9px] uppercase mb-2">
                    {extra.category}
                  </Badge>
                  <div className="flex flex-wrap gap-2 mt-2">
                    {extra.png_url && (
                      <a
                        href={extra.png_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded border border-border text-primary hover:bg-primary/10 transition-colors"
                      >
                        <TrendingUp className="h-3 w-3" />
                        Chart
                      </a>
                    )}
                    {extra.csv_url && (
                      <a
                        href={extra.csv_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded border border-border text-muted-foreground hover:text-foreground transition-colors"
                      >
                        <Download className="h-3 w-3" />
                        CSV
                      </a>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* ─── Footer note ───────────────────────────────────────────────── */}
      <Card>
        <CardContent className="py-4 text-xs text-muted-foreground leading-relaxed">
          <p>
            <strong className="text-foreground">Data provenance:</strong> All PNG
            charts and CSV trade logs were generated by the user&apos;s Python
            research pipeline (V8_Backtest_Lab.zip) and are served as static files
            from <code className="bg-muted px-1 rounded text-[10px]">/public/v8-backtest-lab/</code>.
            The TS Markov regime detector on the Fractal Regimes tab produces
            equivalent output to the Python V21 generator — compare them via the
            links above.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

export default V8BacktestLabPageInner;

// ─── QueryClient bootstrap (local — QuantMacroPage doesn't wrap one) ──────
let _queryClient: QueryClient | null = null;
function getQueryClient(): QueryClient {
  if (!_queryClient) {
    _queryClient = new QueryClient({
      defaultOptions: {
        queries: { staleTime: 5 * 60_000, refetchOnWindowFocus: false, retry: 1 },
      },
    });
  }
  return _queryClient;
}

// Wrap the inner page with the QueryClientProvider so useQuery works.
// This is what QuantMacroPage lazy-imports as V8BacktestLabPage.
export function V8BacktestLabPage(props: { section?: string }) {
  return (
    <QueryClientProvider client={getQueryClient()}>
      <V8BacktestLabPageInner />
    </QueryClientProvider>
  );
}

