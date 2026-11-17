// ─── News RSS integration ───────────────────────────────────────────────────
//
// Faithful port of `fetch_news()` from macro_engine_v12.py (lines 488-536).
//
// Differences vs Python:
//   - Python uses xml.etree.ElementTree. We use `rss-parser` (already used
//     by the Quant Mind port — same pattern, same UA, same timeouts).
//   - Python uses `email.utils.parsedate_to_datetime` for relative_time.
//     We use `new Date(...)` with the same output format ("3m ago" etc).
//   - Same keyword lists (BULLISH_KEYWORDS, BEARISH_KEYWORDS,
//     HIGH_IMPACT_WORDS, CURRENCY_KEYWORDS) — see constants.ts.
//   - Same dedup-by-title key (lowercased, alphanumeric, first 55 chars).
//   - Same sort order: (impact != "High", relative_time).
//   - Same top-20 slice.

import Parser from "rss-parser";
import {
  BEARISH_KEYWORDS,
  BULLISH_KEYWORDS,
  CURRENCY_KEYWORDS,
  HIGH_IMPACT_WORDS,
  RSS_FEEDS,
} from "./constants";
import type { NewsItem } from "./types";

const USER_AGENT = "Mozilla/5.0 (compatible; MacroBiasBot/1.0)";

const parser = new Parser({
  headers: {
    "User-Agent": USER_AGENT,
    Accept: "application/rss+xml, application/xml, text/xml, */*",
    "Accept-Language": "en-US,en;q=0.5",
  },
  timeout: 15000,
  maxRedirects: 5,
});

// ─── infer_* helpers (port of Python lines 205-233) ──────────────────────

export function inferSentiment(
  title: string
): "Bullish" | "Bearish" | "Neutral" {
  const tl = title.toLowerCase();
  let bull = 0;
  let bear = 0;
  for (const k of BULLISH_KEYWORDS) if (tl.includes(k)) bull++;
  for (const k of BEARISH_KEYWORDS) if (tl.includes(k)) bear++;
  if (bull > bear) return "Bullish";
  if (bear > bull) return "Bearish";
  return "Neutral";
}

export function inferImpact(title: string): "High" | "Medium" {
  const tl = title.toLowerCase();
  for (const k of HIGH_IMPACT_WORDS) if (tl.includes(k)) return "High";
  return "Medium";
}

export function inferCurrency(title: string): string {
  const tl = title.toLowerCase();
  for (const { keyword, ccy } of CURRENCY_KEYWORDS) {
    if (tl.includes(keyword)) return ccy;
  }
  return "USD"; // Python default fallback
}

// ─── relative_time helper (port of Python lines 519-530) ─────────────────

function relativeTime(pub: string): string {
  if (!pub) return "";
  try {
    const dt = new Date(pub);
    if (isNaN(dt.getTime())) return "";
    const diffMin = Math.max(
      0,
      Math.floor((Date.now() - dt.getTime()) / 60000)
    );
    if (diffMin < 60) return `${diffMin}m ago`;
    if (diffMin < 1440) return `${Math.floor(diffMin / 60)}h ago`;
    return `${Math.floor(diffMin / 1440)}d ago`;
  } catch {
    return "";
  }
}

// ─── dedup key (port of Python lines 506-511) ─────────────────────────────

function dedupKey(title: string): string {
  return title
    .toLowerCase()
    .slice(0, 55)
    .replace(/[^a-z0-9]/g, "");
}

// ─── fetchNews ────────────────────────────────────────────────────────────

export async function fetchNews(): Promise<NewsItem[]> {
  const allItems: NewsItem[] = [];

  for (const { url, source } of RSS_FEEDS) {
    try {
      const feed = await parser.parseURL(url);
      // ── Array.isArray guard ───────────────────────────────────────────────
      // Some feeds (especially the new ones — WSJ, CNBC, BBC, Guardian,
      // DailyFX) can return non-standard responses (error object, HTML page,
      // empty body) which makes `feed.items` undefined or non-array. The
      // unguarded `for (const item of feed.items)` throws "items is not
      // iterable" and crashes the macro pipeline.
      const items = Array.isArray(feed?.items) ? feed.items : [];
      for (const item of items) {
        const title = (item.title || "").trim();
        const link = (item.link || "").trim();
        const pub = (item.isoDate || item.pubDate || "").trim();
        if (!title) continue;
        allItems.push({
          title,
          source,
          pub,
          link,
          sentiment: "Neutral" as NewsItem["sentiment"],
          impact: "Medium" as NewsItem["impact"],
          currency: "USD",
          relative_time: "",
        });
      }
    } catch (e: unknown) {
      console.warn(`  [NEWS] ${source}: ${(e instanceof Error ? e.message : String(e))}`);
    }
  }

  // Dedup by title key
  const filtered: NewsItem[] = [];
  const seen = new Set<string>();
  for (const item of allItems) {
    const key = dedupKey(item.title);
    if (key && seen.has(key)) continue;
    seen.add(key);

    item.sentiment = inferSentiment(item.title);
    item.impact = inferImpact(item.title);
    item.currency = inferCurrency(item.title);
    item.relative_time = relativeTime(item.pub ?? "");

    filtered.push(item);
  }

  // Sort: High impact first, then by relative_time
  filtered.sort((a, b) => {
    if (a.impact !== b.impact) {
      return a.impact === "High" ? -1 : 1;
    }
    // Tiebreak by recency — but relative_time strings ("3m ago","2h ago")
    // don't sort naturally. We translate to minutes via a small parser.
    return relMinutes(a.relative_time ?? "") - relMinutes(b.relative_time ?? "");
  });

  return filtered.slice(0, 20);
}

function relMinutes(s: string): number {
  if (!s) return Number.MAX_SAFE_INTEGER;
  const m = /^(\d+)(m|h|d) ago$/.exec(s);
  if (!m) return Number.MAX_SAFE_INTEGER;
  const n = Number(m[1]);
  if (m[2] === "m") return n;
  if (m[2] === "h") return n * 60;
  if (m[2] === "d") return n * 1440;
  return Number.MAX_SAFE_INTEGER;
}
