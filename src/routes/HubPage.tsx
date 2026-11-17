"use client";

// ═══════════════════════════════════════════════════════════════════════════
// HubPage — investment-grade market intelligence dashboard (pepy design system)
// ═══════════════════════════════════════════════════════════════════════════
// Layout (top → bottom):
//   1. Header strip — pepy-label "QUANT HUB" · pepy-heading-lg title · UTC clock · Refresh
//   2. RunConsole (new) — RUN ALL + 3 individual pipeline buttons + run log
//   3. KeyMissingBanner (mode="missing" only — shows only genuinely-missing keys)
//   4. MarketOutlook (new) — the investment-grade dashboard
//   5. CompactRunnersStrip — lazy-loaded from hub-v3-sections
//   6. SupportingBento (lg:grid-cols-12):
//        - PaperTraderDashboard (4 cols)
//        - RecentAlerts         (4 cols)
//        - SystemHealth         (4 cols)
//        - FractalMethodology   (6 cols)
//        - BotLeaderboard       (6 cols)
//   7. Footer workspace nav — pepy-btn-ghost buttons
//
// Auto-run macro on load if data >15min stale (useRef guard + toast).
// Track-as-paper: handleTrack POSTs to /api/paper/start.
// Platform-section routing preserved (datasource/scheduler/notifications/inbox).
// ═══════════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
import { RotateCw, ArrowRight } from "lucide-react";
import type { ProjectId } from "@/types";
import type { MacroData } from "@/types/quant-macro";
import { KeyMissingBanner } from "@/components/platform/key-missing-banner";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { QuickTradeButton } from "@/components/layout/QuickTradeButton";

// ─── New components ────────────────────────────────────────────────────────
import { MarketOutlook } from "@/routes/hub/MarketOutlook";
import { RunConsole } from "@/routes/hub/RunConsole";
import { AssetBiasStrip } from "@/routes/hub/AssetBiasStrip";
import { RegimeTimeline } from "@/routes/hub/RegimeTimeline";
// SystemHealthInline import removed — the component was deleted (dead code,
// only usage was commented out at line 216: {/* <SystemHealthInline /> */}).
// HUB-FIX-5-ISSUES (FIX 1): TapeTicker import removed — the AppShell already
// mounts its own <TickerTape /> between the header and main content. Adding
// a second ticker here caused the "white or cream tape something" duplicate
// the user reported. Option A chosen: keep the existing AppShell TickerTape
// (it's been there all along and is the polished chip-style marquee with
// skeleton loaders + backdrop blur) and drop the new one.
import { NotificationSidebar } from "@/routes/hub/NotificationSidebar";
import { MajorNewsSidebar } from "@/routes/hub/MajorNewsSidebar";
import { ExpectationsSidebar } from "@/routes/hub/ExpectationsSidebar";
import { MacroInsightsStudyGuide } from "@/routes/hub/MacroInsightsStudyGuide";

// ─── ExplainMove panel (lazy — heavy component with chart inputs) ──────────
const ExplainMovePanel = dynamic(
  () => import("@/routes/hub/ExplainMovePanel").then((m) => ({ default: m.ExplainMovePanel })),
  { ssr: false, loading: () => SectionFallback }
);

// ─── Platform sections (preserved from prior behavior) ─────────────────────
import { DataSourcePanel } from "@/components/dashboard/DataSourcePanel";
import { SchedulerPage } from "@/routes/quantmind/SchedulerPage";
import { NotificationsPage } from "@/routes/quantmind/NotificationsPage";
import { InboxPage } from "@/routes/hub/InboxPage";
import { StudyGuidePage } from "@/routes/hub/StudyGuidePage";

// ─── Lazy-loaded supporting sections ───────────────────────────────────────
const SectionFallback = <Skeleton className="h-40 w-full rounded-lg" />;

const PaperTraderDashboard = dynamic(
  () => import("@/routes/hub/hub-v3-sections").then((m) => m.PaperTraderDashboard),
  { ssr: false, loading: () => SectionFallback }
);
const FractalMethodology = dynamic(
  () => import("@/routes/hub/hub-v3-sections").then((m) => m.FractalMethodology),
  { ssr: false, loading: () => SectionFallback }
);
const BotLeaderboard = dynamic(
  () => import("@/routes/hub/hub-v2-sections").then((m) => m.BotLeaderboard),
  { ssr: false, loading: () => SectionFallback }
);
// HUB-MOCKUP-STRUCTURE-CREAM: RecentAlerts no longer rendered standalone —
// its content is now inlined inside NotificationSidebar (which merges alerts
// + data checks into one panel). The dynamic import is kept commented out
// for reference; if the user wants RecentAlerts back in a CardShell, just
// un-comment + add <RecentAlerts /> where desired.
// const RecentAlerts = dynamic(
//   () => import("@/routes/hub/sections").then((m) => m.RecentAlerts),
//   { ssr: false, loading: () => SectionFallback }
// );

let _queryClient: QueryClient | null = null;

// ─── Constants ─────────────────────────────────────────────────────────────

const STALE_TIME = 60 * 1000;
const STALE_TIME_BRIEF = 3 * 60 * 1000;
const AUTO_RUN_STALE_MS = 15 * 60 * 1000;

const WORKSPACE_NAV: Array<{ id: ProjectId; label: string }> = [
  { id: "quantforge", label: "QuantForge" },
  { id: "quantmind", label: "QuantMind" },
  { id: "quantmacro", label: "QuantMacro" },
  { id: "edgelog", label: "EdgeLog" },
  { id: "quantloop", label: "QuantLoop" },
];

// ─── Helpers ───────────────────────────────────────────────────────────────

function useUtcClock(): string {
  const [now, setNow] = useState<string>(() => new Date().toISOString());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date().toISOString()), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

function fmtUtc(iso: string): string {
  const d = new Date(iso);
  return `${d.getUTCHours().toString().padStart(2, "0")}:${d.getUTCMinutes().toString().padStart(2, "0")}:${d.getUTCSeconds().toString().padStart(2, "0")} UTC`;
}

function fmtTimeAgo(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso).getTime();
  if (isNaN(d)) return "—";
  const s = Math.floor((Date.now() - d) / 1000);
  if (s < 0) return "just now";
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

// ─── QueryClient bootstrap ─────────────────────────────────────────────────

function getQueryClient(): QueryClient {
  if (_queryClient) return _queryClient;
  _queryClient = new QueryClient({
    defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1 } },
  });
  return _queryClient;
}

// ─── Data hooks ────────────────────────────────────────────────────────────

interface AiBriefResponse {
  items?: Array<Record<string, unknown>>;
  _source?: string;
  _autoRunChecked?: boolean;
}

function useMacroData(): UseQueryResult<{ data: MacroData & { _source?: string } | null }, Error> {
  return useQuery({
    queryKey: ["hub", "macro-data"],
    queryFn: async () => {
      const r = await fetch("/api/quant-macro/macro-data");
      if (!r.ok) {
        // 404 means no snapshot yet — return null instead of throwing so the
        // UI can render the empty state and auto-run the macro pipeline.
        if (r.status === 404) return { data: null };
        throw new Error(`HTTP ${r.status}`);
      }
      const j = await r.json();
      return { data: j as MacroData & { _source?: string } };
    },
    staleTime: STALE_TIME,
  });
}

function useAiBrief(): UseQueryResult<AiBriefResponse, Error> {
  return useQuery({
    queryKey: ["hub", "ai-brief"],
    queryFn: async () => {
      const r = await fetch("/api/quant-macro/ai-brief");
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = (await r.json()) as AiBriefResponse;
      return j;
    },
    // Poll every 20s while no briefing exists; otherwise refresh every 5min.
    refetchInterval: (query) => {
      const items = query.state.data?.items ?? [];
      return items.length === 0 ? 20_000 : 5 * 60_000;
    },
    staleTime: STALE_TIME_BRIEF,
  });
}

// ─── Header strip ──────────────────────────────────────────────────────────

function HubHeaderStrip({
  onRefresh,
  refreshing,
  lastRefreshIso,
}: {
  onRefresh: () => void;
  refreshing: boolean;
  lastRefreshIso: string | null;
}) {
  const utc = useUtcClock();
  return (
    <div className="flex items-center justify-between gap-3 px-3 sm:px-4 lg:px-6 h-14 border-b border-[var(--rule)] bg-[var(--paper)] sticky top-0 z-20">
      <div className="flex items-baseline gap-3 min-w-0">
        <span className="pepy-label">Quant Hub</span>
        <span className="pepy-heading-md hidden sm:inline" style={{ fontSize: "20px" }}>
          Market Intelligence Terminal
        </span>
      </div>
      <div className="flex items-center gap-3 shrink-0">
        <span className="pepy-value tabular-nums hidden sm:inline" style={{ fontSize: "12px" }}>
          {fmtUtc(utc)}
        </span>
        <span className="pepy-label hidden lg:inline">
          {lastRefreshIso ? `refreshed ${fmtTimeAgo(lastRefreshIso)}` : "—"}
        </span>
        <button
          onClick={onRefresh}
          className="pepy-btn-ghost"
          style={{ height: "2rem", padding: "0 0.75rem" }}
          title="Refresh all hub data"
          aria-label="Refresh hub data"
        >
          <RotateCw size={12} className={refreshing ? "animate-spin" : ""} />
          <span className="hidden sm:inline">Refresh</span>
        </button>
      </div>
    </div>
  );
}

// ─── Zone headers ──────────────────────────────────────────────────────────
// Improvement 7 — group sections by purpose so the page reads as:
//   1. Operations — run controls + data sanity
//   2. Market read — bias + verdict + plays + triggers + patterns
//   3. Tools — explain-a-move
//   4. Portfolio — paper book + deployed bots
// The zone header is a thin visual grouping label — no behavior change.

function ZoneHeader({ label, description }: { label: string; description?: string }) {
  return (
    <div className="pt-8 first:pt-0">
      <div className="pepy-label" style={{ letterSpacing: "0.14em" }}>
        {label.toUpperCase()}
        {description && (
          <span style={{ opacity: 0.6, marginLeft: 8, fontWeight: 400 }}>
            — {description}
          </span>
        )}
      </div>
      <div className="h-px bg-[var(--rule)] mt-1.5" />
    </div>
  );
}

// ─── Footer workspace nav ──────────────────────────────────────────────────

function FooterWorkspaceNav({
  onNavigate,
}: {
  onNavigate: (p: ProjectId, s?: string) => void;
}) {
  return (
    <footer className="mt-auto border-t border-[var(--rule)] bg-[var(--paper)]">
      <div className="px-3 sm:px-4 lg:px-6 py-3 flex items-center gap-1 overflow-x-auto">
        <span className="pepy-label shrink-0 mr-2 hidden sm:inline">Workspaces</span>
        {WORKSPACE_NAV.map((w) => (
          <button
            key={w.id}
            onClick={() => onNavigate(w.id)}
            className="pepy-btn-ghost shrink-0"
            style={{ height: "2rem", padding: "0 0.75rem", fontSize: "10px" }}
          >
            {w.label}
            <ArrowRight size={10} className="opacity-60" />
          </button>
        ))}
      </div>
    </footer>
  );
}

// ─── Track-as-paper handler ────────────────────────────────────────────────

interface TrackSetup {
  pair: string;
  direction: "LONG" | "SHORT";
  thesis: string;
  entryPrice?: number | null;
  stopPrice?: number | null;
  targetPrice?: number | null;
}

// ─── Main HubPage ──────────────────────────────────────────────────────────

interface HubPageProps {
  onNavigate: (project: ProjectId, section?: string) => void;
  section?: string;
}

function HubPageInner({ onNavigate, section }: HubPageProps) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [refreshing, setRefreshing] = useState(false);
  const [lastRefreshIso, setLastRefreshIso] = useState<string | null>(() =>
    new Date().toISOString()
  );
  const autoRunFiredRef = useRef(false);

  const macroQ = useMacroData();
  const briefQ = useAiBrief();

  const macro = macroQ.data?.data ?? null;
  const brief = briefQ.data ?? null;

  // ── Issue 1+2 fix: lift the OutlookTab state up to HubPage so BOTH the
  //    MarketOutlook (Issue 1 — Today/This Week/This Month tabs drive the AI
  //    brief generation) AND the PaperTraderDashboard (Issue 2 — paper trade
  //    list filters by the active time window) react to the same tab.
  //    Was: MarketOutlook owned its own tab state, so the PaperTrader had no
  //    way to know which timeframe was active.
  const [outlookTab, setOutlookTab] = useState<"daily" | "weekly" | "monthly">("daily");

  // ── HUB-MOCKUP-STRUCTURE-CREAM: derive display brief for sidebar panels ──
  // The right sidebar's NotificationSidebar + MajorNewsSidebar both need the
  // display brief (the AI's regime call + patterns). Mirrors MarketOutlook's
  // pickDisplayBrief: prefer a horizon-specific brief matching the active
  // tab, fall back to null (NOT items[0]) so the sidebar doesn't show a
  // different tab's brief than the main column.
  // ── QUANT-MACRO TAB FIX: was `brief.items[0]` which made the sidebar show
  // the newest brief regardless of the active tab — out of sync with the
  // main MarketOutlook column once pickDisplayBrief became horizon-strict.
  const display = (() => {
    const items = brief?.items ?? [];
    if (items.length === 0) return null;
    const horizonVariant = `balanced-${outlookTab}`;
    return items.find((it: any) => it.promptVariant === horizonVariant) ?? null;
  })();

  // ── Auto-run macro on load if stale or missing (useRef guard) ──────────
  // Fires once per page load when the macro snapshot is older than
  // AUTO_RUN_STALE_MS (15min) or entirely missing. The POST endpoint
  // itself rate-limits to ~1/90s, so duplicate triggers are safe.
  useEffect(() => {
    if (autoRunFiredRef.current) return;
    autoRunFiredRef.current = true;
    const ts = macro?.timestamp;
    const stale =
      !ts || Date.now() - new Date(ts).getTime() > AUTO_RUN_STALE_MS;
    if (!stale) return;
    toast({
      title: "Macro data is stale",
      description: "Auto-running the macro pipeline in the background…",
    });
    void (async () => {
      try {
        const r = await fetch("/api/quant-macro/run-macro", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        });
        if (r.ok) {
          toast({
            title: "Macro pipeline complete",
            description: "Refreshing dashboard…",
          });
          await queryClient.invalidateQueries({ queryKey: ["hub"] });
          setLastRefreshIso(new Date().toISOString());
        }
      } catch {
        /* swallow — user can retry via RunConsole */
      }
    })();
  }, []);

  // ── Refresh handler ───────────────────────────────────────────────────
  // NOTE: all useCallback hooks are called BEFORE the platform-section early
  // return so the Rules of Hooks hold (hook call order is identical on every
  // render, regardless of whether a platform panel is showing).
  const handleRefresh = useCallback(async () => {
    if (refreshing) return;
    setRefreshing(true);
    await queryClient.invalidateQueries({ queryKey: ["hub"] });
    setLastRefreshIso(new Date().toISOString());
    setTimeout(() => setRefreshing(false), 400);
  }, [refreshing, queryClient]);

  // ── RunConsole onDone: invalidate everything tagged ["hub"] ──────────
  const handleRunDone = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["hub"] });
    setLastRefreshIso(new Date().toISOString());
  }, [queryClient]);

  // ── Track-as-paper: POST /api/paper/start ────────────────────────────
  const handleTrack = useCallback(
    async (setup: TrackSetup) => {
      try {
        const r = await fetch("/api/paper/start", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            strategy_id: `macro_${setup.pair.toLowerCase()}_${setup.direction.toLowerCase()}`,
            symbol: setup.pair,
            capital: 10_000,
            params: {
              thesis: setup.thesis,
              source: "quant-macro-ai-brief",
            },
            direction: setup.direction,
            stop_price: setup.stopPrice ?? undefined,
            target_price: setup.targetPrice ?? undefined,
            is_paper: true,
          }),
        });
        if (!r.ok) {
          let msg = `HTTP ${r.status}`;
          try {
            const j = (await r.json()) as { error?: string; detail?: string };
            msg = j?.error ?? j?.detail ?? msg;
          } catch {
            /* ignore */
          }
          toast({
            title: "Paper trade failed",
            description: msg,
            variant: "destructive",
          });
          return;
        }
        const data = (await r.json().catch(() => ({}))) as {
          position_id?: string;
          message?: string;
        };
        toast({
          title: "Paper trade started",
          description: `${setup.pair} ${setup.direction}${data.position_id ? ` · ${data.position_id.slice(0, 12)}…` : ""}`,
        });
        // Refresh paper trader tile so the new position shows up.
        void queryClient.invalidateQueries({ queryKey: ["hub", "paper-trader"] });
      } catch (e: unknown) {
        toast({
          title: "Paper trade failed",
          description: e instanceof Error ? e.message : "Request failed",
          variant: "destructive",
        });
      }
    },
    [toast, queryClient]
  );

  // ── HUB-MOCKUP-STRUCTURE-CREAM: CommandBar handlers ────────────────────
  // handleRunMacro — fires the macro pipeline (same as the auto-run trigger,
  // but explicitly from the command bar). Best-effort: don't throw on error.
  const handleRunMacro = useCallback(async () => {
    toast({
      title: "Macro pipeline",
      description: "Triggering a fresh macro run from the command bar…",
    });
    try {
      const r = await fetch("/api/quant-macro/run-macro", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      if (r.ok) {
        await queryClient.invalidateQueries({ queryKey: ["hub"] });
        setLastRefreshIso(new Date().toISOString());
        toast({
          title: "Macro pipeline complete",
          description: "Dashboard refreshed.",
        });
      } else {
        toast({
          title: "Macro pipeline failed",
          description: `HTTP ${r.status}`,
          variant: "destructive",
        });
      }
    } catch (e: unknown) {
      toast({
        title: "Macro pipeline failed",
        description: e instanceof Error ? e.message : "Network error",
        variant: "destructive",
      });
    }
  }, [toast, queryClient]);

  // handleJumpToExplain — scrolls the Explain Move panel into view. The
  // panel sits inside the main column with id="explain-move-panel". If the
  // panel isn't mounted yet (e.g. on mobile), this is a no-op.
  const handleJumpToExplain = useCallback((symbol: string) => {
    const el = document.getElementById("explain-move-panel");
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
      // Also dispatch a custom event so ExplainMovePanel could pre-fill the
      // symbol input if it chooses to listen (best-effort — no harm if no
      // listener is attached).
      window.dispatchEvent(
        new CustomEvent("hub:explain-jump", { detail: { symbol } })
      );
    }
  }, []);

  // ── Platform-section routing (datasource / scheduler / notifications / inbox) ──
  // Preserved from prior behavior: if `section` is a platform tab, render
  // that panel directly instead of the hub dashboard. All hooks above run
  // unconditionally so the Rules of Hooks hold.
  if (section && section !== "overview") {
    const platformPanel: Record<string, React.ReactNode> = {
      datasource: <DataSourcePanel />,
      scheduler: <SchedulerPage />,
      notifications: <NotificationsPage />,
      inbox: <InboxPage />,
      "study-guide": <StudyGuidePage onBack={() => onNavigate("hub", "overview")} />,
    };
    const panel = platformPanel[section];
    if (panel) {
      return (
        <div className="min-h-screen flex flex-col bg-[var(--paper)]">
          {/* FIX 1: TapeTicker removed — AppShell already renders TickerTape
              between the header and main content. */}
          <HubHeaderStrip
            onRefresh={handleRefresh}
            refreshing={refreshing}
            lastRefreshIso={lastRefreshIso}
          />
          <div className="flex-1 px-3 sm:px-4 lg:px-6 pt-6 pb-16">{panel}</div>
          <FooterWorkspaceNav onNavigate={onNavigate} />
          {/* Quick Trade floating action button — Hub-only (IMPROVE-1, item 6). */}
          <QuickTradeButton visible />
        </div>
      );
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-[var(--paper)]">
      {/* FIX 1: TapeTicker removed — the AppShell's <TickerTape /> already
          renders above this main content area. Adding a second ticker here
          caused the "white or cream tape something" duplicate the user
          reported. We keep the existing AppShell TickerTape (chip-style
          marquee with skeleton loaders + backdrop blur) and drop the new
          one I added in HUB-MOCKUP-STRUCTURE-CREAM. */}

      <HubHeaderStrip
        onRefresh={handleRefresh}
        refreshing={refreshing}
        lastRefreshIso={lastRefreshIso}
      />

      <main className="flex-1 w-full max-w-[1600px] mx-auto px-3 sm:px-4 lg:px-6 py-4 sm:py-6 space-y-6">
        {/* ─── Zone: Market read — bias + verdict + plays + triggers + patterns ─── */}
        <ZoneHeader label="Market read" description="Today's macro read across asset classes" />

        {/* ─── AssetBiasStrip (per-asset bias dashboard — 8 EQUAL tiles) ─── */}
        <AssetBiasStrip />

        {/* ─── RegimeTimeline — 30-day colored strip of macro regimes ─── */}
        <RegimeTimeline />

        {/* ─── KeyMissingBanner (missing only) ─── */}
        <KeyMissingBanner mode="missing" />

        {/* ── HUB-FIX-5-ISSUES (FIX 2): 2-column layout (main + sticky sidebar) ──
            The main column holds the MarketOutlook dashboard, the Explain Move
            panel, the Fractal Methodology section, and the Paper Trader
            dashboard. The right rail holds the run console + sidebar panels:
              • RunConsole          (RUN ALL + 3 pipeline buttons — FIRST item
                                     in the right rail, per the user's request)
              • NotificationSidebar (alerts + data checks merged)
              • MajorNewsSidebar    (CITED IN attribution)
              • BotLeaderboard      (moved here from the main column)
              • ExpectationsSidebar (placeholder)
            On lg+ screens the rail is sticky so it stays visible while the
            user scrolls the main column. */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* LEFT — main column (8/12 width) */}
          <div className="lg:col-span-8 space-y-6 min-w-0">
            {/* ─── MarketOutlook (the investment-grade dashboard) ─── */}
            <MarketOutlook
              macro={macro}
              macroLoading={macroQ.isLoading}
              brief={brief}
              briefLoading={briefQ.isLoading}
              autoRefreshing={refreshing}
              onTrack={handleTrack}
              onNavigate={onNavigate}
              tab={outlookTab}
              setTab={setOutlookTab}
            />

            {/* ─── Zone: Tools — explain-a-move + fractal methodology ─── */}
            <ZoneHeader label="Tools" description="Investigation & explainability" />

            {/* ─── ExplainMovePanel (the "why did this candle move?" feature) ──
                id="explain-move-panel" lets the CommandBar's "explain {PAIR}"
                command scroll this section into view via handleJumpToExplain. */}
            <div id="explain-move-panel" className="scroll-mt-24">
              <div className="pepy-label mb-2">Explain move</div>
              <ExplainMovePanel />
            </div>

            <hr className="pepy-section-divider" />

            {/* ─── FractalMethodology — FULL WIDTH (was a 6-col nothingburger) ─── */}
            <div>
              <div className="pepy-label mb-2">Fractal investment methodology</div>
              <FractalMethodology />
            </div>

            {/* ─── Zone: Portfolio — paper book (deployed bots in sidebar) ─── */}
            <ZoneHeader label="Portfolio" description="Paper book" />

            <div className="space-y-4">
              <div className="pepy-label">Paper trader</div>
              <PaperTraderDashboard tab={outlookTab} />
            </div>

            {/* Bot leaderboard — moved here from the right sidebar (was too congested) */}
            <BotLeaderboard onNavigate={onNavigate} />
          </div>

          {/* RIGHT — sticky sidebar (4/12 width) */}
          <aside className="lg:col-span-4 min-w-0">
            <div className="space-y-5 lg:sticky lg:top-20">
              {/* RunConsole — FIRST in sidebar */}
              <div>
                <div className="flex items-baseline gap-3 flex-wrap mb-2">
                  <span className="pepy-label">Run console</span>
                  <span className="pepy-label" style={{ opacity: 0.7 }}>
                    RUN ALL · ~3–8 min
                  </span>
                </div>
                <RunConsole onDone={handleRunDone} onNavigate={onNavigate} />
              </div>

              {/* Major news with CITED IN attribution */}
              <MajorNewsSidebar macro={macro} brief={display} />

              {/* Expectations */}
              <ExpectationsSidebar />

              {/* Study guide */}
              <MacroInsightsStudyGuide onNavigate={onNavigate} />

              {/* Data checks (LAST in sidebar) */}
              <NotificationSidebar macro={macro} brief={display} />
            </div>
          </aside>
        </div>
      </main>

      {/* ── DOUBLE-FOOTER FIX ─────────────────────────────────────────────── */}
      {/* Removed <FooterWorkspaceNav> from the main Hub render. AppShell
          already renders a chrome <footer> (h-9, shrink-0) below the
          scrollable <main> — that footer satisfies the sticky-footer
          requirement. The HubPage's own <FooterWorkspaceNav> stacked a
          SECOND footer strip on top of it (Workspaces quick-switch bar),
          producing the double-footer the user noticed. Workspace switching
          remains available via the AppShell sidebar (which lists all
          projects on the Hub page) and the top header nav, so no
          functionality is lost. FooterWorkspaceNav is still used by the
          platform-section branch (datasource/scheduler/etc.) above. */}
      {/* Quick Trade floating action button — Hub-only (IMPROVE-1, item 6). */}
      <QuickTradeButton visible />
    </div>
  );
}

export function HubPage(props: HubPageProps) {
  return (
    <QueryClientProvider client={getQueryClient()}>
      <HubPageInner {...props} />
    </QueryClientProvider>
  );
}

export default HubPage;
