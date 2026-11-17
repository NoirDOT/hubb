// ─── RSS / Atom feed parser (faithful port of quant_brain.py lines 419-469) ───
//
// Python uses feedparser. We use `rss-parser` (npm) which has comparable
// behaviour. Each entry is cleaned via cheerio (the BeautifulSoup
// equivalent) and truncated to the same limits as the Python source.

import Parser from "rss-parser";
import * as cheerio from "cheerio";

export interface RssEntry {
  title: string;
  url: string;
  author: string;
  publishedDate: string;
  contentText: string; // cleaned via cheerio, ≤ 5000 chars
  contentHtml: string; // ≤ 10000 chars
  wordCount: number;
  fetchedAt: string; // ISO string
}

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

// Configure rss-parser with the same User-Agent header used by the Python
// fetch_page function so Substack / TradingView etc. serve real content.
const parser = new Parser({
  headers: {
    "User-Agent": USER_AGENT,
    Accept: "application/rss+xml, application/xml, text/xml, */*",
    "Accept-Language": "en-US,en;q=0.5",
  },
  timeout: 30000,
  maxRedirects: 5,
});

/**
 * Fetch and parse an RSS / Atom feed.
 *
 * Faithful port of `fetch_rss_feed` from quant_brain.py (lines 419-469).
 *
 * - Truncates content text to 5000 chars after cheerio strip-tags.
 * - Truncates raw HTML to 10000 chars.
 * - Caps number of entries at maxArticles (Python: max_articles_per_source = 20).
 * - Returns [] on any error (matches Python swallow-and-return semantics).
 */
export async function fetchRssFeed(
  feedUrl: string,
  maxArticles = 20
): Promise<RssEntry[]> {
  console.log(`  📡 Fetching RSS: ${feedUrl}`);

  try {
    const feed = await parser.parseURL(feedUrl);

    const items = (feed.items || []).slice(0, maxArticles);
    const entries: RssEntry[] = [];
    const feedTitle = feed.title || "Unknown";

    for (const entry of items) {
      const title = entry.title || "No title";
      const link = entry.link || "";
      const published =
        entry.isoDate || entry.pubDate || "";

      // Prefer entry.content, fall back to summary, then contentSnippet, then "".
      // Mirrors Python: entry.get('content', [{}])[0].get('value', '') else summary/description
      let content = "";
      if (Array.isArray((entry as any).content) && (entry as any).content[0]?.value) {
        content = (entry as any).content[0].value;
      } else if (entry.content) {
        content = entry.content;
      } else if (entry.summary) {
        content = entry.summary;
      } else if ((entry as any).contentSnippet) {
        content = (entry as any).contentSnippet as string;
      }

      let text = "";
      if (content) {
        try {
          const $ = cheerio.load(content);
          text = $("body").text() // cheerio wraps doc in <html><head></head><body>...</body></html>
            .replace(/\s+/g, " ")
            .trim();
          if (!text) {
            // Fallback: get_text(separator='\n', strip=True) equivalent
            text = $.root().text().replace(/\s+/g, " ").trim();
          }
          if (text.length > 5000) text = text.slice(0, 5000);
        } catch {
          text = content.slice(0, 5000);
        }
      }

      const author =
        (entry as any).creator || (entry as any).author || feedTitle;

      entries.push({
        title,
        url: link,
        author,
        publishedDate: published,
        contentText: text,
        contentHtml: content.slice(0, 10000),
        wordCount: text ? text.split(/\s+/).filter(Boolean).length : 0,
        fetchedAt: new Date().toISOString(),
      });
    }

    console.log(`  ✅ Found ${entries.length} articles`);
    return entries;
  } catch (e: unknown) {
    console.error(`  ❌ Error parsing RSS ${feedUrl}: ${(e instanceof Error ? e.message : String(e))}`);
    return [];
  }
}
