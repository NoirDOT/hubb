import { NextResponse } from "next/server";
import { getAllIdeas } from "@/lib/quant-mind/persist";

export const dynamic = "force-dynamic";

// BATCH-QMIND-3 + sample-data-removal fix:
//   • Removed `triggerIfStale("mind-pipeline", ...)` — same rationale as
//     articles/route.ts: anonymous visitors shouldn't be able to trigger a
//     10-min full pipeline run by hitting GET /ideas when the DB is empty.
//   • Removed the sample-JSON fallback. Empty DB → empty list.

export async function GET() {
  try {
    const ideas = await getAllIdeas();
    return NextResponse.json({
      ideas,
      total: ideas.length,
      _source: "live",
    });
  } catch (e: unknown) {
    return NextResponse.json({
      ideas: [],
      total: 0,
      _source: "live",
      error: e instanceof Error ? e.message : String(e),
    });
  }
}
