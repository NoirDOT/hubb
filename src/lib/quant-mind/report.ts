// ─── Research-report generation (faithful port of quant_brain.py 1025-1073) ───
//
//   report_id        = f"report_{now.strftime('%Y%m%d_%H%M%S')}"
//   generated_at     = now.isoformat()
//   period_covered   = f"{start.strftime('%Y-%m-%d')} to {end.strftime('%Y-%m-%d')}"
//   total_sources    = len(self.sources)         # the dict of categories
//   total_articles   = len(self.articles)
//   total_ideas      = len(self.ideas)
//   top_ideas        = sorted(self.ideas, key=confidence, reverse=True)[:10]
//   summary          = '\n'.join(summary_parts)
//   recommendations  = [4 hardcoded strings]

import type {
  IdeaType,
  QmArticle,
  QmReport,
  QmSource,
  QmTradingIdea,
} from "@/types/quant-mind";

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function yyyymmddhhmmss(d: Date): string {
  return (
    `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}_` +
    `${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}${pad2(
      d.getUTCSeconds()
    )}`
  );
}

function yyyymmdd(d: Date): string {
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(
    d.getUTCDate()
  )}`;
}

/**
 * Generate the aggregated research report. Faithful port of `generate_report`
 * (quant_brain.py lines 1025-1073). Caller provides crawlStart/crawlEnd
 * directly (Python reads `self._crawl_start` / `self._crawl_end`).
 */
export function generateReport(
  articles: QmArticle[],
  ideas: QmTradingIdea[],
  sources: QmSource[],
  crawlStart: Date,
  crawlEnd: Date
): QmReport {
  const now = new Date();

  const sortedIdeas = [...ideas].sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0));
  const topIdeas = sortedIdeas.slice(0, 10).map((idea) => ({
    title: idea.title,
    idea_type: idea.idea_type,
    confidence: idea.confidence,
    source_title: idea.source_title,
  }));

  // Idea-type distribution
  const ideaTypes: Record<string, number> = {};
  for (const idea of ideas) {
    const t = idea.idea_type as string;
    ideaTypes[t] = (ideaTypes[t] || 0) + 1;
  }

  const topIdeaType =
    Object.keys(ideaTypes).length > 0
      ? Object.entries(ideaTypes).sort(
          (a, b) => b[1] - a[1]
        )[0][0]
      : "N/A";

  const summaryParts: string[] = [
    `Analyzed ${articles.length} articles from ${sources.length} source categories.`,
    `Extracted ${ideas.length} unique trading ideas.`,
    `Idea distribution: ${JSON.stringify(ideaTypes)}`,
    `Top idea type: ${topIdeaType}`,
  ];

  return {
    report_id: `report_${yyyymmddhhmmss(now)}`,
    generated_at: now.toISOString(),
    period_covered: `${yyyymmdd(crawlStart)} to ${yyyymmdd(crawlEnd)}`,
    total_sources: sources.length,
    total_articles: articles.length,
    total_ideas: ideas.length,
    top_ideas: topIdeas,
    summary: summaryParts.join("\n"),
    recommendations: [
      "Focus backtesting resources on top 10 ideas by confidence score",
      "Prioritize Strategy Hypothesis and Market Anomaly types for immediate testing",
      "Review General Insights for new market understanding",
      "Update source list with additional academic/research feeds",
    ],
  };
}

// Re-exported IdeaType so callers can reference it without an extra import
export type { IdeaType };
