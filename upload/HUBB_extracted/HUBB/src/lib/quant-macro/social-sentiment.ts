// ─── Social media sentiment for Quant Macro ───────────────────────────────
//
// Standalone social-media sentiment panel (NOT in the composite — used as an
// A/B test signal alongside the Fear & Greed pillar). Fetches posts from 5
// free / token-gated social sources, classifies each post as bullish /
// bearish / neutral using the same keyword lists as news.ts, and aggregates
// into:
//
//   - overall score (-1 to +1)
//   - bullish / bearish / neutral %
//   - per-currency breakdown (8 currencies)
//   - top 10 bullish + top 10 bearish posts by engagement
//   - per-platform counts (so the UI can show which sources are active)
//
// Sources (v2 — RSS-first strategy):
//   1. Reddit — switched from /r/{sub}.json (heavily blocked, returns 404 from
//      sandbox server IPs) to /r/{sub}/.rss which is the same feed format
//      feed-readers use and is far less aggressively blocked.
//   2. StockTwits — JSON API first, HTML page scrape fallback (cheerio).
//   3. Twitter/X via Apify actor apidojo/tweet-scraper — needs
//      APIFY_API_TOKEN. If missing, returns empty array + warning.
//   4. Forex Factory — switched from HTML scrape to /rss.php + USD-focused
//      rss.php?c=4 (less aggressively blocked than the forum root HTML).
//   5. TradingView — switched from /feed/ideas/ (JS-rendered, returns 404)
//      to /blog/feed/ which is the public blog RSS and works reliably.
//
// All network calls are wrapped in try/catch with a 3-second timeout per URL
// variant — one dead source never crashes the panel. Errors are collected
// into `errors[]` and surfaced to the UI, with the FINAL URL tried + the
// HTTP status code so the user can debug what actually failed.

import Parser from "rss-parser";
import * as cheerio from "cheerio";
import { BULLISH_KEYWORDS, BEARISH_KEYWORDS, CURRENCY_KEYWORDS } from "./constants";

// ── HTTP headers ────────────────────────────────────────────────────────
//
// Reddit's JSON endpoint 403/404s requests that use a generic / unknown
// User-Agent. StockTwits' API 403s even browser UAs from sandbox IPs (the
// API now likely requires auth). Forex Factory + TradingView RSS feeds
// work with a full browser UA.
//
// We use the full browser UA for ALL requests now — the previous
// "research" UA was insufficient for Reddit's anti-bot filter.

const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

// rss-parser singleton — reused across all RSS sources for efficiency.
const rssParser = new Parser({
  timeout: 3000,
  headers: {
    "User-Agent": BROWSER_UA,
    Accept: "application/rss+xml, application/xml, text/xml, */*",
  },
});

// ── Types ─────────────────────────────────────────────────────────────────

export type Sentiment = "bullish" | "bearish" | "neutral";

export interface SentimentPost {
  platform: "reddit" | "stocktwits" | "twitter" | "forexfactory" | "tradingview";
  author: string;
  text: string;
  url?: string;
  sentiment: Sentiment;
  matched_keywords: string[];
  engagement: number; // score + comments + whatever numeric metric the source has
  currency?: string;
  timestamp?: string;
}

export interface PerCurrency {
  currency: string;
  score: number; // -1..+1
  mentions: number;
  sentiment: Sentiment;
}

export interface SocialSentimentResult {
  overall: {
    score: number; // -1..+1
    bullishPct: number; // 0..1
    bearishPct: number;
    neutralPct: number;
  };
  perCurrency: PerCurrency[];
  topBullish: SentimentPost[];
  topBearish: SentimentPost[];
  sources: Array<{ platform: string; posts: number }>;
  generatedAt: string;
  errors: string[];
}

// ── Helpers ──────────────────────────────────────────────────────────────

const CURRENCIES = ["USD", "EUR", "GBP", "JPY", "AUD", "CAD", "NZD", "CHF"];

function classify(text: string): { sentiment: Sentiment; matched: string[] } {
  const tl = text.toLowerCase();
  const matched: string[] = [];
  let bull = 0;
  let bear = 0;
  for (const k of BULLISH_KEYWORDS) {
    if (tl.includes(k)) {
      bull++;
      matched.push(k);
    }
  }
  for (const k of BEARISH_KEYWORDS) {
    if (tl.includes(k)) {
      bear++;
      matched.push(k);
    }
  }
  let sentiment: Sentiment = "neutral";
  if (bull > bear) sentiment = "bullish";
  else if (bear > bull) sentiment = "bearish";
  return { sentiment, matched };
}

function inferCurrency(text: string): string | undefined {
  const tl = text.toLowerCase();
  for (const { keyword, ccy } of CURRENCY_KEYWORDS) {
    if (tl.includes(keyword)) return ccy;
  }
  return undefined;
}

// ── fetch with a 3-second timeout ─────────────────────────────────────────
//
// AbortController-based timeout. The default 3-second timeout per URL variant
// keeps the overall panel snappy even if 4 sources each fail across 4 URL
// variants — worst case (4 × 5 × 4 × 3s) is ~60s in series, but the sources
// are fetched in parallel via Promise.all so the actual wait is ~12s.
async function fetchWithTimeout(
  url: string,
  opts: RequestInit = {},
  timeoutMs = 3000,
): Promise<Response> {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...opts, signal: controller.signal });
  } finally {
    clearTimeout(t);
  }
}

// Try a list of (url, headers) variants until one succeeds (status < 400).
// Returns the first successful Response + the URL that worked, or the LAST
// Response + last URL if all variants fail (so the caller can include the
// final URL + status code in its error message).
async function fetchWithFallbacks(
  variants: Array<{ url: string; headers: Record<string, string> }>,
  timeoutMs = 3000,
): Promise<{ res: Response; url: string; status: number }> {
  let last: Response | null = null;
  let lastUrl = "";
  let lastStatus = 0;
  for (const v of variants) {
    try {
      const res = await fetchWithTimeout(v.url, { headers: v.headers }, timeoutMs);
      last = res;
      lastUrl = v.url;
      lastStatus = res.status;
      if (res.status < 400) {
        return { res, url: v.url, status: res.status };
      }
    } catch {
      // Network error (DNS, abort, TCP reset) — try next variant.
      lastStatus = 0; // 0 = network-level failure
      continue;
    }
  }
  return {
    res: last ?? new Response(null, { status: 503 }),
    url: lastUrl,
    status: lastStatus,
  };
}

// ── Source 1: Reddit (RSS-first) ──────────────────────────────────────────
//
//   GET https://www.reddit.com/r/{sub}/.rss  (RSS 2.0 feed, less aggressively
//   blocked than /r/{sub}/.json — Reddit returns 404 to obscure the block on
//   the JSON endpoint from non-residential IPs, but the RSS endpoint is the
//   same feed format feed-readers use and is more permissive).
//
// We try 4 URL variants per subreddit IN ORDER until one returns HTTP 200:
//   1. https://www.reddit.com/r/{sub}/.rss                  (RSS feed root)
//   2. https://www.reddit.com/r/{sub}/hot/.rss              (hot posts RSS)
//   3. https://www.reddit.com/r/{sub}/.json                  (JSON fallback, with BROWSER_UA)
//   4. https://old.reddit.com/r/{sub}/.rss                  (old.reddit RSS)
//
// For RSS responses we use rss-parser to extract { title, link, pubDate,
// content / contentSnippet }. For JSON we use the existing parser path.

const REDDIT_SUBS = ["Forex", "wallstreetbets", "algotrading", "Daytrading", "economics"];

async function fetchReddit(): Promise<{ posts: SentimentPost[]; errors: string[] }> {
  const posts: SentimentPost[] = [];
  const errors: string[] = [];
  for (const sub of REDDIT_SUBS) {
    try {
      const variants = [
        {
          url: `https://www.reddit.com/r/${sub}/.rss`,
          headers: {
            "User-Agent": BROWSER_UA,
            Accept: "application/rss+xml, application/xml, text/xml, */*",
          },
        },
        {
          url: `https://www.reddit.com/r/${sub}/hot/.rss`,
          headers: {
            "User-Agent": BROWSER_UA,
            Accept: "application/rss+xml, application/xml, text/xml, */*",
          },
        },
        {
          url: `https://www.reddit.com/r/${sub}/.json?limit=25`,
          headers: {
            "User-Agent": BROWSER_UA,
            Accept: "application/json",
          },
        },
        {
          url: `https://old.reddit.com/r/${sub}/.rss`,
          headers: {
            "User-Agent": BROWSER_UA,
            Accept: "application/rss+xml, application/xml, text/xml, */*",
          },
        },
      ];

      // Try each variant — 2-second timeout per variant for Reddit (the
      // sub brevity matters; Reddit usually responds within 500ms or never).
      let worked = false;
      let usedUrl = "";
      let usedStatus = 0;
      let rssText: string | null = null;
      let json: any = null;
      let isRss = false;

      for (const v of variants) {
        try {
          const res = await fetchWithTimeout(v.url, { headers: v.headers }, 2000);
          usedUrl = v.url;
          usedStatus = res.status;
          if (res.status < 400) {
            const text = await res.text();
            // Detect RSS vs JSON — RSS starts with <?xml or <rss or <feed
            const trimmed = text.trimStart();
            if (trimmed.startsWith("{")) {
              try {
                json = JSON.parse(trimmed);
                worked = true;
              } catch {
                // Not valid JSON — keep iterating.
                continue;
              }
            } else if (trimmed.startsWith("<")) {
              rssText = text;
              isRss = true;
              worked = true;
            } else {
              // Unknown body shape — skip.
              continue;
            }
            if (worked) break;
          }
        } catch {
          // Network error — try next variant. Track lastStatus=0.
          usedStatus = 0;
          continue;
        }
      }

      if (!worked) {
        errors.push(
          `reddit r/${sub}: all URL variants failed (last tried: ${usedUrl || "n/a"} HTTP ${usedStatus || "network"})`,
        );
        continue;
      }

      let perSubPosts = 0;

      if (isRss && rssText) {
        // Parse RSS via rss-parser. Manual XML fallback if parser throws.
        try {
          const feed = await rssParser.parseString(rssText);
          const items = feed.items ?? [];
          for (const item of items) {
            const title = (item.title ?? "").toString();
            // contentSnippet strips HTML; fall back to content if missing.
            const snippet = (item.contentSnippet ?? item.content ?? "").toString();
            const text = `${title}${snippet ? "\n" + snippet : ""}`.trim();
            if (!text) continue;
            const { sentiment, matched } = classify(text);
            const currency = inferCurrency(text);
            perSubPosts++;
            posts.push({
              platform: "reddit",
              author: `r/${sub}`,
              text: text.slice(0, 360),
              url: item.link || undefined,
              sentiment,
              matched_keywords: matched,
              engagement: 0, // RSS doesn't expose score/comments reliably
              currency,
              timestamp: item.isoDate ?? item.pubDate,
            });
          }
        } catch {
          // rss-parser failed — try a simple regex fallback for <item> blocks.
          const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
          let im: RegExpExecArray | null;
          while ((im = itemRegex.exec(rssText)) !== null) {
            const block = im[1];
            const title =
              block.match(/<title><!\[CDATA\[([\s\S]*?)\]\]><\/title>/i)?.[1] ??
              block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ??
              "";
            const link = block.match(/<link>([\s\S]*?)<\/link>/i)?.[1]?.trim() ?? "";
            const desc =
              block.match(/<description><!\[CDATA\[([\s\S]*?)\]\]><\/description>/i)?.[1] ??
              block.match(/<description>([\s\S]*?)<\/description>/i)?.[1] ??
              "";
            const pub = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1]?.trim() ?? "";
            const text = `${title} ${desc.replace(/<[^>]+>/g, "")}`.trim();
            if (!text) continue;
            const { sentiment, matched } = classify(text);
            const currency = inferCurrency(text);
            perSubPosts++;
            posts.push({
              platform: "reddit",
              author: `r/${sub}`,
              text: text.slice(0, 360),
              url: link || undefined,
              sentiment,
              matched_keywords: matched,
              engagement: 0,
              currency,
              timestamp: pub,
            });
          }
        }
      } else if (json) {
        // JSON path — original /r/{sub}/.json shape.
        const children: any[] = json?.data?.children ?? [];
        for (const c of children) {
          const d = c?.data ?? {};
          const title: string = (d.title ?? "").toString();
          const body: string = (d.selftext ?? "").toString().slice(0, 280);
          const text = `${title}${body ? "\n" + body : ""}`.trim();
          if (!text) continue;
          const { sentiment, matched } = classify(text);
          const currency = inferCurrency(text);
          const engagement =
            (typeof d.score === "number" ? d.score : 0) +
            (typeof d.num_comments === "number" ? d.num_comments : 0);
          perSubPosts++;
          posts.push({
            platform: "reddit",
            author: `r/${sub} · u/${d.author ?? "unknown"}`,
            text: text.slice(0, 360),
            url: d.permalink ? `https://www.reddit.com${d.permalink}` : undefined,
            sentiment,
            matched_keywords: matched,
            engagement,
            currency,
            timestamp: d.created_utc
              ? new Date(d.created_utc * 1000).toISOString()
              : undefined,
          });
        }
      }

      if (perSubPosts > 0) {
        console.log(
          `[social-sentiment] reddit r/${sub}: ${perSubPosts} posts from ${isRss ? "RSS feed" : "JSON feed"} via ${usedUrl}`,
        );
      } else {
        errors.push(
          `reddit r/${sub}: feed fetched (HTTP ${usedStatus} via ${usedUrl}) but 0 posts extracted`,
        );
      }
    } catch (e: unknown) {
      errors.push(`reddit r/${sub}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { posts, errors };
}

// ── Source 2: StockTwits (JSON API → HTML scrape fallback) ───────────────
//
//   GET https://api.stocktwits.com/api/streams/symbol/{SYMBOL}.json
//
// StockTwits' public API has been increasingly aggressive on UA-based
// filtering and now frequently 403s even with a browser UA from non-
// residential IPs. We try the JSON API first; if that fails we fall back
// to scraping the symbol HTML page (https://stocktwits.com/symbol/{SYM})
// via cheerio to extract message-body + author nodes. If both fail, we
// gracefully skip with a clear "API may now require authentication" note.

const STOCKTWITS_SYMBOLS = ["EURUSD", "GBPUSD", "USDJPY", "AUDUSD", "USDCAD"];

async function fetchStockTwits(): Promise<{ posts: SentimentPost[]; errors: string[] }> {
  const posts: SentimentPost[] = [];
  const errors: string[] = [];
  for (const sym of STOCKTWITS_SYMBOLS) {
    try {
      // Variant 1: JSON API with browser UA.
      const apiUrl = `https://api.stocktwits.com/api/streams/symbol/${sym}.json`;
      let res: Response | null = null;
      let usedUrl = "";
      let usedStatus = 0;
      try {
        res = await fetchWithTimeout(
          apiUrl,
          { headers: { "User-Agent": BROWSER_UA, Accept: "application/json" } },
          3000,
        );
        usedUrl = apiUrl;
        usedStatus = res.status;
      } catch {
        // Network error — fall through to HTML scrape.
        res = null;
        usedStatus = 0;
      }

      if (res && res.ok) {
        const json: any = await res.json();
        const msgs: any[] = json?.messages ?? [];
        for (const m of msgs) {
          const body: string = (m?.body ?? "").toString();
          if (!body) continue;
          const { sentiment, matched } = classify(body);
          const currency = sym.length >= 6
            ? `${sym.slice(0, 3)}${sym.slice(3, 6)}`.match(/[A-Z]{3}/g)?.[0] ?? inferCurrency(body)
            : inferCurrency(body);
          posts.push({
            platform: "stocktwits",
            author: `@${m?.user?.username ?? "unknown"}`,
            text: body.slice(0, 360),
            url: m?.id ? `https://stocktwits.com/message/${m.id}` : undefined,
            sentiment,
            matched_keywords: matched,
            engagement: (m?.conversation?.replies ?? 0) as number,
            currency,
            timestamp: m?.created_at,
          });
        }
        if (msgs.length > 0) {
          console.log(`[social-sentiment] stocktwits $${sym}: ${msgs.length} posts from JSON API via ${usedUrl}`);
        }
        continue;
      }

      // Variant 2: HTML scrape fallback via cheerio.
      const htmlUrl = `https://stocktwits.com/symbol/${sym}`;
      let htmlRes: Response | null = null;
      try {
        htmlRes = await fetchWithTimeout(
          htmlUrl,
          {
            headers: {
              "User-Agent": BROWSER_UA,
              Accept: "text/html,application/xhtml+xml",
              "Accept-Language": "en-US,en;q=0.9",
            },
          },
          3000,
        );
        usedUrl = htmlUrl;
        usedStatus = htmlRes.status;
      } catch {
        usedStatus = 0;
      }

      if (htmlRes && htmlRes.ok) {
        const html = await htmlRes.text();
        const $ = cheerio.load(html);
        // StockTwits renders messages inside <div class="message-body"> with
        // the author in <a class="message-avatar-name">. These class names
        // change periodically — if either selector matches 0 nodes we treat
        // the scrape as a soft failure and skip.
        const bodies = $(".message-body").toArray();
        const authors = $(".message-avatar-name").toArray();
        let perSymPosts = 0;
        bodies.forEach((b, i) => {
          const bodyText = $(b).text().trim();
          if (!bodyText) return;
          const author = authors[i] ? $(authors[i]).text().trim() : "unknown";
          const { sentiment, matched } = classify(bodyText);
          const currency = inferCurrency(bodyText) ?? sym.slice(0, 3);
          perSymPosts++;
          posts.push({
            platform: "stocktwits",
            author: `@${author}`,
            text: bodyText.slice(0, 360),
            sentiment,
            matched_keywords: matched,
            engagement: 0,
            currency,
          });
        });
        if (perSymPosts > 0) {
          console.log(`[social-sentiment] stocktwits $${sym}: ${perSymPosts} posts from HTML scrape via ${usedUrl}`);
        } else {
          errors.push(
            `stocktwits $${sym}: HTML scrape returned 0 messages (HTTP ${usedStatus} via ${usedUrl}) — page layout may have changed`,
          );
        }
        continue;
      }

      // Both variants failed — gracefully skip with a clear note.
      if (usedStatus === 403 || usedStatus === 401) {
        errors.push(
          `stocktwits $${sym}: API may now require authentication (gracefully skipped) — last tried: ${usedUrl || "n/a"} HTTP ${usedStatus || "network"}`,
        );
      } else {
        errors.push(
          `stocktwits $${sym}: all variants failed — last tried: ${usedUrl || "n/a"} HTTP ${usedStatus || "network"}`,
        );
      }
    } catch (e: unknown) {
      errors.push(`stocktwits $${sym}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { posts, errors };
}

// ── Source 3: Twitter/X via Apify ─────────────────────────────────────────
//
// Calls the apidojo/tweet-scraper actor in sync mode. If APIFY_API_TOKEN is
// unset, returns empty array + warning (does NOT throw — the other sources
// still produce posts).

const TWITTER_QUERIES = [
  "$EURUSD",
  "$GBPUSD",
  "$USDJPY",
  "$AUDUSD",
  "Fed rate hike",
  "inflation data",
  "risk on",
  "carry trade",
];

async function fetchTwitter(): Promise<{ posts: SentimentPost[]; errors: string[] }> {
  const token = process.env.APIFY_API_TOKEN;
  if (!token) {
    return {
      posts: [],
      errors: ["twitter: APIFY_API_TOKEN not set — Twitter sentiment disabled (other sources still active)"],
    };
  }
  const posts: SentimentPost[] = [];
  const errors: string[] = [];
  try {
    const url =
      "https://api.apify.com/v2/acts/apidojo~tweet-scraper/run-sync-get-dataset-items" +
      `?token=${encodeURIComponent(token)}&timeout=60`;
    const res = await fetchWithTimeout(
      url,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          searchTerms: TWITTER_QUERIES,
          maxItems: 50,
          sort: "Latest",
        }),
      },
      55000,
    );
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      errors.push(`twitter apify: HTTP ${res.status} ${txt.slice(0, 200)}`);
      return { posts, errors };
    }
    const json: any = await res.json();
    const items: any[] = Array.isArray(json) ? json : [];
    for (const t of items) {
      const text: string = (t?.text ?? t?.full_text ?? "").toString();
      if (!text) continue;
      const { sentiment, matched } = classify(text);
      const currency = inferCurrency(text);
      posts.push({
        platform: "twitter",
        author: `@${t?.author?.userName ?? t?.user?.screen_name ?? "unknown"}`,
        text: text.slice(0, 360),
        url: t?.url ?? (t?.id ? `https://twitter.com/i/web/status/${t.id}` : undefined),
        sentiment,
        matched_keywords: matched,
        engagement:
          (t?.likeCount ?? t?.favorite_count ?? 0) +
          (t?.retweetCount ?? t?.retweet_count ?? 0),
        currency,
        timestamp: t?.createdAt ?? t?.created_at,
      });
    }
    if (posts.length > 0) {
      console.log(`[social-sentiment] twitter apify: ${posts.length} posts fetched`);
    }
  } catch (e: unknown) {
    errors.push(`twitter apify: ${e instanceof Error ? e.message : String(e)}`);
  }
  return { posts, errors };
}

// ── Source 4: Forex Factory (RSS) ──────────────────────────────────────────
//
//   GET https://www.forexfactory.com/rss.php          (main news feed)
//   GET https://www.forexfactory.com/rss.php?c=4      (USD-focused)
//
// Forex Factory exposes an RSS feed that's much less aggressively blocked
// than the forum root HTML. We try the main feed first, then the USD-focused
// feed, then the HTML /news/ page as a last-resort fallback. RSS items
// expose title + link + pubDate; we classify each title by keyword.

async function fetchForexFactory(): Promise<{ posts: SentimentPost[]; errors: string[] }> {
  const posts: SentimentPost[] = [];
  const errors: string[] = [];
  try {
    const variants = [
      {
        url: "https://www.forexfactory.com/rss.php",
        headers: {
          "User-Agent": BROWSER_UA,
          Accept: "application/rss+xml, application/xml, text/xml, */*",
          "Accept-Language": "en-US,en;q=0.9",
        },
      },
      {
        url: "https://www.forexfactory.com/rss.php?c=4",
        headers: {
          "User-Agent": BROWSER_UA,
          Accept: "application/rss+xml, application/xml, text/xml, */*",
          "Accept-Language": "en-US,en;q=0.9",
        },
      },
      {
        url: "https://www.forexfactory.com/news/",
        headers: {
          "User-Agent": BROWSER_UA,
          Accept: "text/html,application/xhtml+xml",
          "Accept-Language": "en-US,en;q=0.9",
        },
      },
    ];

    const { res, url: usedUrl, status: usedStatus } = await fetchWithFallbacks(variants, 3000);
    if (!res.ok) {
      if (usedStatus === 403) {
        errors.push(`forexfactory: HTTP 403 — server IP blocked (gracefully skipped) — last tried: ${usedUrl}`);
      } else if (usedStatus === 0) {
        errors.push(`forexfactory: network failure (gracefully skipped) — last tried: ${usedUrl || "n/a"}`);
      } else {
        errors.push(`forexfactory: HTTP ${usedStatus} — last tried: ${usedUrl || "n/a"}`);
      }
      return { posts, errors };
    }

    const text = await res.text();
    const trimmed = text.trimStart();
    if (trimmed.startsWith("<")) {
      // RSS feed — parse with rss-parser.
      try {
        const feed = await rssParser.parseString(text);
        const items = feed.items ?? [];
        for (const item of items) {
          const title = (item.title ?? "").toString();
          if (!title) continue;
          // Extract a snippet from content if available.
          const snippet = (item.contentSnippet ?? item.content ?? "").toString();
          const combined = `${title} ${snippet}`.trim();
          const currency = inferCurrency(combined);
          // Skip items that don't mention any currency — keeps the per-
          // currency breakdown meaningful.
          if (!currency) continue;
          const { sentiment, matched } = classify(combined);
          posts.push({
            platform: "forexfactory",
            author: "Forex Factory news",
            text: title.slice(0, 360),
            url: item.link || usedUrl,
            sentiment,
            matched_keywords: matched,
            engagement: 0,
            currency,
            timestamp: item.isoDate ?? item.pubDate,
          });
        }
        if (posts.length > 0) {
          console.log(`[social-sentiment] forexfactory: ${posts.length} posts from RSS via ${usedUrl}`);
        } else {
          errors.push(`forexfactory: RSS fetched (HTTP ${usedStatus} via ${usedUrl}) but 0 currency-keyword items matched`);
        }
      } catch (e: unknown) {
        errors.push(`forexfactory: RSS parse failed — ${e instanceof Error ? e.message : String(e)} (via ${usedUrl})`);
      }
    } else {
      // HTML fallback — try the existing thread-title regex.
      const titleRegex = /<a[^>]*href="[^"]*showthread\.php[^"]*"[^>]*>([^<]{15,200})<\/a>/gi;
      let m: RegExpExecArray | null;
      while ((m = titleRegex.exec(text)) !== null) {
        const raw = m[1]
          .replace(/&amp;/g, "&")
          .replace(/&lt;/g, "<")
          .replace(/&gt;/g, ">")
          .replace(/&quot;/g, '"')
          .replace(/&#039;/g, "'")
          .replace(/&nbsp;/g, " ")
          .trim();
        if (!raw) continue;
        const currency = inferCurrency(raw);
        if (!currency) continue;
        const { sentiment, matched } = classify(raw);
        posts.push({
          platform: "forexfactory",
          author: "Forex Factory forum",
          text: raw.slice(0, 360),
          url: usedUrl,
          sentiment,
          matched_keywords: matched,
          engagement: 0,
          currency,
        });
      }
      if (posts.length > 0) {
        console.log(`[social-sentiment] forexfactory: ${posts.length} posts from HTML scrape via ${usedUrl}`);
      } else {
        errors.push(`forexfactory: HTML fetched (HTTP ${usedStatus} via ${usedUrl}) but 0 thread titles matched`);
      }
    }
  } catch (e: unknown) {
    errors.push(`forexfactory: ${e instanceof Error ? e.message : String(e)}`);
  }
  return { posts, errors };
}

// ── Source 5: TradingView (blog RSS) ──────────────────────────────────────
//
//   GET https://www.tradingview.com/blog/feed/  (public blog RSS 2.0)
//
// TradingView's idea feed (/feed/ideas/) is JS-rendered and returns 404 to
// non-browser UAs. The blog RSS feed is the standard WordPress-style feed
// and works reliably. These are TradingView blog posts (announcements,
// market commentary) rather than user ideas — but they're still useful
// sentiment signals (e.g. "Bitcoin breaks above $50k" is bullish).

async function fetchTradingView(): Promise<{ posts: SentimentPost[]; errors: string[] }> {
  const posts: SentimentPost[] = [];
  const errors: string[] = [];
  try {
    const variants = [
      {
        url: "https://www.tradingview.com/blog/feed/",
        headers: {
          "User-Agent": BROWSER_UA,
          Accept: "application/rss+xml, application/xml, text/xml, */*",
        },
      },
      {
        url: "https://www.tradingview.com/feed/ideas/",
        headers: {
          "User-Agent": BROWSER_UA,
          Accept: "application/rss+xml, application/xml, text/xml, */*",
        },
      },
    ];

    const { res, url: usedUrl, status: usedStatus } = await fetchWithFallbacks(variants, 3000);
    if (!res.ok) {
      errors.push(`tradingview: feed unreachable — last tried: ${usedUrl || "n/a"} HTTP ${usedStatus || "network"}`);
      return { posts, errors };
    }

    const xml = await res.text();
    try {
      const feed = await rssParser.parseString(xml);
      const items = feed.items ?? [];
      for (const item of items) {
        const title = (item.title ?? "").toString();
        const snippet = (item.contentSnippet ?? item.content ?? "").toString();
        const combined = `${title} ${snippet}`.trim();
        if (!combined) continue;
        // Don't require a currency match for TradingView blog posts — they're
        // macro-level commentary that informs overall sentiment regardless
        // of which currency is mentioned. Use inferCurrency only for tagging.
        const currency = inferCurrency(combined);
        const { sentiment, matched } = classify(combined);
        posts.push({
          platform: "tradingview",
          author: "TradingView blog",
          text: combined.slice(0, 360),
          url: item.link || usedUrl,
          sentiment,
          matched_keywords: matched,
          engagement: 0,
          currency,
          timestamp: item.isoDate ?? item.pubDate,
        });
      }
      if (posts.length > 0) {
        console.log(`[social-sentiment] tradingview: ${posts.length} posts from blog RSS via ${usedUrl}`);
      } else {
        errors.push(`tradingview: RSS fetched (HTTP ${usedStatus} via ${usedUrl}) but 0 posts extracted`);
      }
    } catch (e: unknown) {
      // rss-parser failed — try a manual <item> regex fallback.
      const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
      let im: RegExpExecArray | null;
      let fallbackPosts = 0;
      while ((im = itemRegex.exec(xml)) !== null) {
        const block = im[1];
        const title =
          block.match(/<title><!\[CDATA\[([\s\S]*?)\]\]><\/title>/i)?.[1] ??
          block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ??
          "";
        const link = block.match(/<link>([\s\S]*?)<\/link>/i)?.[1]?.trim() ?? "";
        const desc =
          block.match(/<description><!\[CDATA\[([\s\S]*?)\]\]><\/description>/i)?.[1] ??
          block.match(/<description>([\s\S]*?)<\/description>/i)?.[1] ??
          "";
        const pub = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1]?.trim() ?? "";
        const text = `${title} ${desc.replace(/<[^>]+>/g, "")}`.trim();
        if (!text) continue;
        const { sentiment, matched } = classify(text);
        const currency = inferCurrency(text);
        fallbackPosts++;
        posts.push({
          platform: "tradingview",
          author: "TradingView blog",
          text: text.slice(0, 360),
          url: link || undefined,
          sentiment,
          matched_keywords: matched,
          engagement: 0,
          currency,
          timestamp: pub,
        });
      }
      if (fallbackPosts > 0) {
        console.log(`[social-sentiment] tradingview: ${fallbackPosts} posts from RSS regex fallback via ${usedUrl}`);
      } else {
        errors.push(`tradingview: RSS parse failed and regex fallback found 0 items (HTTP ${usedStatus} via ${usedUrl}) — ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  } catch (e: unknown) {
    errors.push(`tradingview: ${e instanceof Error ? e.message : String(e)}`);
  }
  return { posts, errors };
}

// ── Aggregation ──────────────────────────────────────────────────────────

function aggregate(allPosts: SentimentPost[]): SocialSentimentResult {
  const total = allPosts.length || 1;
  let bull = 0;
  let bear = 0;
  let neut = 0;
  for (const p of allPosts) {
    if (p.sentiment === "bullish") bull++;
    else if (p.sentiment === "bearish") bear++;
    else neut++;
  }
  const score = (bull - bear) / total; // -1..+1

  const perCurMap = new Map<string, { bull: number; bear: number; neut: number; mentions: number }>();
  for (const c of CURRENCIES) perCurMap.set(c, { bull: 0, bear: 0, neut: 0, mentions: 0 });
  for (const p of allPosts) {
    if (!p.currency) continue;
    const entry = perCurMap.get(p.currency);
    if (!entry) continue;
    entry.mentions++;
    if (p.sentiment === "bullish") entry.bull++;
    else if (p.sentiment === "bearish") entry.bear++;
    else entry.neut++;
  }
  const perCurrency: PerCurrency[] = [];
  for (const [ccy, e] of perCurMap.entries()) {
    if (e.mentions === 0) {
      perCurrency.push({ currency: ccy, score: 0, mentions: 0, sentiment: "neutral" });
      continue;
    }
    const cscore = (e.bull - e.bear) / e.mentions;
    perCurrency.push({
      currency: ccy,
      score: Math.round(cscore * 1000) / 1000,
      mentions: e.mentions,
      sentiment: cscore > 0.05 ? "bullish" : cscore < -0.05 ? "bearish" : "neutral",
    });
  }

  // Top posts by engagement (sentiment-aware)
  const topBullish = [...allPosts]
    .filter((p) => p.sentiment === "bullish")
    .sort((a, b) => b.engagement - a.engagement)
    .slice(0, 10);
  const topBearish = [...allPosts]
    .filter((p) => p.sentiment === "bearish")
    .sort((a, b) => b.engagement - a.engagement)
    .slice(0, 10);

  const platformCounts = new Map<string, number>();
  for (const p of allPosts) {
    platformCounts.set(p.platform, (platformCounts.get(p.platform) ?? 0) + 1);
  }
  const sources = Array.from(platformCounts.entries())
    .map(([platform, n]) => ({ platform, posts: n }))
    .sort((a, b) => b.posts - a.posts);

  return {
    overall: {
      score: Math.round(score * 1000) / 1000,
      bullishPct: Math.round((bull / total) * 1000) / 1000,
      bearishPct: Math.round((bear / total) * 1000) / 1000,
      neutralPct: Math.round((neut / total) * 1000) / 1000,
    },
    perCurrency,
    topBullish,
    topBearish,
    sources,
    generatedAt: new Date().toISOString(),
    errors: [],
  };
}

// ── Public entrypoint ─────────────────────────────────────────────────────

export async function runSocialSentiment(): Promise<SocialSentimentResult> {
  const errors: string[] = [];
  const allPosts: SentimentPost[] = [];

  const [reddit, stocktwits, twitter, ff, tv] = await Promise.all([
    fetchReddit(),
    fetchStockTwits(),
    fetchTwitter(),
    fetchForexFactory(),
    fetchTradingView(),
  ]);

  for (const { posts, errors: srcErrors } of [reddit, stocktwits, twitter, ff, tv]) {
    allPosts.push(...posts);
    errors.push(...srcErrors);
  }

  const result = aggregate(allPosts);
  result.errors = errors;
  return result;
}

export default runSocialSentiment;
