import { NextResponse } from "next/server";
import {
  ALL_SOURCES,
  getSourceCatalogStats,
  SOURCE_CATEGORY_LABELS,
} from "@/lib/quant-mind/sources";

export const dynamic = "force-dynamic";

// GET /api/quant-mind/sources
// Returns the full source catalog with functional status + aggregate stats.
export async function GET() {
  const stats = getSourceCatalogStats();

  const sources = ALL_SOURCES.map((s) => ({
    name: s.name,
    url: s.url,
    type: s.type,
    category: s.category,
    category_label: SOURCE_CATEGORY_LABELS[s.category],
    description: s.description,
    priority: s.priority,
    rss_feed: s.rss_feed,
    has_rss: s.has_rss,
    functional: s.functional,
    functional_note: s.functional_note,
    items_found: s.items_found,
    last_tested_at: s.last_tested_at,
    last_crawl_at: new Date().toISOString(),
    last_crawl_articles: 0,
    avg_relevance: 0,
  }));

  return NextResponse.json({
    sources,
    total: sources.length,
    stats,
    category_labels: SOURCE_CATEGORY_LABELS,
    _source: "live",
  });
}

