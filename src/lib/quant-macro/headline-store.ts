// ─── Headline logging: poll RSS feeds every 30 min, keep what can't be rebuilt
//
// RSS feeds only hold recent items, so history cannot be recovered later. Each
// item is stored once with firstSeenAt and a stable hash (source|title|url).
// Tags are filled here by the rule tagger, so a stored headline is ready for
// the reaction log and the situation tracker.

import Parser from "rss-parser";
import { createHash } from "node:crypto";
import { db } from "@/lib/db";
import { RSS_FEEDS } from "./constants";
import { tagHeadline } from "./headline-tagger";

const USER_AGENT = "Mozilla/5.0 (compatible; MacroBiasBot/1.0)";

// Central bank press feeds on top of the existing RSS list.
const CENTRAL_BANK_FEEDS: Array<{ url: string; source: string }> = [
  { url: "https://www.federalreserve.gov/feeds/press_all.xml", source: "Federal Reserve" },
  { url: "https://www.ecb.europa.eu/rss/press.html", source: "ECB" },
  { url: "https://www.bankofengland.co.uk/rss/news", source: "Bank of England" },
];

const parser = new Parser({
  headers: {
    "User-Agent": USER_AGENT,
    Accept: "application/rss+xml, application/xml, text/xml, */*",
  },
  timeout: 15000,
  maxRedirects: 5,
});

export interface RawHeadline {
  source: string;
  title: string;
  url: string;
  publishedAt: Date | null;
}

export function headlineHash(source: string, title: string, url: string): string {
  return createHash("sha256").update(`${source}|${title}|${url}`.toLowerCase()).digest("hex");
}

function parseDate(raw: string | undefined): Date | null {
  if (!raw) return null;
  const d = new Date(raw);
  return isNaN(d.getTime()) ? null : d;
}

/** Fetch all feeds. Returns items; a dead feed is logged and skipped. */
export async function fetchHeadlines(limitPerFeed = 40): Promise<RawHeadline[]> {
  const feeds = [...RSS_FEEDS, ...CENTRAL_BANK_FEEDS];
  const out: RawHeadline[] = [];

  for (const { url, source } of feeds) {
    try {
      const feed = await parser.parseURL(url);
      const items = Array.isArray(feed?.items) ? feed.items : [];
      for (const item of items.slice(0, limitPerFeed)) {
        const title = (item.title || "").trim();
        if (!title) continue;
        out.push({
          source,
          title,
          url: (item.link || "").trim(),
          publishedAt: parseDate(item.isoDate || item.pubDate || undefined),
        });
      }
    } catch (e: unknown) {
      console.warn(
        `  [HEADLINES] ${source}: ${e instanceof Error ? e.message : String(e)}`
      );
    }
  }
  return out;
}

/** Store new headlines (dedup by hash) with rule tags. */
export async function logHeadlines(): Promise<{ fetched: number; inserted: number }> {
  const items = await fetchHeadlines();
  if (items.length === 0) return { fetched: 0, inserted: 0 };

  const seenAt = new Date();
  const rows = items.map((h) => ({
    source: h.source,
    title: h.title,
    url: h.url,
    publishedAt: h.publishedAt,
    firstSeenAt: seenAt,
    hash: headlineHash(h.source, h.title, h.url),
    tagsJson: JSON.stringify(tagHeadline(h.title)),
  }));

  // Dedup inside this batch before the insert.
  const byHash = new Map<string, (typeof rows)[number]>();
  for (const r of rows) if (!byHash.has(r.hash)) byHash.set(r.hash, r);
  const unique = Array.from(byHash.values());

  let inserted = 0;
  try {
    // Chunked so a large feed burst stays a small statement.
    for (let i = 0; i < unique.length; i += 200) {
      const res = await db.qmHeadline.createMany({
        data: unique.slice(i, i + 200),
        skipDuplicates: true,
      });
      inserted += res.count;
    }
  } catch (e: unknown) {
    console.warn(
      `  [HEADLINES] insert failed: ${e instanceof Error ? e.message : String(e)}`
    );
  }
  return { fetched: items.length, inserted };
}

/** Recent stored headlines, newest first. */
export async function getRecentHeadlines(limit = 200): Promise<
  Array<{ id: string; source: string; title: string; url: string; publishedAt: Date | null; firstSeenAt: Date; tagsJson: string | null }>
> {
  try {
    const rows = await db.qmHeadline.findMany({
      orderBy: { firstSeenAt: "desc" },
      take: limit,
      select: { id: true, source: true, title: true, url: true, publishedAt: true, firstSeenAt: true, tagsJson: true },
    });
    return rows;
  } catch {
    return [];
  }
}
