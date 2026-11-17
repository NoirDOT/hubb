// Hub v4 sections — user feedback applied (Aug 30 evening)
//
// Changes from v3:
//   - MarketOutlook: only Quant Macro attribution (not Quant Mind)
//   - Renamed TopTradeSignals → PotentialPlays (Quant Macro only, no ICT)
//   - "Thesis" instead of "Why probable"
//   - Added PaperTraderDashboard section
//   - Removed all small annotation comments from cards
//   - CompactRunnersStrip: removed Quant Loop runner (too slow, not useful on Hub)
//   - CompactPipelineStatus: only Macro + Mind + AI Brief (no Quant Loop)

"use client";

import type React from "react";
import type { JSX } from "react";
import {
  Activity,
  Shield,
  Zap,
  TrendingUp,
  TrendingDown,
  AlertCircle,
  Loader2,
  Brain,
  Sparkles,
  Cpu,
  Target,
  CircleDot,
  Wallet,
  Gauge,
  Layers,
  AlertTriangle,
} from "lucide-react";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";

// ─── QueryClient bootstrap ──────────────────────────────────────────────────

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

// ─── Shared daily/weekly/monthly tab ───────────────────────────────────────
//
// MarketOutlook and PotentialPlays are separate exports rendered as siblings
// in HubPage, so there's no shared parent to hold this without threading
// props through HubPage itself. Stored in the query cache instead — same
// pattern already used for server data in this file, just holding UI state.
//
// NOTE: kept in a separate cache namespace from the data queries (["ui", ...])
// so pipeline runners that invalidate ["hub", ...] don't accidentally reset
// the user's tab selection.
type OutlookTab = "daily" | "weekly" | "monthly";
const OUTLOOK_TAB_KEY = ["ui", "hub", "outlook-tab"] as const;

function useOutlookTab(): [OutlookTab, (t: OutlookTab) => void] {
  // IMPORTANT: use the contextual `useQueryClient()`, not `getQueryClient()`.
  // `getQueryClient()` returns this module's singleton _queryClient (line 50-60),
  // but `useQuery` below subscribes to the contextual QueryClient from the
  // nearest QueryClientProvider (HubPage sets up its own at HubPage.tsx:251-265).
  // Writing to one and reading from the other means setTab is silently orphaned
  // — clicking the daily/weekly/monthly toggle does nothing. Caught in the
  // second audit pass.
  const qc = useQueryClient();
  const { data } = useQuery<OutlookTab>({
    queryKey: OUTLOOK_TAB_KEY,
    queryFn: () => "daily",
    initialData: "daily",
    staleTime: Infinity,
  });
  const setTab = (t: OutlookTab) => qc.setQueryData(OUTLOOK_TAB_KEY, t);
  return [data ?? "daily", setTab];
}

// ═══════════════════════════════════════════════════════════════════════════════
// 1. MarketOutlook — only Quant Macro attribution
// ═══════════════════════════════════════════════════════════════════════════════

interface BriefingItem {
  id?: string;
  lens?: string;
  briefingExcerpt?: string;
  briefing?: string;
  summary?: string;
  regimeLabel?: string;
  setupsCount?: number;
  createdAt?: string;
  promptVariant?: string;
  dataSource?: string;
  // ── 5-panel redesign structured data (only set on items[0]) ──
  patterns?: Array<{
    type: string;
    title: string;
    description: string;
    evidence: string[];
    confidence: number;
    implications: string;
  }>;
  regime?: {
    primary: string;
    secondary: string;
    confidence: number;
    drivers: string[];
    shiftTriggers: string[];
    narrative: string;
  };
  setups?: Array<{
    pair: string;
    direction: "LONG" | "SHORT";
    thesis: string;
    entryRationale: string;
    keyLevels: string;
    entryPrice?: number | null;
    stopPrice?: number | null;
    targetPrice?: number | null;
    riskFlags: string[];
    confidence: number;
    timeHorizon: string;
  }>;
  scenarios?: Array<{
    condition: string;
    threshold: string;
    newRegime: string;
    action: string;
    reasoning?: string;
  }>;
  crossAssetMatrix?: Array<{
    asset: string;
    level: string;
    change1d: string;
    change1w: string;
    reading: string;
  }>;
}

interface BriefingListResponse {
  items?: BriefingItem[];
  _autoRunChecked?: boolean;
}

const REGIME_STYLES: Record<string, string> = {
  TRANSITION: "bg-amber-500/12 text-amber-700 dark:text-amber-400 border-amber-500/30",
  RISK_ON: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 border-emerald-500/30",
  RISK_OFF: "bg-destructive/12 text-destructive border-destructive/30",
  NEUTRAL: "bg-muted text-muted-foreground border-border",
  BULL: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 border-emerald-500/30",
  BEAR: "bg-destructive/12 text-destructive border-destructive/30",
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

function MarketOutlookInner(): React.JSX.Element {
  const [tab, setTab] = useOutlookTab();

  const q = useQuery<BriefingListResponse>({
    queryKey: ["hub", "market-outlook"],
    queryFn: async () => {
      const res = await fetch("/api/quant-macro/ai-brief");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
    refetchInterval: (query) => {
      const items = query.state.data?.items ?? [];
      return items.length === 0 ? 20_000 : 5 * 60_000;
    },
    staleTime: 3 * 60_000,
  });

  const items = q.data?.items ?? [];
  const seenLens = new Set<string>();
  const recent = items.filter((it) => {
    const lens = it.lens ?? "general";
    if (seenLens.has(lens)) return false;
    seenLens.add(lens);
    return true;
  });

  const now = Date.now();
  const filtered = recent.filter((it) => {
    if (!it.createdAt) return true;
    const age = now - new Date(it.createdAt).getTime();
    if (tab === "daily") return age < 24 * 60 * 60 * 1000;
    if (tab === "weekly") return age < 7 * 24 * 60 * 60 * 1000;
    return age < 30 * 24 * 60 * 60 * 1000;
  });

  const display = filtered[0] ?? recent[0] ?? items[0];
  const isAutoRunning = q.data?._autoRunChecked && items.length === 0;

  // Extract a clean 2-3 sentence narrative from the briefing text.
  // We strip markdown headers + bold, then take the first 2 non-empty
  // paragraphs that aren't just labels.
  function extractNarrative(briefing: string): string {
    const cleaned = briefing
      .replace(/^#{1,6}\s+/gm, "")
      .replace(/\*\*/g, "")
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.length > 40); // skip headers + short labels
    return cleaned.slice(0, 2).join(" ");
  }

  const narrative = display
    ? extractNarrative(display.briefingExcerpt || display.briefing || display.summary || "")
    : "";

  return (
    <div
      className="rounded-xl border border-border p-6 mb-5 relative overflow-hidden"
      style={{
        background: "linear-gradient(135deg, hsl(var(--card)) 0%, hsl(var(--muted)) 100%)",
      }}
    >
      <div
        className="absolute top-0 left-0 w-1 h-full"
        style={{ background: "linear-gradient(180deg, hsl(var(--primary)), #8b5cf6)" }}
      />

      {/* ── Header ── */}
      <div className="flex items-start justify-between gap-4 mb-4">
        <div>
          <h2 className="font-serif text-2xl font-semibold leading-tight text-foreground">
            Market Outlook
          </h2>
          <p className="text-sm text-muted-foreground mt-1">
            Regime + actionable setups + what would flip the call
          </p>
        </div>
        <div className="flex items-center gap-3 text-sm text-muted-foreground font-serif">
          {display?.regimeLabel && (
            <span
              className={cn(
                "inline-flex items-center gap-1.5 px-3 py-1 rounded-full font-semibold uppercase tracking-wide text-sm border",
                REGIME_STYLES[display.regimeLabel] ?? REGIME_STYLES.NEUTRAL
              )}
            >
              <CircleDot className="h-3 w-3" />
              {display.regimeLabel}
            </span>
          )}
          {display?.regime?.confidence != null && (
            <span
              className="text-xs"
              title="AI self-confidence — the LLM's own claim, not a measured edge. Treat as advisory only."
            >
              Confidence: <strong className="text-foreground">{display.regime.confidence.toFixed(0)}%</strong>
            </span>
          )}
          {display?.createdAt && (
            <span>{formatDate(display.createdAt)}</span>
          )}
        </div>
      </div>

      {/* ── Tab switcher ── */}
      <div className="flex gap-1 mb-4 border-b border-border">
        {(["daily", "weekly", "monthly"] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={cn(
              "px-4 py-2 text-xs font-medium capitalize transition-colors border-b-2",
              tab === t
                ? "text-foreground border-primary"
                : "text-muted-foreground border-transparent hover:text-foreground"
            )}
          >
            {t === "daily" ? "Daily Outlook" : t === "weekly" ? "Weekly Deep-Dive" : "Monthly Thesis"}
          </button>
        ))}
      </div>

      {/* ── Loading / empty / error states ── */}
      {q.isLoading ? (
        <div className="space-y-2">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-5/6" />
          <Skeleton className="h-4 w-4/6" />
          <Skeleton className="h-4 w-3/4" />
        </div>
      ) : q.isError ? (
        <div className="flex items-center gap-2 text-sm text-destructive">
          <AlertCircle className="h-4 w-4" />
          {q.error?.message || "Failed to load outlook"}
        </div>
      ) : !display ? (
        <div className="text-center py-8">
          <Sparkles className="h-8 w-8 text-muted-foreground/40 mx-auto mb-2" />
          <p className="text-sm text-muted-foreground">
            {isAutoRunning
              ? "Auto-generating briefing in the background - poll every 20s. Check back in ~2 minutes."
              : "No briefing yet - click 'Generate AI Brief' below or wait for auto-run."}
          </p>
        </div>
      ) : (
        <div className="space-y-5">

          {/* ═══════════════════════════════════════════════════════════════════
              Section A - Regime Call + Narrative
              The "what's happening" section. One paragraph the user can actually
              read in 5 seconds.
          ═══════════════════════════════════════════════════════════════════ */}
          <div className="rounded-lg border border-border bg-card p-4">
            {/* Regime label + confidence bar */}
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Gauge className="h-3.5 w-3.5 text-primary" />
                <span className="text-xs font-semibold text-foreground">Regime Call</span>
              </div>
              {display.regime?.primary && (
                <span
                  className={cn(
                    "inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-bold uppercase tracking-wide border",
                    REGIME_STYLES[display.regime.primary] ?? REGIME_STYLES.NEUTRAL
                  )}
                >
                  {display.regime.primary}
                </span>
              )}
            </div>
            {display.regime?.confidence != null && (
              <div
                className="flex items-center gap-2 mb-3"
                title="AI self-confidence — the LLM's own claim, not a measured edge. Treat as advisory only."
              >
                <div className="flex-1 h-1.5 bg-muted rounded-full overflow-hidden">
                  <div
                    className="h-full bg-primary rounded-full transition-all"
                    style={{ width: `${display.regime.confidence}%` }}
                  />
                </div>
                <span className="text-xs font-serif text-muted-foreground">
                  Confidence: <strong className="text-foreground">{display.regime.confidence.toFixed(0)}%</strong>
                </span>
              </div>
            )}
            {/* Driver chips */}
            {display.regime?.drivers && display.regime.drivers.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mb-3">
                {display.regime.drivers.slice(0, 4).map((d, i) => (
                  <span
                    key={i}
                    className="text-xs px-2 py-0.5 bg-muted/60 text-muted-foreground rounded border border-border/60"
                  >
                    {d}
                  </span>
                ))}
              </div>
            )}
            {/* The actual narrative - one paragraph, not a wall of text */}
            {narrative ? (
              <p className="text-xs text-foreground leading-relaxed">{narrative}</p>
            ) : display.regime?.narrative ? (
              <p className="text-xs text-foreground leading-relaxed">{display.regime.narrative}</p>
            ) : null}
          </div>

          {/* ═══════════════════════════════════════════════════════════════════
              Section B - Cross-Asset Matrix + Setups side by side
              The "what does this mean for me" section.
          ═══════════════════════════════════════════════════════════════════ */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">

            {/* Cross-Asset Matrix - kept, but more compact */}
            {display.crossAssetMatrix && display.crossAssetMatrix.length > 0 && (
              <div className="rounded-lg border border-border bg-card p-4">
                <div className="flex items-center gap-2 mb-3">
                  <Activity className="h-3.5 w-3.5 text-primary" />
                  <span className="text-xs font-semibold text-foreground">Cross-Asset Matrix</span>
                </div>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-xs uppercase tracking-wider text-muted-foreground border-b border-border">
                      <th className="text-left font-normal py-1.5 pr-3">Asset</th>
                      <th className="text-right font-normal py-1.5 px-2">Level</th>
                      <th className="text-left font-normal py-1.5 px-3">Reading</th>
                    </tr>
                  </thead>
                  <tbody>
                    {display.crossAssetMatrix.slice(0, 5).map((row, i) => (
                      <tr key={i} className="border-b border-border/40 last:border-b-0">
                        <td className="text-left py-1.5 pr-3 font-serif font-semibold text-foreground">
                          {row.asset}
                        </td>
                        <td className="text-right py-1.5 px-2 font-serif text-muted-foreground">
                          {row.level}
                        </td>
                        <td className="text-left py-1.5 px-3 text-muted-foreground leading-snug">
                          {row.reading}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Setups table - kept, with invalidation column */}
            {display.setups && display.setups.length > 0 && (
              <div className="rounded-lg border border-border bg-card p-4">
                <div className="flex items-center gap-2 mb-3">
                  <Target className="h-3.5 w-3.5 text-primary" />
                  <span className="text-xs font-semibold text-foreground">Setups</span>
                  <span className="text-xs text-muted-foreground ml-auto">
                    with invalidation
                  </span>
                </div>
                <div className="space-y-2">
                  {display.setups.slice(0, 3).map((s, i) => (
                    <div
                      key={i}
                      className="flex items-start gap-2 p-2 rounded border border-border/40 bg-muted/20"
                    >
                      <span
                        className={cn(
                          "text-xs font-bold uppercase px-1.5 py-0.5 rounded border shrink-0",
                          s.direction === "LONG"
                            ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 border-emerald-500/30"
                            : "bg-destructive/12 text-destructive border-destructive/30"
                        )}
                      >
                        {s.direction}
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-serif text-sm font-semibold text-foreground">
                            {s.pair}
                          </span>
                          {/* AI self-confidence — this number comes from the LLM's
                              own self-assessment in the briefing pipeline, NOT from a
                              measured statistical edge. Treat it as the model's claim
                              about how sure it is, not as a real quantitative metric. */}
                          <span
                            className="text-xs text-muted-foreground font-serif"
                            title="AI self-confidence — the LLM's own claim, not a measured edge. Treat as advisory only."
                          >
                            Confidence: {s.confidence.toFixed(0)}%
                          </span>
                        </div>
                        <p className="text-xs text-muted-foreground leading-snug mt-0.5">
                          {s.thesis}
                        </p>
                        {s.keyLevels && (
                          <p className="text-xs text-muted-foreground/80 font-serif mt-1">
                            <span className="opacity-60">Invalidation:</span> {s.keyLevels}
                          </p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* ═══════════════════════════════════════════════════════════════════
              Section C - Scenario Triggers
              The "what would flip my call" section. Only render if scenarios exist.
          ═══════════════════════════════════════════════════════════════════ */}
          {display.scenarios && display.scenarios.length > 0 && (
            <div className="rounded-lg border border-border bg-card p-4">
              <div className="flex items-center gap-2 mb-3">
                <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
                <span className="text-xs font-semibold text-foreground">Scenario Triggers</span>
                <span className="text-xs text-muted-foreground ml-auto">
                  What would flip this call
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {display.scenarios.slice(0, 4).map((scn, i) => (
                  <div
                    key={i}
                    className="flex items-start gap-2.5 p-2 rounded border border-border/40 bg-muted/20"
                  >
                    <span className="text-xs font-serif text-amber-600 dark:text-amber-400 shrink-0 mt-0.5">
                      {scn.threshold}
                    </span>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm text-foreground leading-snug">{scn.condition}</div>
                      <div className="text-xs text-muted-foreground mt-0.5">
                        <span className="font-semibold">→ {scn.newRegime}</span>
                        <span className="mx-1.5">·</span>
                        {scn.action}
                      </div>
                      {scn.reasoning && (
                        <div className="text-xs italic text-muted-foreground/80 mt-1 leading-snug">
                          {scn.reasoning}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

        </div>
      )}
    </div>
  );
}


// ═══════════════════════════════════════════════════════════════════════════════
// 2. PotentialPlays — now reads the SAME ai-brief data as MarketOutlook
// ═══════════════════════════════════════════════════════════════════════════════
//
// Previously this read /api/quant-macro/macro-data (best_pairs), which has no
// real thesis field — that's why every card showed the identical
// "Medium confidence setup based on macro composite scores" filler text. The
// real per-setup thesis, entry rationale and key levels already exist in the
// ai-brief response that MarketOutlook fetches two sections above — this
// just reads the same query (React Query dedupes the network request, so
// this doesn't add a second fetch) and renders the real fields.
//
// Also wires the shared daily/weekly/monthly tab so PotentialPlays stays in
// sync with MarketOutlook's timeframe.

function PotentialPlaysInner(): React.JSX.Element {
  const [tab] = useOutlookTab();

  // Same queryKey as MarketOutlookInner — React Query serves this from the
  // same cache entry instead of firing a second request.
  const q = useQuery<BriefingListResponse>({
    queryKey: ["hub", "market-outlook"],
    queryFn: async () => {
      const res = await fetch("/api/quant-macro/ai-brief");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
    refetchInterval: (query) => {
      const items = query.state.data?.items ?? [];
      return items.length === 0 ? 20_000 : 5 * 60_000;
    },
    staleTime: 3 * 60_000,
  });

  // Same one-lens-per-briefing, age-filtered-by-tab selection as
  // MarketOutlookInner. Kept duplicated rather than imported so this patch
  // doesn't also have to touch MarketOutlookInner's body — worth factoring
  // into one shared `pickDisplayBriefing(items, tab)` helper next time
  // either of these two functions changes.
  const items = q.data?.items ?? [];
  const seenLens = new Set<string>();
  const recent = items.filter((it) => {
    const lens = it.lens ?? "general";
    if (seenLens.has(lens)) return false;
    seenLens.add(lens);
    return true;
  });
  const now = Date.now();
  const filtered = recent.filter((it) => {
    if (!it.createdAt) return true;
    const age = now - new Date(it.createdAt).getTime();
    if (tab === "daily") return age < 24 * 60 * 60 * 1000;
    if (tab === "weekly") return age < 7 * 24 * 60 * 60 * 1000;
    return age < 30 * 24 * 60 * 60 * 1000;
  });
  const display = filtered[0] ?? recent[0] ?? items[0];
  const setups = display?.setups ?? [];

  if (q.isLoading) {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-5">
        {[1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-64 w-full rounded-xl" />
        ))}
      </div>
    );
  }

  if (q.isError) {
    return (
      <div className="mb-5 rounded-xl border border-destructive/30 p-4 text-sm text-destructive">
        <AlertCircle className="h-4 w-4 inline mr-2" />
        {q.error?.message || "Failed to load potential plays"}
      </div>
    );
  }

  if (setups.length === 0) {
    return (
      <div className="mb-5 rounded-xl border border-border bg-card p-6 text-center">
        <Target className="h-8 w-8 text-muted-foreground/40 mx-auto mb-2" />
        <p className="text-sm text-muted-foreground">
          No potential plays for this timeframe yet — the AI Brief needs to run.
        </p>
      </div>
    );
  }

  return (
    <div className="mb-5">
      <div className="text-sm uppercase tracking-wider text-muted-foreground mb-3 flex items-center gap-2">
        <span className="w-[3px] h-3.5 bg-foreground rounded-sm" />
        Potential Plays — From Quant Macro
        <span className="normal-case tracking-normal text-muted-foreground/70 ml-auto">
          {tab === "daily" ? "next 1–3 days" : tab === "weekly" ? "next 1–2 weeks" : "this month's thesis"}
        </span>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {setups.slice(0, 3).map((s, i) => {
          const isLong = s.direction === "LONG";
          return (
            <div
              key={i}
              className={cn(
                "rounded-xl border border-border bg-card p-4 flex flex-col gap-3",
                i === 0 && "border-primary/40 shadow-sm"
              )}
            >
              <div className="flex items-start justify-between">
                <span className="font-serif text-lg font-bold tracking-tight text-foreground">
                  {s.pair}
                </span>
                <span
                  className={cn(
                    "text-sm font-bold uppercase px-2.5 py-1 rounded-md border",
                    isLong
                      ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 border-emerald-500/30"
                      : "bg-destructive/12 text-destructive border-destructive/30"
                  )}
                >
                  {s.direction}
                </span>
              </div>

              <div className="text-xs text-muted-foreground leading-relaxed p-2.5 bg-muted rounded-md">
                <strong className="text-foreground font-medium">Thesis: </strong>
                {s.thesis}
              </div>

              {s.entryRationale && (
                <p className="text-sm text-muted-foreground leading-snug">
                  <span className="text-foreground font-medium">Why here: </span>
                  {s.entryRationale}
                </p>
              )}

              {s.keyLevels && (
                <p className="text-xs font-serif text-muted-foreground/90">
                  <span className="opacity-60">Levels:</span> {s.keyLevels}
                </p>
              )}

              <div className="flex items-center justify-between text-xs text-muted-foreground font-serif">
                <span title="AI self-confidence — the LLM's own claim, not a measured edge. Treat as advisory only.">
                  Confidence: <strong className="text-foreground">{s.confidence.toFixed(0)}%</strong>
                </span>
                <span>{s.timeHorizon}</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function PotentialPlays(): React.JSX.Element {
  return <PotentialPlaysInner />;
}

// ═══════════════════════════════════════════════════════════════════════════════
// 3. FractalMethodology — AI brief on the fractal investment positioning (FIX 4)
// ═══════════════════════════════════════════════════════════════════════════════
//
// HUB-FIX-5-ISSUES (FIX 4): the previous version of this component rendered a
// "price dashboard" — 8 asset tiles with latest close + dynamic Kelly size +
// a paper-trade summary card. The user said that's NOT what they wanted:
//
//   "I REMEMBER MENTIONING THAT FRACTAL INVESTMENT SHOULD NOT BE THE
//    DASHBOARD OF THE PRICES OF THOSE SECURITIES" + "YOU SHOULD PASS ALL THE
//    INFO OF THE FRACTAL INVESTMENT TO THE AI AND LET IT GENERATE A BRIEF ON
//    THE FRACTAL INVESTMENT"
//
// This version fetches /api/quant-macro/fractal-brief — which gathers the
// Markov probabilities for 8 assets + dynamic Kelly sizes + VIX regime +
// macro backdrop, asks Gemini to write an analyst brief on what the
// fractal methodology says about current positioning, and returns the
// brief text. The brief is rendered as italic Fraunces text (16.5px /
// line-height 1.65), with a "Generate Fractal Brief" button when the
// brief isn't auto-fetched, and a SOURCES line at the bottom.
//
// On the sandbox without GEMINI_API_KEY, the API returns a 503 + a hint;
// this component shows that hint in place of the brief.
//
// NO price tiles, NO Kelly sizing table, NO asset prices. The price
// dashboard is gone entirely.

interface FractalBriefResponse {
  brief: string;
  modelUsed: string;
  generatedAt: string;
  totalTokens?: number;
  inputs: {
    assetCount: number;
    topBullAsset: string | null;
    topBearAsset: string | null;
    vixRegime: string | null;
    vixLevel: number | null;
    riskProfile: string | null;
    macroRegimeLabel: string | null;
    fearGreedValue: number | null;
    fearGreedLabel: string | null;
    hyOas: number | null;
    sumKellyPct: number;
    topBestPair: string | null;
  } | null;
  error?: string;
  _source?: "live" | "no-key" | "error";
}

function FractalMethodologyInner(): React.JSX.Element {
  // useMutation lets us trigger a fresh brief on demand (the "Generate
  // Fractal Brief" button) without invalidating the entire ["hub"] cache.
  const qc = useQueryClient();
  const { toast } = useToast();

  const q = useQuery<FractalBriefResponse>({
    queryKey: ["hub", "fractal-brief"],
    queryFn: async () => {
      const r = await fetch("/api/quant-macro/fractal-brief");
      const j = (await r.json()) as FractalBriefResponse;
      if (!r.ok && !j._source) {
        throw new Error(j.error || `HTTP ${r.status}`);
      }
      return j;
    },
    // Cache the brief for 10 minutes — the macro + fractal snapshots don't
    // move fast enough to justify re-fetching more often, and the LLM
    // brief is expensive (single Gemini call, ~5-15s).
    refetchInterval: 10 * 60_000,
    staleTime: 5 * 60_000,
    retry: 1,
  });

  const regenerate = useMutation({
    mutationFn: async () => {
      const r = await fetch("/api/quant-macro/fractal-brief", {
        method: "GET",
        headers: { "Cache-Control": "no-cache" },
      });
      const j = (await r.json()) as FractalBriefResponse;
      if (!r.ok && !j._source) {
        throw new Error(j.error || `HTTP ${r.status}`);
      }
      return j;
    },
    onSuccess: (data) => {
      qc.setQueryData(["hub", "fractal-brief"], data);
      toast({
        title: "Fractal brief regenerated",
        description: data.brief
          ? `Generated ${new Date(data.generatedAt).toLocaleTimeString()}`
          : "Brief unavailable — see hint below.",
      });
    },
    onError: (e: unknown) => {
      toast({
        title: "Fractal brief failed",
        description: e instanceof Error ? e.message : "Request failed",
        variant: "destructive",
      });
    },
  });

  const brief = q.data?.brief ?? "";
  const inputs = q.data?.inputs ?? null;
  const isNoKey = q.data?._source === "no-key";
  const isError = q.data?._source === "error";
  const errMsg = q.data?.error;

  return (
    <div
      className="rounded-lg border border-[var(--rule)] bg-[var(--paper)] p-5 space-y-4"
      role="region"
      aria-label="Fractal investment methodology brief"
    >
      {/* Header — title + the inputs snapshot (asset count, VIX regime, Σ Kelly) */}
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h3
            className="pepy-heading-md"
            style={{ fontSize: 20, color: "var(--ink)" }}
          >
            Fractal investment methodology
          </h3>
          <p
            className="text-[12px] mt-1"
            style={{
              fontFamily: "var(--font-geist-mono), monospace",
              letterSpacing: "0.04em",
              color: "var(--ink-2)",
            }}
          >
            AI brief on positioning · 2-state Markov regime model · dynamic Kelly sizing
          </p>
        </div>
        <div className="text-right">
          <div
            className="text-[10px] uppercase tracking-wider"
            style={{
              fontFamily: "var(--font-geist-mono), monospace",
              color: "var(--ink-2)",
            }}
          >
            VIX regime
          </div>
          <div
            className="pepy-value"
            style={{
              fontSize: 22,
              color:
                (inputs?.vixRegime ?? "").toUpperCase() === "NORMAL"
                  ? "var(--stem)"
                  : (inputs?.vixRegime ?? "").toUpperCase() === "HIGH"
                  ? "var(--loss)"
                  : "var(--copper)",
            }}
          >
            {inputs?.vixLevel != null
              ? inputs.vixLevel.toFixed(1)
              : "—"}
          </div>
          <div
            className="text-[10px] uppercase tracking-wider"
            style={{
              fontFamily: "var(--font-geist-mono), monospace",
              color: "var(--ink-2)",
            }}
          >
            {inputs?.vixRegime ?? "—"}
            {inputs?.sumKellyPct != null && inputs.sumKellyPct > 100
              ? " · Σ Kelly over 100% — size down"
              : ""}
          </div>
        </div>
      </div>

      {/* ── Loading skeleton ── */}
      {q.isLoading && (
        <div className="space-y-2">
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-5/6" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      )}

      {/* ── "Set GEMINI_API_KEY" hint (sandbox state) ── */}
      {!q.isLoading && isNoKey && (
        <div
          className="rounded-md border p-4 flex items-start gap-3"
          style={{
            borderColor: "var(--copper)",
            background: "color-mix(in srgb, var(--copper) 8%, var(--paper))",
          }}
        >
          <AlertCircle
            size={16}
            className="shrink-0 mt-0.5"
            style={{ color: "var(--copper)" }}
          />
          <div
            className="text-[13px] leading-relaxed"
            style={{ color: "var(--ink-2)" }}
          >
            <strong style={{ color: "var(--ink)" }}>
              Set GEMINI_API_KEY in .env
            </strong>{" "}
            to generate the fractal investment brief. The brief will analyze
            the current Markov regime probabilities (8 assets, EM-fit on
            90-day returns) + dynamic Kelly sizing + macro backdrop and
            produce an analyst note on what the fractal methodology says
            about current positioning — what to lean into, what to hedge,
            and where the regime transition risk sits.
          </div>
        </div>
      )}

      {/* ── Error hint (any other failure) ── */}
      {!q.isLoading && isError && errMsg && !isNoKey && (
        <div
          className="rounded-md border p-4 flex items-start gap-3"
          style={{
            borderColor: "var(--loss)",
            background: "color-mix(in srgb, var(--loss) 6%, var(--paper))",
          }}
        >
          <AlertCircle
            size={16}
            className="shrink-0 mt-0.5"
            style={{ color: "var(--loss)" }}
          />
          <div
            className="text-[13px] leading-relaxed"
            style={{ color: "var(--ink-2)" }}
          >
            <strong style={{ color: "var(--ink)" }}>
              Fractal brief unavailable.
            </strong>{" "}
            {errMsg}
          </div>
        </div>
      )}

      {/* ── The brief — italic Fraunces, ~16.5px / line-height 1.65 ── */}
      {!q.isLoading && brief && (
        <div>
          <div
            className="pepy-label mb-2"
            style={{ letterSpacing: "0.14em" }}
          >
            Analyst brief
          </div>
          <div
            className="pepy-body-serif"
            style={{
              fontStyle: "italic",
              fontSize: "16.5px",
              lineHeight: 1.65,
              color: "var(--ink)",
              maxWidth: "100%",
            }}
          >
            {/* Render the brief as plain text — Gemini returns markdown,
                but the prose styling already gives us italic Fraunces.
                Splitting on double-newline gives us paragraph breaks. */}
            {brief.split(/\n\s*\n/).map((para, i) => (
              <p key={i} style={{ marginBottom: i === brief.split(/\n\s*\n/).length - 1 ? 0 : "1em" }}>
                {para.trim()}
              </p>
            ))}
          </div>
        </div>
      )}

      {/* ── Generate / Regenerate button ── */}
      {!q.isLoading && (
        <div className="flex items-center justify-between gap-3 flex-wrap pt-1">
          <button
            onClick={() => regenerate.mutate()}
            disabled={regenerate.isPending}
            className={cn(
              "pepy-btn-primary",
              regenerate.isPending && "opacity-60 cursor-not-allowed"
            )}
            style={{ height: "2.25rem", minWidth: "180px" }}
            aria-label="Generate a fresh fractal investment brief"
          >
            {regenerate.isPending ? (
              <Loader2 size={13} className="animate-spin" />
            ) : (
              <Zap size={13} />
            )}
            <span>
              {regenerate.isPending
                ? "Generating…"
                : brief
                ? "Regenerate brief"
                : "Generate fractal brief"}
            </span>
            <span className="pepy-label opacity-70 ml-1">~5–15s</span>
          </button>

          {/* Inputs snapshot (compact) — what the brief was generated from */}
          {inputs && (
            <div
              className="text-[10px] uppercase tracking-wider text-right"
              style={{
                fontFamily: "var(--font-geist-mono), monospace",
                color: "var(--ink-2)",
                letterSpacing: "0.06em",
              }}
            >
              {inputs.assetCount} assets · Σ Kelly{" "}
              <span style={{ color: "var(--ink)" }}>
                {inputs.sumKellyPct.toFixed(0)}%
              </span>
              {inputs.topBullAsset ? ` · top bull ${inputs.topBullAsset}` : ""}
              {inputs.topBearAsset ? ` · top bear ${inputs.topBearAsset}` : ""}
              {inputs.macroRegimeLabel
                ? ` · macro ${inputs.macroRegimeLabel.replace(/_/g, " ")}`
                : ""}
            </div>
          )}
        </div>
      )}

      {/* SOURCES line (dashed border-top) */}
      <div
        className="pt-2.5"
        style={{ borderTop: "1px dashed var(--rule)" }}
      >
        <div
          className="text-[10px]"
          style={{
            fontFamily: "var(--font-geist-mono), monospace",
            letterSpacing: "0.08em",
            color: "var(--ink-2)",
            textTransform: "uppercase",
          }}
        >
          SOURCES: FRACTAL METHODOLOGY · MARKOV REGIME MODEL · KELLY SIZING
          {q.data?.modelUsed ? ` · ${q.data.modelUsed}` : " · AI BRIEFING PIPELINE"}
          {q.data?.generatedAt
            ? ` · GENERATED ${new Date(q.data.generatedAt).toLocaleTimeString()}`
            : ""}
        </div>
      </div>
    </div>
  );
}

export function FractalMethodology(): React.JSX.Element {
  return <FractalMethodologyInner />;
}

// ═══════════════════════════════════════════════════════════════════════════════
// 4. PaperTraderDashboard — shows entered paper trades, drawdown, live PnL
// ═══════════════════════════════════════════════════════════════════════════════

// The /api/paper/positions endpoint returns PaperPosition objects whose fields
// are snake_case (matching the Python engine convention): strategy_id, started_at,
// current_equity, pnl, pnl_pct, trades, last_price, entry_price. The previous
// version of this interface used camelCase (entryPrice, currentPrice, quantity,
// openTime) which silently broke every render because none of those fields
// existed on the API response.
interface PaperPosition {
  id: string;
  strategy_id: string;
  symbol: string;
  capital: number;
  status: string; // 'running' | 'stopped' | 'killed'
  started_at: string;
  current_equity: number;
  pnl: number;
  pnl_pct: number;
  trades: number;
  last_price?: number;
  entry_price?: number;
  simulated: boolean;
  live_price?: boolean;
}

interface PaperPositionsResponse {
  positions: PaperPosition[];
}

function PaperTraderDashboardInner({ tab = "daily" }: { tab?: "daily" | "weekly" | "monthly" }): React.JSX.Element {
  const q = useQuery<PaperPositionsResponse>({
    queryKey: ["hub", "paper-trader"],
    queryFn: async () => {
      const res = await fetch("/api/paper/positions");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
    refetchInterval: 30_000,
    staleTime: 20_000,
  });

  // ── Issue 2 fix: filter positions by the active tab's time window ──
  // daily → opened in the last 24h
  // weekly → opened in the last 7 days
  // monthly → opened in the last 30 days
  // The filter uses started_at (when the position was opened). Positions with
  // unknown/missing started_at are kept (defensive — don't hide data we can't
  // date). The summary stats (count, total PnL, avg) reflect the filtered set.
  const now = Date.now();
  const windowMs =
    tab === "daily" ? 24 * 60 * 60 * 1000 :
    tab === "weekly" ? 7 * 24 * 60 * 60 * 1000 :
    30 * 24 * 60 * 60 * 1000;
  const windowLabel =
    tab === "daily" ? "last 24h" :
    tab === "weekly" ? "last 7d" :
    "last 30d";

  const allPositions = q.data?.positions ?? [];
  const positions = allPositions.filter((p) => {
    // Only show running positions (was the existing behavior — preserves
    // the same set the user saw before, just additionally filtered by date).
    if (p.status && p.status !== "running") return false;
    if (!p.started_at) return true; // unknown open date → keep
    const startedAt = new Date(p.started_at).getTime();
    if (isNaN(startedAt)) return true; // unparseable → keep
    return (now - startedAt) <= windowMs;
  });
  const totalPnl = positions.reduce((sum, p) => sum + (p.pnl || 0), 0);
  const totalPnlPct = positions.length > 0
    ? positions.reduce((sum, p) => sum + (p.pnl_pct || 0), 0) / positions.length
    : 0;

  return (
    <div className="rounded-xl border border-border bg-card p-5 mb-5">
      <div className="flex items-center justify-between mb-4 gap-3 flex-wrap">
        <div className="flex items-baseline gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <Wallet className="h-5 w-5 text-primary" />
            <h3 className="font-serif font-semibold text-card-foreground">Paper Trader</h3>
          </div>
          <span className="text-[11px] text-muted-foreground font-serif inline-flex items-center gap-1">
            from EdgeLog
            <span
              className="inline-block w-1.5 h-1.5 rounded-full"
              style={{ background: "var(--profit)", animation: "pepy-pulse 1.6s ease-in-out infinite" }}
            />
            updates live
            <span className="ml-1 px-1.5 py-0.5 rounded text-[9px] font-mono uppercase tracking-wider bg-primary/10 text-primary">
              {windowLabel}
            </span>
          </span>
        </div>
        {positions.length > 0 && (
          <div className="flex items-center gap-3">
            <span className="text-xs text-muted-foreground">
              {positions.length} open position{positions.length > 1 ? "s" : ""}
            </span>
            <span className={cn(
              "font-serif text-sm font-semibold",
              totalPnl >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-destructive"
            )}>
              {totalPnl >= 0 ? "+" : ""}${totalPnl.toFixed(2)} ({totalPnlPct >= 0 ? "+" : ""}{totalPnlPct.toFixed(2)}%)
            </span>
          </div>
        )}
      </div>

      {q.isLoading ? (
        <Skeleton className="h-32 w-full" />
      ) : positions.length === 0 ? (
        <div className="text-center py-6">
          <Wallet className="h-8 w-8 text-muted-foreground/40 mx-auto mb-2" />
          <p className="text-sm text-muted-foreground">No open trades in the {windowLabel}</p>
          <p className="text-sm text-muted-foreground/70 mt-1">
            Switch to a wider tab (This Week / This Month) to see older trades, or track a play from the Potential Plays section above.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {positions.map((pos, i) => {
            // Direction is implied by the strategy_id or params - we can't
            // know for certain without inspecting params, so default to
            // treating the position as "long" with pnl sign indicating win/loss.
            const pnlUp = (pos.pnl || 0) >= 0;
            return (
              <div key={i} className="flex items-center justify-between p-3 bg-muted/30 rounded-lg border border-border/60">
                <div className="flex items-center gap-3">
                  <span className={cn(
                    "px-2 py-0.5 rounded text-xs font-bold uppercase",
                    pos.live_price
                      ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
                      : "bg-amber-500/15 text-amber-700 dark:text-amber-400"
                  )}>
                    {pos.live_price ? "LIVE" : "SIM"}
                  </span>
                  <span className="font-serif text-sm font-medium">{pos.symbol}</span>
                  <span className="text-xs text-muted-foreground font-serif">
                    {pos.strategy_id}
                  </span>
                </div>
                <div className="flex items-center gap-4">
                  <span className="text-xs text-muted-foreground font-serif">
                    Entry: {pos.entry_price?.toFixed(4) ?? "—"}
                  </span>
                  <span className="text-xs text-muted-foreground font-serif">
                    Last: {pos.last_price?.toFixed(4) ?? "—"}
                  </span>
                  <span className="text-xs text-muted-foreground font-serif">
                    {pos.trades} trades
                  </span>
                  <span className={cn(
                    "font-serif text-sm font-semibold",
                    pnlUp ? "text-emerald-600 dark:text-emerald-400" : "text-destructive"
                  )}>
                    {pnlUp ? "+" : ""}${(pos.pnl || 0).toFixed(2)} ({pnlUp ? "+" : ""}{(pos.pnl_pct || 0).toFixed(2)}%)
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function PaperTraderDashboard({ tab = "daily" }: { tab?: "daily" | "weekly" | "monthly" } = {}): React.JSX.Element {
  return <PaperTraderDashboardInner tab={tab} />;
}

// ═══════════════════════════════════════════════════════════════════════════════
// 5. CompactRow — Pipeline Status + System Health (no Quant Loop)
// ═══════════════════════════════════════════════════════════════════════════════

interface HealthCheck {
  ok: boolean;
  ms?: number;
}

interface HealthResponse {
  status: string;
  uptime: number;
  checks: Record<string, HealthCheck>;
}

interface PipelineStatusEntry {
  id: string;
  label: string;
  running: boolean;
  lastStartedAt: string | null;
  lastFinishedAt: string | null;
  lastStatus: "success" | "failed" | "unknown";
  lastError: string | null;
  lastDataSource: string | null;
}

interface PipelineStatusResponse {
  pipelines: PipelineStatusEntry[];
  generatedAt: string;
}

/** Format an ISO timestamp as a relative "Xm ago" / "Xh ago" string. */
function formatRelative(iso: string | null): string {
  if (!iso) return "never";
  const ms = Date.now() - new Date(iso).getTime();
  if (ms < 60_000) return `${Math.max(1, Math.floor(ms / 1000))}s ago`;
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)}m ago`;
  if (ms < 86_400_000) return `${Math.floor(ms / 3_600_000)}h ago`;
  return `${Math.floor(ms / 86_400_000)}d ago`;
}

function CompactPipelineStatusInner(): React.JSX.Element {
  const q = useQuery<PipelineStatusResponse>({
    queryKey: ["hub", "pipeline-status"],
    queryFn: async () => {
      const res = await fetch("/api/platform/pipeline-status");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
    refetchInterval: 30_000,
    staleTime: 20_000,
  });

  const pipelines = q.data?.pipelines ?? [];

  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <div className="text-xs font-semibold text-foreground mb-2.5 flex items-center gap-1.5">
        <Zap className="h-3.5 w-3.5 text-primary" />
        Pipeline Status
        <span className="text-xs text-muted-foreground ml-auto font-serif">
          live tracker
        </span>
      </div>
      {q.isLoading ? (
        <div className="space-y-2">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-4 w-full" />
          ))}
        </div>
      ) : pipelines.length === 0 ? (
        <p className="text-sm text-muted-foreground py-2">
          No pipelines tracked yet.
        </p>
      ) : (
        pipelines.slice(0, 6).map((p, i) => (
          <div
            key={i}
            className="flex justify-between items-center py-1.5 border-b border-border last:border-b-0 text-sm"
          >
            <span className="text-foreground font-medium flex items-center gap-1.5">
              {p.running && (
                <Loader2 className="h-2.5 w-2.5 animate-spin text-primary" />
              )}
              {p.label}
            </span>
            <span className="font-serif text-xs text-muted-foreground">
              {p.running ? (
                <span className="text-primary">running...</span>
              ) : (
                <>
                  <span
                    className={cn(
                      p.lastStatus === "success" && "text-emerald-600 dark:text-emerald-400",
                      p.lastStatus === "failed" && "text-destructive",
                      p.lastStatus === "unknown" && "text-muted-foreground"
                    )}
                  >
                    {formatRelative(p.lastFinishedAt)}
                  </span>
                  {p.lastDataSource && (
                    <>
                      {" - "}
                      <span className="opacity-70">{p.lastDataSource}</span>
                    </>
                  )}
                </>
              )}
            </span>
          </div>
        ))
      )}
    </div>
  );
}

function CompactSystemHealthInner(): React.JSX.Element {
  const q = useQuery<HealthResponse>({
    queryKey: ["hub", "system-health"],
    queryFn: async () => {
      const res = await fetch("/api/platform/health");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
    refetchInterval: 30_000,
    staleTime: 20_000,
  });

  const uptimeSec = q.data?.uptime ?? 0;
  const uptimeStr =
    uptimeSec >= 86400
      ? `${Math.floor(uptimeSec / 86400)}d ${Math.floor((uptimeSec % 86400) / 3600)}h`
      : uptimeSec >= 3600
      ? `${Math.floor(uptimeSec / 3600)}h ${Math.floor((uptimeSec % 3600) / 60)}m`
      : `${Math.floor(uptimeSec / 60)}m`;

  const checks = q.data?.checks ?? {};

  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <div className="text-xs font-semibold text-foreground mb-2.5 flex items-center gap-1.5">
        <Shield className="h-3.5 w-3.5 text-primary" />
        System Runtime
        <span className="text-xs text-muted-foreground ml-auto font-serif">
          {uptimeStr} uptime
        </span>
      </div>
      <div className="flex justify-between items-center py-1.5 border-b border-border text-sm">
        <span className="text-foreground font-medium">Database</span>
        <span className="font-serif text-xs text-muted-foreground flex items-center gap-1">
          <span className={cn("w-1.5 h-1.5 rounded-full", checks.db?.ok ? "bg-emerald-500" : "bg-red-500")} />
          {checks.db?.ok ? `${checks.db.ms ?? 0}ms` : "down"}
        </span>
      </div>
      <div className="flex justify-between items-center py-1.5 border-b border-border text-sm">
        <span className="text-foreground font-medium">Gemini LLM</span>
        <span className="font-serif text-xs text-muted-foreground flex items-center gap-1">
          <span className={cn("w-1.5 h-1.5 rounded-full", checks.geminiUsage?.ok ? "bg-emerald-500" : "bg-amber-500")} />
          {checks.geminiUsage?.ok ? "active" : "no key"}
        </span>
      </div>
      <div className="flex justify-between items-center py-1.5 border-b border-border text-sm">
        <span className="text-foreground font-medium">Yahoo Finance</span>
        <span className="font-serif text-xs text-muted-foreground flex items-center gap-1">
          <span className={cn("w-1.5 h-1.5 rounded-full", checks.barCache?.ok ? "bg-emerald-500" : "bg-amber-500")} />
          {checks.barCache?.ok ? `${checks.barCache.ms ?? 0}ms` : "—"}
        </span>
      </div>
      <div className="flex justify-between items-center py-1.5 border-b border-border text-sm">
        <span className="text-foreground font-medium">Fractal Engine</span>
        <span className="font-serif text-xs text-muted-foreground flex items-center gap-1">
          <span className={cn("w-1.5 h-1.5 rounded-full", checks.fractal?.ok ? "bg-emerald-500" : "bg-amber-500")} />
          {checks.fractal?.ok ? "ok" : "—"}
        </span>
      </div>
      {/* ICT Scanner check removed — unproven, demoted to end of QuantForge */}
      <div className="flex justify-between items-center py-1.5 text-sm">
        <span className="text-foreground font-medium">Python Engine</span>
        <span className="font-serif text-xs text-muted-foreground flex items-center gap-1">
          <span className={cn("w-1.5 h-1.5 rounded-full", checks.pythonEngine?.ok ? "bg-emerald-500" : "bg-muted-foreground")} />
          {checks.pythonEngine?.ok ? `${checks.pythonEngine.ms ?? 0}ms` : "not running"}
        </span>
      </div>
    </div>
  );
}

export function CompactRow(): React.JSX.Element {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-5">
      <CompactPipelineStatusInner />
      <CompactSystemHealthInner />
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// 6. CompactRunnersStrip — Macro + Mind + AI Brief only (no Quant Loop)
// ═══════════════════════════════════════════════════════════════════════════════

interface PipelineDef {
  id: string;
  label: string;
  icon: React.ElementType;
  endpoint: string;
  body?: () => Record<string, unknown>;
}

const RUNNERS: PipelineDef[] = [
  { id: "macro", label: "Run Macro", icon: Activity, endpoint: "/api/quant-macro/run-macro", body: () => ({}) },
  { id: "mind", label: "Run Mind", icon: Brain, endpoint: "/api/quant-mind/run-pipeline", body: () => ({}) },
  { id: "ai-brief", label: "Generate AI Brief", icon: Sparkles, endpoint: "/api/quant-macro/ai-brief", body: () => ({ lens: "general" }) },
];

function CompactRunnersStripInner(): React.JSX.Element {
  const qc = useQueryClient();
  const { toast } = useToast();

  const mutation = useMutation({
    mutationFn: async (pipeline: PipelineDef) => {
      const res = await fetch(pipeline.endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(pipeline.body ? pipeline.body() : {}),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
    onSuccess: (_data, pipeline) => {
      toast({ title: `${pipeline.label} complete` });
      qc.invalidateQueries({ queryKey: ["hub"] });
    },
    onError: (err, pipeline) => {
      toast({ title: `${pipeline.label} failed`, description: err.message, variant: "destructive" });
    },
  });

  return (
    <div className="flex gap-2 mb-5">
      {RUNNERS.map((p) => {
        const Icon = p.icon;
        const isRunning = mutation.isPending && mutation.variables?.id === p.id;
        return (
          <button
            key={p.id}
            onClick={() => mutation.mutate(p)}
            disabled={mutation.isPending}
            className={cn(
              "flex-1 flex items-center gap-2 px-3 py-2.5 border border-border rounded-lg bg-card text-sm font-medium transition-colors hover:border-primary",
              isRunning && "border-primary/40 bg-primary/5"
            )}
          >
            {isRunning ? (
              <Loader2 className="h-3.5 w-3.5 text-primary animate-spin shrink-0" />
            ) : (
              <Icon className="h-3.5 w-3.5 text-primary shrink-0" />
            )}
            <span className="flex-1 text-left">{p.label}</span>
            {isRunning && <span className="text-xs text-primary font-serif">running…</span>}
          </button>
        );
      })}
    </div>
  );
}

export function CompactRunnersStrip(): React.JSX.Element {
  return <CompactRunnersStripInner />;
}

// Re-export BotLeaderboard from hub-v2-sections
export { BotLeaderboard } from "./hub-v2-sections";

export function MarketOutlook(): React.JSX.Element {
  return <MarketOutlookInner />;
}
