"use client";

// ═══════════════════════════════════════════════════════════════════════════
// WeeklyReview — collapsible EdgeLog dashboard section summarizing the past
// 7 days of trading activity + an AI-generated narrative.
// ═══════════════════════════════════════════════════════════════════════════
//
// Surfaces:
//   • Top 3 winning trades (by R-multiple)
//   • Top 3 losing trades  (by R-multiple)
//   • Most-traded instrument (by count)
//   • Best session          (by total P&L)
//   • Win rate this week vs last week (delta arrow)
//   • A short AI-generated summary — calls /api/edgelog/ai-coach with a weekly
//     review prompt and renders the markdown-ish response inline.
//
// Mounted as a collapsible section at the bottom of the EdgeLog DashboardPage.
// Fetches /api/edgelog/trades?limit=120&status=closed&days=14 once on mount so
// we can compute both this-week and last-week stats from a single payload.
// ═══════════════════════════════════════════════════════════════════════════

import { useEffect, useMemo, useState } from "react";
import { ChevronDown, Loader2, Sparkles } from "lucide-react";
import { fmtMoney, fmtPct } from "@/lib/analytics";

interface ClosedTrade {
  id?: string;
  symbol?: string;
  direction?: string;
  netProfit?: number | null;
  rMultiple?: number | null;
  closeTime?: string | null;
  openTime?: string | null;
  session?: string | null;
  status?: string;
}

interface TradesResponse {
  trades?: ClosedTrade[];
  total?: number;
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

// ─── Helpers ────────────────────────────────────────────────────────────────

function tradeExitTs(t: ClosedTrade): number {
  const iso = t.closeTime ?? t.openTime;
  if (!iso) return NaN;
  return Date.parse(iso);
}

function tradeR(t: ClosedTrade): number {
  return t.rMultiple ?? 0;
}

function tradePnl(t: ClosedTrade): number {
  return t.netProfit ?? 0;
}

function directionLabel(d?: string): string {
  const v = (d ?? "").toUpperCase();
  if (v === "BUY") return "LONG";
  if (v === "SELL") return "SHORT";
  return v || "—";
}

// ─── Component ──────────────────────────────────────────────────────────────

export function WeeklyReview() {
  const [open, setOpen] = useState(false);
  const [trades, setTrades] = useState<ClosedTrade[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // AI summary state
  const [aiSummary, setAiSummary] = useState<string | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  // Fetch the last 14 days of closed trades once on mount.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const r = await fetch(`/api/edgelog/trades?limit=120&status=closed&days=14`);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const j = (await r.json()) as TradesResponse;
        if (!cancelled) setTrades(j.trades ?? []);
      } catch (e: unknown) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Failed to load trades");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // ── Bucket trades into "this week" (last 7d) and "last week" (7-14d ago) ──
  const { thisWeek, lastWeek } = useMemo(() => {
    const now = Date.now();
    const tw: ClosedTrade[] = [];
    const lw: ClosedTrade[] = [];
    for (const t of trades ?? []) {
      const ts = tradeExitTs(t);
      if (isNaN(ts)) continue;
      const age = now - ts;
      if (age <= WEEK_MS) tw.push(t);
      else if (age <= 2 * WEEK_MS) lw.push(t);
    }
    return { thisWeek: tw, lastWeek: lw };
  }, [trades]);

  // ── Compute weekly stats ──────────────────────────────────────────────────
  const stats = useMemo(() => {
    const wins = [...thisWeek].sort((a, b) => tradeR(b) - tradeR(a)).slice(0, 3);
    const losses = [...thisWeek].sort((a, b) => tradeR(a) - tradeR(b)).slice(0, 3);

    // Most-traded instrument by count
    const symbolCounts = new Map<string, number>();
    for (const t of thisWeek) {
      const s = (t.symbol ?? "—").toUpperCase();
      symbolCounts.set(s, (symbolCounts.get(s) ?? 0) + 1);
    }
    let mostTraded: { symbol: string; count: number } | null = null;
    for (const [symbol, count] of symbolCounts) {
      if (!mostTraded || count > mostTraded.count) {
        mostTraded = { symbol, count };
      }
    }

    // Best session by P&L
    const sessionPnl = new Map<string, number>();
    const sessionCount = new Map<string, number>();
    for (const t of thisWeek) {
      const s = t.session ?? "Unknown";
      sessionPnl.set(s, (sessionPnl.get(s) ?? 0) + tradePnl(t));
      sessionCount.set(s, (sessionCount.get(s) ?? 0) + 1);
    }
    let bestSession: { session: string; pnl: number; trades: number } | null = null;
    for (const [session, pnl] of sessionPnl) {
      if (!bestSession || pnl > bestSession.pnl) {
        bestSession = { session, pnl, trades: sessionCount.get(session) ?? 0 };
      }
    }

    // Win rates
    const winsCount = thisWeek.filter((t) => tradePnl(t) > 0).length;
    const winRateThis = thisWeek.length > 0 ? (winsCount / thisWeek.length) * 100 : 0;
    const lastWinsCount = lastWeek.filter((t) => tradePnl(t) > 0).length;
    const winRateLast = lastWeek.length > 0 ? (lastWinsCount / lastWeek.length) * 100 : 0;
    const winRateDelta = winRateThis - winRateLast;

    return {
      wins,
      losses,
      mostTraded,
      bestSession,
      winRateThis,
      winRateLast,
      winRateDelta,
      thisWeekCount: thisWeek.length,
      lastWeekCount: lastWeek.length,
    };
  }, [thisWeek, lastWeek]);

  // ── Fetch AI summary when the panel is opened (and only once per mount) ──
  // eslint 10 fix: was `useMemo(() => ({ fetched: false }), [])` + manual
  // mutation inside useEffect — eslint 10's react-hooks/immutability rule
  // correctly flagged this (mutating a value passed to a hook). Switched to
  // useState which is the idiomatic pattern for "has this effect run?" guards.
  const [aiFetched, setAiFetched] = useState(false);
  useEffect(() => {
    if (!open) return;
    if (aiFetched) return;
    if (thisWeek.length === 0) return;
    setAiFetched(true);

    let cancelled = false;
    (async () => {
      setAiLoading(true);
      setAiError(null);
      try {
        const prompt =
          `Give me a concise weekly review of my trading performance for the last 7 days. ` +
          `I had ${stats.thisWeekCount} closed trades this week vs ${stats.lastWeekCount} last week. ` +
          `My win rate was ${stats.winRateThis.toFixed(1)}% this week vs ${stats.winRateLast.toFixed(1)}% last week (delta ${stats.winRateDelta >= 0 ? "+" : ""}${stats.winRateDelta.toFixed(1)} pts). ` +
          `Most-traded instrument: ${stats.mostTraded?.symbol ?? "—"} (${stats.mostTraded?.count ?? 0} trades). ` +
          `Best session: ${stats.bestSession?.session ?? "—"} (+$${(stats.bestSession?.pnl ?? 0).toFixed(0)} over ${stats.bestSession?.trades ?? 0} trades). ` +
          `Top winner: ${stats.wins[0]?.symbol ?? "—"} (${(stats.wins[0]?.rMultiple ?? 0).toFixed(1)}R). ` +
          `Top loser: ${stats.losses[0]?.symbol ?? "—"} (${(stats.losses[0]?.rMultiple ?? 0).toFixed(1)}R). ` +
          `In 4-6 sentences, summarize what worked, what didn't, and one specific focus for next week.`;
        const r = await fetch(`/api/edgelog/ai-coach`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question: prompt }),
        });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const j = (await r.json()) as { answer?: string; error?: string };
        if (cancelled) return;
        if (j.error) {
          setAiError(j.error);
        } else {
          setAiSummary(j.answer ?? null);
        }
      } catch (e: unknown) {
        if (!cancelled) setAiError(e instanceof Error ? e.message : "AI summary failed");
      } finally {
        if (!cancelled) setAiLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, thisWeek.length, aiFetched, stats]);

  // ─── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="edgelog-card p-5 mt-4">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center justify-between w-full text-left"
        aria-expanded={open}
      >
        <div>
          <h3 className="text-[15px] font-semibold" style={{ fontFamily: "var(--font-newsreader)" }}>
            Weekly Review
          </h3>
          <p className="text-[11px] text-[var(--text-3)] mt-0.5">
            Top trades · most-traded instrument · best session · win-rate delta · AI summary
          </p>
        </div>
        <ChevronDown
          size={16}
          className={`text-[var(--text-3)] transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open && (
        <div className="mt-4 space-y-4">
          {loading && (
            <div className="flex items-center justify-center gap-2 py-6 text-[12px] text-[var(--text-3)]">
              <Loader2 size={14} className="animate-spin" />
              Loading last 14 days of trades…
            </div>
          )}
          {error && (
            <p className="text-[12px] text-[var(--red)] py-2">
              Failed to load trades: {error}
            </p>
          )}

          {!loading && !error && stats.thisWeekCount === 0 && (
            <p className="text-[12px] text-[var(--text-3)] py-2">
              No closed trades in the last 7 days — import or close trades to populate the weekly review.
            </p>
          )}

          {!loading && !error && stats.thisWeekCount > 0 && (
            <>
              {/* Stat grid: this week vs last week */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <StatBox
                  label="Trades this week"
                  value={`${stats.thisWeekCount}`}
                  sub={`last week: ${stats.lastWeekCount}`}
                />
                <StatBox
                  label="Win rate"
                  value={fmtPct(stats.winRateThis, 0)}
                  sub={`last week: ${fmtPct(stats.winRateLast, 0)}`}
                  delta={stats.winRateDelta}
                />
                <StatBox
                  label="Most traded"
                  value={stats.mostTraded?.symbol ?? "—"}
                  sub={`${stats.mostTraded?.count ?? 0} trades`}
                />
                <StatBox
                  label="Best session"
                  value={stats.bestSession?.session ?? "—"}
                  sub={`${fmtMoney(stats.bestSession?.pnl ?? 0, true)} · ${stats.bestSession?.trades ?? 0} trades`}
                />
              </div>

              {/* Top winners / losers by R */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <TradeList
                  title="Top 3 winners (by R)"
                  trades={stats.wins}
                  tone="profit"
                />
                <TradeList
                  title="Top 3 losers (by R)"
                  trades={stats.losses}
                  tone="loss"
                />
              </div>

              {/* AI summary */}
              <div className="border border-[var(--rule)] bg-[var(--bg-3)] p-3">
                <div className="flex items-center gap-2 mb-2">
                  <Sparkles size={12} className="text-[var(--purple)]" />
                  <span className="label-mono">AI weekly summary</span>
                </div>
                {aiLoading && (
                  <div className="flex items-center gap-2 text-[12px] text-[var(--text-3)]">
                    <Loader2 size={12} className="animate-spin" />
                    Generating summary…
                  </div>
                )}
                {aiError && !aiLoading && (
                  <p className="text-[12px] text-[var(--red)]">
                    {aiError}
                  </p>
                )}
                {aiSummary && !aiLoading && (
                  <div className="text-[12px] text-[var(--text-2)] leading-relaxed whitespace-pre-wrap">
                    {aiSummary}
                  </div>
                )}
                {!aiSummary && !aiLoading && !aiError && (
                  <p className="text-[12px] text-[var(--text-3)]">
                    Summary will appear here.
                  </p>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Sub-components ──────────────────────────────────────────────────────────

function StatBox({
  label,
  value,
  sub,
  delta,
}: {
  label: string;
  value: string;
  sub?: string;
  delta?: number;
}) {
  return (
    <div className="border border-[var(--rule)] bg-[var(--bg-3)] p-3">
      <div className="label-mono mb-1">{label}</div>
      <div className="text-[18px] font-serif font-bold text-[var(--text-1)]">{value}</div>
      {sub && <div className="text-[10px] text-[var(--text-3)] font-serif mt-0.5">{sub}</div>}
      {delta != null && (
        <div
          className={`text-[10px] font-serif mt-0.5 ${
            delta > 0 ? "text-profit" : delta < 0 ? "text-loss" : "text-[var(--text-3)]"
          }`}
        >
          {delta > 0 ? "▲" : delta < 0 ? "▼" : "—"} {Math.abs(delta).toFixed(1)} pts vs last week
        </div>
      )}
    </div>
  );
}

function TradeList({
  title,
  trades,
  tone,
}: {
  title: string;
  trades: ClosedTrade[];
  tone: "profit" | "loss";
}) {
  return (
    <div className="border border-[var(--rule)] bg-[var(--bg-3)] p-3">
      <div className="label-mono mb-2">{title}</div>
      {trades.length === 0 ? (
        <p className="text-[11px] text-[var(--text-3)] py-2">No trades</p>
      ) : (
        <div className="space-y-1.5">
          {trades.map((t, i) => (
            <div key={t.id ?? i} className="flex items-center justify-between text-[11px]">
              <span className="font-serif font-semibold text-[var(--text-1)]">
                {t.symbol ?? "—"} <span className="text-[var(--text-3)]">{directionLabel(t.direction)}</span>
              </span>
              <div className="flex items-center gap-3 font-mono">
                <span className={tone === "profit" ? "text-profit" : "text-loss"}>
                  {(t.rMultiple ?? 0) >= 0 ? "+" : ""}{(t.rMultiple ?? 0).toFixed(2)}R
                </span>
                <span className={tone === "profit" ? "text-profit" : "text-loss"}>
                  {fmtMoney(t.netProfit ?? 0, true)}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default WeeklyReview;
