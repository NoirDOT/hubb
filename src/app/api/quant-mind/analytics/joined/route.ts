// ─────────────────────────────────────────────────────────────────────────────
// GET /api/quant-mind/analytics/joined
//
// Joined analytics payload that bridges three datasets that previously lived
// in separate silos:
//
//   1. QmIdea               — extracted trading ideas (free-text entry/exit)
//   2. QmIdeaBacktest       — real backtest runs (Sharpe, return, drawdown, verdict)
//   3. Trade                — live EdgeLog trades (net profit, R-multiple, setup)
//
// The existing /api/quant-mind/analytics endpoint only summarises QmIdea
// fields (ideaType / timeHorizon / backtestStatus buckets). This endpoint
// joins those idea rows against their backtest runs AND against live trades
// via the `Trade.setup` field (loose substring match against idea titles /
// idea ids) so the AnalyticsPage can answer questions like:
//
//   • Which ideas actually have the best backtest Sharpe?  → idea_performance
//   • Do live trades on idea-linked setups live up to the backtest?  → live_vs_backtest
//   • Which matched strategy performs best on average?  → strategy_breakdown
//   • Does the data source (synthetic vs alpaca vs ...) affect pass rate?  → data_source_breakdown
//   • Where in the content→idea→backtest→trade pipeline are we losing ideas?  → pipeline_funnel
//
// The endpoint NEVER throws — every section falls back to an empty array /
// zeroed object on error so the UI can render partial data when one source
// is missing. The top-level `_source` field tells the UI which dataset
// contributed ("live" if at least one query succeeded, "empty" if all were
// empty / errored).
// ─────────────────────────────────────────────────────────────────────────────

import { NextResponse } from "next/server";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

// ─── Response types ─────────────────────────────────────────────────────────

export interface IdeaPerformanceRow {
  ideaId: string;
  title: string;
  ideaType: string;
  latestVerdict: "passed" | "failed" | "error";
  latestSharpe: number;
  latestTotalReturn: number;
  latestMaxDrawdown: number;
  latestRunAt: string;
  totalRuns: number;
}

export interface LiveVsBacktestRow {
  tradeId: string;
  symbol: string;
  direction: string;
  netProfit: number | null;
  rMultiple: number | null;
  ideaId: string | null;
  ideaTitle: string | null;
  backtestVerdict: "passed" | "failed" | "error" | null;
}

export interface StrategyBreakdownRow {
  strategy: string;
  count: number;
  avgSharpe: number;
  avgReturn: number;
  passRate: number; // 0-1
  avgTrades: number;
}

export interface DataSourceBreakdownRow {
  source: string;
  count: number;
  avgSharpe: number;
  passRate: number; // 0-1
}

export interface PipelineFunnel {
  articlesCrawled: number;
  ideasExtracted: number;
  ideasBacktested: number;
  ideasPassed: number;
  ideasTradedLive: number;
}

export interface JoinedAnalyticsResponse {
  idea_performance: IdeaPerformanceRow[];
  live_vs_backtest: LiveVsBacktestRow[];
  strategy_breakdown: StrategyBreakdownRow[];
  data_source_breakdown: DataSourceBreakdownRow[];
  pipeline_funnel: PipelineFunnel;
  _source: "live" | "empty";
  error?: string;
}

// ─── Helpers ────────────────────────────────────────────────────────────────

const EMPTY_FUNNEL: PipelineFunnel = {
  articlesCrawled: 0,
  ideasExtracted: 0,
  ideasBacktested: 0,
  ideasPassed: 0,
  ideasTradedLive: 0,
};

const EMPTY_RESPONSE: JoinedAnalyticsResponse = {
  idea_performance: [],
  live_vs_backtest: [],
  strategy_breakdown: [],
  data_source_breakdown: [],
  pipeline_funnel: EMPTY_FUNNEL,
  _source: "empty",
};

/**
 * Loose match between a Trade.setup string and an idea.
 *
 * The setup field on EdgeLog trades is free-text (e.g. "Liquidity sweep at
 * PDH" or "10291_0 — reversal"). We match loosely so users don't have to
 * type the exact idea id — if the setup string contains the idea id OR
 * contains a substantial slice of the idea title (lowercased substring,
 * at least 6 chars of the title present), we count it as a match.
 *
 * Returns the matched idea, or null if no idea matches.
 */
function matchTradeToIdea(
  setup: string | null | undefined,
  ideas: { id: string; title: string }[]
): { id: string; title: string } | null {
  if (!setup || !setup.trim()) return null;
  const s = setup.toLowerCase();
  // Pass 1: direct idea-id mention (idea ids look like "10291_0", "imp_<uuid>",
  // "qm_xxx" — any of these will match as a word-boundaried substring).
  for (const idea of ideas) {
    if (!idea.id) continue;
    const idLower = idea.id.toLowerCase();
    if (idLower.length >= 4 && s.includes(idLower)) {
      return idea;
    }
  }
  // Pass 2: idea-title substring (at least 6 chars of the title present in
  // the setup). We require a meaningful chunk so short generic words like
  // "EURUSD" or "reversal" don't accidentally match every idea.
  for (const idea of ideas) {
    if (!idea.title) continue;
    const t = idea.title.toLowerCase().trim();
    if (t.length < 6) continue;
    if (s.includes(t)) return idea;
    // Try first 30 chars of the title as a fallback (handles long titles
    // where the setup only mentions the leading noun phrase).
    const head = t.slice(0, 30);
    if (head.length >= 6 && s.includes(head)) return idea;
  }
  return null;
}

// ─── Section builders ───────────────────────────────────────────────────────

/**
 * idea_performance — for each idea that has ≥1 backtest run, surface the
 * LATEST run's headline metrics + total run count. Sorted by latestSharpe
 * desc, capped at 50.
 *
 * Implementation: we pull every backtest row ordered by (ideaId asc,
 * createdAt desc) so a JS reduce can keep the first row per ideaId (= the
 * latest) and count runs. The ideaType/title come from a separate QmIdea
 * findMany keyed by id (the backtest row already carries ideaTitle as a
 * snapshot but doesn't carry ideaType).
 */
async function buildIdeaPerformance(): Promise<IdeaPerformanceRow[]> {
  const backtests = await db.qmIdeaBacktest.findMany({
    select: {
      ideaId: true,
      ideaTitle: true,
      verdict: true,
      sharpeRatio: true,
      totalReturn: true,
      maxDrawdown: true,
      createdAt: true,
    },
    orderBy: [{ ideaId: "asc" }, { createdAt: "desc" }],
  });

  if (backtests.length === 0) return [];

  // Reduce to "latest per ideaId" + run counts.
  const byIdea = new Map<
    string,
    {
      ideaId: string;
      ideaTitle: string;
      latestVerdict: "passed" | "failed" | "error";
      latestSharpe: number;
      latestTotalReturn: number;
      latestMaxDrawdown: number;
      latestRunAt: Date;
      totalRuns: number;
    }
  >();
  for (const r of backtests) {
    const existing = byIdea.get(r.ideaId);
    if (!existing) {
      byIdea.set(r.ideaId, {
        ideaId: r.ideaId,
        ideaTitle: r.ideaTitle,
        latestVerdict: r.verdict as "passed" | "failed" | "error",
        latestSharpe: r.sharpeRatio,
        latestTotalReturn: r.totalReturn,
        latestMaxDrawdown: r.maxDrawdown,
        latestRunAt: r.createdAt,
        totalRuns: 1,
      });
    } else {
      // First row encountered per ideaId is already the latest (we ordered
      // by createdAt desc). Just bump the run counter.
      existing.totalRuns += 1;
    }
  }

  // Hydrate ideaType from the QmIdea table.
  const ideaIds = Array.from(byIdea.keys());
  const ideaRows = await db.qmIdea.findMany({
    where: { id: { in: ideaIds } },
    select: { id: true, ideaType: true, title: true },
  });
  const ideaTypeById = new Map(ideaRows.map((r) => [r.id, r.ideaType]));
  const ideaTitleById = new Map(ideaRows.map((r) => [r.id, r.title]));

  const rows: IdeaPerformanceRow[] = [];
  for (const v of byIdea.values()) {
    rows.push({
      ideaId: v.ideaId,
      // Prefer the live QmIdea title over the backtest-row snapshot — the
      // snapshot can be stale if the idea title was edited after the run.
      title: ideaTitleById.get(v.ideaId) || v.ideaTitle,
      ideaType: ideaTypeById.get(v.ideaId) || "general_insight",
      latestVerdict: v.latestVerdict,
      latestSharpe: v.latestSharpe,
      latestTotalReturn: v.latestTotalReturn,
      latestMaxDrawdown: v.latestMaxDrawdown,
      latestRunAt: v.latestRunAt.toISOString(),
      totalRuns: v.totalRuns,
    });
  }

  // Sort by latestSharpe desc, cap at 50.
  rows.sort((a, b) => b.latestSharpe - a.latestSharpe);
  return rows.slice(0, 50);
}

/**
 * live_vs_backtest — last 100 trades joined (loosely) to ideas via
 * Trade.setup. Each row carries the trade's symbol / direction / net P&L /
 * R-multiple, and IF a match was found, the ideaId / ideaTitle / latest
 * backtest verdict for that idea.
 *
 * Matching is intentionally loose (substring of ideaId or idea title inside
 * the setup field). Unmatched trades are still returned (with null idea
 * fields) so the UI can show "X of Y trades linked to ideas" — but only
 * matched trades count toward the live_vs_backtest scatter plot.
 */
async function buildLiveVsBacktest(
  ideas: { id: string; title: string }[]
): Promise<{ rows: LiveVsBacktestRow[]; matchedIdeaIds: Set<string> }> {
  const trades = await db.trade.findMany({
    select: {
      id: true,
      symbol: true,
      direction: true,
      netProfit: true,
      rMultiple: true,
      setup: true,
    },
    orderBy: { openTime: "desc" },
    take: 100,
  });

  // We need the latest verdict per matched ideaId — pre-load the latest
  // backtest row per ideaId (one query, JS reduce) so we don't N+1 inside
  // the trade loop.
  const matchedIds = new Set<string>();
  const rows: LiveVsBacktestRow[] = [];
  for (const t of trades) {
    const m = matchTradeToIdea(t.setup, ideas);
    let ideaId: string | null = null;
    let ideaTitle: string | null = null;
    let backtestVerdict: "passed" | "failed" | "error" | null = null;
    if (m) {
      ideaId = m.id;
      ideaTitle = m.title;
      matchedIds.add(m.id);
    }
    rows.push({
      tradeId: t.id,
      symbol: t.symbol,
      direction: t.direction,
      netProfit: t.netProfit,
      rMultiple: t.rMultiple,
      ideaId,
      ideaTitle,
      backtestVerdict,
    });
  }

  // Hydrate backtestVerdict for matched ideaIds.
  if (matchedIds.size > 0) {
    const latestBts = await db.qmIdeaBacktest.findMany({
      where: { ideaId: { in: Array.from(matchedIds) } },
      select: { ideaId: true, verdict: true, createdAt: true },
      orderBy: [{ ideaId: "asc" }, { createdAt: "desc" }],
    });
    const verdictByIdea = new Map<string, "passed" | "failed" | "error">();
    for (const b of latestBts) {
      if (!verdictByIdea.has(b.ideaId)) {
        verdictByIdea.set(b.ideaId, b.verdict as "passed" | "failed" | "error");
      }
    }
    for (const r of rows) {
      if (r.ideaId) {
        r.backtestVerdict = verdictByIdea.get(r.ideaId) ?? null;
      }
    }
  }

  return { rows, matchedIdeaIds: matchedIds };
}

/**
 * strategy_breakdown — aggregate by QmIdeaBacktest.matchedStrategy.
 * For each strategy: count, avgSharpe, avgReturn, passRate (passed/total),
 * avgTrades.
 */
async function buildStrategyBreakdown(): Promise<StrategyBreakdownRow[]> {
  const rows = await db.qmIdeaBacktest.findMany({
    select: {
      matchedStrategy: true,
      sharpeRatio: true,
      totalReturn: true,
      totalTrades: true,
      verdict: true,
    },
  });

  const buckets = new Map<
    string,
    {
      strategy: string;
      count: number;
      sharpeSum: number;
      returnSum: number;
      tradesSum: number;
      passed: number;
    }
  >();

  for (const r of rows) {
    const key = r.matchedStrategy || "(unknown)";
    const b = buckets.get(key) || {
      strategy: key,
      count: 0,
      sharpeSum: 0,
      returnSum: 0,
      tradesSum: 0,
      passed: 0,
    };
    b.count += 1;
    b.sharpeSum += r.sharpeRatio;
    b.returnSum += r.totalReturn;
    b.tradesSum += r.totalTrades;
    if (r.verdict === "passed") b.passed += 1;
    buckets.set(key, b);
  }

  return Array.from(buckets.values())
    .map((b) => ({
      strategy: b.strategy,
      count: b.count,
      avgSharpe: b.count > 0 ? b.sharpeSum / b.count : 0,
      avgReturn: b.count > 0 ? b.returnSum / b.count : 0,
      passRate: b.count > 0 ? b.passed / b.count : 0,
      avgTrades: b.count > 0 ? b.tradesSum / b.count : 0,
    }))
    .sort((a, b) => b.avgSharpe - a.avgSharpe);
}

/**
 * data_source_breakdown — aggregate by QmIdeaBacktest.dataSource.
 * For each source: count, avgSharpe, passRate.
 */
async function buildDataSourceBreakdown(): Promise<DataSourceBreakdownRow[]> {
  const rows = await db.qmIdeaBacktest.findMany({
    select: {
      dataSource: true,
      sharpeRatio: true,
      verdict: true,
    },
  });

  const buckets = new Map<
    string,
    {
      source: string;
      count: number;
      sharpeSum: number;
      passed: number;
    }
  >();

  for (const r of rows) {
    const key = r.dataSource || "(unknown)";
    const b = buckets.get(key) || {
      source: key,
      count: 0,
      sharpeSum: 0,
      passed: 0,
    };
    b.count += 1;
    b.sharpeSum += r.sharpeRatio;
    if (r.verdict === "passed") b.passed += 1;
    buckets.set(key, b);
  }

  return Array.from(buckets.values())
    .map((b) => ({
      source: b.source,
      count: b.count,
      avgSharpe: b.count > 0 ? b.sharpeSum / b.count : 0,
      passRate: b.count > 0 ? b.passed / b.count : 0,
    }))
    .sort((a, b) => b.count - a.count);
}

/**
 * pipeline_funnel — counts at each stage of the content→idea→backtest→trade
 * pipeline. Used by the UI's vertical funnel visualization.
 *
 *   articlesCrawled  — QmArticle row count
 *   ideasExtracted   — QmIdea row count
 *   ideasBacktested  — distinct ideaId in QmIdeaBacktest
 *   ideasPassed      — distinct ideaId in QmIdeaBacktest where the latest
 *                      verdict = "passed"
 *   ideasTradedLive  — distinct ideaId matched via Trade.setup (passed in
 *                      from the live_vs_backtest builder so we don't run
 *                      the matcher twice)
 */
async function buildPipelineFunnel(
  matchedIdeaIds: Set<string>
): Promise<PipelineFunnel> {
  const [articleCount, ideaCount, distinctBacktestedIdeas, passedIdeas] =
    await Promise.all([
      db.qmArticle.count(),
      db.qmIdea.count(),
      db.qmIdeaBacktest
        .findMany({ select: { ideaId: true }, distinct: ["ideaId"] })
        .then((rows) => rows.length),
      // For "passed": we want distinct ideaIds whose LATEST verdict is passed.
      // Strategy: pull all (ideaId, verdict, createdAt) ordered by ideaId+createdAt
      // desc, reduce to keep the latest per ideaId, then count where verdict=passed.
      db.qmIdeaBacktest
        .findMany({
          select: { ideaId: true, verdict: true, createdAt: true },
          orderBy: [{ ideaId: "asc" }, { createdAt: "desc" }],
        })
        .then((rows) => {
          const latest = new Map<string, string>();
          for (const r of rows) {
            if (!latest.has(r.ideaId)) {
              latest.set(r.ideaId, r.verdict);
            }
          }
          let count = 0;
          for (const v of latest.values()) {
            if (v === "passed") count += 1;
          }
          return count;
        }),
    ]);

  return {
    articlesCrawled: articleCount,
    ideasExtracted: ideaCount,
    ideasBacktested: distinctBacktestedIdeas,
    ideasPassed: passedIdeas,
    ideasTradedLive: matchedIdeaIds.size,
  };
}

// ─── Handler ────────────────────────────────────────────────────────────────

export async function GET() {
  try {
    // We need the full idea list up-front for the loose Trade.setup matcher.
    // Cheap query (one column set) — under 200 ideas typically.
    const ideas = await db.qmIdea.findMany({
      select: { id: true, title: true },
      orderBy: { createdAt: "desc" },
    });

    const [
      ideaPerformance,
      liveVsBacktest,
      strategyBreakdown,
      dataSourceBreakdown,
      pipelineFunnel,
    ] = await Promise.all([
      buildIdeaPerformance().catch((e) => {
        console.error("[analytics/joined] idea_performance failed:", e);
        return [] as IdeaPerformanceRow[];
      }),
      buildLiveVsBacktest(ideas).catch((e) => {
        console.error("[analytics/joined] live_vs_backtest failed:", e);
        return {
          rows: [] as LiveVsBacktestRow[],
          matchedIdeaIds: new Set<string>(),
        };
      }),
      buildStrategyBreakdown().catch((e) => {
        console.error("[analytics/joined] strategy_breakdown failed:", e);
        return [] as StrategyBreakdownRow[];
      }),
      buildDataSourceBreakdown().catch((e) => {
        console.error("[analytics/joined] data_source_breakdown failed:", e);
        return [] as DataSourceBreakdownRow[];
      }),
      // placeholder; replaced after liveVsBacktest settles (needs matchedIdeaIds)
      Promise.resolve(EMPTY_FUNNEL),
    ]);

    // Build the funnel now that we have the matched idea ids from live_vs_backtest.
    const funnel = await buildPipelineFunnel(
      liveVsBacktest.matchedIdeaIds
    ).catch((e) => {
      console.error("[analytics/joined] pipeline_funnel failed:", e);
      return EMPTY_FUNNEL;
    });

    const hasAny =
      ideaPerformance.length > 0 ||
      liveVsBacktest.rows.length > 0 ||
      strategyBreakdown.length > 0 ||
      dataSourceBreakdown.length > 0 ||
      funnel.articlesCrawled > 0 ||
      funnel.ideasExtracted > 0;

    const payload: JoinedAnalyticsResponse = {
      idea_performance: ideaPerformance,
      live_vs_backtest: liveVsBacktest.rows,
      strategy_breakdown: strategyBreakdown,
      data_source_breakdown: dataSourceBreakdown,
      pipeline_funnel: funnel,
      _source: hasAny ? "live" : "empty",
    };
    return NextResponse.json(payload);
  } catch (e: unknown) {
    console.error("[analytics/joined] top-level error:", e);
    return NextResponse.json(
      {
        ...EMPTY_RESPONSE,
        error: (e instanceof Error ? e.message : "Failed to build joined analytics"),
      },
      { status: 500 }
    );
  }
}
