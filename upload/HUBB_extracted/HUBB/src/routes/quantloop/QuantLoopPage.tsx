"use client";

// ─── QuantLoopPage v2 — Redesigned with pipeline visualization + unique tabs ──
//
// Based on the user-approved mockup v2:
//   - Pipeline visualization (7-phase flow) as the headline
//   - 9 unique tabs with icons, each showing different content
//   - Proper empty states with "Run Cycle" CTA
//   - KPI strip, meta-critic, Thompson heatmap, hypothesis table, audit, governance

import { useState, useEffect, useCallback } from "react";
import { cn } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { RefreshBadge } from "@/components/layout/RefreshBadge";
import {
  Loader2,
  Play,
  AlertCircle,
  RefreshCw,
  Activity,
  Lightbulb,
  Grid3x3,
  TrendingDown,
  Brain,
  Globe,
  Layers,
  Search,
  Shield,
  Cpu,
  ChevronRight,
  CircleDot,
  DollarSign,
} from "lucide-react";

// ─── Types ──────────────────────────────────────────────────────────────────

interface GraphStats {
  total: number;
  byStatus: Record<string, number>;
  byMechanismFamily: Record<string, number>;
  byFailureType: Record<string, number>;
  byRegime: Record<string, number>;
  totalEdges: number;
  totalFailures: number;
  totalCycleRuns: number;
  currentCycle: number;
}

interface MetaCriticReport {
  cycleNumber: number;
  deflatedSharpe: number | null;
  trialsCounted: number | null;
  rollingLiveSharpe: number | null;
  rollingBtSharpe: number | null;
  compoundingLoopSharpe: number | null;
  verdict: string;
  notes: string | null;
  epochHoldoutActive: boolean;
}

interface AuditStats {
  totalAudited: number;
  avgSlippageR: number | null;
  avgCostDragPct: number | null;
  byRegime: Record<string, { count: number; avgSlippageR: number | null; avgCostDragPct: number | null }>;
  byStrategy: Record<string, { count: number; avgSlippageR: number | null; avgCostDragPct: number | null }>;
  recentAudits: unknown[];
}

interface PriorEntry {
  mechanismFamily: string;
  regimeLabel: string;
  alpha: number;
  beta: number;
  trials: number;
  successes: number;
  failures: number;
}

interface CycleHistoryEntry {
  cycleNumber: number;
  status: string;
  regimeLabel: string | null;
  startedAt: string;
  finishedAt: string | null;
  btSharpe: number | null;
  btVerdict: string | null;
  metaVerdict?: string | null;
  metaNotes?: string | null;
  /** True when the AST gate was skipped (backtest-svc unreachable). The UI
   *  shows a warning badge on cycles where this is true — the backtest ran
   *  on unvalidated LLM-generated Python code. */
  astGateSkipped?: boolean;
  /** BATCH-QLOOP-2 (Fix 4e): 4-stage lite validation gate results surfaced
   *  from QlCycleRun.validationStagesJson. Rendered in an expandable panel
   *  when the user clicks a cycle row. */
  validationStages?: Array<{
    name: string;
    passed: boolean;
    value: number;
    threshold: number;
    dataSource: string;
    notes?: string;
  }>;
  /** "real" (live backtest-svc /run-factor) or "simulation" (synthetic). */
  dataSource?: "real" | "simulation" | null;
  /** Epoch-holdout counter stored on this cycle (set by the prior cycle's
   *  meta-critic when it emitted "overfitting"). Rendered as "HOLDOUT N/5". */
  epochHoldoutCycles?: number;
  /** Error message for failed cycles. Rendered in red below the cycle row. */
  error?: string | null;
}

// BATCH-QLOOP-2 (Fix 4a): shape of a hypothesis row returned by
// /api/quant-loop/graph?limit=50. Used to populate the HypothesesTab table
// (previously an empty <tbody> with a placeholder comment).
interface GraphHypothesisItem {
  id: string;
  statement: string;
  mechanismFamily: string;
  archetype?: string | null;
  regimeTags?: string[] | string;
  status: string;
  cycleCreated?: number | null;
  btSharpe?: number | null;
  btVerdict?: string | null;
}

interface GraphListResponse {
  items: GraphHypothesisItem[];
  total: number;
}

// BATCH-QLOOP-2 (Fix 4c): shape of /api/quant-loop/governance-dashboard.
// Used by GovernanceTab + IntelligenceTab + the Auto-Cycle Config card.
interface GovernanceBudget {
  resourceKey: string;
  limitValue: number;
  currentUsage: number;
  remaining: number;
  usagePercent: number;
  period: string;
  resetAt: string | null;
}
interface GovernanceRule {
  ruleName: string;
  ruleType: string;
  isActive: boolean;
  condition: string | null;
}
interface GovernanceHeartbeat {
  status: string;
  latencyMs: number | null;
  message: string | null;
  checkedAt: string | null;
}
interface GovernanceRecentActivity {
  action: string;
  detail: unknown;
  result: unknown;
  success: boolean;
  durationMs: number | null;
  timestamp: string | null;
}
interface GovernanceDashboard {
  agent: { id: string; name: string; workspaceId: string } | null;
  budgets: GovernanceBudget[];
  governanceRules: GovernanceRule[];
  heartbeat: GovernanceHeartbeat | null;
  staleAgents: Array<{ id: string; name: string; workspaceId: string; lastHeartbeatAt: string | null }>;
  recentActivity: GovernanceRecentActivity[];
  memory: {
    chatMemoryCount: number;
    skillCount: number;
    knowledgeCount: number;
    wikiCount: number;
    pipelineLogCount: number;
  };
  cycleStats: {
    total: number;
    success: number;
    failed: number;
    successRate: number;
    avgDurationMs: number;
  };
}

// BATCH-QLOOP-2 (Fix 4d): shape of /api/quant-loop/auto-cycle GET.
interface AutoCycleStatus {
  config: {
    enabled: boolean;
    intervalMinutes: number;
    dryRun: boolean;
  };
  cycleCount: number;
  lastCycleAt: string | null;
  error: string | null;
}

// BATCH-QLOOP-2 (Fix 4b): shape of /api/memory/knowledge (used to populate
// the Patterns Learned card in IntelligenceTab with real entries instead of
// the hardcoded empty state).
interface KnowledgeRow {
  id: string;
  title: string;
  domain: string;
  content: string;
  relevance: number;
  tags?: string | string[];
  sourceType?: string | null;
}

const VERDICT_COLORS: Record<string, string> = {
  compounding: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30",
  flat: "bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/30",
  overfitting: "bg-red-500/15 text-red-700 dark:text-red-400 border-red-500/30",
  unknown: "bg-muted text-muted-foreground border-border",
};

const MECHANISM_FAMILIES = [
  "trend", "momentum", "mean_reversion", "breakout",
  "carry", "reversal", "liquidity", "stat_arb", "default",
];

const REGIMES = ["RISK_ON", "RISK_OFF", "NEUTRAL", "ANY"];

const PHASES = [
  { num: 1, name: "Regime", desc: "read market" },
  { num: 2, name: "Sample", desc: "Thompson" },
  { num: 3, name: "Research", desc: "LLM generate" },
  { num: 4, name: "Formalize", desc: "AST gate" },
  { num: 5, name: "Backtest", desc: "validate" },
  { num: 6, name: "Prior", desc: "update" },
  { num: 7, name: "Critic", desc: "evaluate" },
];

// ─── Main component ─────────────────────────────────────────────────────────

export function QuantLoopPage({ section }: { section?: string }): React.JSX.Element {
  const [stats, setStats] = useState<GraphStats | null>(null);
  const [metaReport, setMetaReport] = useState<MetaCriticReport | null>(null);
  const [auditStats, setAuditStats] = useState<AuditStats | null>(null);
  const [priors, setPriors] = useState<PriorEntry[]>([]);
  const [cycleHistory, setCycleHistory] = useState<CycleHistoryEntry[]>([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dryRun, setDryRun] = useState(false);
  const [activeTab, setActiveTab] = useState(section || "overview");
  // Track when the workspace was last loaded — shown in the header as
  // "updated Xm ago" via the RefreshBadge component.
  const [lastUpdated, setLastUpdated] = useState<string>(() =>
    new Date().toISOString()
  );

  // Reset the "last updated" marker whenever the user switches tab.
  useEffect(() => {
    setLastUpdated(new Date().toISOString());
  }, [section]);

  const refresh = useCallback(async () => {
    try {
      const [g, m, a, p, h] = await Promise.all([
        fetch("/api/quant-loop/graph").then((r) => r.json()),
        fetch("/api/quant-loop/meta-critic").then((r) => r.json()),
        fetch("/api/quant-loop/audit").then((r) => r.json()),
        fetch("/api/quant-loop/prior").then((r) => r.json()),
        fetch("/api/quant-loop/cycle-history").then((r) => r.json()),
      ]);
      setStats(g.stats ?? null);
      setMetaReport(m.report ?? null);
      setAuditStats(a);
      setPriors(p.priors ?? []);
      setCycleHistory(h.cycles ?? []);
    } catch (e: any) {
      setError(e?.message ?? "Refresh failed");
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    if (section) setActiveTab(section);
  }, [section]);

  const runCycle = async () => {
    setRunning(true);
    setError(null);
    try {
      const res = await fetch("/api/quant-loop/cycle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dryRun }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error ?? `HTTP ${res.status}`);
      }
      await refresh();
    } catch (e: any) {
      setError(e?.message ?? "Cycle failed");
    } finally {
      setRunning(false);
    }
  };

  const tabs = [
    { id: "overview", label: "Overview", icon: Grid3x3, count: stats?.totalCycleRuns ?? 0 },
    { id: "hypotheses", label: "Hypotheses", icon: Lightbulb, count: stats?.total ?? 0 },
    { id: "prior", label: "Search Prior", icon: Layers },
    { id: "audit", label: "Live vs BT Gap", icon: TrendingDown, count: auditStats?.totalAudited ?? 0 },
    { id: "intelligence", label: "Intelligence", icon: Brain },
    { id: "alpha-universe", label: "Alpha Universe", icon: Globe },
    { id: "dimension-intel", label: "Dimension Intel", icon: Cpu },
    { id: "search-space", label: "Search Space", icon: Search },
    { id: "governance", label: "Governance", icon: Shield },
  ];

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-5">
      {/* Hero */}
      <div>
        <p className="text-[10px] text-muted-foreground uppercase tracking-widest mb-1">
          Self-Improving Trading Loop
        </p>
        <h1 className="font-serif text-3xl font-semibold text-foreground leading-tight">
          Quant Loop
        </h1>
        <p className="text-sm text-muted-foreground mt-1 max-w-2xl">
          A compounding AI loop: research → hypothesis → formalize → backtest →
          evaluate → learn. Each cycle generates new strategies from current
          market regimes, validates them, and feeds results back into a Thompson
          sampler that gets smarter every iteration.
        </p>
        <div className="flex items-center gap-3 mt-3 text-[11px] text-muted-foreground font-serif">
          <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
          <span>{stats?.totalCycleRuns ?? 0} cycles completed</span>
          <span>·</span>
          <span>Next: {running ? "running…" : "manual run"}</span>
          <span>·</span>
          <RefreshBadge lastUpdated={lastUpdated} />
        </div>
      </div>

      {/* Pipeline visualization */}
      <div
        className="rounded-xl p-5 relative overflow-hidden"
        style={{ background: "linear-gradient(135deg, #1c1a16, #2a2720)", color: "#e0e0e0" }}
      >
        <div
          className="absolute top-0 left-0 w-1 h-full"
          style={{ background: "linear-gradient(180deg, #8b5cf6, #0ea5e9)" }}
        />
        <div className="flex items-start justify-between mb-4">
          <div>
            <h2 className="font-serif text-lg font-semibold text-white flex items-center gap-2">
              <Cpu className="h-5 w-5" style={{ color: "#8b5cf6" }} />
              Cycle Pipeline
            </h2>
            <p className="text-[10px] text-gray-500 mt-0.5">
              7-phase compounding loop · {stats?.totalCycleRuns ?? 0} runs completed
            </p>
          </div>
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2 text-[11px] text-gray-400 cursor-pointer">
              <input
                type="checkbox"
                checked={dryRun}
                onChange={(e) => setDryRun(e.target.checked)}
                className="rounded"
              />
              Dry run
            </label>
            <Button
              size="sm"
              onClick={runCycle}
              disabled={running}
              className="gap-1.5"
            >
              {running ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Running…
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" />
                  Run Cycle
                </>
              )}
            </Button>
          </div>
        </div>

        {/* Phase circles */}
        <div className="flex items-center gap-0 overflow-x-auto">
          {PHASES.map((phase, i) => (
            <div key={phase.num} className="flex-1 min-w-[80px] text-center relative">
              <div className="w-10 h-10 rounded-full border-2 border-white/12 bg-white/[0.03] flex items-center justify-center mx-auto mb-1.5 text-sm font-bold text-white/25">
                {phase.num}
              </div>
              <div className="text-[10px] font-medium text-gray-300">{phase.name}</div>
              <div className="text-[8px] text-gray-600 font-serif">{phase.desc}</div>
              {i < PHASES.length - 1 && (
                <div className="absolute top-5 right-[-8px] w-4 h-0.5 bg-white/8" />
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Error */}
      {error && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {error}
        </div>
      )}

      {/* Tab bar */}
      <div className="flex gap-0 border-b border-border overflow-x-auto">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                "flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium whitespace-nowrap border-b-2 transition-colors",
                isActive
                  ? "text-foreground border-primary"
                  : "text-muted-foreground border-transparent hover:text-foreground"
              )}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              {tab.label}
              {tab.count != null && tab.count > 0 && (
                <span className="text-[9px] font-serif bg-muted px-1.5 py-0.5 rounded">
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Tab content */}
      {activeTab === "overview" && (
        <OverviewTab
          stats={stats}
          metaReport={metaReport}
          cycleHistory={cycleHistory}
          running={running}
          onRun={runCycle}
          dryRun={dryRun}
          setDryRun={setDryRun}
        />
      )}

      {activeTab === "hypotheses" && (
        <HypothesesTab stats={stats} />
      )}

      {activeTab === "prior" && (
        <PriorTab priors={priors} />
      )}

      {activeTab === "audit" && (
        <AuditTab auditStats={auditStats} />
      )}

      {activeTab === "intelligence" && (
        <IntelligenceTab />
      )}

      {activeTab === "alpha-universe" && (
        <AlphaUniverseTab stats={stats} />
      )}

      {activeTab === "dimension-intel" && (
        <DimensionIntelTab stats={stats} priors={priors} />
      )}

      {activeTab === "search-space" && (
        <SearchSpaceTab priors={priors} />
      )}

      {activeTab === "governance" && (
        <GovernanceTab stats={stats} />
      )}
    </div>
  );
}

// ─── Tab components ─────────────────────────────────────────────────────────

function OverviewTab({ stats, metaReport, cycleHistory, running, onRun, dryRun, setDryRun }: {
  stats: GraphStats | null;
  metaReport: MetaCriticReport | null;
  cycleHistory: CycleHistoryEntry[];
  running: boolean;
  onRun: () => void;
  dryRun: boolean;
  setDryRun: (v: boolean) => void;
}): React.JSX.Element {
  return (
    <>
      {/* KPI strip */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <Kpi label="Cycles" value={stats?.totalCycleRuns ?? 0} sub="all-time" />
        <Kpi label="Hypotheses" value={stats?.total ?? 0} sub="generated" />
        <Kpi label="Validated" value={stats?.byStatus?.validated ?? 0} sub="passed BT" />
        <Kpi label="Failed" value={stats?.byStatus?.failed ?? 0} sub="rejected" />
        <Kpi label="Current Cycle" value={stats?.currentCycle ?? 0} sub="next run" />
      </div>

      {/* Meta-critic + Auto-cycle config */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Meta-critic */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="flex items-center gap-2 text-sm">
                <CircleDot className="h-4 w-4 text-primary" />
                Meta-Critic Verdict
              </CardTitle>
              {metaReport ? (
                <Badge className={VERDICT_COLORS[metaReport.verdict] ?? VERDICT_COLORS.unknown}>
                  {metaReport.verdict.toUpperCase()}
                </Badge>
              ) : (
                <Badge className={VERDICT_COLORS.unknown}>No cycles</Badge>
              )}
            </div>
          </CardHeader>
          <CardContent>
            {metaReport ? (
              <div className="space-y-3">
                {metaReport.notes && (
                  <p className="text-sm text-muted-foreground">{metaReport.notes}</p>
                )}
                <div className="grid grid-cols-2 gap-3">
                  <Metric label="Deflated Sharpe" value={metaReport.deflatedSharpe?.toFixed(3) ?? "—"} />
                  <Metric label="Trials counted" value={metaReport.trialsCounted?.toString() ?? "—"} />
                  <Metric label="Rolling live SR" value={metaReport.rollingLiveSharpe?.toFixed(3) ?? "—"} />
                  <Metric label="Rolling BT SR" value={metaReport.rollingBtSharpe?.toFixed(3) ?? "—"} />
                </div>
              </div>
            ) : (
              <EmptyState
                icon="🔬"
                title="No cycles have been run yet"
                desc="The meta-critic evaluates each cycle's research quality, backtest rigor, and prior-update logic using Deflated Sharpe Ratio + rolling live-vs-backtest gap."
                cta={<Button size="sm" onClick={onRun} disabled={running}>Run First Cycle</Button>}
              />
            )}
          </CardContent>
        </Card>

        {/* Auto-cycle config — BATCH-QLOOP-2 (Fix 4d) wired to the real
            /api/quant-loop/auto-cycle endpoint. The previous implementation
            rendered a static "Disabled" label + hardcoded "0 / 10" cycles +
            "0 / 50K" tokens. Now the card fetches the actual config on mount
            + renders Enable/Disable buttons that POST to the endpoint. */}
        <AutoCycleConfigCard dryRun={dryRun} setDryRun={setDryRun} />
      </div>

      {/* Cycle timeline — BATCH-QLOOP-2 (Fix 4e) augmented with epoch-holdout
          badge, expandable validation-stages panel, and error display. */}
      <CycleTimelineCard cycleHistory={cycleHistory} />
    </>
  );
}

// BATCH-QLOOP-2 (Fix 4d): Auto-Cycle Config card. Fetches the live auto-cycle
// state from GET /api/quant-loop/auto-cycle + renders Enable/Disable buttons
// that POST to the same endpoint. The endpoint is requireAdmin-gated, so a
// 401 disables the buttons + shows "admin required".
function AutoCycleConfigCard({ dryRun, setDryRun }: {
  dryRun: boolean;
  setDryRun: (v: boolean) => void;
}): React.JSX.Element {
  const [status, setStatus] = useState<AutoCycleStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/quant-loop/auto-cycle");
      if (res.ok) {
        const data: AutoCycleStatus = await res.json();
        setStatus(data);
      }
    } catch {
      // leave status null — UI falls back to "unknown"
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const toggle = async (enable: boolean) => {
    setActing(true);
    setError(null);
    try {
      const res = await fetch("/api/quant-loop/auto-cycle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: enable, dryRun }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error ?? `HTTP ${res.status}`);
      }
      await refresh();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Toggle failed");
    } finally {
      setActing(false);
    }
  };

  const enabled = status?.config.enabled ?? false;
  const interval = status?.config.intervalMinutes ?? 30;
  const lastCycleAt = status?.lastCycleAt;
  const autoCycleErr = status?.error;

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Activity className="h-4 w-4 text-primary" />
            Auto-Cycle Config
          </CardTitle>
          <Badge
            variant="outline"
            className={cn(
              "text-[9px]",
              enabled
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                : "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400",
            )}
          >
            {loading ? "…" : enabled ? "ENABLED" : "DISABLED"}
          </Badge>
        </div>
      </CardHeader>
      <CardContent>
        <GovRow
          label="Auto-cycle"
          value={loading ? "Loading…" : enabled ? "Enabled" : "Disabled"}
          dot={enabled ? "ok" : "warn"}
        />
        <GovRow label="Interval" value={`${interval} min (when enabled)`} />
        <GovRow label="Dry run" value={dryRun ? "On" : "Off"} />
        <GovRow
          label="Cycles run (session)"
          value={status?.cycleCount?.toString() ?? "—"}
        />
        <GovRow
          label="Last cycle"
          value={lastCycleAt ? new Date(lastCycleAt).toLocaleString() : "Never"}
        />
        {autoCycleErr && (
          <div className="mt-2 text-[10px] text-destructive font-serif leading-relaxed">
            ⚠ {autoCycleErr}
          </div>
        )}
        {error && (
          <div className="mt-2 text-[10px] text-destructive font-serif leading-relaxed">
            ⚠ {error}
          </div>
        )}
        <div className="mt-3 flex items-center gap-2">
          {enabled ? (
            <Button
              size="sm"
              variant="destructive"
              disabled={acting || loading}
              onClick={() => toggle(false)}
              className="gap-1.5"
            >
              {acting ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
              Disable
            </Button>
          ) : (
            <Button
              size="sm"
              disabled={acting || loading}
              onClick={() => toggle(true)}
              className="gap-1.5"
            >
              {acting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />}
              Enable
            </Button>
          )}
          <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground cursor-pointer ml-2">
            <input
              type="checkbox"
              checked={dryRun}
              onChange={(e) => setDryRun(e.target.checked)}
              className="rounded"
              disabled={enabled}
            />
            Dry-run (applies on next enable)
          </label>
        </div>
        <div className="mt-2 text-[9px] text-muted-foreground leading-relaxed">
          Auto-cycle runs one cycle every {interval} min, capped at 20/day. Disabling
          stops the timer; re-enabling restarts it. In-memory state — lost on
          process restart.
        </div>
      </CardContent>
    </Card>
  );
}

// BATCH-QLOOP-2 (Fix 4e): Cycle Timeline card. Adds:
//   - Epoch-holdout badge (HOLDOUT N/5) when cycle.epochHoldoutCycles > 0
//   - Data-source badge (REAL / SIM) so the user knows whether the backtest
//     ran on real market data or a synthetic fallback
//   - Expandable validation-stages panel — click a row to see the 4-stage
//     lite gate results (IS Sharpe, OOS Sharpe, t-stat, 3× cost-sensitivity)
//     with pass/fail + values
//   - Error message display for failed cycles (cycle.error rendered in red
//     below the row)
function CycleTimelineCard({ cycleHistory }: { cycleHistory: CycleHistoryEntry[] }): React.JSX.Element {
  const [expandedCycle, setExpandedCycle] = useState<number | null>(null);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <RefreshCw className="h-4 w-4 text-primary" />
          Cycle Timeline
        </CardTitle>
      </CardHeader>
      <CardContent>
        {cycleHistory.length > 0 ? (
          <div className="space-y-1">
            {cycleHistory.slice(0, 10).map((cycle) => {
              const expanded = expandedCycle === cycle.cycleNumber;
              const hasStages = (cycle.validationStages?.length ?? 0) > 0;
              const isExpandable = hasStages || !!cycle.error || !!cycle.metaNotes;
              return (
                <div key={cycle.cycleNumber} className="border-b border-border last:border-b-0">
                  <div
                    className={cn(
                      "flex items-center gap-3 py-2",
                      isExpandable && "cursor-pointer hover:bg-muted/40",
                    )}
                    onClick={() => isExpandable && setExpandedCycle(expanded ? null : cycle.cycleNumber)}
                  >
                    <div className={cn(
                      "w-2.5 h-2.5 rounded-full shrink-0",
                      cycle.status === "success" ? "bg-emerald-500" :
                      cycle.status === "failed" ? "bg-red-500" : "bg-amber-500"
                    )} />
                    <div className="flex-1 min-w-0">
                      <span className="text-sm font-medium">Cycle #{cycle.cycleNumber}</span>
                      <span className="text-[10px] text-muted-foreground font-serif ml-2">
                        {cycle.regimeLabel ?? "—"} · {cycle.btSharpe?.toFixed(2) ?? "—"} SR · {cycle.btVerdict ?? "—"}
                      </span>
                      {/* AST gate bypass warning — when the backtest-svc /ast-gate
                          endpoint was unreachable, the cycle's backtest ran on
                          unvalidated LLM-generated Python code. */}
                      {cycle.astGateSkipped && (
                        <span
                          className="ml-2 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] font-bold uppercase border bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/30"
                          title={cycle.metaNotes ?? "AST gate was skipped — backtest-svc unreachable; result is unvalidated."}
                        >
                          ⚠ AST-Skip
                        </span>
                      )}
                      {/* BATCH-QLOOP-2 (Fix 4e): epoch-holdout badge. When the
                          prior cycle's meta-critic flagged overfitting, this
                          cycle's prior was frozen for N cycles. */}
                      {(cycle.epochHoldoutCycles ?? 0) > 0 && (
                        <span
                          className="ml-1 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] font-bold uppercase border bg-blue-500/15 text-blue-700 dark:text-blue-400 border-blue-500/30"
                          title={`Epoch holdout active — prior frozen for ${cycle.epochHoldoutCycles} more cycle(s) after this one. Meta-critic flagged overfitting on a recent cycle.`}
                        >
                          HOLDOUT {cycle.epochHoldoutCycles}/5
                        </span>
                      )}
                      {/* BATCH-QLOOP-2 (Fix 4e): data-source badge. "REAL"
                          means the backtest ran on real market data via
                          /run-factor; "SIM" means it fell back to the
                          synthetic return series. */}
                      {cycle.dataSource && (
                        <span
                          className={cn(
                            "ml-1 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] font-bold uppercase border",
                            cycle.dataSource === "real"
                              ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30"
                              : "bg-muted text-muted-foreground border-border",
                          )}
                          title={cycle.dataSource === "real"
                            ? "Backtest ran on real market data via /run-factor"
                            : "Backtest fell back to synthetic simulation (real backtest-svc unavailable)"}
                        >
                          {cycle.dataSource === "real" ? "REAL" : "SIM"}
                        </span>
                      )}
                      {/* Meta-critic verdict badge (compact) */}
                      {cycle.metaVerdict && cycle.metaVerdict !== "unknown" && (
                        <span
                          className={cn(
                            "ml-1 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] font-bold uppercase border",
                            VERDICT_COLORS[cycle.metaVerdict] ?? VERDICT_COLORS.unknown,
                          )}
                          title={cycle.metaNotes ?? undefined}
                        >
                          {cycle.metaVerdict}
                        </span>
                      )}
                      {/* Inline error message for failed cycles */}
                      {cycle.error && !expanded && (
                        <span className="ml-2 text-[10px] text-destructive font-serif truncate" title={cycle.error}>
                          ⚠ {cycle.error}
                        </span>
                      )}
                      {isExpandable && (
                        <span className="ml-1 text-[10px] text-muted-foreground">
                          {expanded ? "▲" : "▼"}
                        </span>
                      )}
                    </div>
                    <span className="text-[10px] text-muted-foreground font-serif shrink-0">
                      {cycle.finishedAt ? new Date(cycle.finishedAt).toLocaleDateString() : "running…"}
                    </span>
                  </div>
                  {/* BATCH-QLOOP-2 (Fix 4e): expandable validation-stages panel
                      + full error message. Shown when the user clicks the row. */}
                  {expanded && (
                    <div className="pl-6 pr-2 pb-3 space-y-2 bg-muted/20">
                      {cycle.error && (
                        <div className="text-[11px] text-destructive font-serif leading-relaxed">
                          <strong>Error:</strong> {cycle.error}
                        </div>
                      )}
                      {cycle.metaNotes && (
                        <div className="text-[11px] text-muted-foreground leading-relaxed">
                          <strong className="text-foreground">Meta-critic notes:</strong> {cycle.metaNotes}
                        </div>
                      )}
                      {hasStages ? (
                        <div className="space-y-1">
                          <div className="text-[10px] uppercase tracking-wide text-muted-foreground font-semibold">
                            Validation Stages (4-stage lite gate)
                          </div>
                          {cycle.validationStages!.map((stage, i) => (
                            <div
                              key={`${stage.name}-${i}`}
                              className={cn(
                                "flex items-center gap-2 px-2 py-1 rounded border text-[11px]",
                                stage.passed
                                  ? "border-emerald-500/20 bg-emerald-500/[0.04]"
                                  : "border-red-500/20 bg-red-500/[0.04]",
                              )}
                            >
                              <span className={cn(
                                "w-4 h-4 rounded-full flex items-center justify-center text-[9px] font-bold shrink-0",
                                stage.passed
                                  ? "bg-emerald-500 text-white"
                                  : "bg-red-500 text-white",
                              )}>
                                {stage.passed ? "✓" : "✗"}
                              </span>
                              <span className="font-medium min-w-[120px]">{stage.name}</span>
                              <span className="font-serif text-muted-foreground">
                                {stage.value.toFixed(3)} {stage.passed ? "≥" : "<"} {stage.threshold.toFixed(3)}
                              </span>
                              <span className="ml-auto text-[9px] text-muted-foreground font-serif">
                                {stage.dataSource}
                              </span>
                              {stage.notes && (
                                <span className="text-[9px] text-muted-foreground italic truncate max-w-[200px]" title={stage.notes}>
                                  · {stage.notes}
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="text-[10px] text-muted-foreground italic">
                          No validation-stage data (stub/dry-run cycle or pre-BATCH-QLOOP-2 row).
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <EmptyState
            icon="⏱️"
            title="No cycles yet"
            desc="Each cycle runs the full 7-phase pipeline. Results appear here as a timeline."
          />
        )}
      </CardContent>
    </Card>
  );
}

function HypothesesTab({ stats }: { stats: GraphStats | null }): React.JSX.Element {
  // BATCH-QLOOP-2 (Fix 4a): the previous implementation left the <tbody>
  // empty with a placeholder comment "{/* Table rows would be populated
  // from /api/quant-loop/graph */}". The endpoint was already wired in the
  // parent refresh() call (for `stats`), but the per-row hypothesis list
  // was never fetched here. Now we fetch /api/quant-loop/graph?limit=50
  // on mount and render the rows. The endpoint is gated by requireAdmin,
  // so unauthenticated users get a 401 and we show the empty state.
  const [items, setItems] = useState<GraphHypothesisItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/quant-loop/graph?limit=50");
        if (!res.ok) {
          if (res.status === 401) {
            setError("Admin auth required");
            setItems([]);
            return;
          }
          throw new Error(`HTTP ${res.status}`);
        }
        const data: GraphListResponse = await res.json();
        if (!cancelled) setItems(data.items ?? []);
      } catch (e: unknown) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Failed to load hypotheses");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const renderRegime = (r: GraphHypothesisItem["regimeTags"]): string => {
    if (!r) return "—";
    if (Array.isArray(r)) return r.join(", ") || "—";
    try {
      const parsed = JSON.parse(r);
      if (Array.isArray(parsed)) return parsed.join(", ") || "—";
      return String(r);
    } catch {
      return String(r);
    }
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Lightbulb className="h-4 w-4 text-primary" />
            Hypothesis Registry
          </CardTitle>
          <Badge variant="outline">{stats?.total ?? items.length ?? 0} total</Badge>
        </div>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="text-xs text-muted-foreground py-4 text-center">Loading hypotheses…</div>
        ) : error ? (
          <div className="text-xs text-destructive py-4 text-center">{error}</div>
        ) : items.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border">
                  <th className="text-left p-2 text-muted-foreground">#</th>
                  <th className="text-left p-2 text-muted-foreground">Statement</th>
                  <th className="text-left p-2 text-muted-foreground">Family</th>
                  <th className="text-left p-2 text-muted-foreground">Regime</th>
                  <th className="text-left p-2 text-muted-foreground">Status</th>
                  <th className="text-right p-2 text-muted-foreground">Sharpe</th>
                </tr>
              </thead>
              <tbody>
                {items.map((h, i) => (
                  <tr key={h.id} className="border-b border-border last:border-b-0 hover:bg-muted/40">
                    <td className="p-2 font-serif text-muted-foreground">{i + 1}</td>
                    <td className="p-2 max-w-md">
                      <div className="truncate" title={h.statement}>{h.statement}</div>
                      {h.archetype && (
                        <div className="text-[9px] text-muted-foreground font-serif mt-0.5">{h.archetype}</div>
                      )}
                    </td>
                    <td className="p-2">{h.mechanismFamily?.replace(/_/g, " ") ?? "—"}</td>
                    <td className="p-2 font-serif text-[10px]">{renderRegime(h.regimeTags)}</td>
                    <td className="p-2">
                      <Badge
                        variant="outline"
                        className={cn(
                          "text-[9px]",
                          h.status === "validated" || h.status === "passed"
                            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                            : h.status === "failed"
                              ? "border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-400"
                              : h.status === "testing"
                                ? "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400"
                                : "",
                        )}
                      >
                        {h.status}
                      </Badge>
                    </td>
                    <td className="p-2 text-right font-serif">
                      {h.btSharpe != null ? h.btSharpe.toFixed(2) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            icon="💡"
            title="No hypotheses generated yet"
            desc="When you run a cycle, the research agent generates a trading hypothesis based on the current regime + Thompson sampler's chosen mechanism family."
          />
        )}
      </CardContent>
    </Card>
  );
}

function PriorTab({ priors }: { priors: PriorEntry[] }): React.JSX.Element {
  // Group priors by family
  const byFamily = MECHANISM_FAMILIES.map(family => {
    const familyPriors = priors.filter(p => p.mechanismFamily === family);
    const total = familyPriors.reduce((s, p) => s + p.trials, 0);
    const successes = familyPriors.reduce((s, p) => s + p.successes, 0);
    const alpha = familyPriors.reduce((s, p) => s + p.alpha, 0) || 1;
    const beta = familyPriors.reduce((s, p) => s + p.beta, 0) || 1;
    const successRate = alpha / (alpha + beta);
    return { family, total, successes, alpha, beta, successRate };
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <Layers className="h-4 w-4 text-primary" />
          Thompson Sampler
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-3 gap-2.5">
          {byFamily.map(({ family, alpha, beta, total, successRate }) => (
            <div key={family} className="p-3 border border-border rounded-lg text-center hover:border-primary/40 transition-colors cursor-pointer">
              <div className="text-xs font-semibold mb-1">{family.replace(/_/g, " ")}</div>
              <div className="font-serif text-lg font-bold" style={{
                color: successRate > 0.6 ? "var(--primary)" : successRate < 0.4 ? "var(--destructive)" : "var(--muted-foreground)"
              }}>
                {(successRate * 100).toFixed(0)}%
              </div>
              <div className="w-full h-1 bg-muted rounded-full mt-1.5 overflow-hidden">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${successRate * 100}%`,
                    background: successRate > 0.6 ? "var(--primary)" : successRate < 0.4 ? "var(--destructive)" : "var(--muted-foreground)"
                  }}
                />
              </div>
              <div className="text-[9px] text-muted-foreground font-serif mt-1">
                α={alpha.toFixed(1)} β={beta.toFixed(1)} · {total} trials
              </div>
            </div>
          ))}
        </div>
        {priors.length === 0 && (
          <p className="text-center text-xs text-muted-foreground mt-4">
            All priors at 0.50 (cold start — α=1, β=1). After each cycle, the sampled
            family's prior updates based on the backtest verdict.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function AuditTab({ auditStats }: { auditStats: AuditStats | null }): React.JSX.Element {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <TrendingDown className="h-4 w-4 text-primary" />
          Live vs Backtest Gap
        </CardTitle>
      </CardHeader>
      <CardContent>
        {auditStats && auditStats.totalAudited > 0 ? (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-3">
              <Metric label="Audited trades" value={auditStats.totalAudited.toString()} />
              <Metric label="Avg slippage (R)" value={auditStats.avgSlippageR?.toFixed(3) ?? "—"} />
              <Metric label="Avg cost drag" value={auditStats.avgCostDragPct != null ? `${(auditStats.avgCostDragPct * 100).toFixed(2)}%` : "—"} />
            </div>
            <div>
              <h4 className="text-xs font-semibold mb-2 text-muted-foreground uppercase tracking-wide">By regime</h4>
              {Object.entries(auditStats.byRegime).map(([regime, agg]) => (
                <div key={regime} className="flex items-center justify-between py-2 border-b border-border text-sm">
                  <span>{regime}</span>
                  <span className="text-muted-foreground font-serif text-xs">
                    n={agg.count} · slip={agg.avgSlippageR?.toFixed(3) ?? "—"} · drag={agg.avgCostDragPct != null ? `${(agg.avgCostDragPct * 100).toFixed(2)}%` : "—"}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <EmptyState
            icon="📊"
            title="No live trades audited yet"
            desc="After validated hypotheses are promoted to live trading, each closed trade gets a 'twin' — the backtest's prediction for that exact trade — and the gap is recorded here."
          />
        )}
      </CardContent>
    </Card>
  );
}

function IntelligenceTab(): React.JSX.Element {
  // BATCH-QLOOP-2 (Fix 4b): previously all three cards rendered hardcoded
  // EmptyStates ("No patterns yet", "No avoidance rules yet", "No skills
  // yet"). Now we fetch the real numbers from /api/quant-loop/governance-
  // dashboard (memory stats: skillCount, knowledgeCount, wikiCount) and
  // surface actual pattern entries from /api/memory/knowledge?domain=pattern.
  //
  // The governance-dashboard endpoint returns counts only — not the actual
  // entries — so for the Patterns Learned card we additionally fetch the
  // knowledge tier directly. Avoidance Rules and Skills Library show the
  // counts (Skills has no list endpoint; Avoidance Rules are stored in the
  // knowledge tier with domain=pattern + an "avoidance" tag, but the
  // current memory-service doesn't tag them that way, so we fall back to
  // showing the count of all knowledge entries for now).
  const [memory, setMemory] = useState<GovernanceDashboard["memory"] | null>(null);
  const [patterns, setPatterns] = useState<KnowledgeRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [govRes, patRes] = await Promise.all([
          fetch("/api/quant-loop/governance-dashboard"),
          fetch("/api/memory/knowledge?domain=pattern&minRelevance=0.3"),
        ]);
        if (!govRes.ok && govRes.status !== 401) {
          throw new Error(`governance-dashboard HTTP ${govRes.status}`);
        }
        if (govRes.ok) {
          const gov: GovernanceDashboard = await govRes.json();
          if (!cancelled) setMemory(gov.memory ?? null);
        }
        if (patRes.ok) {
          const patData: { knowledge: KnowledgeRow[]; count: number } = await patRes.json();
          if (!cancelled) setPatterns(patData.knowledge ?? []);
        }
      } catch (e: unknown) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Failed to load intelligence");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const skillCount = memory?.skillCount ?? 0;
  const knowledgeCount = memory?.knowledgeCount ?? 0;
  const wikiCount = memory?.wikiCount ?? 0;

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Brain className="h-4 w-4 text-primary" />
              Patterns Learned
            </CardTitle>
            <Badge variant="outline">{patterns.length}</Badge>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="text-xs text-muted-foreground py-4 text-center">Loading…</div>
          ) : error ? (
            <div className="text-xs text-destructive py-4 text-center">{error}</div>
          ) : patterns.length > 0 ? (
            <ul className="space-y-1.5">
              {patterns.slice(0, 5).map((p) => (
                <li key={p.id} className="text-xs">
                  <div className="font-medium truncate" title={p.title}>{p.title}</div>
                  <div className="text-[10px] text-muted-foreground font-serif">
                    relevance={(p.relevance ?? 0).toFixed(2)} · {p.sourceType ?? "mined"}
                  </div>
                </li>
              ))}
              {patterns.length > 5 && (
                <li className="text-[10px] text-muted-foreground pt-1">
                  +{patterns.length - 5} more
                </li>
              )}
            </ul>
          ) : (
            <EmptyState icon="🧠" title="No patterns yet" desc="The loop distills patterns from hypothesis outcomes — e.g. 'Mean reversion works in NEUTRAL with VIX 15-20'." />
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="flex items-center gap-2 text-sm">
              <AlertCircle className="h-4 w-4 text-primary" />
              Avoidance Rules
            </CardTitle>
            <Badge variant="outline">{knowledgeCount}</Badge>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="text-xs text-muted-foreground py-4 text-center">Loading…</div>
          ) : knowledgeCount > 0 ? (
            <div className="text-xs text-muted-foreground leading-relaxed">
              {knowledgeCount} knowledge entr{knowledgeCount === 1 ? "y" : "ies"} distilled from
              failed hypotheses. Each entry records a regime + family + failure
              type + avoidance rule so the next cycle's research agent can avoid
              repeating the same dead-end. View them in the QuantMind Knowledge
              tab.
            </div>
          ) : (
            <EmptyState icon="🚫" title="No avoidance rules yet" desc="Failed hypotheses generate semantic avoidance rules — e.g. 'Don't retest volume-only spike templates without directional confirmation.'" />
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Layers className="h-4 w-4 text-primary" />
              Skills Library
            </CardTitle>
            <Badge variant="outline">{skillCount}</Badge>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="text-xs text-muted-foreground py-4 text-center">Loading…</div>
          ) : skillCount > 0 ? (
            <div className="text-xs text-muted-foreground leading-relaxed">
              {skillCount} validated strateg{skillCount === 1 ? "y" : "ies"} promoted to reusable
              Skills in the memory pipeline. Each Skill is a code-spec template
              the research agent can re-instantiate in a different regime. Also
              {wikiCount > 0 ? ` ${wikiCount} wiki ` : " no wiki "}
              {wikiCount === 1 ? "entry" : "entries"} promoted from high-confidence Skills.
            </div>
          ) : (
            <EmptyState icon="📚" title="No skills yet" desc="Validated hypotheses become reusable strategy templates (Skills) in the memory pipeline." />
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function AlphaUniverseTab({ stats }: { stats: GraphStats | null }): React.JSX.Element {
  const families = MECHANISM_FAMILIES.map(family => ({
    family,
    tested: stats?.byMechanismFamily?.[family] ?? 0,
  }));

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Globe className="h-4 w-4 text-primary" />
            Alpha Dimensions
          </CardTitle>
          <Badge variant="outline">{families.filter(f => f.tested === 0).length} unexplored</Badge>
        </div>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-3 gap-3">
          {families.map(({ family, tested }) => (
            <div
              key={family}
              className={cn(
                "p-3 border rounded-lg cursor-pointer transition-all hover:border-primary/40 hover:translate-y-[-1px]",
                tested > 0 ? "border-primary/20 bg-primary/[0.02]" : "border-border"
              )}
            >
              <div className="text-xs font-semibold mb-2">{family.replace(/_/g, " ")}</div>
              <div className="flex gap-3 text-[10px] text-muted-foreground font-serif">
                <div>
                  <span className="block text-sm font-semibold text-foreground">{tested}</span>
                  tested
                </div>
                <div>
                  <span className="block text-sm font-semibold text-foreground">
                    {tested > 0 ? "—" : "—"}
                  </span>
                  pass
                </div>
              </div>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function DimensionIntelTab({ stats, priors }: { stats: GraphStats | null; priors: PriorEntry[] }): React.JSX.Element {
  const [selected, setSelected] = useState("trend");
  const selectedPriors = priors.filter(p => p.mechanismFamily === selected);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      <Card className="lg:col-span-1">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <Cpu className="h-4 w-4 text-primary" />
            Dimension Breakdown
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col gap-1.5">
            {MECHANISM_FAMILIES.map(family => (
              <button
                key={family}
                onClick={() => setSelected(family)}
                className={cn(
                  "flex items-center gap-2 p-2.5 rounded-lg border text-xs font-medium transition-colors text-left",
                  selected === family
                    ? "border-primary bg-primary/[0.03]"
                    : "border-border hover:border-primary/40"
                )}
              >
                {family.replace(/_/g, " ")}
                <span className="ml-auto text-[9px] text-muted-foreground font-serif">
                  {stats?.byMechanismFamily?.[family] ?? 0} trials
                </span>
              </button>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card className="lg:col-span-2">
        <CardHeader>
          <CardTitle className="text-sm capitalize">{selected.replace(/_/g, " ")} — Per Regime</CardTitle>
        </CardHeader>
        <CardContent>
          {selectedPriors.length > 0 ? (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border">
                  <th className="text-left p-2 text-muted-foreground">Regime</th>
                  <th className="text-right p-2 text-muted-foreground">Trials</th>
                  <th className="text-right p-2 text-muted-foreground">Pass</th>
                  <th className="text-right p-2 text-muted-foreground">Fail</th>
                  <th className="text-right p-2 text-muted-foreground">α</th>
                  <th className="text-right p-2 text-muted-foreground">β</th>
                  <th className="text-right p-2 text-muted-foreground">P(success)</th>
                </tr>
              </thead>
              <tbody>
                {selectedPriors.map(p => {
                  const prob = p.alpha / (p.alpha + p.beta);
                  return (
                    <tr key={p.regimeLabel} className="border-b border-border">
                      <td className="p-2 font-medium">{p.regimeLabel}</td>
                      <td className="p-2 text-right font-serif">{p.trials}</td>
                      <td className="p-2 text-right font-serif text-emerald-600 dark:text-emerald-400">{p.successes}</td>
                      <td className="p-2 text-right font-serif text-destructive">{p.failures}</td>
                      <td className="p-2 text-right font-serif">{p.alpha.toFixed(1)}</td>
                      <td className="p-2 text-right font-serif">{p.beta.toFixed(1)}</td>
                      <td className="p-2 text-right font-serif" style={{
                        color: prob > 0.6 ? "var(--primary)" : prob < 0.4 ? "var(--destructive)" : "var(--muted-foreground)"
                      }}>{(prob * 100).toFixed(0)}%</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <EmptyState icon="🔬" title="No trials for this family" desc="Run cycles to populate per-regime priors for this mechanism family." />
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function SearchSpaceTab({ priors }: { priors: PriorEntry[] }): React.JSX.Element {
  const tested = new Set(priors.map(p => `${p.mechanismFamily}-${p.regimeLabel}`));
  const passed = new Set(priors.filter(p => p.successes > 0).map(p => `${p.mechanismFamily}-${p.regimeLabel}`));
  const failed = new Set(priors.filter(p => p.failures > 0 && p.successes === 0).map(p => `${p.mechanismFamily}-${p.regimeLabel}`));

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Search className="h-4 w-4 text-primary" />
            Parameter Space Explorer
          </CardTitle>
          <Badge variant="outline">{tested.size} / {MECHANISM_FAMILIES.length * REGIMES.length} explored</Badge>
        </div>
      </CardHeader>
      <CardContent>
        <div className="overflow-x-auto">
          <div style={{ display: 'grid', gridTemplateColumns: `auto repeat(${MECHANISM_FAMILIES.length}, 1fr)`, gap: '3px' }}>
            <div />
            {MECHANISM_FAMILIES.map(f => (
              <div key={f} className="text-center text-[8px] font-semibold text-muted-foreground" style={{ writingMode: 'vertical-lr', transform: 'rotate(180deg)' }}>
                {f.slice(0, 6)}
              </div>
            ))}
            {REGIMES.map(regime => (
              <div key={regime}>
                <div className="text-[8px] font-semibold text-muted-foreground pr-2 whitespace-nowrap">{regime}</div>
                {MECHANISM_FAMILIES.map(family => {
                  const key = `${family}-${regime}`;
                  const isPassed = passed.has(key);
                  const isFailed = failed.has(key);
                  return (
                    <div
                      key={key}
                      title={`${family} × ${regime}`}
                      className={cn(
                        "aspect-square rounded flex items-center justify-center text-[7px] font-serif cursor-pointer transition-transform hover:scale-110",
                        isPassed ? "bg-emerald-500 text-white" :
                        isFailed ? "bg-red-500/60 text-white" :
                        "bg-muted border border-border"
                      )}
                      style={{ margin: '1px' }}
                    />
                  );
                })}
              </div>
            ))}
          </div>
        </div>
        <div className="flex gap-4 mt-3 text-[10px] text-muted-foreground">
          <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 bg-emerald-500 rounded" />Passed</span>
          <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 bg-red-500/60 rounded" />Failed</span>
          <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 bg-muted border border-border rounded" />Untried</span>
        </div>
      </CardContent>
    </Card>
  );
}

function GovernanceTab({ stats: _stats }: { stats: GraphStats | null }): React.JSX.Element {
  // _stats is retained for API compatibility with the parent tab router but
  // is no longer used here — the real governance data is fetched live from
  // /api/quant-loop/governance-dashboard (which includes cycleStats: total /
  // success / failed / successRate / avgDurationMs).
  void _stats;
  // BATCH-QLOOP-2 (Fix 4c): previously every value was hardcoded ("0 / 10"
  // cycles, "0 / 50K" tokens, "Disabled" auto-cycle, "Not registered"
  // agent, "Never" heartbeat). Now we fetch the real values from
  // /api/quant-loop/governance-dashboard and render them. The endpoint
  // returns budgets, governance rules, heartbeat status, recent activity,
  // stale agents, and memory stats — all of which we surface here.
  const [data, setData] = useState<GovernanceDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/quant-loop/governance-dashboard");
        if (!res.ok) {
          if (res.status === 401) {
            setError("Admin auth required");
            setData(null);
            return;
          }
          throw new Error(`HTTP ${res.status}`);
        }
        const d: GovernanceDashboard = await res.json();
        if (!cancelled) setData(d);
      } catch (e: unknown) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Failed to load governance");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Helpers — find a budget by resourceKey (the loop-governance budget keys
  // are "daily_hypotheses", "monthly_llm_tokens", "monthly_compute_usd").
  const findBudget = (key: string): GovernanceBudget | undefined =>
    data?.budgets.find((b) => b.resourceKey === key);

  const cyclesBudget = findBudget("daily_hypotheses");
  const tokensBudget = findBudget("monthly_llm_tokens");
  const computeBudget = findBudget("monthly_compute_usd");

  const formatBudget = (b?: GovernanceBudget, unit?: string): string => {
    if (!b) return "—";
    const used = b.currentUsage;
    const limit = b.limitValue;
    const pct = b.usagePercent;
    return `${used.toFixed(0)} / ${limit.toFixed(0)}${unit ?? ""} (${pct.toFixed(0)}%)`;
  };

  const budgetDot = (b?: GovernanceBudget): "ok" | "warn" | "off" => {
    if (!b) return "off";
    if (b.usagePercent >= 90) return "warn";
    return "ok";
  };

  const heartbeat = data?.heartbeat;
  const heartbeatDot: "ok" | "warn" | "off" = !heartbeat
    ? "off"
    : heartbeat.status === "healthy"
      ? "ok"
      : heartbeat.status === "stale"
        ? "warn"
        : "off";
  const heartbeatLabel = !heartbeat
    ? "Never"
    : heartbeat.checkedAt
      ? `${heartbeat.status} · ${new Date(heartbeat.checkedAt).toLocaleString()}`
      : heartbeat.status;

  const recentActivity = data?.recentActivity ?? [];
  const rules = data?.governanceRules ?? [];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <Shield className="h-4 w-4 text-primary" />
            Budget + Limits
          </CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="text-xs text-muted-foreground py-4 text-center">Loading…</div>
          ) : error ? (
            <div className="text-xs text-destructive py-4 text-center">{error}</div>
          ) : (
            <>
              <GovRow
                label="Cycles today"
                value={cyclesBudget ? formatBudget(cyclesBudget) : "—"}
                dot={budgetDot(cyclesBudget)}
              />
              <GovRow
                label="LLM tokens (month)"
                value={tokensBudget ? formatBudget(tokensBudget) : "—"}
                dot={budgetDot(tokensBudget)}
              />
              <GovRow
                label="Compute cost (month)"
                value={computeBudget ? formatBudget(computeBudget, " USD") : "—"}
                dot={budgetDot(computeBudget)}
              />
              <GovRow
                label="Cycles total / success / failed"
                value={data ? `${data.cycleStats.total} / ${data.cycleStats.success} / ${data.cycleStats.failed}` : "—"}
                dot="ok"
              />
              <GovRow
                label="Success rate"
                value={data ? `${data.cycleStats.successRate.toFixed(1)}%` : "—"}
                dot={data && data.cycleStats.successRate >= 50 ? "ok" : "warn"}
              />
              <GovRow
                label="Avg cycle duration"
                value={data ? `${(data.cycleStats.avgDurationMs / 1000).toFixed(1)}s` : "—"}
              />
              {rules.length > 0 && (
                <div className="mt-3 p-2.5 bg-muted rounded-lg text-[11px] text-muted-foreground">
                  <strong className="text-foreground">Active rules:</strong>{" "}
                  {rules.filter((r) => r.isActive).map((r) => r.ruleName).join(", ") || "none"}
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <Activity className="h-4 w-4 text-primary" />
            Agent Status
          </CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="text-xs text-muted-foreground py-4 text-center">Loading…</div>
          ) : error ? (
            <div className="text-xs text-destructive py-4 text-center">{error}</div>
          ) : (
            <>
              <GovRow
                label="Agent ID"
                value={data?.agent?.id ?? "Not registered"}
                dot={data?.agent ? "ok" : "off"}
              />
              <GovRow
                label="Agent name"
                value={data?.agent?.name ?? "—"}
              />
              <GovRow
                label="Workspace"
                value={data?.agent?.workspaceId ?? "—"}
              />
              <GovRow
                label="Last heartbeat"
                value={heartbeatLabel}
                dot={heartbeatDot}
              />
              <GovRow
                label="Stale agents"
                value={(data?.staleAgents?.length ?? 0).toString()}
                dot={(data?.staleAgents?.length ?? 0) > 0 ? "warn" : "ok"}
              />
              <GovRow
                label="Memory: Skills / Knowledge / Wiki"
                value={data ? `${data.memory.skillCount} / ${data.memory.knowledgeCount} / ${data.memory.wikiCount}` : "—"}
                dot="ok"
              />
              <div className="mt-4">
                <div className="text-xs font-semibold mb-2">Recent Activity</div>
                {recentActivity.length > 0 ? (
                  <ul className="space-y-1 max-h-48 overflow-y-auto">
                    {recentActivity.slice(0, 8).map((a, i) => (
                      <li key={i} className="text-[10px] font-serif text-muted-foreground leading-relaxed border-b border-border last:border-b-0 pb-1">
                        <span className={a.success ? "text-emerald-600 dark:text-emerald-400" : "text-destructive"}>
                          {a.success ? "✓" : "✗"}
                        </span>{" "}
                        <span className="text-foreground">{a.action}</span>
                        {a.durationMs != null && (
                          <span className="text-muted-foreground"> · {a.durationMs}ms</span>
                        )}
                        {a.timestamp && (
                          <span className="text-muted-foreground"> · {new Date(a.timestamp).toLocaleString()}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <EmptyState icon="" title="" desc="No activity yet — run a cycle to populate the activity log." />
                )}
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

// ─── Shared components ──────────────────────────────────────────────────────

function Kpi({ label, value, sub }: { label: string; value: number | string; sub?: string }): React.JSX.Element {
  return (
    <div className="bg-card border border-border rounded-lg p-3.5 text-center">
      <div className="font-serif text-2xl font-bold text-foreground leading-none">{value}</div>
      <div className="text-[9px] uppercase tracking-wide text-muted-foreground mt-1.5">{label}</div>
      {sub && <div className="text-[9px] text-muted-foreground font-serif mt-0.5">{sub}</div>}
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }): React.JSX.Element {
  return (
    <div className="flex flex-col">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="font-medium font-serif text-sm">{value}</span>
    </div>
  );
}

function GovRow({ label, value, dot }: { label: string; value: string; dot?: "ok" | "warn" | "off" }): React.JSX.Element {
  return (
    <div className="flex justify-between items-center py-1.5 border-b border-border last:border-b-0 text-xs">
      <span className="font-medium">{label}</span>
      <span className="font-serif text-[11px] text-muted-foreground flex items-center gap-1.5">
        {dot && (
          <span className={cn(
            "w-1.5 h-1.5 rounded-full",
            dot === "ok" ? "bg-emerald-500" : dot === "warn" ? "bg-amber-500" : "bg-muted-foreground"
          )} />
        )}
        {value}
      </span>
    </div>
  );
}

function EmptyState({ icon, title, desc, cta }: { icon: string; title: string; desc: string; cta?: React.ReactNode }): React.JSX.Element {
  return (
    <div className="text-center py-6">
      {icon && <div className="text-2xl mb-2 opacity-30">{icon}</div>}
      {title && <div className="text-sm font-semibold mb-1.5">{title}</div>}
      <p className="text-xs text-muted-foreground max-w-sm mx-auto leading-relaxed">{desc}</p>
      {cta && <div className="mt-3">{cta}</div>}
    </div>
  );
}

export default QuantLoopPage;
