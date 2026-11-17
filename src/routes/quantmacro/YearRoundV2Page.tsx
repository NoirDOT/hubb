"use client";

// ─── YearRoundV2Page ─────────────────────────────────────────────────────────
//
// Quant Macro → "Year-Round v2" tab.
//
// Renders the Year-Round Investment Framework v2 catalog:
//   • 6 base strategies with metrics (Anchor Gold, Santa Rally, BTC Halving,
//     BTC.D→ETH, DXY Q1, VIX Pre-Event)
//   • 18 portfolio variations (A1/A2/B1/B2/C1/C2 × 3 account types) with
//     prop-firm gate pass/fail matrix
//   • 12 chart PNGs (equity, drawdown, Monte Carlo, walk-forward, fractal
//     Kelly, regime filter, etc.)
//   • Latest daily signals (CSV + JSON download)
//   • 36-page PDF report download
//   • 3 MQL5 EA download links (EqualWeight / SeasonalRotation / RiskParity)
//   • Dashboard.html link (standalone HTML dashboard)
//
// All data is fetched from /api/fractal/v2-year-round which reads static
// JSON files from /public/v8-backtest-lab/v2-year-round/data/.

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
  CheckCircle2,
  XCircle,
  Code2,
} from "lucide-react";
import type React from "react";
import type { JSX } from "react";
import { cn } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

// ─── Types (mirror V2YearRoundCatalog from v2-year-round-gallery.ts) ─────────

interface V2StrategyEntry {
  id: string;
  name: string;
  description: string;
  category: string;
  metrics: {
    trades: number;
    total_return_pct: number;
    sharpe: number;
    max_drawdown_pct?: number;
    win_rate_pct?: number;
    profit_factor?: number;
  } | null;
}

interface V2PortfolioEntry {
  id: string;
  variation: string;
  variationLabel: string;
  accountType: string;
  accountLabel: string;
  metrics: {
    total_return_pct: number;
    max_dd_pct: number;
    sharpe: number;
    n_trades: number;
    win_rate_pct?: number;
  } | null;
  overall_pass: boolean;
  eaFile?: string;
}

interface V2ChartEntry {
  id: string;
  name: string;
  description: string;
  category: string;
  url: string;
}

interface CatalogResponse {
  strategies: V2StrategyEntry[];
  portfolios: V2PortfolioEntry[];
  charts: V2ChartEntry[];
  signals: { date: string; csvUrl: string; jsonUrl: string } | null;
  report: { pdfUrl: string; pages: number; title: string };
  eas: { name: string; file: string; description: string; url: string }[];
  dashboard: { url: string } | null;
  readme: { url: string } | null;
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function fmtPct(x: number | undefined | null): string {
  if (x === undefined || x === null || !Number.isFinite(x)) return "—";
  const sign = x > 0 ? "+" : "";
  return `${sign}${x.toFixed(1)}%`;
}

function fmtNum(x: number | undefined | null, digits = 2): string {
  if (x === undefined || x === null || !Number.isFinite(x)) return "—";
  return x.toFixed(digits);
}

const CATEGORY_COLOR: Record<string, string> = {
  seasonal: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  macro: "bg-blue-500/15 text-blue-700 dark:text-blue-300",
  structural: "bg-purple-500/15 text-purple-700 dark:text-purple-300",
  volatility: "bg-orange-500/15 text-orange-700 dark:text-orange-300",
  composite: "bg-pink-500/15 text-pink-700 dark:text-pink-300",
};

// ─── Inner page ─────────────────────────────────────────────────────────────

function YearRoundV2PageInner(): React.JSX.Element {
  const query = useQuery<CatalogResponse>({
    queryKey: ["v2-year-round"],
    queryFn: async () => {
      const res = await fetch("/api/fractal/v2-year-round");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
    staleTime: 60 * 60_000,
  });

  if (query.isLoading) {
    return (
      <div className="p-6 max-w-7xl mx-auto space-y-4">
        <Skeleton className="h-12 w-3/4" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-48 w-full" />
          ))}
        </div>
      </div>
    );
  }

  if (query.isError || !query.data) {
    return (
      <div className="p-6 max-w-7xl mx-auto">
        <Card className="border-destructive/40">
          <CardContent className="py-6">
            <div className="flex items-center gap-3 text-sm text-destructive">
              <AlertCircle className="h-5 w-5" />
              <span>Failed to load Year-Round v2 catalog: {query.error?.message ?? "unknown error"}</span>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  const cat = query.data;
  const passingPortfolios = cat.portfolios.filter((p) => p.overall_pass);
  const failingPortfolios = cat.portfolios.filter((p) => !p.overall_pass);

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      {/* ─── Header ─── */}
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <FlaskConical className="h-6 w-6 text-primary" />
          <h1 className="text-2xl font-bold tracking-tight">Year-Round Investment Framework v2</h1>
          <Badge variant="secondary">v2.0</Badge>
        </div>
        <p className="text-sm text-muted-foreground max-w-3xl">
          Rebuild of the seasonal/cyclical investment system — 6 base strategies × 6 portfolio
          variations × 3 account types. Adds friction costs, walk-forward IS/OOS, Monte Carlo,
          fractal Kelly sizing, and a regime filter. Same 6 strategies as the V8 Backtest Lab,
          but with stricter governance and portfolio construction.
        </p>
      </div>

      {/* ─── Quick links ─── */}
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="default" size="sm">
          <a href={cat.report.pdfUrl} target="_blank" rel="noreferrer">
            <FileText className="h-4 w-4 mr-1.5" />
            PDF Report ({cat.report.pages}pp)
          </a>
        </Button>
        {cat.dashboard && (
          <Button asChild variant="outline" size="sm">
            <a href={cat.dashboard.url} target="_blank" rel="noreferrer">
              <ExternalLink className="h-4 w-4 mr-1.5" />
              HTML Dashboard
            </a>
          </Button>
        )}
        {cat.signals && (
          <>
            <Button asChild variant="outline" size="sm">
              <a href={cat.signals.csvUrl} download>
                <Download className="h-4 w-4 mr-1.5" />
                Today&apos;s Signals (CSV)
              </a>
            </Button>
            <Button asChild variant="outline" size="sm">
              <a href={cat.signals.jsonUrl} download>
                <Download className="h-4 w-4 mr-1.5" />
                Signals (JSON)
              </a>
            </Button>
            <Badge variant="outline" className="ml-1">
              Signal date: {cat.signals.date}
            </Badge>
          </>
        )}
      </div>

      {/* ─── Headline recommendations ─── */}
      <Card className="border-primary/30 bg-primary/5">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-500" />
            Recommendations by Account Type
          </CardTitle>
        </CardHeader>
        <CardContent className="text-sm space-y-2">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="rounded-md border p-3">
              <div className="font-medium">Prop Firm ($100k, 8% DD gate)</div>
              <div className="text-muted-foreground text-xs mt-1">
                None in v2 — max DD too deep. Add Ichimoku Triple Confirm in v3 (see Prop Firm Lab).
              </div>
            </div>
            <div className="rounded-md border p-3">
              <div className="font-medium">Personal Swing</div>
              <div className="text-muted-foreground text-xs mt-1">
                <strong>B1 — Seasonal Rotation</strong>. +1,224.8% return, -22.5% max DD, Sharpe 0.70.
              </div>
            </div>
            <div className="rounded-md border p-3">
              <div className="font-medium">Long-Term Wealth</div>
              <div className="text-muted-foreground text-xs mt-1">
                <strong>C1 — Risk-Parity</strong>. +75.0% return, -9.7% max DD, passes 12% gate. ✅
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* ─── Strategies grid ─── */}
      <div className="space-y-3">
        <h2 className="text-lg font-semibold flex items-center gap-2">
          <Layers className="h-5 w-5" />
          Base Strategies (6)
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {cat.strategies.map((s) => (
            <Card key={s.id} className="overflow-hidden">
              <CardHeader className="pb-3">
                <div className="flex items-start justify-between gap-2">
                  <CardTitle className="text-base">{s.name}</CardTitle>
                  <Badge className={cn("text-[10px]", CATEGORY_COLOR[s.category] ?? "")}>
                    {s.category}
                  </Badge>
                </div>
                <CardDescription className="text-xs leading-relaxed">
                  {s.description}
                </CardDescription>
              </CardHeader>
              <CardContent className="pt-0">
                {s.metrics ? (
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <div className="text-muted-foreground">Trades</div>
                      <div className="font-serif font-medium">{s.metrics.trades}</div>
                    </div>
                    <div>
                      <div className="text-muted-foreground">Return</div>
                      <div className={cn(
                        "font-serif font-medium",
                        s.metrics.total_return_pct >= 0 ? "text-emerald-600" : "text-rose-600"
                      )}>
                        {fmtPct(s.metrics.total_return_pct)}
                      </div>
                    </div>
                    <div>
                      <div className="text-muted-foreground">Sharpe</div>
                      <div className="font-serif font-medium">{fmtNum(s.metrics.sharpe)}</div>
                    </div>
                    <div>
                      <div className="text-muted-foreground">Win Rate</div>
                      <div className="font-serif font-medium">{fmtPct(s.metrics.win_rate_pct)}</div>
                    </div>
                  </div>
                ) : (
                  <div className="text-xs text-muted-foreground">Metrics unavailable</div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      </div>

      {/* ─── Portfolio gate matrix ─── */}
      <div className="space-y-3">
        <h2 className="text-lg font-semibold flex items-center gap-2">
          <TrendingUp className="h-5 w-5" />
          Portfolio Variations × Account Types (18 cells)
        </h2>
        <div className="rounded-md border overflow-hidden">
          <table className="w-full text-xs">
            <thead className="bg-muted/50">
              <tr>
                <th className="text-left p-2 font-medium">Variation</th>
                <th className="text-left p-2 font-medium">Account Type</th>
                <th className="text-right p-2 font-medium">Return</th>
                <th className="text-right p-2 font-medium">Max DD</th>
                <th className="text-right p-2 font-medium">Sharpe</th>
                <th className="text-right p-2 font-medium">Trades</th>
                <th className="text-center p-2 font-medium">Pass</th>
                <th className="text-center p-2 font-medium">EA</th>
              </tr>
            </thead>
            <tbody>
              {cat.portfolios.map((p) => (
                <tr key={p.id} className="border-t hover:bg-muted/30">
                  <td className="p-2 font-medium">{p.variationLabel}</td>
                  <td className="p-2 text-muted-foreground">{p.accountLabel}</td>
                  <td className={cn(
                    "p-2 text-right font-serif",
                    p.metrics && p.metrics.total_return_pct >= 0 ? "text-emerald-600" : "text-rose-600"
                  )}>
                    {p.metrics ? fmtPct(p.metrics.total_return_pct) : "—"}
                  </td>
                  <td className="p-2 text-right font-serif text-rose-600">
                    {p.metrics ? fmtPct(p.metrics.max_dd_pct) : "—"}
                  </td>
                  <td className="p-2 text-right font-serif">
                    {p.metrics ? fmtNum(p.metrics.sharpe) : "—"}
                  </td>
                  <td className="p-2 text-right font-serif">
                    {p.metrics ? p.metrics.n_trades : "—"}
                  </td>
                  <td className="p-2 text-center">
                    {p.overall_pass ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-500 mx-auto" />
                    ) : (
                      <XCircle className="h-4 w-4 text-rose-400 mx-auto" />
                    )}
                  </td>
                  <td className="p-2 text-center">
                    {p.eaFile && (
                      <a
                        href={`/v8-backtest-lab/v2-year-round/eas/${p.eaFile}`}
                        download
                        className="text-primary hover:underline"
                        title={`Download ${p.eaFile}`}
                      >
                        <Code2 className="h-4 w-4 mx-auto" />
                      </a>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted-foreground">
          {passingPortfolios.length} of {cat.portfolios.length} variations pass their account-type gate.
          Passing portfolios: {passingPortfolios.map((p) => p.variation).filter((v, i, a) => a.indexOf(v) === i).join(", ")}.
        </p>
      </div>

      {/* ─── Charts gallery ─── */}
      <div className="space-y-3">
        <h2 className="text-lg font-semibold flex items-center gap-2">
          <TrendingDown className="h-5 w-5" />
          Charts (12)
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {cat.charts.map((c) => (
            <Card key={c.id} className="overflow-hidden">
              <a href={c.url} target="_blank" rel="noreferrer" className="block">
                <div className="aspect-[4/3] bg-muted flex items-center justify-center overflow-hidden">
                  <img
                    src={c.url}
                    alt={c.name}
                    className="w-full h-full object-contain hover:scale-105 transition-transform"
                    loading="lazy"
                  />
                </div>
              </a>
              <CardHeader className="p-3 pb-2">
                <CardTitle className="text-xs font-medium">{c.name}</CardTitle>
                <CardDescription className="text-[10px]">{c.description}</CardDescription>
              </CardHeader>
            </Card>
          ))}
        </div>
      </div>

      {/* ─── EAs ─── */}
      <div className="space-y-3">
        <h2 className="text-lg font-semibold flex items-center gap-2">
          <Code2 className="h-5 w-5" />
          MQL5 Expert Advisors (3)
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {cat.eas.map((ea) => (
            <Card key={ea.file}>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-serif">{ea.name}</CardTitle>
              </CardHeader>
              <CardContent className="pt-0 space-y-2">
                <p className="text-xs text-muted-foreground">{ea.description}</p>
                <Button asChild variant="outline" size="sm" className="w-full">
                  <a href={ea.url} download>
                    <Download className="h-3.5 w-3.5 mr-1.5" />
                    Download .mq5
                  </a>
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          Also download the shared include file:{" "}
          <a
            href="/v8-backtest-lab/v2-year-round/eas/include/ZAI_Common.mqh"
            download
            className="text-primary hover:underline font-serif"
          >
            ZAI_Common.mqh
          </a>{" "}
          → copy to <code className="bg-muted px-1 rounded text-[10px]">MQL5/Include/ZAI/</code>.
          Compile in MetaEditor (F7). Run on demo for ≥2 weeks before live capital.
        </p>
      </div>

      {/* ─── Footer ─── */}
      <Card className="bg-muted/30">
        <CardContent className="py-4 text-xs text-muted-foreground space-y-1">
          <p>
            <strong className="text-foreground">Data provenance:</strong> All charts, signals, and
            EAs were generated by the Year-Round Investment Framework v2 Python pipeline (see{" "}
            <code className="bg-muted px-1 rounded text-[10px]">scripts/year-round/</code>). Static
            reference data is served from{" "}
            <code className="bg-muted px-1 rounded text-[10px]">/public/v8-backtest-lab/v2-year-round/</code>.
          </p>
          <p>
            <strong className="text-foreground">Friction schedule:</strong> FX 0.02%, indices 0.03%,
            stocks 0.05%, metals 0.04%, crypto 0.21%, bonds 0.03%, vol 0.05% — round-trip per trade.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

export default YearRoundV2PageInner;

// ─── QueryClient bootstrap ──────────────────────────────────────────────────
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

export function YearRoundV2Page(): React.JSX.Element {
  return (
    <QueryClientProvider client={getQueryClient()}>
      <YearRoundV2PageInner />
    </QueryClientProvider>
  );
}
