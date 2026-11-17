"use client";

// ═══════════════════════════════════════════════════════════════════════════
// MarketOutlook — investment-grade market intelligence dashboard
// ═══════════════════════════════════════════════════════════════════════════
// The AI brief (from /api/quant-macro/ai-brief) is the PRIMARY source of
// narrative, regime call, patterns, scenarios, cross-asset matrix, and setups.
// When no AI brief exists yet, plain-English helpers fall back to the raw
// macro snapshot (regime label + best_pairs + VIX/Regime) so the dashboard is
// never an empty void on first load.
//
// Layout (top → bottom):
//   1. Hero          — date · headline · synthesis · regime/VIX/Regime tags · freshness
//   2. Tab bar       — Daily / This Week / This Month (each shows different content)
//   3. Regime panel  — regime label + plain English + Regime Confidence gauge + tail/head
//   4. Indicators    — VIX · SPX% · GOLD% · Regime cells
//   5. Potential Plays (Quant Macro) — 3 cards with WHAT/WHY/WATCH + Track button
//   6. Market Patterns — AI brief's patterns[] with evidence + confidence
//   7. Cross-Asset Matrix — AI brief's crossAssetMatrix[]
//   8. What Would Change This — AI brief's scenarios[]
//   9. Full AI Briefing — briefingExcerpt markdown rendered (scrollable)
//  10. Footer       — source attribution + timestamp
//
// Plain-English helpers (4): plainEnglishRegime, plainEnglishPair,
// plainEnglishSynthesis, plainEnglishHeadline.
// ═══════════════════════════════════════════════════════════════════════════

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import ReactMarkdown from "react-markdown";
import {
  AlertCircle,
  ArrowUpRight,
  Check,
  Copy,
  Gauge,
  Loader2,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingDown,
  TrendingUp,
  Wind,
  Zap,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
// PLAYTICKET-REDESIGN: the original PotentialPlays card JSX has been replaced
// with this redesigned PlayTicket component (instrument-aware price ladder,
// compact R:R stat strip). PlayTicket accepts the same PlayCard shape that
// PotentialPlays builds — no data mapping needed.
import { PlayTicket } from "./PlayTicket";
// FollowUpQuestion moved to BriefingsPage (Quant Macro → AI Briefing) — no
// longer rendered on the Hub's MarketOutlook per user request.
import type { MacroData, BestPair, MacroCalendarEvent, CentralBank } from "@/types/quant-macro";
import type { ProjectId } from "@/types";
// ─── HUB-MOCKUP-STRUCTURE-CREAM: DataChecksPanel extracted into its own file
// (src/routes/hub/DataChecksPanel.tsx) so the new NotificationSidebar in the
// right sidebar can import + embed it alongside the recent alerts feed.
// MarketOutlook no longer renders DataChecksPanel — it's mounted by
// NotificationSidebar via HubPage.

// ─── Types ─────────────────────────────────────────────────────────────────

export type OutlookTab = "daily" | "weekly" | "monthly";

interface AiBriefItem {
  id?: string;
  lens?: string;
  briefingExcerpt?: string;
  briefing?: string;
  summary?: string;
  regimeLabel?: string;
  createdAt?: string;
  snapshotAt?: string;
  promptVariant?: string;
  dataSource?: string;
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
    derivedFrom?: string[];
    sources?: string[];
    patterns?: string[];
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

interface AiBriefResponse {
  items?: AiBriefItem[];
  _source?: string;
  _autoRunChecked?: boolean;
}

interface MarketOutlookProps {
  macro: (MacroData & { _source?: string }) | null;
  macroLoading: boolean;
  brief: AiBriefResponse | null;
  briefLoading: boolean;
  autoRefreshing: boolean;
  onTrack: (setup: {
    pair: string;
    direction: "LONG" | "SHORT";
    thesis: string;
    entryPrice?: number | null;
    stopPrice?: number | null;
    targetPrice?: number | null;
  }) => void | Promise<void>;
  onNavigate: (project: ProjectId, section?: string) => void;
  /** ── Issue 1 fix: lift the tab state up to HubPage so the PaperTrader
   *  can also react to it (Issue 2). If provided, MarketOutlook uses these
   *  instead of its own internal useState. If omitted, MarketOutlook falls
   *  back to its own state (backwards compat). */
  tab?: OutlookTab;
  setTab?: (t: OutlookTab) => void;
}


// ─── Data extraction helpers ───────────────────────────────────────────────

function regimeConfidenceValue(macro: MacroData | null): number | null {
  if (!macro?.risk_sentiment) return null;
  const fg = macro.risk_sentiment.fear_greed;
  if (typeof fg === "number") return fg;
  if (fg && typeof fg === "object" && typeof fg.value === "number") return fg.value;
  if (typeof macro.risk_sentiment.value === "number") return macro.risk_sentiment.value;
  if (typeof macro.risk_sentiment.score === "number") return macro.risk_sentiment.score;
  return null;
}

function regimeConfidenceLabel(macro: MacroData | null): string | null {
  if (!macro?.risk_sentiment) return null;
  const fg = macro.risk_sentiment.fear_greed;
  if (fg && typeof fg === "object" && typeof fg.label === "string") return fg.label;
  if (typeof macro.risk_sentiment.label === "string") return macro.risk_sentiment.label;
  return null;
}

function pickDisplayBrief(brief: AiBriefResponse | null, tab?: OutlookTab): AiBriefItem | null {
  const items = brief?.items ?? [];
  if (items.length === 0) return null;

  // ── Filter briefs by timeHorizon (stored in promptVariant as "balanced-daily" etc.) ──
  // Each tab should show ONLY the brief generated for that timeframe.
  //
  // ── QUANT-MACRO TAB FIX ──────────────────────────────────────────────
  // Previously this fell back to items[0] (the latest brief, usually the
  // daily one) when no horizon-specific brief existed. That made the weekly
  // and monthly tabs render the DAILY brief's narrative, plays, and
  // triggers — i.e. all three tabs showed identical content. Now we return
  // null when no horizon match exists, so the tab renders its own empty
  // state and the auto-generate effect (in MarketOutlook) fires to produce
  // a horizon-specific brief for the active tab.
  if (tab) {
    const horizonVariant = `balanced-${tab}`;
    const horizonMatch = items.find(
      (it) => it.promptVariant === horizonVariant
    );
    if (horizonMatch) return horizonMatch;
  }

  // No fallback — return null so the tab shows its own empty state and
  // triggers the per-tab auto-generate effect.
  return null;
}

function fmtDate(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function fmtTimeAgo(iso?: string): string {
  if (!iso) return "never";
  const d = new Date(iso).getTime();
  if (isNaN(d)) return "—";
  const s = Math.floor((Date.now() - d) / 1000);
  if (s < 0) return "just now";
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

// ─── Regime Confidence gauge (SVG semicircle, animated needle) ──────────────────

function RegimeGauge({ regime, confidence }: { regime: string; confidence: number | null }) {
  // Map regime to needle position:
  // RISK_OFF → left (20%), TRANSITION → center (50%), RISK_ON → right (80%)
  const r = (regime || "").toUpperCase();
  const v = r.includes("RISK_ON") ? 80 : r.includes("RISK_OFF") ? 20 : 50;
  const angle = (v - 50) * 1.8;
  const regimeWord = r.includes("RISK_ON") ? "RISK ON" : r.includes("RISK_OFF") ? "RISK OFF" : "TRANSITION";
  const regimeColor = r.includes("RISK_ON") ? "var(--stem)" : r.includes("RISK_OFF") ? "var(--loss)" : "var(--copper)";

  return (
    <div className="flex flex-col items-center gap-2 pt-2">
      {/*
        viewBox is "0 -12 200 157" — the top is extended 12px above y=0 so
        the "Transition" label (at y=5, cap top ~y=-3) has clear breathing
        room above the arc stroke (top edge at y=12). The container also has
        pt-2 so content above the gauge (the "Today: Risk On" heading) can't
        visually crowd the label. Without this, the Transition letters were
        partially obscured by the section directly above the SVG.
      */}
      <svg viewBox="0 -12 200 157" className="w-full max-w-[320px] h-auto">
        {/* Background track */}
        <path d="M 20 100 A 80 80 0 0 1 180 100" fill="none" stroke="var(--rule)" strokeWidth="16" strokeLinecap="round" />
        {/* Risk-Off zone (red) */}
        <path d="M 20 100 A 80 80 0 0 1 75.3 23.9" fill="none" stroke="var(--loss)" strokeWidth="16" strokeLinecap="round" />
        {/* Transition zone (copper) */}
        <path d="M 75.3 23.9 A 80 80 0 0 1 124.7 23.9" fill="none" stroke="var(--copper)" strokeWidth="16" />
        {/* Risk-On zone (green) */}
        <path d="M 124.7 23.9 A 80 80 0 0 1 180 100" fill="none" stroke="var(--stem)" strokeWidth="16" strokeLinecap="round" />
        {/*
          Zone labels — placed OUTSIDE the arc so the stroke never overlaps
          the letters. Transition sits well above the arc peak (y=-3, stroke
          top at y=12 → 15px clearance). Risk-Off / Risk-On sit below the arc
          endpoints (y=120, endpoints at y=100 + 8px stroke = y=108 → 12px
          clearance).
        */}
        <text x="30" y="120" textAnchor="middle" fontSize="9" fill="var(--ink-2)" style={{ fontFamily: "var(--font-newsreader)" }}>Risk-Off</text>
        <text x="100" y="-3" textAnchor="middle" fontSize="9" fill="var(--ink-2)" style={{ fontFamily: "var(--font-newsreader)" }}>Transition</text>
        <text x="170" y="120" textAnchor="middle" fontSize="9" fill="var(--ink-2)" style={{ fontFamily: "var(--font-newsreader)" }}>Risk-On</text>
        {/* Needle */}
        <g style={{ transform: `rotate(${angle}deg)`, transformOrigin: "100px 100px", transition: "transform 0.7s cubic-bezier(0.16,1,0.3,1)" }}>
          <line x1="100" y1="100" x2="100" y2="28" stroke={regimeColor} strokeWidth="3" strokeLinecap="round" />
        </g>
        {/* Hub */}
        <circle cx="100" cy="100" r="6" fill={regimeColor} />
      </svg>
      {/* Regime label */}
      <div className="text-center">
        <div className="pepy-heading-md" style={{ color: regimeColor }}>{regimeWord}</div>
        {confidence != null && (
          <div className="pepy-label mt-1">Macro backdrop score: {(confidence * 100).toFixed(0)}/100</div>
        )}
      </div>
    </div>
  );
}

// ─── Sub-components ────────────────────────────────────────────────────────

function Tag({
  children,
  tone = "neutral",
}: {
  children: React.ReactNode;
  tone?: "neutral" | "green" | "red" | "orange" | "blue";
}) {
  const cls =
    tone === "green"
      ? "pepy-tag-green"
      : tone === "red"
      ? "pepy-tag-red"
      : tone === "orange"
      ? "pepy-tag-orange"
      : tone === "blue"
      ? "pepy-tag-blue"
      : "pepy-tag";
  return <span className={cls}>{children}</span>;
}

function FreshnessDot({ iso, loading }: { iso?: string; loading: boolean }) {
  let color = "var(--muted-fg)";
  if (!loading && iso) {
    const d = new Date(iso).getTime();
    if (!isNaN(d)) {
      const ageMin = (Date.now() - d) / 60000;
      if (ageMin < 60) color = "var(--stem)";
      else if (ageMin < 360) color = "var(--copper)";
      else color = "var(--loss)";
    }
  }
  return (
    <span
      className="inline-block w-2 h-2 rounded-full shrink-0"
      style={{ background: color }}
      title={iso ? `last: ${fmtTimeAgo(iso)}` : "no data"}
    />
  );
}

function TabBar({
  tab,
  setTab,
}: {
  tab: OutlookTab;
  setTab: (t: OutlookTab) => void;
}) {
  const tabs: Array<{ id: OutlookTab; label: string }> = [
    { id: "daily", label: "Today" },
    { id: "weekly", label: "This Week" },
    { id: "monthly", label: "This Month" },
  ];
  return (
    <div className="flex items-center gap-1 border-b border-[var(--rule)] overflow-x-auto">
      {tabs.map((t) => {
        const active = tab === t.id;
        return (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={cn(
              "px-4 py-2 text-sm font-serif uppercase tracking-[0.12em] whitespace-nowrap transition-colors border-b-2 -mb-px",
              active
                ? "text-[var(--ink)] border-[var(--stem)]"
                : "text-[var(--ink-2)] border-transparent hover:text-[var(--ink)]"
            )}
            aria-pressed={active}
          >
            {t.label}
          </button>
        );
      })}
    </div>
  );
}

// ─── HUB-MOCKUP-STRUCTURE-CREAM: Change 9 — MacroBackdrop ─────────────────
// Replaces the old "Regime + indicators" panel's right column. Renders:
//   • 5 indicator tiles in a single row: VIX, SPX %, GOLD %, REGIME
//     (Markov score), HY OAS — colored by tone (red if negative, emerald if
//     positive, copper if neutral).
//   • 2-col grid below: TAILWINDS (left, ↗ emerald markers) + HEADWINDS
//     (right, ↘ red markers). Pulls from brief.regime.drivers +
//     brief.regime.shiftTriggers, falling back to the raw macro snapshot's
//     bullish_factors + bearish_factors when no AI brief is loaded.
function MacroBackdrop({
  macro,
  brief,
}: {
  macro: MacroData | null;
  brief: AiBriefItem | null;
}) {
  const drivers =
    brief?.regime?.drivers ??
    macro?.risk_sentiment?.bullish_factors?.map((f) => f.text) ??
    [];
  const shiftTriggers =
    brief?.regime?.shiftTriggers ??
    macro?.risk_sentiment?.bearish_factors?.map((f) => f.text) ??
    [];
  const fgValue = regimeConfidenceValue(macro);

  return (
    <div className="space-y-4">
      {/* 5 indicator tiles in a row */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
        <IndicatorCell
          label="VIX"
          value={macro?.regime?.vix != null ? macro.regime.vix.toFixed(2) : "—"}
          sub="volatility"
          tone={
            macro?.regime?.vix == null
              ? "neutral"
              : macro.regime.vix < 15
              ? "green"
              : macro.regime.vix < 20
              ? "neutral"
              : macro.regime.vix < 30
              ? "orange"
              : "red"
          }
        />
        <IndicatorCell
          label="SPX %"
          value={
            macro?.regime?.spx_chg != null
              ? `${macro.regime.spx_chg >= 0 ? "+" : ""}${macro.regime.spx_chg.toFixed(2)}%`
              : "—"
          }
          sub="S&P 500"
          tone={
            macro?.regime?.spx_chg == null
              ? "neutral"
              : macro.regime.spx_chg >= 0
              ? "green"
              : "red"
          }
        />
        <IndicatorCell
          label="GOLD %"
          value={
            macro?.regime?.gold_chg != null
              ? `${macro.regime.gold_chg >= 0 ? "+" : ""}${macro.regime.gold_chg.toFixed(2)}%`
              : "—"
          }
          sub="safe haven"
          tone={
            macro?.regime?.gold_chg == null
              ? "neutral"
              : macro.regime.gold_chg >= 0
              ? "green"
              : "red"
          }
        />
        <IndicatorCell
          label="REGIME"
          value={fgValue != null ? fgValue.toFixed(0) : "—"}
          sub="Markov score"
          tone={
            fgValue == null
              ? "neutral"
              : fgValue < 40
              ? "red"
              : fgValue < 60
              ? "orange"
              : "green"
          }
        />
        {macro?.regime?.hy_oas != null ? (
          <IndicatorCell
            label="HY OAS"
            value={`${macro.regime.hy_oas.toFixed(2)}%`}
            sub="credit spread"
            tone={
              macro.regime.hy_oas < 3
                ? "green"
                : macro.regime.hy_oas < 4
                ? "neutral"
                : "red"
            }
          />
        ) : (
          <IndicatorCell label="HY OAS" value="—" sub="credit spread" tone="neutral" />
        )}
      </div>

      {/* 2-col tailwinds / headwinds */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="rounded-lg border border-[var(--rule)] bg-[var(--paper)] p-3.5">
          <div className="flex items-baseline gap-2 mb-2">
            <TrendingUp size={13} className="text-[var(--stem)]" />
            <span className="pepy-label">Tailwinds</span>
            <span className="pepy-label" style={{ opacity: 0.6 }}>
              {drivers.length} driver{drivers.length === 1 ? "" : "s"}
            </span>
          </div>
          {drivers.length > 0 ? (
            <ul className="space-y-1.5 text-[13px] leading-snug text-[var(--ink-2)]">
              {drivers.slice(0, 4).map((d, i) => (
                <li key={i} className="flex items-start gap-2">
                  <span className="text-[var(--stem)] mt-0.5 shrink-0">↗</span>
                  <span>{d}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[12px] text-[var(--ink-2)] italic">
              No drivers surfaced yet — run the AI Briefing.
            </p>
          )}
        </div>
        <div className="rounded-lg border border-[var(--rule)] bg-[var(--paper)] p-3.5">
          <div className="flex items-baseline gap-2 mb-2">
            <Wind size={13} className="text-[var(--copper)]" />
            <span className="pepy-label">Headwinds</span>
            <span className="pepy-label" style={{ opacity: 0.6 }}>
              {shiftTriggers.length} trigger{shiftTriggers.length === 1 ? "" : "s"}
            </span>
          </div>
          {shiftTriggers.length > 0 ? (
            <ul className="space-y-1.5 text-[13px] leading-snug text-[var(--ink-2)]">
              {shiftTriggers.slice(0, 4).map((d, i) => (
                <li key={i} className="flex items-start gap-2">
                  <span className="text-[var(--loss)] mt-0.5 shrink-0">↘</span>
                  <span>{d}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[12px] text-[var(--ink-2)] italic">
              No headwinds flagged yet.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── HUB-MOCKUP-STRUCTURE-CREAM: Change 4 — FullAiBrief ───────────────────
// Merges the regime gauge, regime word, 60-cell regime history strip, brief
// narrative text, and sources line into ONE section. Layout (top → bottom):
//   • SVG semicircle gauge (Risk-Off red / Transition copper / Risk-On
//     emerald) — reused from RegimeGauge above.
//   • Big regime word (TRANSITION / RISK ON / RISK OFF) — Fraunces, copper.
//   • MARKOV {n} · {rawLabel} · AI CONF {%} — three numbers inline.
//   • 60-cell regime history strip (10px cells, deterministic mock when no
//     snapshot regimeHistory exists).
//   ── Regime Assessment ── subhead
//   • Italic Fraunces brief narrative (~16.5px, line-height 1.65).
//   • SOURCES line at the bottom (mono, dashed border-top).

// Pure helper — given a string seed, produce a 60-state history sequence
// (RISK_ON / RISK_OFF / TRANSITION) using a deterministic xorshift32 PRNG.
// Extracted OUT of FullAiBrief so the linter's react-hooks/immutability rule
// doesn't flag the closure-captured `h` mutation as a render-time reassignment.
function generateRegimeHistory(seed: string): Array<"RISK_ON" | "RISK_OFF" | "TRANSITION"> {
  let h = 0;
  for (let i = 0; i < seed.length; i++) {
    h = (h * 31 + seed.charCodeAt(i)) | 0;
  }
  if (h === 0) h = 1; // xorshift can't start at 0
  const states: Array<"RISK_ON" | "RISK_OFF" | "TRANSITION"> = [];
  for (let i = 0; i < 60; i++) {
    // xorshift32 — stable per-seed
    h ^= h << 13; h >>>= 0; h ^= h >>> 17; h ^= h << 5; h >>>= 0;
    const r = (h >>> 0) % 10;
    // 5/10 risk-on, 2/10 risk-off, 3/10 transition — a plausible mid-pivot
    // distribution. The seed shifts the sequence per session so different
    // days render differently.
    states.push(r < 5 ? "RISK_ON" : r < 7 ? "RISK_OFF" : "TRANSITION");
  }
  return states;
}

function FullAiBrief({
  macro,
  brief,
  tab,
}: {
  macro: MacroData | null;
  brief: AiBriefItem | null;
  tab: OutlookTab;
}) {
  // Defensive String() coercion — if the AI brief or macro snapshot returns
  // a non-string for primary/regime_label (e.g. an object during partial load),
  // the .replace() calls below would throw "regime.replace is not a function".
  const aiRegimeLabel = String(brief?.regime?.primary ?? "");
  const rawMacroRegimeLabel = String(macro?.regime?.regime_label ?? "");
  const regimeLabel = aiRegimeLabel || rawMacroRegimeLabel || "NEUTRAL";
  // Per user request: no plain-English fallback. If the AI brief's narrative
  // is empty, show nothing — don't fabricate text from the raw macro snapshot.
  const narrative = brief?.regime?.narrative ?? "";
  const fgValue = regimeConfidenceValue(macro);
  const aiConfidence = brief?.regime?.confidence;
  // ── Issue 6 fix: render the FULL briefing markdown here, not just the
  //    short regime narrative. The user wants the complete "## Macro Briefing"
  //    content (600-900 words, 5 sections) in this spot — the separate
  //    "Full AI briefing" section at the bottom has been removed since it's
  //    now redundant.
  // ── IMPORTANT: prefer `briefing` (full text, ~4k chars) over `briefingExcerpt`
  //    (truncated to 160 chars for list-view compactness). The list endpoint
  //    surfaces `briefing` on items[0] only — see ai-briefing-persist.ts.
  //    If `briefing` is missing (older briefs persisted before this fix),
  //    fall back to `briefingExcerpt` then `summary`.
  const fullBriefingMarkdown =
    brief?.briefing || brief?.briefingExcerpt || brief?.summary || "";
  // Strip the trailing "## Setups" heading — the LLM emits it as a separator
  // before the JSON block (which gets parsed out separately into setups[]).
  // Without this, an empty "Setups" heading renders at the bottom of the
  // briefing. The actual setups are rendered as PlayTicket cards below.
  const briefingDisplay = fullBriefingMarkdown
    ? fullBriefingMarkdown.replace(/\n*##\s*Setups\s*$/i, "").trim()
    : "";

  return (
    <div className="rounded-lg border border-[var(--rule)] bg-[var(--paper)] p-5 space-y-5">
      {/* Gauge (centered) */}
      <div className="flex justify-center">
        <RegimeGauge regime={regimeLabel} confidence={fgValue != null ? fgValue / 100 : null} />
      </div>

      {/* Inline numbers only */}
      <div className="text-center space-y-1.5">
        <div
          className="flex items-baseline justify-center gap-2 flex-wrap text-[11px]"
          style={{
            fontFamily: "var(--font-geist-mono), monospace",
            letterSpacing: "0.06em",
            color: "var(--ink-2)",
          }}
        >
          {fgValue != null && (
            <span>
              MARKOV <span style={{ color: "var(--ink)" }}>{fgValue.toFixed(0)}</span>
            </span>
          )}
          {typeof aiConfidence === "number" && (
            <span>
              · CONFIDENCE{" "}
              <span style={{ color: "var(--stem)" }}>{aiConfidence.toFixed(0)}%</span>
            </span>
          )}
        </div>
      </div>

      {/* FIX: 60-cell history strip removed */}

      {/* ── Issue 6: FULL AI Briefing markdown (was just the short regime narrative).
          Renders the complete Macro Briefing the LLM produced — Regime Assessment,
          Currency Landscape, Key Patterns, What to Watch, Bottom Line for the
          Reader. The separate "Full AI briefing" section at the bottom of the
          page has been removed since this is now the canonical place to read
          the briefing.
          
          DESIGN: the ReactMarkdown uses a custom `components` map so each
          markdown element (h2, h3, p, ul, li, strong) renders with pepy
          editorial styling — NOT browser defaults. The LLM's markdown is
          treated as structured content, not raw HTML. */}
      {briefingDisplay ? (
        <div className="briefing-content">
          <ReactMarkdown
            components={{
              // ## Macro Briefing — the top-level title. Rendered as a
              // pepy section header with a stem-colored left rule, not a
              // giant browser h2.
              h2: ({ children }) => (
                <h2
                  className="font-serif font-semibold text-foreground mt-2 mb-3"
                  style={{
                    fontSize: "20px",
                    lineHeight: 1.2,
                    letterSpacing: "-0.01em",
                    paddingLeft: "0.75rem",
                    borderLeft: "3px solid var(--stem)",
                  }}
                >
                  {children}
                </h2>
              ),
              // ### Regime Assessment / Currency Landscape / etc. — section
              // headings within the briefing. Rendered as pepy-label style
              // (uppercase mono, small, with a bottom rule) so they read as
              // editorial section dividers, not browser h3s.
              h3: ({ children }) => (
                <h3
                  className="pepy-label mt-5 mb-2"
                  style={{
                    fontSize: "11px",
                    color: "var(--ink-2)",
                    paddingBottom: "0.4rem",
                    borderBottom: "1px solid var(--rule)",
                  }}
                >
                  {children}
                </h3>
              ),
              // #### sub-headings (if the LLM uses them)
              h4: ({ children }) => (
                <h4
                  className="font-serif font-semibold mt-3 mb-1.5"
                  style={{ fontSize: "14px", color: "var(--ink)" }}
                >
                  {children}
                </h4>
              ),
              // Paragraphs — the body text. Serif font, comfortable line
              // height, muted ink color for readability.
              p: ({ children }) => (
                <p
                  className="font-serif mb-2.5"
                  style={{
                    fontSize: "14px",
                    lineHeight: 1.65,
                    color: "var(--ink)",
                  }}
                >
                  {children}
                </p>
              ),
              // Bold text — used for emphasis + inline labels. Slightly
              // darker ink, not a different color.
              strong: ({ children }) => (
                <strong
                  className="font-semibold"
                  style={{ color: "var(--ink)", fontWeight: 600 }}
                >
                  {children}
                </strong>
              ),
              // Italic text — used for asides + caveats.
              em: ({ children }) => (
                <em
                  className="italic"
                  style={{ color: "var(--ink-2)" }}
                >
                  {children}
                </em>
              ),
              // Bullet lists — the "What to Watch" + "Key Patterns" sections
              // use these. Rendered with a stem-colored dash marker (not the
              // default browser disc) + tighter spacing.
              ul: ({ children }) => (
                <ul
                  className="space-y-1.5 mb-3 ml-1"
                  style={{ listStyle: "none", padding: 0 }}
                >
                  {children}
                </ul>
              ),
              li: ({ children }) => (
                <li
                  className="font-serif pl-4 relative"
                  style={{
                    fontSize: "14px",
                    lineHeight: 1.6,
                    color: "var(--ink)",
                  }}
                >
                  <span
                    className="absolute left-0 top-2.5"
                    style={{
                      width: "0.5rem",
                      height: "1px",
                      background: "var(--stem)",
                    }}
                  />
                  {children}
                </li>
              ),
              // Numbered lists (if the LLM uses them)
              ol: ({ children }) => (
                <ol
                  className="space-y-1.5 mb-3 ml-4 font-serif"
                  style={{ fontSize: "14px", lineHeight: 1.6, color: "var(--ink)" }}
                >
                  {children}
                </ol>
              ),
              // Inline code (if the LLM uses backticks for numbers)
              code: ({ children }) => (
                <code
                  className="font-mono"
                  style={{
                    fontSize: "12px",
                    background: "var(--paper-2)",
                    padding: "0.1rem 0.3rem",
                    borderRadius: "3px",
                    color: "var(--ink)",
                  }}
                >
                  {children}
                </code>
              ),
              // Block quotes (if the LLM uses > for emphasis)
              blockquote: ({ children }) => (
                <blockquote
                  className="font-serif italic my-3 pl-4"
                  style={{
                    borderLeft: "2px solid var(--copper)",
                    color: "var(--ink-2)",
                    fontSize: "14px",
                    lineHeight: 1.6,
                  }}
                >
                  {children}
                </blockquote>
              ),
              // Horizontal rules (if the LLM uses --- to separate sections)
              hr: () => (
                <hr
                  className="my-4"
                  style={{ border: "none", borderTop: "1px solid var(--rule)" }}
                />
              ),
              // Links (if any)
              a: ({ children, href }) => (
                <a
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline"
                  style={{ color: "var(--stem)", textDecorationColor: "var(--stem)" }}
                >
                  {children}
                </a>
              ),
            }}
          >
            {briefingDisplay}
          </ReactMarkdown>
        </div>
      ) : (
        <div>
          <div className="pepy-label mb-2">Regime assessment</div>
          <p
            className="pepy-body-serif"
            style={{
              fontStyle: "italic",
              fontSize: "16.5px",
              lineHeight: 1.65,
              color: "var(--ink)",
            }}
          >
            {narrative || "—"}
          </p>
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
          SOURCES: QUANTMACRO ENGINE
          {brief?.createdAt ? " · AI BRIEFING PIPELINE" : " · NO BRIEFING YET"}
          {brief?.lens ? ` · LENS: ${brief.lens.toUpperCase()}` : " · LENS: GENERAL"}
          {brief?.promptVariant ? ` · VARIANT: ${brief.promptVariant.toUpperCase()}` : ""}
        </div>
      </div>

      {/* ── Issue 6: Copy-to-clipboard button ──
          This was previously in the (now-removed) bottom "Full AI briefing"
          section. Moved here so the user can still copy the briefing markdown
          to clipboard right under the briefing. The "View all briefings"
          affordance is available via the QuantMacro workspace nav. */}
      {briefingDisplay && (
        <div className="flex items-center justify-end">
          <CopyBriefButton brief={brief} />
        </div>
      )}

      {/* AI-BRIEF-3-IMPROVEMENTS (Improvement 1): Follow-up Q&A box. Mounted
          inside FullAiBrief right after the SOURCES line. Lets the user ask
          follow-up questions about the AI brief WITHOUT re-running the full
          5-pass pipeline — the server route reloads the persisted briefing
          (rawContext + regime + patterns + setups + briefing markdown) and
          threads the new question through buildFollowupSystemPrompt() +
          callLLM.
          
          MOVED: FollowUpQuestion now lives on the BriefingsPage (Quant Macro
          → AI Briefing) per the user's request. It's no longer rendered on
          the Hub's MarketOutlook. The import above is kept for the
          BriefingsPage — remove it here to avoid an unused import warning. */}
    </div>
  );
}

function IndicatorCell({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: string;
  sub: string;
  tone: "green" | "red" | "orange" | "neutral";
}) {
  const toneColor =
    tone === "green"
      ? "var(--stem)"
      : tone === "red"
      ? "var(--loss)"
      : tone === "orange"
      ? "var(--copper)"
      : "var(--ink)";
  return (
    <div className="border border-[var(--rule)] rounded-md p-3 bg-[var(--paper)]">
      <div className="pepy-label mb-1.5">{label}</div>
      <div
        className="pepy-value"
        style={{ fontSize: "20px", color: toneColor }}
      >
        {value}
      </div>
      <div className="pepy-label mt-1" style={{ textTransform: "none", letterSpacing: "0.04em" }}>
        {sub}
      </div>
    </div>
  );
}

// ─── Improvement 3 helpers: pip sizing + R:R computation ───────────────────
// For forex pairs ending in JPY, pip = 0.01; for other forex pairs, pip =
// 0.0001. For non-forex (BTC, indices), we fall back to the raw price delta
// (no pip scaling) so the ladder still shows sensible numbers.

function pipSize(pair: string): number {
  const s = (pair ?? "").toUpperCase().replace(/[^A-Z]/g, "");
  if (/^[A-Z]{6}$/.test(s)) {
    return s.endsWith("JPY") ? 0.01 : 0.0001;
  }
  return 1;
}

function priceToPips(price: number, pair: string): number {
  return price / pipSize(pair);
}

function fmtPriceForPair(price: number, pair: string): string {
  const s = (pair ?? "").toUpperCase().replace(/[^A-Z]/g, "");
  if (/^[A-Z]{6}$/.test(s)) {
    return s.endsWith("JPY") ? price.toFixed(3) : price.toFixed(5);
  }
  if (price >= 1000) return price.toFixed(0);
  return price.toFixed(2);
}

function fmtPips(pips: number): string {
  const abs = Math.abs(pips);
  if (abs >= 1000) return `${(pips).toFixed(0)} pips`;
  if (abs >= 100) return `${pips.toFixed(0)} pips`;
  return `${pips.toFixed(1)} pips`;
}

interface TrackedPosition {
  id?: string;
  symbol?: string;
  direction?: "LONG" | "SHORT" | null;
  pnl?: number;
  pnl_pct?: number;
  trades?: number;
  status?: string;
  entry_price?: number | null;
}

function PotentialPlays({
  macro,
  brief,
  onTrack,
  trackedPositions,
  tab = "daily",
}: {
  macro: MacroData | null;
  brief: AiBriefItem | null;
  onTrack: MarketOutlookProps["onTrack"];
  trackedPositions: TrackedPosition[];
  /** Active time horizon tab — setups are filtered to match this horizon
   *  (intraday/scalp for daily, swing for weekly, position for monthly).
   *  If a setup's timeHorizon field is missing or unrecognized, it's kept
   *  (defensive — don't hide setups the LLM didn't tag). */
  tab?: OutlookTab;
}) {
  // Primary: AI brief setups ONLY. Per user request: no best_pairs fallback —
  // if the AI brief didn't surface any setups, show the empty state. The
  // previous code topped up with macro best_pairs (fabricated plays using
  // plainEnglishPair for the thesis text), but the user explicitly asked
  // for all fallbacks to be removed.
  // ── Issue 1 fix: filter setups by the active tab's timeHorizon ──
  // The LLM now tags each setup with timeHorizon ("intraday"/"scalp" for daily,
  // "swing" for weekly, "position" for monthly). We filter to show only setups
  // matching the active tab. Setups with missing/unrecognized timeHorizon are
  // kept (defensive — don't hide setups the LLM didn't tag properly).
  const allSetups = brief?.setups ?? [];
  const horizonKeywords: Record<OutlookTab, string[]> = {
    daily: ["intraday", "scalp", "day", "daily"],
    weekly: ["swing", "week", "weekly"],
    monthly: ["position", "month", "monthly", "trend"],
  };
  const keywords = horizonKeywords[tab];
  const setups = allSetups.filter((s) => {
    const th = (s.timeHorizon || "").toLowerCase().trim();
    if (!th) return true; // missing → keep
    return keywords.some((k) => th.includes(k));
  });
  const patterns = brief?.patterns ?? [];

  // Build the play list from AI brief setups only (max 3).
  interface PlayCard {
    pair: string;
    direction: "LONG" | "SHORT";
    thesis: string;
    why: string;
    watch: string;
    entryPrice?: number | null;
    stopPrice?: number | null;
    targetPrice?: number | null;
    confidence: number;
    timeHorizon: string;
    fromAi: boolean;
    /** Chips listing where this setup came from (AI pattern titles or "From AI synthesis"). */
    derivedFrom: string[];
  }

  const plays: PlayCard[] = [];
  for (const s of setups.slice(0, 3)) {
    // Improvement 3 — "Built from" chips: list AI patterns whose evidence or
    // implications mention this play's pair. If none match, fall back to a
    // single "From AI synthesis" chip so the user always sees provenance.
    const barePair = (s.pair ?? "").toUpperCase().replace(/[^A-Z]/g, "");
    const base = barePair.slice(0, 3);
    const quote = barePair.slice(3, 6);
    const matchingPatterns = patterns
      .filter((p) => {
        const haystack = [
          p.title ?? "",
          p.description ?? "",
          ...(p.evidence ?? []),
          p.implications ?? "",
        ].join(" ").toUpperCase();
        return (
          (base && haystack.includes(base)) ||
          (quote && haystack.includes(quote)) ||
          haystack.includes(barePair)
        );
      })
      .slice(0, 2)
      .map((p) => p.title);
    const derivedFrom =
      matchingPatterns.length > 0
        ? matchingPatterns
        : ["From AI synthesis"];

    plays.push({
      pair: s.pair,
      direction: s.direction,
      thesis: s.thesis || "AI-flagged setup — see briefing for full thesis.",
      why: s.entryRationale || "Entry window identified by the AI synthesis pass.",
      watch: s.keyLevels || (s.stopPrice != null && s.targetPrice != null
        ? `Stop ${s.stopPrice} · Target ${s.targetPrice}`
        : "Invalidation level TBD — see briefing"),
      entryPrice: s.entryPrice,
      stopPrice: s.stopPrice,
      targetPrice: s.targetPrice,
      confidence: s.confidence,
      timeHorizon: s.timeHorizon,
      fromAi: true,
      derivedFrom,
    });
  }
  // ── REMOVED per user request ──
  // Previously this block topped up `plays` with macro `best_pairs` entries
  // (fabricated plays using plainEnglishPair for the thesis text). The user
  // explicitly asked for all fallbacks to be removed — only real AI brief
  // setups should render. If the AI brief gave fewer than 3 setups, fewer
  // than 3 cards render (or the empty state below if it gave 0).

  if (plays.length === 0) {
    return (
      <div className="rounded-lg border border-[var(--rule)] bg-[var(--paper)] p-6 text-center">
        <Target className="h-7 w-7 text-[var(--ink-2)] mx-auto mb-2 opacity-60" />
        <p className="pepy-body-serif">
          No setups in this AI Briefing. Re-run the AI Briefing to surface fresh plays.
        </p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
      {plays.map((p, i) => {
        const isLong = p.direction === "LONG";

        // Improvement 3 — price ladder + R:R ratio (kept from prior fix).
        // HUB-MOCKUP-STRUCTURE-CREAM: Change 8 — also compute a `hasAnyLevel`
        // flag so the 3-col levels grid renders when even ONE of stop/entry/
        // target is present (the ladder still requires all three).
        const hasLadder =
          p.entryPrice != null && p.stopPrice != null && p.targetPrice != null;
        const hasAnyLevel =
          p.entryPrice != null || p.stopPrice != null || p.targetPrice != null;
        let riskPips: number | null = null;
        let rewardPips: number | null = null;
        let rrRatio: number | null = null;
        if (hasLadder) {
          const ep = p.entryPrice as number;
          const sp = p.stopPrice as number;
          const tp = p.targetPrice as number;
          riskPips = Math.abs(priceToPips(ep - sp, p.pair));
          rewardPips = Math.abs(priceToPips(tp - ep, p.pair));
          rrRatio = riskPips > 0 ? rewardPips / riskPips : null;
        }

        // Improvement 3 — tracking status: does a paper position match this
        // play's pair + direction? If yes, show "● In paper book · +$X · N
        // trades" + a "Stop tracking" affordance; otherwise show the
        // standard "Track as paper trade" button.
        const trackedMatch = trackedPositions.find((pos) => {
          const posSym = (pos.symbol ?? "").toUpperCase().replace(/[^A-Z]/g, "");
          const playSym = p.pair.toUpperCase().replace(/[^A-Z]/g, "");
          if (!posSym || !playSym) return false;
          if (posSym !== playSym && !posSym.includes(playSym) && !playSym.includes(posSym)) return false;
          const posDir = (pos.direction ?? "").toUpperCase();
          if (posDir && posDir !== p.direction) return false;
          return pos.status === "running" || pos.status == null;
        });

        // Ladder geometry — for LONG: stop (left), entry (mid), target (right).
        // For SHORT: target (left), entry (mid), stop (right). We compute
        // the relative positions as percentages of the full [low, high] range.
        let ladder: { stopPct: number; entryPct: number; targetPct: number } | null = null;
        if (hasLadder) {
          const ep = p.entryPrice as number;
          const sp = p.stopPrice as number;
          const tp = p.targetPrice as number;
          const lo = Math.min(sp, tp);
          const hi = Math.max(sp, tp);
          const range = hi - lo || 1; // guard divide-by-zero
          ladder = {
            stopPct: ((sp - lo) / range) * 100,
            entryPct: ((ep - lo) / range) * 100,
            targetPct: ((tp - lo) / range) * 100,
          };
        }

        return (
          <PlayTicket
            key={`${p.pair}-${i}`}
            play={p}
            index={i + 1}
            tracked={!!trackedMatch}
            trackedPnl={trackedMatch?.pnl}
            trackedTrades={trackedMatch?.trades}
            onTrack={onTrack}
          />
        );
      })}
    </div>
  );
}

function MarketPatterns({ brief }: { brief: AiBriefItem | null }) {
  const patterns = brief?.patterns ?? [];
  if (patterns.length === 0) {
    return (
      <p className="pepy-body-serif italic">
        No patterns surfaced yet — run the AI Briefing to populate this section.
      </p>
    );
  }
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      {patterns.slice(0, 6).map((p, i) => (
        <div
          key={i}
          className="rounded-lg border border-[var(--rule)] bg-[var(--paper)] p-4"
        >
          <div className="flex items-start justify-between gap-2 mb-2">
            <div>
              <div className="pepy-label mb-1">{p.type.replace(/_/g, " ")}</div>
              <div className="pepy-heading-md" style={{ fontSize: "17px" }}>
                {p.title}
              </div>
            </div>
            <Tag
              tone={
                p.confidence >= 70 ? "green" : p.confidence >= 40 ? "orange" : "red"
              }
            >
              conf {p.confidence.toFixed(0)}%
            </Tag>
          </div>
          <p className="pepy-body-serif mb-2" style={{ fontSize: "13px" }}>
            {p.description}
          </p>
          {p.evidence && p.evidence.length > 0 && (
            <ul className="space-y-1 text-[12px] text-[var(--ink-2)] mb-2">
              {p.evidence.slice(0, 3).map((e, j) => (
                <li key={j} className="flex items-start gap-1.5">
                  <span className="text-[var(--copper)] mt-0.5">•</span>
                  <span>{e}</span>
                </li>
              ))}
            </ul>
          )}
          {p.implications && (
            <p className="text-[12px] italic text-[var(--ink-2)] border-t border-[var(--rule)] pt-2 mt-2">
              <span className="pepy-label mr-1">Implication:</span>
              <span className="not-italic">{p.implications}</span>
            </p>
          )}
        </div>
      ))}
    </div>
  );
}

function CrossAssetMatrix({ brief }: { brief: AiBriefItem | null }) {
  const rows = brief?.crossAssetMatrix ?? [];
  if (rows.length === 0) {
    return (
      <p className="pepy-body-serif italic">
        Cross-asset matrix will populate once the macro snapshot is loaded.
      </p>
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[13px]">
        <thead>
          <tr className="pepy-label border-b border-[var(--rule)]">
            <th className="text-left font-normal py-2 pr-4">Asset</th>
            <th className="text-right font-normal py-2 px-3">Level</th>
            <th className="text-right font-normal py-2 px-3">1D</th>
            <th className="text-right font-normal py-2 px-3">1W</th>
            <th className="text-left font-normal py-2 pl-3">Reading</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr
              key={i}
              className="border-b border-[var(--rule)] last:border-b-0 hover:bg-[var(--paper-2)] transition-colors"
            >
              <td className="text-left py-2 pr-4 pepy-value" style={{ fontWeight: 600 }}>
                {r.asset}
              </td>
              <td className="text-right py-2 px-3 font-serif text-[var(--ink-2)] tabular-nums">
                {r.level}
              </td>
              <td className="text-right py-2 px-3 font-serif text-[var(--ink-2)] tabular-nums">
                {r.change1d}
              </td>
              <td className="text-right py-2 px-3 font-serif text-[var(--ink-2)] tabular-nums">
                {r.change1w}
              </td>
              <td className="text-left py-2 pl-3 text-[var(--ink-2)] leading-snug">
                {r.reading}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ScenarioTriggers({
  brief,
  macro,
}: {
  brief: AiBriefItem | null;
  macro: MacroData | null;
}) {
  const scenarios = brief?.scenarios ?? [];
  if (scenarios.length === 0) {
    return (
      <p className="pepy-body-serif italic">
        No scenario triggers yet — these populate once a briefing is generated.
      </p>
    );
  }

  // Improvement 4 — sort by distance to threshold (closest first) + show
  // progress bars. We parse the threshold + current value from the trigger
  // text and map to the live macro read where possible:
  //   - HY spread → macro.regime.hy_oas
  //   - VIX       → macro.regime.vix
  //   - S&P 50-DMA → not in macro feed → "Can't be measured yet"
  interface Computed {
    scenario: (typeof scenarios)[number];
    /** Distance percentage 0–100 (current / threshold). Higher = closer. */
    pct: number | null;
    current: number | null;
    threshold: number | null;
    currentLabel: string;
    thresholdLabel: string;
    distanceLabel: string;
    measurable: boolean;
  }

  // Parse "<number>" out of a string, optionally stripping a trailing %.
  function parseNumber(text: string): number | null {
    const m = text.match(/(-?\d+(?:\.\d+)?)/);
    if (!m) return null;
    const n = parseFloat(m[1]);
    return isNaN(n) ? null : n;
  }

  const computed: Computed[] = scenarios.map((s) => {
    const blob = `${s.threshold ?? ""} ${s.condition ?? ""}`.toLowerCase();
    // Determine the "kind" of trigger so we can pull the live current value.
    let current: number | null = null;
    let measurable = true;
    if (/hy\s*spread|high[\s-]*yield|credit\s*spread/.test(blob)) {
      current = macro?.regime?.hy_oas ?? null;
    } else if (/\bvix\b/.test(blob)) {
      current = macro?.regime?.vix ?? null;
    } else if (/s&p|sp[xy]|50[\s-]*day|moving\s*average/.test(blob)) {
      // The macro snapshot doesn't carry a 50-day SMA — flag as not measurable.
      current = null;
      measurable = false;
    }

    // Threshold: prefer the threshold field; fall back to condition text.
    const thresholdNum = parseNumber(s.threshold ?? "") ?? parseNumber(s.condition ?? "");
    if (thresholdNum == null) {
      measurable = false;
    }

    // Progress %: (current / threshold) * 100 when both > 0 (e.g. HY 2.70 /
    // 3.00 → 90%). If the trigger is "below X" the math inverts but we still
    // surface a distance estimate.
    let pct: number | null = null;
    if (current != null && thresholdNum != null && thresholdNum > 0) {
      pct = Math.min(100, Math.max(0, (current / thresholdNum) * 100));
    } else if (!measurable) {
      pct = null;
    }

    const distanceLabel =
      current != null && thresholdNum != null
        ? `${Math.abs(thresholdNum - current).toFixed(2)} ${blob.includes("spread") || blob.includes("vix") ? "pts" : "pts"} away`
        : "Can't be measured yet";

    return {
      scenario: s,
      pct,
      current,
      threshold: thresholdNum,
      currentLabel: current != null ? current.toFixed(2) : "—",
      thresholdLabel: thresholdNum != null ? thresholdNum.toFixed(2) : "—",
      distanceLabel,
      measurable,
    };
  });

  // Sort: measurable + closest first, then unmeasurable.
  const sorted = [...computed].sort((a, b) => {
    if (a.measurable && !b.measurable) return -1;
    if (!a.measurable && b.measurable) return 1;
    if (a.pct == null && b.pct == null) return 0;
    if (a.pct == null) return 1;
    if (b.pct == null) return -1;
    return b.pct - a.pct;
  });

  // Action pill tone — Risk-off=red, Transition=orange, Risk-on=green.
  function actionTone(label: string): "green" | "red" | "orange" {
    const l = (label ?? "").toUpperCase();
    if (l.includes("RISK_OFF")) return "red";
    if (l.includes("RISK_ON")) return "green";
    return "orange";
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
      {sorted.slice(0, 6).map((c, i) => {
        const s = c.scenario;
        const tone = actionTone(s.newRegime);
        const pillCls =
          tone === "red" ? "pepy-tag-red" : tone === "green" ? "pepy-tag-green" : "pepy-tag-orange";
        return (
          <div
            key={i}
            className="rounded-lg border border-[var(--rule)] bg-[var(--paper)] p-3"
          >
            <div className="flex items-start justify-between gap-2 mb-1.5">
              <div className="min-w-0 flex-1">
                <div className="pepy-label mb-0.5">Trigger</div>
                <p className="pepy-body-serif" style={{ fontSize: "13px" }}>
                  {s.condition}
                </p>
              </div>
              <span className={cn("pepy-tag shrink-0", pillCls)} style={{ fontSize: "9px" }}>
                {s.newRegime.replace(/_/g, " ")}
              </span>
            </div>

            {/* Threshold + current read */}
            <div className="flex items-baseline gap-2 mb-1.5 text-[11px]">
              <span className="pepy-label" style={{ textTransform: "none", letterSpacing: "0.04em" }}>
                Current:
                <span className="font-mono tabular-nums" style={{ color: "var(--ink)" }}>
                  {" "}{c.currentLabel}
                </span>
              </span>
              <span className="pepy-label" style={{ opacity: 0.5 }}>→</span>
              <span className="pepy-label" style={{ textTransform: "none", letterSpacing: "0.04em" }}>
                Threshold:
                <span className="font-mono tabular-nums" style={{ color: "var(--copper)" }}>
                  {" "}{c.thresholdLabel}
                </span>
              </span>
              <span className="pepy-label ml-auto" style={{ opacity: 0.7 }}>
                {c.distanceLabel}
              </span>
            </div>

            {/* Progress bar */}
            <div className="h-1.5 rounded-full bg-[var(--rule)] overflow-hidden mb-2">
              {c.measurable && c.pct != null ? (
                <div
                  className="h-full rounded-full transition-all duration-700"
                  style={{
                    width: `${c.pct}%`,
                    background: c.pct >= 90 ? "var(--loss)" : c.pct >= 70 ? "var(--copper)" : "var(--stem)",
                  }}
                />
              ) : (
                <div
                  className="h-full rounded-full"
                  style={{
                    width: "100%",
                    background:
                      "repeating-linear-gradient(90deg, var(--rule) 0 6px, transparent 6px 12px)",
                  }}
                  title="No live measurement in the macro feed for this trigger."
                />
              )}
            </div>

            <p className="text-[12px] text-[var(--ink)]">
              <span className="pepy-label mr-1">Action:</span>
              {s.action}
            </p>
            {s.reasoning && (
              <p className="text-[12px] italic text-[var(--ink-2)] mt-1">
                {s.reasoning}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
  void macro;
}

function WeeklyCalendarMini({ macro }: { macro: MacroData | null }) {
  const events = (macro?.calendar ?? [])
    .filter((e) => (e.importance ?? "").toLowerCase() === "high" || (e.importance ?? "").toLowerCase() === "medium")
    .slice(0, 5);
  if (events.length === 0) {
    return (
      <p className="pepy-body-serif italic">
        No high-impact calendar events — refresh the macro pipeline to load this week's calendar.
      </p>
    );
  }
  return (
    <div className="space-y-2">
      {events.map((e, i) => (
        <div
          key={i}
          className="flex items-start gap-3 p-2 rounded-md border border-[var(--rule)] bg-[var(--paper)]"
        >
          <span
            className={
              (e.importance ?? "").toLowerCase() === "high"
                ? "pepy-tag-red shrink-0"
                : "pepy-tag-orange shrink-0"
            }
          >
            {e.importance ?? "med"}
          </span>
          <div className="flex-1 min-w-0">
            <div className="text-[13px] text-[var(--ink)] leading-snug">{e.event}</div>
            <div className="pepy-label mt-1">
              {e.date}
              {e.time ? ` · ${e.time}` : ""}
              {e.currency ? ` · ${e.currency}` : ""}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function CentralBankCalendar({ macro }: { macro: MacroData | null }) {
  const banks = macro?.central_banks ?? [];
  if (banks.length === 0) {
    return (
      <p className="pepy-body-serif italic">
        No central-bank data — refresh the macro pipeline to load the calendar.
      </p>
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[13px]">
        <thead>
          <tr className="pepy-label border-b border-[var(--rule)]">
            <th className="text-left font-normal py-2 pr-4">Bank</th>
            <th className="text-right font-normal py-2 px-3">Rate</th>
            <th className="text-left font-normal py-2 px-3">Bias</th>
            <th className="text-left font-normal py-2 pl-3">Next meeting</th>
          </tr>
        </thead>
        <tbody>
          {banks.slice(0, 8).map((b, i) => {
            const bias = (b.bias ?? b.stance ?? "").toString().toLowerCase();
            const biasTone =
              bias === "hawkish" ? "green" : bias === "dovish" ? "red" : "neutral";
            return (
              <tr
                key={i}
                className="border-b border-[var(--rule)] last:border-b-0 hover:bg-[var(--paper-2)] transition-colors"
              >
                <td className="text-left py-2 pr-4">
                  <div className="pepy-value" style={{ fontSize: "13px" }}>
                    {b.bank_name ?? b.name}
                  </div>
                  {b.currency && (
                    <div className="pepy-label mt-0.5">{b.currency}</div>
                  )}
                </td>
                <td className="text-right py-2 px-3 font-serif text-[var(--ink)] tabular-nums">
                  {(() => {
                    const raw = b.rate ?? b.policy_rate;
                    if (raw == null) return "—";
                    const num = typeof raw === "number" ? raw : parseFloat(String(raw).replace("%", "").trim());
                    return isNaN(num) ? "—" : `${num.toFixed(2)}%`;
                  })()}
                </td>
                <td className="text-left py-2 px-3">
                  <Tag tone={biasTone as "green" | "red" | "neutral"}>{bias || "—"}</Tag>
                </td>
                <td className="text-left py-2 pl-3 font-serif text-[var(--ink-2)] text-[12px]">
                  {b.nextMeeting ?? b.next_meeting ?? "—"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function SeasonalSignals() {
  // Fetch /investment/today_signals.json (public asset) at runtime. This is a
  // small fixed file (~1KB) so the fetch is cheap; using fetch (not a static
  // import) keeps the data fresh if the file is regenerated by the macro
  // pipeline without requiring a full app rebuild.
  const [data, setData] = useState<{
    date?: string;
    variation?: string;
    month_active_strategies?: string[];
    signals?: Record<string, Record<string, unknown>>;
  } | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const r = await fetch("/investment/today_signals.json", { cache: "no-store" });
        if (!r.ok) {
          if (!cancelled) setLoaded(true);
          return;
        }
        const j = (await r.json()) as typeof data;
        if (!cancelled) {
          setData(j);
          setLoaded(true);
        }
      } catch {
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (!loaded) {
    return (
      <p className="pepy-body-serif italic">Loading seasonal signals…</p>
    );
  }
  if (!data || !data.signals) {
    return (
      <p className="pepy-body-serif italic">
        Seasonal signals file not available.
      </p>
    );
  }
  const active = Object.entries(data.signals).filter(
    ([, v]) => (v as { signal?: string }).signal !== "none"
  );
  if (active.length === 0) {
    return (
      <p className="pepy-body-serif italic">
        No seasonal signals active for {data.date ?? "today"}. Active month strategies:{" "}
        {(data.month_active_strategies ?? []).join(", ") || "—"}.
      </p>
    );
  }
  return (
    <div className="space-y-2">
      <p className="pepy-label">
        Date {data.date ?? "—"} · Variation {data.variation ?? "—"}
      </p>
      {active.map(([strat, v]) => {
        const sig = v as {
          signal?: string;
          symbol?: string;
          strategy?: string;
          entry_price?: number;
          hold_days?: number;
          reason?: string;
          fomc_date?: string;
          days_to_fomc?: number;
        };
        return (
          <div
            key={strat}
            className="flex items-start gap-3 p-2.5 rounded-md border border-[var(--rule)] bg-[var(--paper)]"
          >
            <span className="pepy-tag-green shrink-0">{sig.signal}</span>
            <div className="flex-1 min-w-0">
              <div className="pepy-value" style={{ fontSize: "13px" }}>
                {sig.symbol ?? strat}
              </div>
              <div className="pepy-label mt-0.5">
                {sig.strategy ?? strat}
                {sig.entry_price != null && ` · entry ${sig.entry_price}`}
                {sig.hold_days != null && ` · hold ${sig.hold_days}d`}
                {sig.days_to_fomc != null && ` · FOMC in ${sig.days_to_fomc}d`}
              </div>
              {sig.reason && (
                <p className="text-[12px] text-[var(--ink-2)] mt-1">{sig.reason}</p>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ─── CopyBriefButton (IMPROVE-1, item 5) ────────────────────────────────────
// Small "Copy" button that copies the briefing markdown source to the
// clipboard via navigator.clipboard.writeText() and shows a toast.
// The button swaps its icon to a green check for 1.5s on success.
function CopyBriefButton({ brief }: { brief: AiBriefItem | null }) {
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    const md =
      brief?.briefingExcerpt || brief?.briefing || brief?.summary || "";
    if (!md) {
      toast({
        title: "Nothing to copy",
        description: "No briefing text available yet.",
        variant: "destructive",
      });
      return;
    }
    try {
      // Prefer the modern async clipboard API; fall back to a hidden textarea
      // for browsers that don't support navigator.clipboard.writeText (older
      // Safari / insecure contexts).
      if (
        typeof navigator !== "undefined" &&
        navigator.clipboard &&
        typeof navigator.clipboard.writeText === "function"
      ) {
        await navigator.clipboard.writeText(md);
      } else {
        const ta = document.createElement("textarea");
        ta.value = md;
        ta.style.position = "fixed";
        ta.style.left = "-9999px";
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      setCopied(true);
      toast({
        title: "Briefing copied to clipboard",
        description: `${md.length.toLocaleString()} characters of markdown copied.`,
      });
      setTimeout(() => setCopied(false), 1500);
    } catch (e: unknown) {
      toast({
        title: "Copy failed",
        description: e instanceof Error ? e.message : "Could not copy.",
        variant: "destructive",
      });
    }
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      className="pepy-btn-ghost"
      style={{ height: "2rem", padding: "0 0.75rem", fontSize: "10px" }}
      aria-label="Copy briefing markdown to clipboard"
      title="Copy briefing markdown"
    >
      {copied ? (
        <>
          <Check size={12} style={{ color: "var(--stem)" }} />
          <span style={{ color: "var(--stem)" }}>Copied</span>
        </>
      ) : (
        <>
          <Copy size={12} />
          <span>Copy</span>
        </>
      )}
    </button>
  );
}

function FullBriefing({ brief }: { brief: AiBriefItem | null }) {
  const md =
    brief?.briefingExcerpt || brief?.briefing || brief?.summary || "";
  if (!md) {
    return (
      <p className="pepy-body-serif italic">
        No briefing text yet — run the AI Briefing to populate this section.
      </p>
    );
  }
  return (
    <div className="max-h-[600px] overflow-y-auto rounded-md border border-[var(--rule)] bg-[var(--paper)] p-4">
      <div
        className="prose prose-sm max-w-none pepy-body-serif"
        style={{ fontSize: "13px" }}
      >
        <ReactMarkdown
          components={{
            h1: ({ children }) => (
              <h3 className="pepy-heading-md mt-4 mb-2" style={{ fontSize: "18px" }}>
                {children}
              </h3>
            ),
            h2: ({ children }) => (
              <h3 className="pepy-heading-md mt-4 mb-2" style={{ fontSize: "17px" }}>
                {children}
              </h3>
            ),
            h3: ({ children }) => (
              <h4 className="pepy-heading-md mt-3 mb-1.5" style={{ fontSize: "15px" }}>
                {children}
              </h4>
            ),
            p: ({ children }) => (
              <p className="pepy-body-serif mb-2.5" style={{ fontSize: "13px" }}>
                {children}
              </p>
            ),
            li: ({ children }) => (
              <li className="text-[13px] text-[var(--ink-2)] leading-snug mb-1">
                {children}
              </li>
            ),
            strong: ({ children }) => (
              <strong className="text-[var(--ink)] font-semibold">{children}</strong>
            ),
            code: ({ children }) => (
              <code className="pepy-code text-[12px] bg-[var(--paper-2)] px-1 py-0.5 rounded">
                {children}
              </code>
            ),
          }}
        >
          {md}
        </ReactMarkdown>
      </div>
    </div>
  );
}

function SectionHeader({
  label,
  title,
  hint,
  source,
  ageIso,
  live,
}: {
  label: string;
  title: string;
  hint?: string;
  /** Workspace the section's data comes from (e.g. "Quant Macro", "AI Briefing"). */
  source?: string;
  /** Timestamp of the source data — used to compute "Xm ago" freshness. */
  ageIso?: string;
  /** When true, renders a pulsing green dot (the section updates live). */
  live?: boolean;
}) {
  const age = ageIso ? fmtTimeAgo(ageIso) : null;
  return (
    <div className="flex items-baseline justify-between gap-3 flex-wrap mb-3">
      <div className="flex items-baseline gap-3 flex-wrap">
        <span className="pepy-label">{label}</span>
        <h3 className="pepy-heading-md" style={{ fontSize: "18px" }}>
          {title}
        </h3>
      </div>
      <div className="flex items-baseline gap-2 flex-wrap">
        {source && (
          <span className="pepy-label" style={{ opacity: 0.75 }}>
            from {source}{age ? ` · ${age}` : ""}
          </span>
        )}
        {live && (
          <span
            className="inline-flex items-center gap-1 pepy-label"
            style={{ opacity: 0.85 }}
          >
            <span
              className="inline-block w-1.5 h-1.5 rounded-full"
              style={{ background: "var(--profit)", animation: "pepy-pulse 1.6s ease-in-out infinite" }}
            />
            updates live
          </span>
        )}
        {hint && <span className="pepy-label">{hint}</span>}
      </div>
    </div>
  );
}

// ─── Improvement 1: Verdict + regime position track ─────────────────────────
// A one-line verdict sentence that reconciles the model (raw macro snapshot)
// with the AI briefing's regime call, plus a horizontal 3-zone track showing
// where each model sits (Risk-off / Transition / Risk-on). When markers land in
// different zones, the disagreement is visible at a glance.
//
// Position mapping (matches the RegimeGauge):
//   RISK_OFF       → 10%
//   NEUTRAL        → 50%  (raw macro's 3-state model)
//   TRANSITION     → 50%  (AI's 4-state matrix)
//   STAGFLATIONARY → 40%  (leans risk-off but not a clean bear)
//   RISK_ON        → 90%

function regimeToTrackPercent(label: string | undefined): number | null {
  const l = (label ?? "").toUpperCase();
  if (!l) return null;
  if (l.includes("RISK_ON") || l === "BULL") return 90;
  if (l.includes("RISK_OFF") || l === "BEAR") return 10;
  if (l === "STAGFLATIONARY") return 40;
  if (l === "TRANSITION" || l === "NEUTRAL") return 50;
  return null;
}

function verdictSentence(aiLabel: string, macroLabel: string): string {
  const a = aiLabel.toUpperCase();
  const m = macroLabel.toUpperCase();
  const aiRiskOn = a.includes("RISK_ON") || a === "BULL";
  const aiRiskOff = a.includes("RISK_OFF") || a === "BEAR";
  const macroRiskOn = m.includes("RISK_ON") || m === "BULL";
  const macroRiskOff = m.includes("RISK_OFF") || m === "BEAR";

  if (!a && !m) return "Markets unclassified — run the macro pipeline to call the regime.";
  if (!a) {
    // AI brief missing — only macro snapshot speaks.
    if (macroRiskOn) return "Risk-on, model-only read — run the AI Briefing for confirmation.";
    if (macroRiskOff) return "Risk-off, model-only read — run the AI Briefing for confirmation.";
    return "Markets balanced, model-only read — run the AI Briefing for the analyst note.";
  }
  if (aiRiskOn && macroRiskOn) return "Risk-on, with conviction.";
  if (aiRiskOff && macroRiskOff) return "Risk-off, de-risk.";
  if (aiRiskOn && macroRiskOff) return "Risk-on, but the macro engine disagrees — fragile.";
  if (aiRiskOff && macroRiskOn) return "Risk-off call, but the macro engine still leans bullish — fragile.";
  // Either side is TRANSITION / NEUTRAL.
  if (aiRiskOn || macroRiskOn) return "Risk-on, but fragile — one model is mid-pivot.";
  if (aiRiskOff || macroRiskOff) return "Risk-off, but fragile — one model is mid-pivot.";
  return "Markets are mid-pivot — wait for confirmation before committing risk.";
}

// ─── RegimePositionTrack ───────────────────────────────────────────────────
// The horizontal 3-zone bar with two markers — one for the raw macro snapshot,
// one for the AI briefing's regime call. When markers land in different zones,
// the disagreement is visible at a glance. (Improvement 1.)
function RegimePositionTrack({
  aiRegimeLabel,
  rawMacroRegimeLabel,
  aiConfidence,
}: {
  aiRegimeLabel: string;
  rawMacroRegimeLabel: string;
  aiConfidence?: number;
}) {
  const modelPct = regimeToTrackPercent(rawMacroRegimeLabel);
  const aiPct = regimeToTrackPercent(aiRegimeLabel);
  const disagreement =
    modelPct != null && aiPct != null && Math.abs(modelPct - aiPct) > 25;

  return (
    <div className="space-y-1.5 max-w-2xl">
      <div className="relative h-8 rounded-md overflow-hidden border border-[var(--rule)]">
        {/* Zone backgrounds */}
        <div
          className="absolute inset-y-0 left-0"
          style={{ width: "33.33%", background: "color-mix(in srgb, var(--loss) 22%, transparent)" }}
        />
        <div
          className="absolute inset-y-0"
          style={{ left: "33.33%", width: "33.33%", background: "color-mix(in srgb, var(--copper) 22%, transparent)" }}
        />
        <div
          className="absolute inset-y-0 right-0"
          style={{ width: "33.33%", background: "color-mix(in srgb, var(--profit) 22%, transparent)" }}
        />
        {/* Zone divider lines */}
        <div className="absolute inset-y-0" style={{ left: "33.33%", width: "1px", background: "var(--rule)" }} />
        <div className="absolute inset-y-0" style={{ left: "66.66%", width: "1px", background: "var(--rule)" }} />

        {/* Model marker */}
        {modelPct != null && (
          <div
            className="absolute"
            style={{ left: `${modelPct}%`, top: "50%", transform: "translate(-50%, -50%)" }}
            title={`Model: ${rawMacroRegimeLabel.replace(/_/g, " ")}`}
          >
            <span
              className="block rounded-full"
              style={{
                width: 16,
                height: 16,
                background: "var(--ink)",
                border: "3px solid var(--paper)",
                boxShadow: "0 1px 3px rgba(0,0,0,0.25)",
              }}
            />
          </div>
        )}
        {/* AI marker */}
        {aiPct != null && (
          <div
            className="absolute"
            style={{ left: `${aiPct}%`, top: "50%", transform: "translate(-50%, -50%)" }}
            title={`AI: ${aiRegimeLabel.replace(/_/g, " ")}`}
          >
            <span
              className="block rounded-full"
              style={{
                width: 16,
                height: 16,
                background: aiPct > 50 ? "var(--stem)" : aiPct < 40 ? "var(--loss)" : "var(--copper)",
                border: "3px solid var(--paper)",
                boxShadow: "0 1px 3px rgba(0,0,0,0.25)",
              }}
            />
          </div>
        )}
      </div>

      {/* Zone labels (under the track) */}
      <div className="relative h-5 text-[10px] text-[var(--ink-2)] font-serif">
        <span className="absolute" style={{ left: "10%", transform: "translateX(-50%)" }}>Risk-off</span>
        <span className="absolute" style={{ left: "50%", transform: "translateX(-50%)" }}>Transition</span>
        <span className="absolute" style={{ left: "90%", transform: "translateX(-50%)" }}>Risk-on</span>
      </div>

      {/* Marker legend */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]">
        {modelPct != null && (
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block w-2.5 h-2.5 rounded-full" style={{ background: "var(--ink)" }} />
            <span className="pepy-label" style={{ textTransform: "none", letterSpacing: "0.04em" }}>
              Model: {rawMacroRegimeLabel.replace(/_/g, " ").toLowerCase()}
            </span>
          </span>
        )}
        {aiPct != null && (
          <span className="inline-flex items-center gap-1.5">
            <span
              className="inline-block w-2.5 h-2.5 rounded-full"
              style={{
                background: aiPct > 50 ? "var(--stem)" : aiPct < 40 ? "var(--loss)" : "var(--copper)",
              }}
            />
            <span className="pepy-label" style={{ textTransform: "none", letterSpacing: "0.04em" }}>
              AI: {aiRegimeLabel.replace(/_/g, " ").toLowerCase()}
              {typeof aiConfidence === "number" ? ` · ${aiConfidence.toFixed(0)}% conf` : ""}
            </span>
          </span>
        )}
        {disagreement && (
          <span className="pepy-tag-orange" style={{ fontSize: "9px" }}>
            models disagree
          </span>
        )}
      </div>
    </div>
  );
}


// ─── HUB-MOCKUP-STRUCTURE-CREAM: DataChecksPanel moved to its own file ───
// (src/routes/hub/DataChecksPanel.tsx) so the new NotificationSidebar in the
// right sidebar can import + embed it alongside the recent alerts feed.
// MarketOutlook no longer renders DataChecksPanel directly — it lives in
// the sidebar now, alongside RecentAlerts, MajorNewsSidebar, BotLeaderboard,
// and ExpectationsSidebar.


// ─── Main component ────────────────────────────────────────────────────────

export function MarketOutlook({
  macro,
  macroLoading,
  brief,
  briefLoading,
  autoRefreshing,
  onTrack,
  onNavigate,
  tab: tabProp,
  setTab: setTabProp,
}: MarketOutlookProps) {
  const { toast } = useToast();
  // ── Issue 1 fix: lift the tab state up to HubPage so the PaperTrader can
  // also react to it (Issue 2). If HubPage passes tab/setTab as props, we
  // use them as the source of truth. Otherwise we fall back to local state.
  const [internalTab, internalSetTab] = useState<OutlookTab>("daily");
  const tab = tabProp ?? internalTab;
  const setTab = setTabProp ?? internalSetTab;
  const [briefGenerating, setBriefGenerating] = useState(false);
  const display = pickDisplayBrief(brief, tab);

  // ── Run AI Brief handler ─────────────────────────────────────────────────
  // The plain-English synthesis text says "Run the AI Briefing (button below)"
  // — this is the button. POSTs to the 5-pass LLM briefing pipeline, then
  // invalidates the ["hub","ai-brief"] query so the Hub refetches and the
  // fresh brief renders IN PLACE on this same page. Previously this handler
  // navigated away to the BriefingsPage — but the user's complaint was that
  // "NOT A SINGLE CHANGE" appeared on the Hub after running the brief,
  // because (a) the navigation left the Hub, and (b) when the user came back
  // React Query's staleTime hadn't expired so the cached (pre-brief) data
  // was still showing. Now we stay on the Hub and force-refetch.
  const queryClient = useQueryClient();
  const handleRunAiBrief = async () => {
    if (briefGenerating) return;
    setBriefGenerating(true);
    try {
      const res = await fetch("/api/quant-macro/ai-brief", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // ── Issue 1 fix: pass the active tab as timeHorizon so the LLM
        // generates a briefing + setups tailored to the selected timeframe
        // (intraday/scalp for daily, swing for weekly, position for monthly).
        // Was: { lens: "general" } — same brief for all 3 tabs.
        body: JSON.stringify({ lens: "general", timeHorizon: tab }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || `HTTP ${res.status}`);
      toast({ title: "AI Brief generated", description: `Regime: ${String(d.regimeLabel ?? "").replace(/_/g, " ")} · ${d.setupsCount ?? 0} setups · horizon: ${tab}` });
      // ── CRITICAL FIX ── Force-refetch the brief query so the Hub's
      // MarketOutlook re-renders with the fresh brief content. Without this,
      // React Query would serve the cached (pre-brief) data for up to
      // staleTime (3 min) — which is exactly why the user saw "NO CHANGE"
      // on the Hub after running the brief.
      await queryClient.invalidateQueries({ queryKey: ["hub", "ai-brief"] });
      await queryClient.invalidateQueries({ queryKey: ["hub", "macro"] });
    } catch (e: unknown) {
      toast({ title: "AI Brief failed", description: e instanceof Error ? e.message : "Generation error", variant: "destructive" });
    } finally { setBriefGenerating(false); }
  };

  // ── QUANT-MACRO TAB FIX: auto-generate a horizon-specific brief ────────
  // Core fix for "three tabs produce identical content".
  //
  // Previously pickDisplayBrief fell back to items[0] (the latest brief,
  // usually daily) when no horizon-specific brief existed for the active
  // tab — so weekly and monthly tabs rendered the DAILY brief's narrative,
  // plays, and triggers (identical content across all three tabs).
  //
  // Now pickDisplayBrief is STRICT: it returns null when no
  // `balanced-{tab}` brief exists, so the tab renders its own empty state.
  // This effect then fires POST /api/quant-macro/ai-brief with the active
  // tab's timeHorizon so each tab self-populates with its own tailored
  // briefing (intraday/scalp setups for daily, swing for weekly, position
  // for monthly). The user no longer has to click "Run AI Brief" 3 times.
  //
  // Dedupe: a Set<OutlookTab> ref ensures we only auto-fire ONCE per tab
  // per session. The manual "Run AI Brief" button still works for refresh.
  //
  // We keep the latest handleRunAiBrief in a ref (updated in a layout-less
  // effect) so the auto-gen effect doesn't have to list the handler as a
  // dependency — otherwise every render would re-run the auto-gen effect.
  const handleRunAiBriefRef = useRef(handleRunAiBrief);
  useEffect(() => {
    handleRunAiBriefRef.current = handleRunAiBrief;
  });
  const autoGenFiredRef = useRef<Set<OutlookTab>>(new Set());
  useEffect(() => {
    // Need a macro snapshot — the POST handler 404s without one.
    if (!macro) return;
    // Wait until the brief list query has settled before deciding.
    if (briefLoading) return;
    // Never overlap with an in-flight generation.
    if (briefGenerating) return;
    // Only auto-fire once per tab per session.
    if (autoGenFiredRef.current.has(tab)) return;
    // If a horizon-specific brief already exists, nothing to do.
    const items = brief?.items ?? [];
    const hasHorizonBrief = items.some(
      (it) => it.promptVariant === `balanced-${tab}`
    );
    if (hasHorizonBrief) return;
    autoGenFiredRef.current.add(tab);
    void handleRunAiBriefRef.current();
  }, [tab, macro, brief, briefLoading, briefGenerating]);

  // Hero headline. AI brief is primary; fall back to plain-English (the
  // fallback is invoked inline in the per-tab narrative blocks below —
  // the synthesis useMemo was removed in HUB-FIX-5-ISSUES because the hero
  // paragraph that consumed it was removed when FullAiBrief was moved up
  // to right after the hero. FullAiBrief renders its own narrative text.)

  // Regime/VIX/Regime tag row — defensive String() coercion (see line 738)
  const aiRegimeLabel = String(display?.regime?.primary ?? "");
  const rawMacroRegimeLabel = String(macro?.regime?.regime_label ?? "");
  const regimeLabel = aiRegimeLabel || rawMacroRegimeLabel || "—";
  const aiConfidence = display?.regime?.confidence;
  const vix = macro?.regime?.vix;
  const fg = regimeConfidenceValue(macro);
  const fgLabel = regimeConfidenceLabel(macro);

  // Improvement 3 — paper positions feed, used by PotentialPlays to show
  // tracking status ("● In paper book · +$5.19 · 2 lots" instead of the
  // generic "Track as paper trade" button). The same query feeds the
  // "track" invalidation when a new paper trade is started.
  const paperPositionsQ = useQuery<{
    positions: Array<{
      id?: string;
      symbol?: string;
      direction?: "LONG" | "SHORT" | null;
      pnl?: number;
      pnl_pct?: number;
      trades?: number;
      status?: string;
      entry_price?: number | null;
    }>;
  }>({
    queryKey: ["hub", "paper-positions-for-plays"],
    queryFn: async () => {
      const r = await fetch("/api/paper/positions");
      if (!r.ok) return { positions: [] };
      return r.json();
    },
    staleTime: 30_000,
    refetchInterval: 30_000,
    retry: 1,
  });
  const trackedPositions = paperPositionsQ.data?.positions ?? [];

  // Loading state
  if (macroLoading && briefLoading && !macro && !display) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-8 w-3/4" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-5/6" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }

  // ── Empty state: no AI brief yet ────────────────────────────────────────
  // Per user request: "IF AI BRIEF HAS NOT BEEN RUN, NOTHING SHOWS THERE."
  // When no AI brief exists, the entire MarketOutlook collapses to a single
  // empty state card with a "Run AI Brief" button. No fabricated plain-
  // English synthesis, no best_pairs fallback plays, no placeholder regime
  // narrative — just a clear empty state. Macro data (VIX, asset bias strip,
  // ticker tape) is rendered by OTHER components in HubPage and stays
  // visible; this only affects the MarketOutlook section.
  if (!display) {
    return (
      <section className="space-y-6">
        <div className="rounded-xl border border-[var(--rule)] bg-[var(--paper)] p-8 text-center">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-[var(--paper-2)] mb-4">
            <Sparkles size={20} className="text-[var(--ink-2)] opacity-60" />
          </div>
          <h2 className="pepy-heading-lg mb-2" style={{ fontSize: 24 }}>
            No AI Briefing yet
          </h2>
          <p className="pepy-body-serif text-[var(--ink-2)] mb-6 max-w-md mx-auto">
            Run the AI Briefing to generate a full regime assessment, potential plays, market patterns, and the cross-asset matrix. The briefing powers this entire section.
          </p>
          <button
            onClick={handleRunAiBrief}
            disabled={briefGenerating}
            className={cn("pepy-btn-primary", briefGenerating && "opacity-60 cursor-not-allowed")}
            style={{ height: "2.5rem", minWidth: "220px" }}
          >
            {briefGenerating ? <Loader2 size={13} className="animate-spin" /> : <Zap size={13} />}
            <span>{briefGenerating ? "Generating…" : "Run AI Brief"}</span>
            <span className="pepy-label opacity-70 ml-1">~15s</span>
          </button>
          {brief?.items && brief.items.length === 0 && !briefLoading && (
            <p className="pepy-label mt-4 opacity-60">
              {brief?._autoRunChecked ? "Auto-run checked — no briefing generated yet." : "No briefings in the database."}
            </p>
          )}
        </div>
      </section>
    );
  }

  return (
    <section className="space-y-8">
      {/* ─── 1. Hero ─── */}
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <span className="pepy-label">
            {fmtDate(macro?.timestamp ?? display?.createdAt ?? new Date().toISOString())}
          </span>
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1.5">
              <FreshnessDot iso={macro?.timestamp} loading={macroLoading} />
              <span className="pepy-label">
                {macroLoading ? "loading macro" : macro?.timestamp ? fmtTimeAgo(macro.timestamp) : "no macro"}
              </span>
            </span>
            <span className="pepy-tag-green">
              <Sparkles size={11} />
              auto-run: on
            </span>
            {autoRefreshing && (
              <span className="pepy-tag-orange">
                <Loader2 size={11} className="animate-spin" />
                refreshing
              </span>
            )}
          </div>
        </div>
        <h2 className="pepy-heading-lg" style={{ fontSize: "30px", lineHeight: 1.15 }}>
          {verdictSentence(aiRegimeLabel, rawMacroRegimeLabel)}
        </h2>
        {/* FIX 3 (HUB-FIX-5-ISSUES): the synthesis paragraph and the centered
            RegimeGauge were removed from the hero because they are now
            rendered by <FullAiBrief /> directly below. The hero keeps the
            verdict sentence + the tag row (VIX / F&G / AI brief count) + the
            regime position track. The full AI brief section (gauge + regime
            word + 60-cell history strip + narrative + SOURCES) was moved up
            from the bottom of MarketOutlook to right after this hero, per
            the user's request — "FULL AI BRIEFING SHOULD BE HERE AND NOT AT
            THE BOTTOM AGAIN. THAT IS NOT NECESSARY AT ALL." */}
        <div className="flex flex-wrap items-center gap-2">
          <Tag
            tone={
              regimeLabel.toUpperCase().includes("RISK_ON") ||
              regimeLabel.toUpperCase().includes("BULL")
                ? "green"
                : regimeLabel.toUpperCase().includes("RISK_OFF") ||
                  regimeLabel.toUpperCase().includes("BEAR")
                ? "red"
                : "orange"
            }
          >
            <Gauge size={11} />
            {regimeLabel.replace(/_/g, " ")}
          </Tag>
          {vix != null && (
            <Tag tone={vix < 18 ? "green" : vix < 25 ? "orange" : "red"}>
              VIX {vix.toFixed(1)}
            </Tag>
          )}
          {fg != null && (
            <Tag tone={fg < 40 ? "red" : fg < 60 ? "orange" : "green"}>
              Macro backdrop {fg.toFixed(0)}
              {fgLabel ? ` · ${fgLabel}` : ""}
            </Tag>
          )}
          {brief?.items && brief.items.length > 0 && (
            <Tag tone="blue">
              <Sparkles size={11} />
              AI brief · {brief.items.length}
            </Tag>
          )}
        </div>

        {/* FIX: RegimePositionTrack removed — user has the RegimeGauge */}
      </div>

      <hr className="pepy-section-divider" />

      {/* FIX 3 (HUB-FIX-5-ISSUES): Full AI Brief section — moved UP from the
          bottom of MarketOutlook to right after the hero. This is where the
          user wants the gauge + regime word + 60-cell regime history strip +
          regime assessment narrative + SOURCES line — not buried at the
          bottom. The previous location (after MacroBackdrop) has been
          replaced with a comment placeholder. */}
      <div>
        <SectionHeader
          label="Full AI brief"
          title={display?.createdAt ? `Generated ${fmtTimeAgo(display.createdAt)} ago` : "Awaiting briefing"}
          source={display?.createdAt ? "AI Briefing" : "Quant Macro"}
          ageIso={display?.createdAt ?? macro?.timestamp}
          hint={!display?.createdAt ? "no briefing yet — Run AI Brief" : undefined}
        />
        <FullAiBrief macro={macro} brief={display} tab={tab} />
      </div>

      <hr className="pepy-section-divider" />

      {/* ─── 2. Tab bar ─── */}
      <TabBar tab={tab} setTab={setTab} />

      {/* ─── Tab-specific narrative + plays ─── */}
      <div className="space-y-4">
        {tab === "daily" && (
          <>
            <p className="pepy-subtitle">
              {display?.regime?.narrative || ""}
            </p>
            {/* Run AI Brief button — the "button below" the text references */}
            <div className="flex justify-center">
              <button
                onClick={handleRunAiBrief}
                disabled={briefGenerating}
                className={cn("pepy-btn-primary", briefGenerating && "opacity-60 cursor-not-allowed")}
                style={{ height: "2.5rem", minWidth: "200px" }}
              >
                {briefGenerating ? <Loader2 size={13} className="animate-spin" /> : <Zap size={13} />}
                <span>{briefGenerating ? "Generating…" : "Run AI Brief"}</span>
                <span className="pepy-label opacity-70 ml-1">~15s</span>
              </button>
            </div>
            <div>
              <SectionHeader
                label="QUANT MACRO"
                title="Potential plays"
                hint="next 1–3 sessions"
                source={display?.createdAt ? "AI Briefing" : "Quant Macro"}
                ageIso={display?.createdAt ?? macro?.timestamp}
              />
              <PotentialPlays macro={macro} brief={display} onTrack={onTrack} trackedPositions={trackedPositions} tab={tab} />
            </div>
            <div>
              <SectionHeader
                label="Triggers"
                title="What would change today's call"
                source={display?.createdAt ? "AI Briefing" : undefined}
                ageIso={display?.createdAt}
              />
              <ScenarioTriggers brief={display} macro={macro} />
            </div>
          </>
        )}

        {tab === "weekly" && (
          <>
            <p className="pepy-subtitle">
              {display?.regime?.narrative || ""}
            </p>
            {/* Run AI Brief button */}
            <div className="flex justify-center">
              <button
                onClick={handleRunAiBrief}
                disabled={briefGenerating}
                className={cn("pepy-btn-primary", briefGenerating && "opacity-60 cursor-not-allowed")}
                style={{ height: "2.5rem", minWidth: "200px" }}
              >
                {briefGenerating ? <Loader2 size={13} className="animate-spin" /> : <Zap size={13} />}
                <span>{briefGenerating ? "Generating…" : "Run AI Brief"}</span>
                <span className="pepy-label opacity-70 ml-1">~15s</span>
              </button>
            </div>
            <p className="pepy-body-serif">
              <span className="pepy-label mr-2">Weekly read:</span>
              {macro?.intermarket && macro.intermarket.length > 0
                ? `Intermarket correlations are tracking ${macro.intermarket.length} asset pairs; `
                : "Intermarket correlations pending; "}
              {macro?.calendar && macro.calendar.length > 0
                ? `the next calendar catalyst is ${nextCalendarCatalyst(macro.calendar)}.`
                : "no high-impact calendar event loaded."}
            </p>
            <div>
              <SectionHeader
                label="Weekly swing plays"
                title="Medium+ conviction setups"
                hint="next 1–2 weeks"
                source={display?.createdAt ? "AI Briefing" : "Quant Macro"}
                ageIso={display?.createdAt ?? macro?.timestamp}
              />
              <PotentialPlays macro={macro} brief={display} onTrack={onTrack} trackedPositions={trackedPositions} tab={tab} />
            </div>
            <div>
              <SectionHeader
                label="Triggers"
                title="VIX / FOMC / positioning pivots"
                source={display?.createdAt ? "AI Briefing" : undefined}
                ageIso={display?.createdAt}
              />
              <ScenarioTriggers brief={display} macro={macro} />
            </div>
            <div>
              <SectionHeader
                label="This Week's Calendar"
                title="Next 3–5 high-impact events"
                source="Quant Macro"
                ageIso={macro?.timestamp}
              />
              <WeeklyCalendarMini macro={macro} />
            </div>
          </>
        )}

        {tab === "monthly" && (
          <>
            <p className="pepy-subtitle">
              {display?.regime?.narrative || ""}
            </p>
            {/* Run AI Brief button */}
            <div className="flex justify-center">
              <button
                onClick={handleRunAiBrief}
                disabled={briefGenerating}
                className={cn("pepy-btn-primary", briefGenerating && "opacity-60 cursor-not-allowed")}
                style={{ height: "2.5rem", minWidth: "200px" }}
              >
                {briefGenerating ? <Loader2 size={13} className="animate-spin" /> : <Zap size={13} />}
                <span>{briefGenerating ? "Generating…" : "Run AI Brief"}</span>
                <span className="pepy-label opacity-70 ml-1">~15s</span>
              </button>
            </div>
            <p className="pepy-body-serif">
              <span className="pepy-label mr-2">Monthly read:</span>
              {macro?.cot && macro.cot.length > 0
                ? `COT positioning is showing ${countCrowded(macro.cot)} crowded position${countCrowded(macro.cot) === 1 ? "" : "s"} across ${macro.cot.length} tracked currencies. `
                : "COT positioning data pending. "}
              {macro?.central_banks && macro.central_banks.length > 0
                ? `Central-bank divergence: ${summarizeBankDivergence(macro.central_banks)}. `
                : "Central-bank divergence pending. "}
              Action plan: lean into the highest-conviction pair only, size for a multi-week hold, and review at the next FOMC.
            </p>
            <div>
              <SectionHeader
                label="Macro conviction"
                title="Top pair + seasonal signals"
                hint="this month's thesis"
                source={display?.createdAt ? "AI Briefing" : "Quant Macro"}
                ageIso={display?.createdAt ?? macro?.timestamp}
              />
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <PotentialPlays macro={macro} brief={display} onTrack={onTrack} trackedPositions={trackedPositions} tab={tab} />
                <div className="rounded-lg border border-[var(--rule)] bg-[var(--paper)] p-4">
                  <div className="pepy-label mb-2">Seasonal signals</div>
                  <SeasonalSignals />
                </div>
              </div>
            </div>
            <div>
              <SectionHeader
                label="Triggers"
                title="COT / central-bank pivots"
                source={display?.createdAt ? "AI Briefing" : undefined}
                ageIso={display?.createdAt}
              />
              <ScenarioTriggers brief={display} macro={macro} />
            </div>
            <div>
              <SectionHeader
                label="Central Bank Calendar"
                title="All 8 major banks"
                source="Quant Macro"
                ageIso={macro?.timestamp}
              />
              <CentralBankCalendar macro={macro} />
            </div>
          </>
        )}
      </div>

      <hr className="pepy-section-divider" />

      {/* ─── HUB-MOCKUP-STRUCTURE-CREAM: Change 9 — Macro backdrop ───
          5 indicator tiles (VIX · SPX% · GOLD% · REGIME · HY OAS) + a
          2-col tailwinds/headwinds grid below. Pulls drivers +
          shiftTriggers from brief.regime, falling back to the raw macro
          snapshot's bullish/bearish factors. Placed after the tab content
          (plays + triggers) and before the Full AI brief section. */}
      <div>
        <SectionHeader
          label="Macro backdrop"
          title="Today's macro read"
          hint={display?.regime?.confidence != null ? `Confidence ${display.regime.confidence.toFixed(0)}%` : undefined}
          source={display?.regime?.primary ? "Quant Macro + AI Briefing" : "Quant Macro"}
          ageIso={macro?.timestamp}
        />
        <MacroBackdrop macro={macro} brief={display} />
      </div>

      <hr className="pepy-section-divider" />

      {/* FIX 3 (HUB-FIX-5-ISSUES): the <FullAiBrief> section used to live
          here (between MacroBackdrop and Market Patterns). It was MOVED
          UP to right after the hero section above so the gauge + regime word
          + 60-cell history strip + brief narrative sit immediately under the
          verdict + AssetBiasStrip, BEFORE the plays/triggers tab content.
          The user said: "FULL AI BRIEFING SHOULD BE HERE AND NOT AT THE
          BOTTOM AGAIN. THAT IS NOT NECESSARY AT ALL."
          The placeholder div + SectionHeader are kept here so the layout
          rhythm (a divider between each major section) is preserved. */}

      <hr className="pepy-section-divider" />

      {/* ─── HUB-MOCKUP-STRUCTURE-CREAM: Change 5 — Data Checks moved to sidebar ───
          The DataChecksPanel no longer renders here in the main column. It
          now lives in the right sidebar inside NotificationSidebar (which
          merges RecentAlerts + DataChecks into one panel with one header).
          HubPage passes the macro + brief to NotificationSidebar, which
          forwards them to the embedded DataChecksPanel. */}

      <hr className="pepy-section-divider" />

      {/* ─── 5. Market Patterns ─── */}
      {/* FIX 1 (FIX-HUB-DUPLICATES-HALLUCINATIONS): the outer "Potential plays"
          section was removed here — it was a duplicate of the per-tab
          "Today's plays" / "Weekly swing plays" / "Macro conviction" sections
          that already render <PotentialPlays> inside the active tab. The
          surrounding <hr> dividers remain so the layout rhythm is preserved
          (Market Patterns now follows the tab content directly). */}
      <div>
        <SectionHeader
          label="AI pattern discovery"
          title="Market patterns"
          hint={display?.patterns ? `${display.patterns.length} surfaced` : undefined}
          source={display?.createdAt ? "AI Briefing" : undefined}
          ageIso={display?.createdAt}
        />
        <MarketPatterns brief={display} />
      </div>

      <hr className="pepy-section-divider" />

      {/* ─── 6. Cross-Asset Matrix ─── */}
      <div>
        <SectionHeader
          label="Cross-asset"
          title="Cross-asset matrix"
          hint={display?.crossAssetMatrix ? `${display.crossAssetMatrix.length} rows` : undefined}
          source={display?.createdAt ? "AI Briefing" : undefined}
          ageIso={display?.createdAt}
        />
        <CrossAssetMatrix brief={display} />
      </div>

      <hr className="pepy-section-divider" />

      {/* ─── 7. (removed) What Would Change This ─── */}
      {/* FIX 2 (FIX-HUB-DUPLICATES-HALLUCINATIONS): the outer "What Would
          Change This" <ScenarioTriggers> section was removed here — it was a
          duplicate of the per-tab "Triggers" blocks (daily: "What would change
          today's call", weekly: "VIX / FOMC / positioning pivots", monthly:
          "COT / central-bank pivots"). The surrounding <hr> divider is kept
          so the cross-asset matrix → full AI briefing rhythm stays intact. */}

      <hr className="pepy-section-divider" />

      {/* ─── Issue 6 fix: section 8 (Full AI Briefing) REMOVED ───
          The user explicitly asked: "should be removed from the home page.
          Since i would be seeing the complete brief in the place."
          The full briefing markdown now renders inside <FullAiBrief /> at the
          top of the page (right after the hero). This bottom section was
          redundant — it showed the same briefing content in a different card.
          The "View all briefings" button + Copy button have been moved into
          the FullAiBrief section above so the user still has those affordances. */}

      <hr className="pepy-section-divider" />

      {/* ─── 9. Footer ─── */}
      <div className="flex items-center justify-between gap-3 flex-wrap pt-2">
        <div className="pepy-label">
          Sources: QuantMacro engine · AI Briefing pipeline ·{" "}
          {display?.lens ? `lens: ${display.lens}` : "lens: general"}
          {display?.promptVariant ? ` · variant: ${display.promptVariant}` : ""}
        </div>
        <div className="pepy-label">
          {macro?.timestamp ? `macro: ${fmtTimeAgo(macro.timestamp)}` : "macro: —"}
          {display?.createdAt ? ` · brief: ${fmtTimeAgo(display.createdAt)}` : " · brief: —"}
        </div>
      </div>

      {/* Error / fallback notice (only when both sources are empty) */}
      {!macro && !display && !macroLoading && !briefLoading && (
        <div className="rounded-lg border border-[var(--copper)] bg-[var(--paper-2)] p-4 flex items-start gap-3">
          <AlertCircle size={16} className="text-[var(--copper)] shrink-0 mt-0.5" />
          <div className="text-[13px] text-[var(--ink-2)]">
            <strong className="text-[var(--ink)]">No data loaded yet.</strong>{" "}
            Click <em>Run All</em> above to fetch the macro snapshot and generate the AI briefing.
            Plain-English fallbacks are shown in the meantime.
          </div>
        </div>
      )}
    </section>
  );
}

// ─── Inline helpers (used by the monthly tab narrative) ───────────────────

function nextCalendarCatalyst(events: MacroCalendarEvent[]): string {
  const now = Date.now();
  const upcoming = events
    .filter((e) => {
      const t = new Date(e.date).getTime();
      return !isNaN(t) && t >= now - 86400000; // today or later
    })
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  const next = upcoming[0];
  if (!next) return "no upcoming event";
  const days = Math.max(
    0,
    Math.floor((new Date(next.date).getTime() - now) / 86400000)
  );
  return `${next.event} in ${days}d (${next.date})`;
}

function countCrowded(cot: Array<{ crowded?: string | number; net_pct?: number } | any>): number {
  return cot.filter((c) => {
    if (typeof c.crowded === "number") return Math.abs(c.crowded) > 50;
    if (typeof c.crowded === "string") return /crowd|extreme/i.test(c.crowded);
    if (typeof c.net_pct === "number") return Math.abs(c.net_pct) > 80;
    return false;
  }).length;
}

function summarizeBankDivergence(banks: CentralBank[]): string {
  if (banks.length === 0) return "—";
  const hawkish = banks.filter((b) => (b.bias ?? "").toString().toLowerCase() === "hawkish").length;
  const dovish = banks.filter((b) => (b.bias ?? "").toString().toLowerCase() === "dovish").length;
  const neutral = banks.length - hawkish - dovish;
  if (hawkish > dovish + 1) return `${hawkish} hawkish / ${dovish} dovish / ${neutral} neutral — USD-bullish divergence`;
  if (dovish > hawkish + 1) return `${dovish} dovish / ${hawkish} hawkish / ${neutral} neutral — USD-bearish convergence`;
  return `${hawkish} hawkish / ${dovish} dovish / ${neutral} neutral — balanced`;
}

export default MarketOutlook;
