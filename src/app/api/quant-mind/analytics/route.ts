import { NextResponse } from "next/server";
import { getAnalytics } from "@/lib/quant-mind/persist";

export const dynamic = "force-dynamic";

// BATCH-QMIND-1 + sample-data-removal fix:
//   • ALL_BACKTEST_STATUSES now includes "error" (previously missing here,
//     which caused the sample-fallback computeSampleAnalytics to silently
//     drop every errored idea from the byBacktestStatus counts).
//   • computeSampleAnalytics + the sample-data JSON imports have been
//     removed entirely (per user request — "I WANT ONLY LIVE REAL DATA").
//     When the DB is empty, we return zero-counts instead of fake fallback.

/**
 * Empty-state payload returned when the DB has no articles / no ideas.
 * Previously this fell back to hardcoded sample JSONs — now it returns
 * zero-counts so the dashboard accurately reflects "no data yet" instead
 * of misleading the user with fabricated analytics.
 */
function emptyAnalytics() {
  return {
    totals: { articles: 0, ideas: 0, sources: 0, reports: 0 },
    by_idea_type: {} as Record<string, number>,
    by_confidence_bucket: {
      high_gt_0_7: 0,
      medium_0_4_to_0_7: 0,
      low_lt_0_4: 0,
    },
    by_time_horizon: { intraday: 0, swing: 0, position: 0 },
    by_asset_class: {} as Record<string, number>,
    by_backtest_status: {
      not_tested: 0,
      testing: 0,
      passed: 0,
      failed: 0,
      error: 0,
    },
    top_sources_by_article_count: [],
    _source: "live" as const,
    _empty: true as const,
    _emptyReason:
      "DB returned 0 articles + 0 ideas — run the Mind Pipeline (crawl + extract) to populate.",
  };
}

export async function GET() {
  try {
    const live = await getAnalytics();

    // DB reachable but empty — return zero-counts (NOT sample data).
    if ((live.totals?.articles ?? 0) === 0 && (live.totals?.ideas ?? 0) === 0) {
      return NextResponse.json(emptyAnalytics());
    }

    return NextResponse.json({ ...live, _source: "live" });
  } catch (e: unknown) {
    // DB unreachable — return empty-state with the error attached so the
    // UI can surface it. Do NOT fall back to sample data.
    return NextResponse.json({
      ...emptyAnalytics(),
      error: e instanceof Error ? e.message : String(e),
    });
  }
}
