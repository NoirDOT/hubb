import { NextResponse } from "next/server";
import { getAllArticles } from "@/lib/quant-mind/persist";

export const dynamic = "force-dynamic";

// BATCH-QMIND-3 + sample-data-removal fix:
//   • Removed `triggerIfStale("mind-pipeline", ...)` — anonymous visitors
//     could trigger a 10-min full pipeline run (crawl 56 sources + LLM
//     extraction + report) just by hitting GET /articles when the DB was
//     empty. The pipeline should only run via the authenticated
//     POST /api/quant-mind/run-pipeline endpoint or via the scheduler.
//   • Removed the sample-JSON fallback. The DB is the single source of
//     truth — empty DB → empty list (the UI shows an empty state).

export async function GET() {
  try {
    const articles = await getAllArticles();
    return NextResponse.json({
      articles,
      total: articles.length,
      _source: "live",
    });
  } catch (e: unknown) {
    return NextResponse.json({
      articles: [],
      total: 0,
      _source: "live",
      error: e instanceof Error ? e.message : String(e),
    });
  }
}
