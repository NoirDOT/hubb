// ─── Quant Brain orchestrator (faithful port of quant_brain.py crawl/extract) ──
//
//   crawlSources  — load seen-urls from DB, crawl each source (RSS or HTTP),
//                   dedupe, persist articles, persist seen-urls, return.
//   extractAllIdeas — LLM-extract per article (regex fallback), dedupe,
//                   persist ideas, update article.extractedIdeasCount.
//   runFullPipeline — crawl → extract → report → persist report.

import type {
  IdeaType,
  QmArticle,
  QmReport,
  QmSource,
  QmTradingIdea,
  SourceType,
} from "@/types/quant-mind";
import { calculateRelevance } from "./relevance";
import { DEFAULT_SOURCES } from "./sources";
import { fetchRssFeed, type RssEntry } from "./rss";
import { fetchPage as fetchPageOriginal, type PageData } from "./scraper";
import { fetchPageEnhanced as fetchPage } from "./scraper";
import {
  deduplicateIdeas,
  hashString,
} from "./dedupe";
import { llmExtractIdeas } from "./llm";
import { regexExtractIdeas } from "./regex-fallback";
import {
  getAllArticles,
  loadSeenUrls,
  saveArticles,
  saveIdeas,
  saveReport,
  saveSeenUrls,
} from "./persist";
import { generateReport } from "./report";
import { recordDailyEquity } from "./analytics-tracker";

// ─── Config (mirrors Python QuantBrainConfig defaults) ──────────────────────
const CONFIG = {
  rateLimit: 10, // 10 req/min ⇒ 6s between sources in Python
  minArticleLength: 500, // skip articles shorter than this
  maxArticlesPerSource: 20,
  maxArticles: 500,
  maxIdeas: 200,
} as const;

// In dev / sandbox environments we want to be polite but not slow —
// 2s between sources is a reasonable middle ground (Python uses 6s).
const RATE_LIMIT_DELAY_MS = 2000;

// Polite sleep helper
function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

// ─── build a QmArticle from an RSS entry ─────────────────────────────────────
function articleFromRssEntry(
  entry: RssEntry,
  source: {
    name: string;
    type: SourceType;
    url: string;
  },
  relevanceScore: number
): QmArticle {
  return {
    url: entry.url || source.url,
    title: entry.title,
    author: entry.author,
    published_date: (entry.publishedDate || null) as any,
    source_type: source.type,
    source_name: source.name,
    content_text: entry.contentText,
    word_count: entry.wordCount,
    fetched_at: entry.fetchedAt,
    relevance_score: relevanceScore,
    extracted_ideas_count: 0,
  };
}

// ─── build a QmArticle from a scraped PageData ────────────────────────────────
function articleFromPage(
  page: PageData,
  source: {
    name: string;
    type: SourceType;
    url: string;
  },
  relevanceScore: number,
  wordCount: number
): QmArticle {
  return {
    url: source.url,
    title: page.title || source.name,
    author: "Unknown",
    published_date: null as any,
    source_type: source.type,
    source_name: source.name,
    content_text: page.contentText,
    word_count: wordCount,
    fetched_at: page.fetchedAt,
    relevance_score: relevanceScore,
    extracted_ideas_count: 0,
  };
}

// ─── crawlSources (port of `run_full_crawl` lines 914-971) ────────────────────
export async function crawlSources(categories?: string[]): Promise<{
  articles: QmArticle[];
  newCount: number;
  sourcesCrawled: number;
}> {
  console.log("\n" + "=".repeat(60));
  console.log("Starting Quant Brain Crawl");
  console.log(
    `Categories: ${categories ? categories.join(", ") : "(all)"}`
  );
  console.log("=".repeat(60) + "\n");

  const seenUrls = await loadSeenUrls();
  console.log(`  Loaded ${seenUrls.size} previously seen URLs.`);

  const categoriesToCrawl: string[] =
    categories && categories.length > 0
      ? categories
      : Object.keys(DEFAULT_SOURCES);

  const allArticles: QmArticle[] = [];
  let sourcesCrawled = 0;

  for (const category of categoriesToCrawl) {
    const sources = (DEFAULT_SOURCES as Record<string, any[]>)[category];
    if (!sources) {
      console.warn(`  Category not found: ${category} — skipping`);
      continue;
    }

    console.log(`\n📂 Category: ${category}`);
    console.log("─".repeat(40));

    for (const source of sources.slice(0, CONFIG.maxArticlesPerSource)) {
      sourcesCrawled++;
      const url: string = source.url || "";
      const rssFeed: string | undefined = source.rss_feed;

      if (!url) {
        continue;
      }

      console.log(`  Crawling: ${source.name || url}`);

      try {
        if (rssFeed) {
          // PRIORITY 1: Use RSS feed if available
          const entries: RssEntry[] = await fetchRssFeed(
            rssFeed,
            CONFIG.maxArticlesPerSource
          );

          for (const entry of entries) {
            // Skip short/empty articles
            if (entry.wordCount < CONFIG.minArticleLength / 2) {
              continue;
            }

            // Cross-run dedup: skip articles we've already seen
            const articleUrl = entry.url || "";
            if (!articleUrl || seenUrls.has(articleUrl)) {
              continue;
            }

            const article = articleFromRssEntry(
              entry,
              {
                name: source.name || "Unknown",
                type: source.type as SourceType,
                url,
              },
              0 // placeholder, set below
            );
            article.relevance_score = calculateRelevance(
              article.content_text ?? "",
              article.word_count ?? 0
            );

            // Use consistent relevance threshold (0.1) OR word-count threshold
            if (
              (article.relevance_score ?? 0) > 0.1 ||
              (article.word_count ?? 0) > CONFIG.minArticleLength
            ) {
              allArticles.push(article);
              seenUrls.add(article.url ?? "");
            }

            console.log(
              `    ✓ Got ${allArticles.filter(a => a.source_name === source.name).length} articles from RSS so far`
            );
          }
        } else {
          // PRIORITY 2: Fall back to HTTP scraping
          const page: PageData | null = await fetchPage(url);

          if (!page) {
            console.warn(`    Failed to fetch ${url}`);
            await sleep(RATE_LIMIT_DELAY_MS);
            continue;
          }

          // Cross-run dedup
          if (seenUrls.has(url)) {
            console.log(`    ⏭ Skipping (already seen): ${url}`);
            await sleep(RATE_LIMIT_DELAY_MS);
            continue;
          }

          // Python: word_count = content_text.count(' ') + 1
          const wordCount = page.contentText.split(" ").length + 1;
          const relevanceScore = calculateRelevance(
            page.contentText,
            wordCount
          );

          if (wordCount > CONFIG.minArticleLength / 2) {
            const article = articleFromPage(
              page,
              {
                name: source.name || "Unknown",
                type: source.type as SourceType,
                url,
              },
              relevanceScore,
              wordCount
            );
            allArticles.push(article);
            seenUrls.add(url);
            console.log(
              `    ✓ Scraped: ${article.title} (${article.word_count} words)`
            );
          }
        }
      } catch (e: unknown) {
        console.error(
          `    Error crawling ${source.name || url}: ${(e instanceof Error ? e.message : String(e))}`
        );
      }

      // Rate limiting — be polite between sources
      await sleep(RATE_LIMIT_DELAY_MS);
    }
  }

  console.log(`\n✅ Crawl complete! Found ${allArticles.length} NEW articles.`);

  // Persist seen URLs for next run
  await saveSeenUrls([...seenUrls]);

  // Save articles (merged with existing)
  await saveArticles(allArticles, CONFIG.maxArticles);

  // Also load any pre-existing articles from DB so the caller gets the full set
  const fullArticles = await getAllArticles();

  return {
    articles: fullArticles,
    newCount: allArticles.length,
    sourcesCrawled,
  };
}

// ─── extractAllIdeas (port of `extract_all_ideas` lines 975-1007) ─────────────
export async function extractAllIdeas(
  articles: QmArticle[]
): Promise<{ ideas: QmTradingIdea[]; extractedCount: number }> {
  console.log("\n" + "=".repeat(60));
  console.log("Extracting Trading Ideas");
  console.log("=".repeat(60) + "\n");

  const allIdeas: QmTradingIdea[] = [];

  for (const article of articles) {
    if ((article.relevance_score ?? 0) < 0.1) {
      continue;
    }

    console.log(`  Analyzing: ${(article.title ?? "").slice(0, 50)}...`);

    // Try LLM extraction first (mirrors Python `extract_trading_ideas_from_text`)
    let ideas: QmTradingIdea[] = [];
    let usedFallback = false;

    if ((article.content_text ?? "").length > 200) {
      try {
        const llmIdeas = await llmExtractIdeas({
          title: article.title ?? "",
          sourceName: article.source_name ?? "",
          contentText: article.content_text ?? "",
          url: article.url ?? "",
          sourceType: article.source_type as SourceType,
        });
        if (llmIdeas.length > 0) {
          ideas = llmIdeas;
        } else {
          usedFallback = true;
        }
      } catch (e: unknown) {
        console.error(
          `    LLM extraction failed for ${(article.title ?? "").slice(0, 40)}: ${(e instanceof Error ? e.message : String(e))}`
        );
        usedFallback = true;
      }
    } else {
      usedFallback = true;
    }

    if (usedFallback) {
      ideas = regexExtractIdeas({
        url: article.url ?? "",
        title: article.title ?? "",
        sourceName: article.source_name ?? "",
        sourceType: article.source_type as SourceType,
        contentText: article.content_text ?? "",
        relevanceScore: article.relevance_score ?? 0,
        fetchedAt: article.fetched_at ?? "",
      });
    }

    // Add article metadata to ideas (Python: idea.tags.extend([source_name, source_type.value]))
    for (const idea of ideas) {
      // Ensure no duplicates — the LLM path already includes these tags
      const tags = idea.tags ?? [];
      if (!tags.includes(article.source_name ?? "")) {
        tags.push(article.source_name ?? "");
      }
      if (!tags.includes(article.source_type ?? "")) {
        tags.push(article.source_type ?? "");
      }
      idea.tags = tags;
    }

    allIdeas.push(...ideas);
  }

  // Deduplicate ideas
  const unique = deduplicateIdeas(allIdeas);

  // Persist ideas (merged)
  await saveIdeas(unique, CONFIG.maxIdeas);

  // Update article.extractedIdeasCount for each article in the DB.
  // We group ideas by source_url and write back the counts.
  try {
    const countsByUrl = new Map<string, number>();
    for (const idea of unique) {
      const u = idea.source_url ?? "";
      countsByUrl.set(u, (countsByUrl.get(u) ?? 0) + 1);
    }
    // Re-import here to avoid circular import issues
    const { db } = await import("@/lib/db");
    for (const [url, count] of countsByUrl.entries()) {
      try {
        await db.qmArticle.update({
          where: { url },
          data: { extractedIdeasCount: count },
        });
      } catch {
        // Article may not exist in DB (e.g. it was a sample data article) — ignore.
      }
    }
  } catch (e) {
    console.error("  Failed to update article idea counts:", e);
  }

  console.log(`\n✅ Extracted ${unique.length} unique trading ideas.`);

  return {
    ideas: unique,
    extractedCount: unique.length,
  };
}

// ─── runFullPipeline (port of `main` 'full' subcommand) ───────────────────────
export async function runFullPipeline(categories?: string[]): Promise<{
  articles: QmArticle[];
  ideas: QmTradingIdea[];
  report: QmReport;
}> {
  const crawlStart = new Date();

  // 1. Crawl sources
  const crawlResult = await crawlSources(categories);

  // 2. Extract ideas
  const extractResult = await extractAllIdeas(crawlResult.articles);

  const crawlEnd = new Date();

  // 3. Generate report — we need the QmSource[] shape from sources.ts
  const sources: QmSource[] = Object.entries(DEFAULT_SOURCES).flatMap(
    ([category, list]) =>
      list.map((s) => ({
        name: s.name,
        url: s.url,
        type: s.type as SourceType,
        category: category as any,
        description: s.description,
        priority: s.priority as any,
        rss_feed: s.rss_feed ?? null,
        has_rss: Boolean(s.rss_feed),
        last_crawl_at: crawlEnd.toISOString(),
        last_crawl_articles: crawlResult.articles.filter(
          (a) => a.source_name === s.name
        ).length,
        avg_relevance:
          crawlResult.articles.filter((a) => a.source_name === s.name).length >
          0
            ? Number(
                (
                  crawlResult.articles
                    .filter((a) => a.source_name === s.name)
                    .reduce((acc, a) => acc + (a.relevance_score ?? 0), 0) /
                  crawlResult.articles.filter(
                    (a) => a.source_name === s.name
                  ).length
                ).toFixed(2)
              )
            : 0,
      }))
  );

  const report = generateReport(
    crawlResult.articles,
    extractResult.ideas,
    sources,
    crawlStart,
    crawlEnd
  );

  // 4. Persist report
  await saveReport(report);

  // 5. Update paper-account daily equity snapshot so the equity curve stays
  //    fresh on every full pipeline run.
  try {
    const r = await recordDailyEquity();
    console.log(
      `  [ANALYTICS] daily equity snapshot recorded (date=${r.date}, equity=${r.equity.toFixed(2)}, ok=${r.ok})`
    );
  } catch (analyticsErr: unknown) {
    const msg = analyticsErr instanceof Error ? analyticsErr.message : String(analyticsErr);
    console.warn(`  [ANALYTICS] recordDailyEquity failed: ${msg}`);
  }

  return {
    articles: crawlResult.articles,
    ideas: extractResult.ideas,
    report,
  };
}

// ─── Re-exports for API routes ────────────────────────────────────────────────
export { hashString };
