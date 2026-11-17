"use client";

// ─── PropFirmLabPage ────────────────────────────────────────────────────────
//
// QuantForge → "Prop Firm Lab" tab (under HARDEN group).
//
// Renders the Prop Firm Strategy Bundle catalog:
//   • 8 phases/audits with pass/fail status + headline metrics
//   • The final ✅ Passing Portfolio (5 instruments, 60.3% window pass rate)
//   • 6 PDF reports
//   • 9+ MQL5 EA downloads (categorized)
//   • 11 Python scripts (engine + sweep + analysis)
//   • 9,984 total cells tested across all phases
//
// All data is fetched from /api/prop-firm-lab which reads static JSON files
// from /public/prop-firm-lab/data/.

import { useQuery, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  ShieldCheck,
  ExternalLink,
  Loader2,
  AlertCircle,
  TrendingUp,
  TrendingDown,
  FileText,
  Download,
  Code2,
  CheckCircle2,
  XCircle,
  FlaskConical,
  Trophy,
} from "lucide-react";
import type React from "react";
import type { JSX } from "react";
import { cn } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

// ─── Types (mirror PropFirmCatalog from gallery.ts) ─────────────────────────

interface PropFirmMetrics {
  total_return_pct?: number;
  max_dd_pct?: number;
  daily_dd_pct?: number;
  sharpe?: number;
  n_trades?: number;
  win_pct?: number;
  pf?: number;
  trades_per_week?: number;
  window_pass_rate_pct?: number;
  passes_prop_firm_gate?: boolean;
}

interface PropFirmPhase {
  id: string;
  name: string;
  phase: string;
  description: string;
  status: "pass" | "fail" | "partial" | "reference";
  metrics: PropFirmMetrics | null;
  dataDir: string;
  dataFiles: { name: string; filename: string }[];
  chartDir?: string;
  reportPdf?: string;
  eaFiles?: { name: string; filename: string; description: string }[];
  components?: { name: string; strategy: string; instrument: string; timeframe: string; weight_pct?: number }[];
}

interface CatalogResponse {
  phases: PropFirmPhase[];
  reports: { name: string; filename: string; pages?: number }[];
  eas: { name: string; filename: string; description: string; category: string }[];
  pythonScripts: { name: string; path: string; description: string }[];
  totalCellsTested: number;
  passingPortfolio: PropFirmMetrics | null;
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

const STATUS_COLOR: Record<string, string> = {
  pass: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  fail: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
  partial: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  reference: "bg-blue-500/15 text-blue-700 dark:text-blue-300",
};

const STATUS_ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  pass: CheckCircle2,
  fail: XCircle,
  partial: AlertCircle,
  reference: FlaskConical,
};

const BASE = "/prop-firm-lab";

// ─── Inner page ─────────────────────────────────────────────────────────────

function PropFirmLabPageInner(): React.JSX.Element {
  const query = useQuery<CatalogResponse>({
    queryKey: ["prop-firm-lab"],
    queryFn: async () => {
      const res = await fetch("/api/prop-firm-lab");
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
              <span>Failed to load Prop Firm catalog: {query.error?.message ?? "unknown error"}</span>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  const cat = query.data;
  const passing = cat.phases.find((p) => p.id === "passing-portfolio");
  const otherPhases = cat.phases.filter((p) => p.id !== "passing-portfolio");

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      {/* ─── Header ─── */}
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-6 w-6 text-primary" />
          <h1 className="text-2xl font-bold tracking-tight">Prop Firm Strategy Lab</h1>
          <Badge variant="secondary">v1.0</Badge>
        </div>
        <p className="text-sm text-muted-foreground max-w-3xl">
          Multi-phase backtest + strategy development for prop firm trading.{" "}
          <strong>{cat.totalCellsTested.toLocaleString()} cells tested</strong> across 4 phases:{" "}
          Legends-EMA audit → combinatorial sweep → multi-timeframe deep-dive → risk-adjusted
          portfolio + MQL5 EA generation. Includes HORC + ChartFanatics-HMM failed audits for reference.
        </p>
      </div>

      {/* ─── Passing Portfolio callout ─── */}
      {passing && passing.metrics && (
        <Card className="border-emerald-500/40 bg-emerald-500/5">
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Trophy className="h-5 w-5 text-emerald-500" />
              ✅ Passing Portfolio — The Final Answer
            </CardTitle>
            <CardDescription className="text-xs">
              {passing.description}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 text-xs">
              <div>
                <div className="text-muted-foreground">Return</div>
                <div className="font-serif font-medium text-emerald-600">
                  {fmtPct(passing.metrics.total_return_pct)}
                </div>
              </div>
              <div>
                <div className="text-muted-foreground">Max DD</div>
                <div className="font-serif font-medium text-rose-600">
                  {fmtPct(passing.metrics.max_dd_pct)}
                </div>
              </div>
              <div>
                <div className="text-muted-foreground">Daily DD</div>
                <div className="font-serif font-medium text-rose-600">
                  {fmtPct(passing.metrics.daily_dd_pct)}
                </div>
              </div>
              <div>
                <div className="text-muted-foreground">Sharpe</div>
                <div className="font-serif font-medium">{fmtNum(passing.metrics.sharpe)}</div>
              </div>
              <div>
                <div className="text-muted-foreground">Trades/wk</div>
                <div className="font-serif font-medium">{fmtNum(passing.metrics.trades_per_week, 1)}</div>
              </div>
              <div>
                <div className="text-muted-foreground">Window Pass</div>
                <div className="font-serif font-medium text-emerald-600">
                  {fmtNum(passing.metrics.window_pass_rate_pct, 1)}%
                </div>
              </div>
            </div>
            {passing.eaFiles && passing.eaFiles.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-2">
                {passing.eaFiles.map((ea) => (
                  <Button key={ea.filename} asChild variant="default" size="sm">
                    <a href={`${BASE}/eas/${ea.filename}`} download>
                      <Code2 className="h-3.5 w-3.5 mr-1.5" />
                      Download {ea.filename}
                    </a>
                  </Button>
                ))}
                <Button asChild variant="outline" size="sm">
                  <a href={`${BASE}/data/${passing.dataDir}/PASSING_portfolio_config.json`} download>
                    <Download className="h-3.5 w-3.5 mr-1.5" />
                    Config JSON
                  </a>
                </Button>
                <Button asChild variant="outline" size="sm">
                  <a href={`${BASE}/data/${passing.dataDir}/PASSING_portfolio_trades.csv`} download>
                    <Download className="h-3.5 w-3.5 mr-1.5" />
                    Trades CSV
                  </a>
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* ─── All phases grid ─── */}
      <div className="space-y-3">
        <h2 className="text-lg font-semibold flex items-center gap-2">
          <FlaskConical className="h-5 w-5" />
          All Phases & Audits ({otherPhases.length})
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {otherPhases.map((p) => {
            const StatusIcon = STATUS_ICON[p.status] ?? FlaskConical;
            return (
              <Card key={p.id} className="overflow-hidden">
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-2">
                    <CardTitle className="text-base">{p.name}</CardTitle>
                    <Badge className={cn("text-[10px] whitespace-nowrap", STATUS_COLOR[p.status] ?? "")}>
                      <StatusIcon className="h-3 w-3 mr-1 inline" />
                      {p.status.toUpperCase()}
                    </Badge>
                  </div>
                  <CardDescription className="text-xs leading-relaxed">
                    {p.description}
                  </CardDescription>
                </CardHeader>
                <CardContent className="pt-0 space-y-2">
                  {p.metrics && (
                    <div className="grid grid-cols-4 gap-2 text-xs">
                      <div>
                        <div className="text-muted-foreground">Return</div>
                        <div className={cn(
                          "font-serif font-medium",
                          (p.metrics.total_return_pct ?? 0) >= 0 ? "text-emerald-600" : "text-rose-600"
                        )}>
                          {fmtPct(p.metrics.total_return_pct)}
                        </div>
                      </div>
                      <div>
                        <div className="text-muted-foreground">Max DD</div>
                        <div className="font-serif font-medium text-rose-600">
                          {fmtPct(p.metrics.max_dd_pct)}
                        </div>
                      </div>
                      <div>
                        <div className="text-muted-foreground">Sharpe</div>
                        <div className="font-serif font-medium">{fmtNum(p.metrics.sharpe)}</div>
                      </div>
                      <div>
                        <div className="text-muted-foreground">Trades</div>
                        <div className="font-serif font-medium">
                          {p.metrics.n_trades?.toLocaleString() ?? "—"}
                        </div>
                      </div>
                    </div>
                  )}
                  {p.components && p.components.length > 0 && (
                    <div className="text-xs space-y-1">
                      <div className="text-muted-foreground font-medium">Components:</div>
                      {p.components.map((c, i) => (
                        <div key={i} className="font-serif text-[10px] pl-2">
                          • {c.strategy} on {c.instrument} {c.timeframe}
                          {c.weight_pct ? ` (${c.weight_pct}%)` : ""}
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-1 pt-1">
                    {p.reportPdf && (
                      <Button asChild variant="ghost" size="sm" className="h-7 text-xs">
                        <a href={`${BASE}/reports/${p.reportPdf}`} target="_blank" rel="noreferrer">
                          <FileText className="h-3 w-3 mr-1" />
                          PDF
                        </a>
                      </Button>
                    )}
                    {p.eaFiles?.map((ea) => (
                      <Button key={ea.filename} asChild variant="ghost" size="sm" className="h-7 text-xs">
                        <a href={`${BASE}/eas/${ea.filename}`} download>
                          <Code2 className="h-3 w-3 mr-1" />
                          {ea.name}
                        </a>
                      </Button>
                    ))}
                    {p.dataFiles.slice(0, 3).map((df) => (
                      <Button key={df.filename} asChild variant="ghost" size="sm" className="h-7 text-xs">
                        <a href={`${BASE}/data/${p.dataDir}/${df.filename}`} download>
                          <Download className="h-3 w-3 mr-1" />
                          {df.name}
                        </a>
                      </Button>
                    ))}
                    {p.dataFiles.length > 3 && (
                      <Badge variant="outline" className="text-[10px]">
                        +{p.dataFiles.length - 3} more
                      </Badge>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </div>

      {/* ─── EAs ─── */}
      <div className="space-y-3">
        <h2 className="text-lg font-semibold flex items-center gap-2">
          <Code2 className="h-5 w-5" />
          MQL5 Expert Advisors ({cat.eas.length})
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {cat.eas.map((ea) => (
            <Card key={ea.filename} className={cn(
              ea.category === "passing" && "border-emerald-500/40 bg-emerald-500/5"
            )}>
              <CardHeader className="p-3 pb-2">
                <div className="flex items-start justify-between gap-2">
                  <CardTitle className="text-xs font-serif">{ea.name}</CardTitle>
                  <Badge variant="outline" className="text-[9px]">{ea.category}</Badge>
                </div>
              </CardHeader>
              <CardContent className="p-3 pt-0 space-y-2">
                <p className="text-[11px] text-muted-foreground">{ea.description}</p>
                <Button asChild variant="outline" size="sm" className="w-full h-7 text-xs">
                  <a href={`${BASE}/eas/${ea.filename}`} download>
                    <Download className="h-3 w-3 mr-1" />
                    Download .mq5
                  </a>
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>

      {/* ─── PDF Reports ─── */}
      <div className="space-y-3">
        <h2 className="text-lg font-semibold flex items-center gap-2">
          <FileText className="h-5 w-5" />
          PDF Reports ({cat.reports.length})
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {cat.reports.map((r) => (
            <Card key={r.filename}>
              <CardContent className="p-3 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-medium truncate">{r.name}</div>
                  {r.pages && (
                    <div className="text-[10px] text-muted-foreground">{r.pages} pages</div>
                  )}
                </div>
                <Button asChild variant="ghost" size="sm" className="h-7 shrink-0">
                  <a href={`${BASE}/reports/${r.filename}`} target="_blank" rel="noreferrer">
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>

      {/* ─── Python scripts ─── */}
      <div className="space-y-3">
        <h2 className="text-lg font-semibold flex items-center gap-2">
          <Code2 className="h-5 w-5" />
          Python Scripts ({cat.pythonScripts.length})
        </h2>
        <Card>
          <CardContent className="p-3">
            <div className="text-xs text-muted-foreground mb-2">
              Located in <code className="bg-muted px-1 rounded text-[10px]">scripts/prop-firm/</code>. Run standalone (not imported by Next.js).
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {cat.pythonScripts.map((s) => (
                <div key={s.path} className="text-xs flex items-start gap-2">
                  <code className="font-serif text-[10px] bg-muted px-1.5 py-0.5 rounded shrink-0">
                    {s.path}
                  </code>
                  <span className="text-muted-foreground text-[11px]">{s.description}</span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* ─── Footer ─── */}
      <Card className="bg-muted/30">
        <CardContent className="py-4 text-xs text-muted-foreground space-y-1">
          <p>
            <strong className="text-foreground">Data provenance:</strong> All CSVs, JSONs, charts, and
            EAs were generated by the Prop Firm Strategy Bundle Python pipeline (see{" "}
            <code className="bg-muted px-1 rounded text-[10px]">scripts/prop-firm/</code>). Static
            reference data is served from{" "}
            <code className="bg-muted px-1 rounded text-[10px]">/public/prop-firm-lab/</code>.
          </p>
          <p>
            <strong className="text-foreground">Total cells tested:</strong> {cat.totalCellsTested.toLocaleString()}{" "}
            (Phase 2: 3,216 + Phase 3: 6,528 + deep-dive: 240).
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

export default PropFirmLabPageInner;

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

export function PropFirmLabPage(): React.JSX.Element {
  return (
    <QueryClientProvider client={getQueryClient()}>
      <PropFirmLabPageInner />
    </QueryClientProvider>
  );
}
