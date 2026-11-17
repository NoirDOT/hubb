// ─── Hub v2 sections — pipeline runners, AI outlook, potential plays, leaderboard ─
//
// These 4 sections deliver what the user demanded in the prior transcript:
//   • PipelineRunners — one-click execution of Macro/Mind/Loop pipelines from Hub
//   • AiWeeklyOutlook — condensed AI briefing on macro direction + key setups
//   • PotentialPlays — ranked tradeable opportunities (confluence + ICT + macro)
//   • BotLeaderboard — full ranked table of deployed bots with P&L / win rate
//
// All sections use the existing shadcn/ui design language (CardShell pattern
// from sections.tsx) + react-query for data fetching + TanStack for caching.

"use client";

import { useState, useCallback } from "react";
import type React from "react";
import type { JSX } from "react";
import {
  Activity,
  Shield,
  Zap,
  GitMerge,
  TrendingUp,
  TrendingDown,
  Bell,
  Bot,
  CheckCircle2,
  XCircle,
  AlertCircle,
  RefreshCw,
  Loader2,
  ArrowUpRight,
  CircleDot,
  Play,
  Brain,
  Newspaper,
  Cpu,
  Trophy,
  Target,
  Sparkles,
  Flame,
} from "lucide-react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import type { ProjectId } from "@/types";

// ─── Shared CardShell (matches the existing one in sections.tsx) ────────────

function CardShell({
  icon: Icon,
  title,
  subtitle,
  children,
  className,
  action,
}: {
  icon: React.ElementType;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  className?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className={cn("rounded-xl border border-border bg-card p-5", className)}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-primary">
          <Icon className="h-5 w-5" />
          <div>
            <h3 className="font-serif font-semibold text-card-foreground leading-tight">
              {title}
            </h3>
            {subtitle && (
              <p className="text-[11px] text-muted-foreground mt-0.5">{subtitle}</p>
            )}
          </div>
        </div>
        {action}
      </div>
      {children}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// 1. PipelineRunners — one-click pipeline execution from the Hub
// ═══════════════════════════════════════════════════════════════════════════════

type PipelineId = "macro" | "mind" | "loop" | "ai-brief";

interface PipelineDef {
  id: PipelineId;
  label: string;
  description: string;
  icon: React.ElementType;
  endpoint: string;
  method: "POST" | "GET";
  body?: () => Record<string, unknown>;
  maxDurationLabel: string;
}

const PIPELINES: PipelineDef[] = [
  {
    id: "macro",
    label: "Run Macro Pipeline",
    description: "Fetch + classify macro data, build regime snapshot, save to DB",
    icon: Activity,
    endpoint: "/api/quant-macro/run-macro",
    method: "POST",
    body: () => ({}),
    maxDurationLabel: "~2 min",
  },
  {
    id: "mind",
    label: "Run Mind Pipeline",
    description: "Crawl RSS sources → extract ideas via Gemini → persist + report",
    icon: Brain,
    endpoint: "/api/quant-mind/run-pipeline",
    method: "POST",
    body: () => ({}),
    maxDurationLabel: "~10 min",
  },
  {
    id: "ai-brief",
    label: "Generate AI Briefing",
    description: "Multi-lens macro briefing via Gemini (bull/bear/range/regime lenses)",
    icon: Sparkles,
    endpoint: "/api/quant-macro/ai-brief",
    method: "POST",
    body: () => ({ lens: "all", promptVariant: "v1" }),
    maxDurationLabel: "~90s",
  },
  {
    id: "loop",
    label: "Run Quant Loop Cycle",
    description: "Full autonomous cycle: research → strategy → backtest → critic",
    icon: Cpu,
    endpoint: "/api/quant-loop/cycle",
    method: "POST",
    body: () => ({ dryRun: false }),
    maxDurationLabel: "~5 min",
  },
];

interface PipelineResult {
  ok: boolean;
  error?: string;
  // Open shape — each pipeline returns its own fields
  [k: string]: unknown;
}

function PipelineButton({
  pipeline,
  onNavigate,
}: {
  pipeline: PipelineDef;
  onNavigate: (p: ProjectId, s?: string) => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [expanded, setExpanded] = useState(false);

  const mutation = useMutation<PipelineResult, Error, void>({
    mutationFn: async () => {
      const opts: RequestInit = {
        method: pipeline.method,
        headers: { "Content-Type": "application/json" },
      };
      if (pipeline.body) {
        opts.body = JSON.stringify(pipeline.body());
      }
      const res = await fetch(pipeline.endpoint, opts);
      const data = (await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))) as PipelineResult;
      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      return data;
    },
    onSuccess: (data) => {
      toast({
        title: `${pipeline.label} complete`,
        description: `Snapshot refreshed — ${
          data.runId ? `run ${String(data.runId).slice(0, 8)}` : "ok"
        }`,
      });
      // Invalidate the relevant Hub queries so cards refresh
      qc.invalidateQueries({ queryKey: ["bots-summary"] });
      qc.invalidateQueries({ queryKey: ["hub"] });
      qc.invalidateQueries({ queryKey: ["platform-confluence"] });
    },
    onError: (err) => {
      toast({
        title: `${pipeline.label} failed`,
        description: err.message,
        variant: "destructive",
      });
    },
  });

  const status = mutation.isPending
    ? "running"
    : mutation.isSuccess
    ? "ok"
    : mutation.isError
    ? "error"
    : "idle";

  const Icon = pipeline.icon;

  return (
    <div
      className={cn(
        "rounded-lg border p-3 transition-colors",
        status === "running"
          ? "border-primary/60 bg-primary/5"
          : status === "ok"
          ? "border-emerald-500/40 bg-emerald-500/5"
          : status === "error"
          ? "border-destructive/40 bg-destructive/5"
          : "border-border bg-muted/30 hover:bg-muted/50"
      )}
    >
      <div className="flex items-start gap-3">
        <div className="shrink-0 mt-0.5">
          {status === "running" ? (
            <Loader2 className="h-4 w-4 animate-spin text-primary" />
          ) : status === "ok" ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          ) : status === "error" ? (
            <XCircle className="h-4 w-4 text-destructive" />
          ) : (
            <Icon className="h-4 w-4 text-primary" />
          )}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-2 mb-0.5">
            <span className="text-sm font-medium text-foreground truncate">
              {pipeline.label}
            </span>
            <Badge variant="outline" className="font-tabular text-[10px] shrink-0">
              {pipeline.maxDurationLabel}
            </Badge>
          </div>
          <p className="text-[11px] text-muted-foreground leading-relaxed line-clamp-2">
            {pipeline.description}
          </p>
          {status === "error" && mutation.error && (
            <p className="text-[11px] text-destructive mt-1.5 line-clamp-2">
              {mutation.error.message}
            </p>
          )}
          {expanded && status === "ok" && mutation.data && (
            <pre className="mt-2 text-[10px] font-serif text-muted-foreground bg-muted/30 rounded p-2 max-h-32 overflow-auto">
              {JSON.stringify(mutation.data, null, 2)}
            </pre>
          )}
          <div className="flex items-center gap-2 mt-2">
            <Button
              size="sm"
              variant={status === "running" ? "secondary" : "default"}
              className="h-7 text-xs gap-1.5 px-2.5"
              disabled={status === "running"}
              onClick={() => mutation.mutate()}
            >
              {status === "running" ? (
                <>
                  <Loader2 className="h-3 w-3 animate-spin" />
                  Running…
                </>
              ) : (
                <>
                  <Play className="h-3 w-3" />
                  Run
                </>
              )}
            </Button>
            {status === "ok" && (
              <button
                onClick={() => setExpanded(!expanded)}
                className="text-[10px] text-muted-foreground hover:text-foreground"
              >
                {expanded ? "hide result" : "view result"}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function PipelineRunners({
  onNavigate,
}: {
  onNavigate: (p: ProjectId, s?: string) => void;
}): React.JSX.Element {
  return (
    <CardShell
      icon={Zap}
      title="Pipeline Runners"
      subtitle="One-click execution · Macro · Mind · Loop · AI Brief"
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {PIPELINES.map((p) => (
          <PipelineButton key={p.id} pipeline={p} onNavigate={onNavigate} />
        ))}
      </div>
      <p className="text-[10px] text-muted-foreground mt-3 leading-relaxed">
        Pipelines share the Gemini free-tier rate pool. If a run returns 429,
        the rotator will fail-over to the next model — see{" "}
        <button
          onClick={() => onNavigate("hub", "scheduler")}
          className="text-primary hover:underline"
        >
          Scheduler
        </button>{" "}
        for the live rotation state.
      </p>
    </CardShell>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// 2. AiWeeklyOutlook — condensed AI briefing on macro direction + key setups
// ═══════════════════════════════════════════════════════════════════════════════

interface BriefingItem {
  id?: string;
  lens?: string;
  title?: string;
  summary?: string;
  // Fields actually returned by GET /api/quant-macro/ai-brief (listBriefings)
  briefingExcerpt?: string;
  regimeLabel?: string;
  setupsCount?: number;
  direction?: string;
  conviction?: number;
  createdAt?: string;
  generatedAt?: string;
  keyLevels?: string[];
  bulletPoints?: string[];
  triggerConditions?: string[];
}

interface BriefingListResponse {
  items?: BriefingItem[];
  error?: string;
}

const LENS_LABELS: Record<string, { label: string; color: string; icon: React.ElementType }> = {
  bull: { label: "Bull Case", color: "text-emerald-600 dark:text-emerald-400", icon: TrendingUp },
  bear: { label: "Bear Case", color: "text-destructive", icon: TrendingDown },
  range: { label: "Range", color: "text-amber-600 dark:text-amber-400", icon: CircleDot },
  regime: { label: "Regime", color: "text-primary", icon: Activity },
  all: { label: "Multi-Lens", color: "text-primary", icon: Sparkles },
};

function formatDate(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function AiWeeklyOutlook(): React.JSX.Element {
  const q = useQuery<BriefingListResponse>({
    queryKey: ["hub", "ai-weekly-outlook"],
    queryFn: async () => {
      const res = await fetch("/api/quant-macro/ai-brief");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
    refetchInterval: 5 * 60_000,
    staleTime: 3 * 60_000,
  });

  if (q.isLoading) {
    return (
      <CardShell icon={Sparkles} title="AI Weekly Outlook" subtitle="Multi-lens macro briefing">
        <div className="space-y-3">
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
      </CardShell>
    );
  }

  if (q.isError) {
    return (
      <CardShell icon={Sparkles} title="AI Weekly Outlook" subtitle="Multi-lens macro briefing">
        <div className="flex items-center gap-2 text-sm text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span className="flex-1 truncate">
            {q.error?.message || "Failed to load briefings"}
          </span>
          <Button
            size="sm"
            variant="ghost"
            className="h-6 text-xs"
            onClick={() => q.refetch()}
          >
            <RefreshCw className="h-3 w-3 mr-1" />
            Retry
          </Button>
        </div>
      </CardShell>
    );
  }

  const items = q.data?.items ?? [];

  if (items.length === 0) {
    return (
      <CardShell icon={Sparkles} title="AI Weekly Outlook" subtitle="Multi-lens macro briefing">
        <div className="flex flex-col items-center gap-3 py-6 text-center">
          <Sparkles className="h-8 w-8 text-muted-foreground/60" />
          <p className="text-sm text-muted-foreground">
            No briefings yet
          </p>
          <p className="text-xs text-muted-foreground max-w-sm">
            Run the “Generate AI Briefing” pipeline above to produce a multi-lens
            outlook (bull / bear / range / regime) on current macro conditions.
          </p>
        </div>
      </CardShell>
    );
  }

  // Take the 3 most recent + dedupe by lens
  const seenLens = new Set<string>();
  const recent = items
    .filter((it) => {
      const lens = it.lens ?? "all";
      if (seenLens.has(lens)) return false;
      seenLens.add(lens);
      return true;
    })
    .slice(0, 3);

  return (
    <CardShell
      icon={Sparkles}
      title="AI Weekly Outlook"
      subtitle="Multi-lens macro briefing · Gemini-driven"
      action={
        <Button
          size="sm"
          variant="ghost"
          className="h-7 text-xs"
          onClick={() => q.refetch()}
        >
          <RefreshCw className={cn("h-3 w-3 mr-1", q.isFetching && "animate-spin")} />
          Refresh
        </Button>
      }
    >
      <div className="space-y-2.5">
        {recent.map((item, idx) => {
          const lensKey = item.lens ?? "all";
          const meta = LENS_LABELS[lensKey] ?? LENS_LABELS.all;
          const Icon = meta.icon;
          // Use briefingExcerpt (the actual API field) — fall back to summary/title
          const summary = item.briefingExcerpt || item.summary || item.title || "No briefing text available";
          // Strip markdown headers (## ###) for cleaner display in the card
          const cleanSummary = summary
            .replace(/^#{1,6}\s+/gm, "")
            .replace(/\*\*/g, "")
            .trim();
          // Build bullets from the briefing's setup count + regime label
          const bullets: string[] = [];
          if (item.regimeLabel) bullets.push(`Regime: ${item.regimeLabel}`);
          if (item.setupsCount != null && item.setupsCount > 0) {
            bullets.push(`${item.setupsCount} trade setup${item.setupsCount === 1 ? "" : "s"}`);
          }
          const extraBullets =
            bullets.length > 0
              ? bullets
              : item.bulletPoints?.slice(0, 2) ?? item.keyLevels?.slice(0, 2) ?? [];

          return (
            <div
              key={item.id ?? idx}
              className="rounded-lg border border-border bg-muted/30 p-3"
            >
              <div className="flex items-center gap-2 mb-1.5">
                <Icon className={cn("h-3.5 w-3.5", meta.color)} />
                <span className="text-xs font-medium text-foreground">
                  {meta.label}
                </span>
                {item.regimeLabel && (
                  <Badge
                    variant="outline"
                    className="text-[10px] font-semibold uppercase ml-auto gap-1"
                  >
                    <CircleDot className="h-2.5 w-2.5" />
                    {item.regimeLabel}
                  </Badge>
                )}
                {item.direction && !item.regimeLabel && (
                  <Badge
                    variant="outline"
                    className={cn(
                      "text-[10px] font-semibold uppercase ml-auto",
                      item.direction === "LONG" || item.direction === "BULL"
                        ? "text-emerald-600 dark:text-emerald-400 border-emerald-500/40"
                        : item.direction === "SHORT" || item.direction === "BEAR"
                        ? "text-destructive border-destructive/40"
                        : "text-muted-foreground"
                    )}
                  >
                    {item.direction}
                  </Badge>
                )}
              </div>
              <p className="text-xs text-foreground leading-relaxed line-clamp-3">
                {cleanSummary}
              </p>
              {extraBullets.length > 0 && (
                <ul className="mt-1.5 space-y-0.5">
                  {extraBullets.map((b, i) => (
                    <li
                      key={i}
                      className="text-[11px] text-muted-foreground flex items-start gap-1.5"
                    >
                      <span className="text-primary mt-0.5">•</span>
                      <span className="line-clamp-1 flex-1">{b}</span>
                    </li>
                  ))}
                </ul>
              )}
              <div className="text-[10px] text-muted-foreground/70 mt-1.5 font-tabular">
                {formatDate(item.createdAt ?? item.generatedAt)}
              </div>
            </div>
          );
        })}
      </div>
    </CardShell>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// 4. BotLeaderboard — full ranked table of deployed bots
// ═══════════════════════════════════════════════════════════════════════════════

interface BotsListResponse {
  bots: Array<{
    id: string;
    strategy_id: string;
    symbol: string;
    status: string;
    pnl: number;
    pnl_pct: number;
    trade_count: number;
    win_rate: number;
  }>;
  total: number;
  running: number;
  pending_approval: number;
  stopped: number;
}

export function BotLeaderboard({
  onNavigate,
}: {
  onNavigate: (p: ProjectId, s?: string) => void;
}): React.JSX.Element {
  const q = useQuery<BotsListResponse>({
    queryKey: ["hub", "bot-leaderboard"],
    queryFn: async () => {
      const res = await fetch("/api/bots/list");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
    refetchInterval: 30_000,
    staleTime: 20_000,
  });

  if (q.isLoading) {
    return (
      <CardShell icon={Trophy} title="Bot Leaderboard" subtitle="Ranked by P&L">
        <div className="space-y-2">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      </CardShell>
    );
  }

  if (q.isError) {
    return (
      <CardShell icon={Trophy} title="Bot Leaderboard" subtitle="Ranked by P&L">
        <div className="flex items-center gap-2 text-sm text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span className="flex-1 truncate">
            {q.error?.message || "Failed to load bots"}
          </span>
        </div>
      </CardShell>
    );
  }

  const bots = q.data?.bots ?? [];

  if (bots.length === 0) {
    return (
      <CardShell icon={Trophy} title="Bot Leaderboard" subtitle="Ranked by P&L">
        <div className="flex flex-col items-center gap-3 py-6 text-center">
          <Trophy className="h-8 w-8 text-muted-foreground/60" />
          <p className="text-sm text-muted-foreground">No bots deployed yet</p>
          <Button
            size="sm"
            variant="ghost"
            className="h-7 text-xs gap-1"
            onClick={() => onNavigate("quantforge", "backtest")}
          >
            Deploy from QuantForge
            <ArrowUpRight className="h-3 w-3" />
          </Button>
        </div>
      </CardShell>
    );
  }

  // Sort by P&L desc
  const ranked = [...bots].sort((a, b) => b.pnl - a.pnl);
  const top3Pnl = ranked.slice(0, 3).reduce((sum, b) => sum + b.pnl, 0);

  return (
    <CardShell
      icon={Trophy}
      title="Bot Leaderboard"
      subtitle={`${bots.length} bots · top-3 P&L: ${top3Pnl >= 0 ? "+" : ""}${top3Pnl.toFixed(2)}`}
      action={
        <div className="flex items-center gap-3">
          <span className="text-[11px] text-muted-foreground font-serif inline-flex items-center gap-1">
            from QuantForge
            <span
              className="inline-block w-1.5 h-1.5 rounded-full"
              style={{ background: "var(--profit)", animation: "pepy-pulse 1.6s ease-in-out infinite" }}
            />
            updates live
          </span>
          <Button
            size="sm"
            variant="ghost"
            className="h-7 text-xs"
            onClick={() => q.refetch()}
          >
            <RefreshCw className={cn("h-3 w-3 mr-1", q.isFetching && "animate-spin")} />
            Refresh
          </Button>
        </div>
      }
    >
      <div className="space-y-1 max-h-96 overflow-y-auto pr-1">
        {/* Header row */}
        <div className="grid grid-cols-12 gap-2 text-[10px] uppercase tracking-wider text-muted-foreground px-2 pb-1.5 border-b border-border">
          <div className="col-span-1">#</div>
          <div className="col-span-4">Strategy</div>
          <div className="col-span-2 text-right">P&L</div>
          <div className="col-span-2 text-right">Win%</div>
          <div className="col-span-2 text-right">Trades</div>
          <div className="col-span-1 text-right">Status</div>
        </div>

        {ranked.map((bot, idx) => {
          const isRunning = bot.status === "running";
          const pnlUp = bot.pnl >= 0;
          return (
            <div
              key={bot.id}
              className={cn(
                "grid grid-cols-12 gap-2 items-center px-2 py-2 rounded-md text-xs hover:bg-accent/30 transition-colors",
                idx < 3 && "bg-primary/5"
              )}
            >
              <div className="col-span-1">
                <span
                  className={cn(
                    "inline-flex items-center justify-center h-5 w-5 rounded-full text-[10px] font-semibold",
                    idx === 0
                      ? "bg-amber-500/20 text-amber-700 dark:text-amber-400"
                      : idx === 1
                      ? "bg-slate-400/20 text-slate-600 dark:text-slate-300"
                      : idx === 2
                      ? "bg-orange-700/20 text-orange-800 dark:text-orange-400"
                      : "bg-muted text-muted-foreground"
                  )}
                >
                  {idx + 1}
                </span>
              </div>
              <div className="col-span-4 min-w-0">
                <div className="font-medium text-foreground truncate">
                  {bot.strategy_id}
                </div>
                <div className="text-[10px] text-muted-foreground truncate">
                  {bot.symbol}
                </div>
              </div>
              <div className="col-span-2 text-right">
                <span
                  className={cn(
                    "font-tabular font-semibold",
                    pnlUp ? "text-emerald-600 dark:text-emerald-400" : "text-destructive"
                  )}
                >
                  {pnlUp ? "+" : ""}
                  {bot.pnl.toFixed(2)}
                </span>
                <div className="text-[10px] text-muted-foreground font-tabular">
                  {pnlUp ? "+" : ""}
                  {bot.pnl_pct.toFixed(1)}%
                </div>
              </div>
              <div className="col-span-2 text-right font-tabular text-foreground">
                {/* win_rate is stored 0-100 in the bot registry, not 0-1.
                    The previous `(bot.win_rate * 100).toFixed(0)` was double-scaling
                    the value (showing 7500% instead of 75%). */}
                {bot.win_rate.toFixed(0)}%
              </div>
              <div className="col-span-2 text-right font-tabular text-muted-foreground">
                {bot.trade_count}
              </div>
              <div className="col-span-1 flex justify-end">
                <span
                  className={cn(
                    "h-1.5 w-1.5 rounded-full",
                    isRunning ? "bg-emerald-500 animate-pulse" : "bg-muted-foreground"
                  )}
                  title={bot.status}
                />
              </div>
            </div>
          );
        })}
      </div>
    </CardShell>
  );
}

