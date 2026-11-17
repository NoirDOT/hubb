// ─── Persistence layer (Prisma) — port of quant_brain.py _save_* & _load_* ───
//
// SQLite can't store arrays natively. We JSON.stringify on save and
// JSON.parse on load for the list fields (assetClasses, keyIndicators,
// entryConditions, exitConditions, riskConsiderations, tags, topIdeas,
// recommendations).
//
// Faithful ports:
//   _save_articles   (lines 1307-1339) — merge by URL, sort by fetchedAt desc, cap at max
//   _save_ideas      (lines 1341-1373) — merge by ID, sort by createdAt desc, cap at max
//   _save_report     (lines 1375-1383) — Prisma upsert by reportId
//   _load_seen_urls  (lines 327-352)   — load QmSeenUrl table into Set
//
// Plus getters used by the API routes.

import { db } from "@/lib/db";
import type {
  AssetClass,
  BacktestStatus,
  Complexity,
  IdeaType,
  QmAnalytics,
  QmArticle,
  QmReport,
  QmTradingIdea,
  SourceType,
  TimeHorizon,
} from "@/types/quant-mind";
import { ALL_SOURCES } from "./sources";
import { computeAsOf, computeContentHash, safeParseDate } from "./knowledge";

// ─── seen-urls ───────────────────────────────────────────────────────────────

export async function loadSeenUrls(): Promise<Set<string>> {
  try {
    const rows = await db.qmSeenUrl.findMany({ select: { url: true } });
    return new Set(rows.map((r) => r.url));
  } catch (e) {
    console.error("loadSeenUrls failed:", e);
    return new Set();
  }
}

export async function saveSeenUrls(urls: string[]): Promise<void> {
  if (!urls.length) return;
  try {
    // Cap at 10000 (same as Python: list(self._seen_urls)[-10000:])
    const capped = urls.slice(-10000);
    const now = new Date();
    await db.$transaction(
      capped.map((url) =>
        db.qmSeenUrl.upsert({
          where: { url },
          create: { url, firstSeen: now, lastSeen: now },
          update: { lastSeen: now },
        })
      )
    );
  } catch (e) {
    console.error("saveSeenUrls failed:", e);
  }
}

// ─── articles ────────────────────────────────────────────────────────────────
//
// Faithful port of `_save_articles`:
//   existing_by_url = {a.url: a for a in existing_articles}   # loaded from disk
//   for a in self.articles: existing_by_url[a.url] = a        # new overwrites
//   merged = list(existing_by_url.values())
//   merged.sort(key=lambda x: x['fetched_at'], reverse=True)
//   merged = merged[:max_articles]
//   write to disk
//
// In our Prisma port we read existing rows from the DB, merge in memory,
// then upsert the merged set capped at `max`.

function articleToDb(a: QmArticle) {
  const fetchedAt = new Date(a.fetched_at ?? new Date().toISOString());
  const asOfResult = computeAsOf({
    publishedDate: a.published_date ?? null,
    availableAt: fetchedAt.toISOString(),
  });
  const sourceRefJson = JSON.stringify({
    uri: a.url,
    retrievedAt: fetchedAt.toISOString(),
    fetchedBy: "rss-or-scraper",
  });
  return {
    url: a.url ?? "",
    title: a.title ?? "",
    author: a.author || null,
    publishedDate: a.published_date || null,
    sourceType: a.source_type ?? "other",
    sourceName: a.source_name ?? "",
    contentText: a.content_text ?? "",
    wordCount: a.word_count ?? 0,
    fetchedAt,
    relevanceScore: a.relevance_score ?? 0,
    extractedIdeasCount: a.extracted_ideas_count ?? 0,
    asOf: new Date(asOfResult.asOf),
    availableAt: fetchedAt,
    contentHash: computeContentHash(a.content_text ?? ""),
    sourceRefJson,
  };
}

export async function saveArticles(
  articles: QmArticle[],
  max = 500
): Promise<void> {
  if (articles.length === 0) {
    return;
  }

  try {
    // Load existing rows so we can merge by URL.
    const existing = await db.qmArticle.findMany({
      select: { url: true, fetchedAt: true },
    });

    const existingByUrl = new Map<string, Date>();
    for (const r of existing) existingByUrl.set(r.url, r.fetchedAt);

    // Merge: new articles overwrite by URL
    for (const a of articles) {
      existingByUrl.set(a.url ?? "", new Date(a.fetched_at ?? new Date().toISOString()));
    }

    // Sort newest first by fetchedAt, cap at max
    const sorted = [...existingByUrl.entries()].sort(
      (a, b) => b[1].getTime() - a[1].getTime()
    );
    const keep = sorted.slice(0, max).map(([url]) => url);

    const keepSet = new Set(keep);

    // Delete rows outside keepSet (so we honour the cap on the DB)
    if (existing.length > keep.length) {
      await db.qmArticle.deleteMany({
        where: { url: { notIn: keep } },
      });
    }

    // Upsert incoming articles (only those inside keepSet)
    const incoming = articles.filter((a) => keepSet.has(a.url ?? ""));
    await db.$transaction(
      incoming.map((a) =>
        db.qmArticle.upsert({
          where: { url: a.url ?? "" },
          create: articleToDb(a) as any,
          update: articleToDb(a) as any,
        })
      )
    );

    console.log(
      `  Saved ${incoming.length} new/updated articles (DB capped at ${max}).`
    );
  } catch (e) {
    console.error("saveArticles failed:", e);
  }
}

// ─── ideas ───────────────────────────────────────────────────────────────────
//
// Faithful port of `_save_ideas`:
//   existing_by_id = {i.id: i for i in existing_ideas}
//   for i in self.ideas: existing_by_id[i.id] = i
//   merged = list(existing_by_id.values())
//   merged.sort(key=lambda x: x['created_at'], reverse=True)
//   merged = merged[:max_ideas]

function ideaToDb(i: QmTradingIdea) {
  const contentHash = computeContentHash(`${i.title}\n\n${i.description ?? ""}`);
  return {
    id: i.id,
    title: i.title,
    description: i.description ?? "",
    ideaType: i.idea_type ?? "general_insight",
    sourceUrl: i.source_url ?? null,
    sourceTitle: i.source_title ?? null,
    confidence: i.confidence ?? 0,
    complexity: i.complexity ?? "medium",
    timeHorizon: i.time_horizon ?? "swing",
    assetClasses: JSON.stringify(i.asset_classes ?? []),
    keyIndicators: JSON.stringify(i.key_indicators ?? []),
    entryConditions: JSON.stringify(i.entry_conditions ?? []),
    exitConditions: JSON.stringify(i.exit_conditions ?? []),
    riskConsiderations: JSON.stringify(i.risk_considerations ?? []),
    backtestStatus: i.backtest_status ?? "not_tested",
    tags: JSON.stringify(i.tags ?? []),
    createdAt: new Date(i.created_at ?? new Date().toISOString()),
    notes: i.notes || "",
    contentHash,
  };
}

/**
 * BATCH-QMIND-1 fix: variant of `ideaToDb` used on the UPDATE side of the
 * upsert. Omits `backtestStatus` + `createdAt` so re-running extract-all on
 * the full DB (e.g. via the manual POST /api/quant-mind/extract-all endpoint)
 * does NOT overwrite a verdict already written by QuantLoop's
 * notifyQuantMindOfOutcome helper or by QuantMind's own saveBacktestRun.
 *
 * Before this fix, llmExtractIdeas sets backtest_status="not_tested" on
 * every new idea and saveIdeas upserts by ID with `update: ideaToDb(i)` —
 * which writes `backtestStatus: i.backtest_status` back, silently resetting
 * QuantLoop's "passed"/"failed"/"error" verdicts to "not_tested".
 */
function ideaToDbUpdate(i: QmTradingIdea) {
  const base = ideaToDb(i);
  // Strip fields that must NOT be overwritten on update. Prisma's upsert
  // `update` accepts a partial — omitted fields keep their DB value.
  const { backtestStatus: _bs, createdAt: _ca, ...updateFields } = base;
  return updateFields;
}

export async function saveIdeas(
  ideas: QmTradingIdea[],
  max = 200
): Promise<void> {
  if (ideas.length === 0) {
    return;
  }

  try {
    const existing = await db.qmIdea.findMany({
      select: { id: true, createdAt: true },
    });

    const existingById = new Map<string, Date>();
    for (const r of existing) existingById.set(r.id, r.createdAt);

    for (const i of ideas) {
      existingById.set(i.id, new Date(i.created_at ?? new Date().toISOString()));
    }

    const sorted = [...existingById.entries()].sort(
      (a, b) => b[1].getTime() - a[1].getTime()
    );
    const keep = sorted.slice(0, max).map(([id]) => id);
    const keepSet = new Set(keep);

    if (existing.length > keep.length) {
      await db.qmIdea.deleteMany({
        where: { id: { notIn: keep } },
      });
    }

    const incoming = ideas.filter((i) => keepSet.has(i.id));
    await db.$transaction(
      incoming.map((i) =>
        db.qmIdea.upsert({
          where: { id: i.id },
          create: ideaToDb(i) as any,
          update: ideaToDbUpdate(i) as any,
        })
      )
    );

    console.log(
      `  Saved ${incoming.length} new/updated ideas (DB capped at ${max}).`
    );

    // ─── Backfill asOf from parent articles ──────────────────────────────
    try {
      const sourceUrls = [...new Set(incoming.map((i) => i.source_url).filter(Boolean))] as string[];
      if (sourceUrls.length > 0) {
        const parents = await db.qmArticle.findMany({
          where: { url: { in: sourceUrls } },
          select: { url: true, asOf: true },
        });
        const asOfByUrl = new Map<string, Date>();
        for (const p of parents) {
          if (p.asOf) asOfByUrl.set(p.url, p.asOf);
        }
        for (const idea of incoming) {
          const parentAsOf = idea.source_url ? asOfByUrl.get(idea.source_url) : null;
          if (parentAsOf) {
            const extractionRefJson = JSON.stringify({
              model: "gemini-extraction-pool",
              promptVersion: "llm-extract-ideas-v1",
              extractedAt: new Date().toISOString(),
            });
            await db.qmIdea.update({
              where: { id: idea.id },
              data: { asOf: parentAsOf, extractionRefJson } as any,
            });
          }
        }
      }
    } catch (e) {
      console.warn("  Failed to backfill idea asOf from parents:", e);
    }
  } catch (e) {
    console.error("saveIdeas failed:", e);
  }
}

// ─── reports ─────────────────────────────────────────────────────────────────
//
// Faithful port of `_save_report`. Python writes one JSON file per report_id;
// we upsert into the QmReport table keyed by reportId.

export async function saveReport(report: QmReport): Promise<void> {
  try {
    await db.qmReport.upsert({
      where: { reportId: report.report_id },
      create: {
        reportId: report.report_id ?? "",
        generatedAt: new Date(report.generated_at ?? new Date().toISOString()),
        periodCovered: report.period_covered ?? "",
        totalSources: report.total_sources ?? 0,
        totalArticles: report.total_articles ?? 0,
        totalIdeas: report.total_ideas ?? 0,
        topIdeas: JSON.stringify(report.top_ideas),
        summary: report.summary ?? "",
        recommendations: JSON.stringify(report.recommendations),
      },
      update: {
        generatedAt: new Date(report.generated_at ?? new Date().toISOString()),
        periodCovered: report.period_covered ?? "",
        totalSources: report.total_sources ?? 0,
        totalArticles: report.total_articles ?? 0,
        totalIdeas: report.total_ideas ?? 0,
        topIdeas: JSON.stringify(report.top_ideas),
        summary: report.summary ?? "",
        recommendations: JSON.stringify(report.recommendations),
      },
    });
  } catch (e) {
    console.error("saveReport failed:", e);
  }
}

// ─── readers ─────────────────────────────────────────────────────────────────

export async function getAllArticles(): Promise<QmArticle[]> {
  try {
    const rows = await db.qmArticle.findMany({
      orderBy: { fetchedAt: "desc" },
    });
    return rows.map((r) => ({
      url: r.url,
      title: r.title,
      author: r.author || "",
      published_date: r.publishedDate ?? undefined,
      source_type: (r.sourceType as SourceType) || "other",
      source_name: r.sourceName,
      content_text: r.contentText,
      word_count: r.wordCount,
      fetched_at: r.fetchedAt.toISOString(),
      relevance_score: r.relevanceScore,
      extracted_ideas_count: r.extractedIdeasCount ?? 0,
    }));
  } catch (e) {
    console.error("getAllArticles failed:", e);
    return [];
  }
}

export async function getAllIdeas(): Promise<QmTradingIdea[]> {
  try {
    const rows = await db.qmIdea.findMany({
      orderBy: { createdAt: "desc" },
    });
    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      description: r.description,
      idea_type: (r.ideaType as IdeaType) || "general_insight",
      source_url: r.sourceUrl,
      source_title: r.sourceTitle,
      confidence: r.confidence,
      complexity: (r.complexity as Complexity) || "medium",
      time_horizon: (r.timeHorizon as TimeHorizon) || "swing",
      asset_classes: safeParseArray<AssetClass>(r.assetClasses, ["equities"]),
      key_indicators: safeParseArray<string>(r.keyIndicators, []),
      entry_conditions: safeParseArray<string>(r.entryConditions, []),
      exit_conditions: safeParseArray<string>(r.exitConditions, []),
      risk_considerations: safeParseArray<string>(r.riskConsiderations, []),
      backtest_status:
        (r.backtestStatus as BacktestStatus) || "not_tested",
      tags: safeParseArray<string>(r.tags, []),
      created_at: r.createdAt.toISOString(),
      notes: r.notes || "",
    }));
  } catch (e) {
    console.error("getAllIdeas failed:", e);
    return [];
  }
}

export async function getAllReports(): Promise<QmReport[]> {
  try {
    const rows = await db.qmReport.findMany({
      orderBy: { generatedAt: "desc" },
    });
    return rows.map((r) => ({
      report_id: r.reportId,
      generated_at: r.generatedAt.toISOString(),
      period_covered: r.periodCovered,
      total_sources: r.totalSources,
      total_articles: r.totalArticles,
      total_ideas: r.totalIdeas,
      top_ideas: safeParseArray<{
        title: string;
        idea_type: IdeaType;
        confidence: number;
        source_title: string;
      }>(r.topIdeas, []),
      summary: r.summary,
      recommendations: safeParseArray<string>(r.recommendations, []),
    }));
  } catch (e) {
    console.error("getAllReports failed:", e);
    return [];
  }
}

function safeParseArray<T>(s: string | null, fallback: T[]): T[] {
  if (!s) return fallback;
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? (v as T[]) : fallback;
  } catch {
    return fallback;
  }
}

// ─── analytics (computed live from DB) ────────────────────────────────────────

const ALL_IDEA_TYPES: IdeaType[] = [
  "strategy_hypothesis",
  "market_anomaly",
  "factor_signal",
  "risk_model",
  "execution_algo",
  "market_structure",
  "general_insight",
];

const ALL_ASSET_CLASSES: AssetClass[] = [
  "forex",
  "equities",
  "crypto",
  "commodities",
  "bonds",
];

const ALL_BACKTEST_STATUSES: BacktestStatus[] = [
  "not_tested",
  "testing",
  "passed",
  "failed",
  // "error" is written by QuantLoop's notifyQuantMindOfOutcome helper when a
  // hypothesis sourced from a QuantMind idea errors out (orchestrator.ts).
  // Without this entry, the QuantMind dashboard's byBacktestStatus counts
  // silently drop every errored idea — masking QuantLoop engine failures.
  "error",
];

export async function getAnalytics(): Promise<QmAnalytics> {
  try {
    const [articles, ideas, reports] = await Promise.all([
      db.qmArticle.findMany({
        select: { sourceName: true, relevanceScore: true },
      }),
      db.qmIdea.findMany({
        select: {
          ideaType: true,
          confidence: true,
          timeHorizon: true,
          assetClasses: true,
          backtestStatus: true,
        },
      }),
      db.qmReport.count(),
    ]);

    const byIdeaType = ALL_IDEA_TYPES.reduce(
      (acc, t) => ({ ...acc, [t]: 0 }),
      {} as Record<string, number>
    );

    const byConfidenceBucket = {
      high_gt_0_7: 0,
      medium_0_4_to_0_7: 0,
      low_lt_0_4: 0,
    };

    const byTimeHorizon = { intraday: 0, swing: 0, position: 0 };
    const byAssetClass = ALL_ASSET_CLASSES.reduce(
      (acc, a) => ({ ...acc, [a]: 0 }),
      {} as Record<string, number>
    );
    const byBacktestStatus = ALL_BACKTEST_STATUSES.reduce(
      (acc, s) => ({ ...acc, [s]: 0 }),
      {} as Record<string, number>
    );

    for (const i of ideas) {
      const ideaType = (i.ideaType as IdeaType) || "general_insight";
      const horizon = (i.timeHorizon as TimeHorizon) || "swing";
      const status = (i.backtestStatus as BacktestStatus) || "not_tested";
      const assetClasses = safeParseArray<AssetClass>(i.assetClasses, []);

      if (byIdeaType[ideaType] !== undefined) byIdeaType[ideaType]++;
      if (i.confidence > 0.7) byConfidenceBucket.high_gt_0_7++;
      else if (i.confidence >= 0.4) byConfidenceBucket.medium_0_4_to_0_7++;
      else byConfidenceBucket.low_lt_0_4++;
      if (byTimeHorizon[horizon] !== undefined) byTimeHorizon[horizon]++;
      for (const a of assetClasses)
        if (byAssetClass[a] !== undefined) byAssetClass[a]++;
      if (byBacktestStatus[status] !== undefined) byBacktestStatus[status]++;
    }

    const sourceCount: Record<
      string,
      { articles: number; relevance_sum: number }
    > = {};
    for (const a of articles) {
      if (!sourceCount[a.sourceName]) {
        sourceCount[a.sourceName] = { articles: 0, relevance_sum: 0 };
      }
      sourceCount[a.sourceName].articles++;
      sourceCount[a.sourceName].relevance_sum += a.relevanceScore;
    }
    const topSources = Object.entries(sourceCount)
      .map(([name, s]) => ({
        source_name: name,
        articles: s.articles,
        avg_relevance:
          s.articles > 0
            ? Number((s.relevance_sum / s.articles).toFixed(2))
            : 0,
      }))
      .sort((a, b) => b.articles - a.articles);

    return {
      totals: {
        articles: articles.length,
        ideas: ideas.length,
        sources: ALL_SOURCES.length,
        reports,
      },
      by_idea_type: byIdeaType,
      by_confidence_bucket: byConfidenceBucket,
      by_time_horizon: byTimeHorizon,
      by_asset_class: byAssetClass,
      by_backtest_status: byBacktestStatus,
      top_sources_by_article_count: topSources,
    };
  } catch (e) {
    console.error("getAnalytics failed:", e);
    // Re-throw so the API route can fall back to sample computation
    throw e;
  }
}
