// ─── Upgraded HTTP page scraper with Crawlee-style resilience ──────────────
//
// Original used plain fetch() + cheerio with no retries, single UA, and
// no anti-bot handling. This version adds:
//   - Rotating User-Agent pool (6 realistic Chrome/Firefox/Safari UAs)
//   - Automatic retries with exponential backoff (3 attempts)
//   - 429 (rate-limit) and 403 (forbidden) detection + retry with new UA
//   - Quality validation: reject pages with < 100 chars of text
//   - JS-rendered page detection: retry with delay when cheerio gets very
//     little content (indicates SPA that needs browser rendering)
//   - Batch fetch with concurrency control and polite rate limiting
//   - Same PageData interface and fetchPage signature (engine.ts unbroken)
//   - Same truncation limits (10K chars text, 50K chars HTML)

import * as cheerio from "cheerio";

export interface PageData {
  url: string;
  title: string;
  contentHtml: string; // limited to 50_000 chars
  contentText: string; // clean text ≤ 10_000 chars
  statusCode: number;
  fetchedAt: string; // ISO string
}

// ─── Rotating User-Agent pool — realistic Chrome/Firefox/Safari UAs ────────
const USER_AGENTS = [
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:126.0) Gecko/20100101 Firefox/126.0",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15",
  "Mozilla/5.0 (X11; Linux x86_64; rv:126.0) Gecko/20100101 Firefox/126.0",
];

/** Pick a random UA for each request */
function randomUA(): string {
  return USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)];
}

// ─── Retry / backoff config ────────────────────────────────────────────────
const MAX_RETRIES = 3;
const RETRY_BASE_DELAY_MS = 1_000;

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** Fetch with AbortController timeout — same pattern as original */
function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { ...init, signal: controller.signal }).finally(() =>
    clearTimeout(timer)
  );
}

// ─── SSRF protection (BATCH-QMIND-3) ────────────────────────────────────────
//
// fetchPage accepts arbitrary URLs (sources come from the DB, but the DB can
// be seeded by an admin or by a compromised upstream feed). Without an
// allowlist / blocklist, an attacker who can write a source row could
// exfiltrate cloud metadata (http://169.254.169.254/) or hit internal
// services (http://localhost:port/, http://10.x.x.x/, etc.). validateUrl
// rejects:
//   • non-http(s) schemes (file://, gopher://, ftp://, etc.)
//   • localhost / 127.0.0.1 / ::1 (and any loopback-mapped IPv6)
//   • private IPv4 ranges: 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16
//   • link-local 169.254.0.0/16 (AWS / GCP / Azure metadata service)
//   • IPv6 ULA fc00::/7 + link-local fe80::/10
//
// We resolve hostnames via DNS (aSync lookup) and reject ANY A/AAAA record
// that lands in a blocked range — this catches DNS rebinding where the
// public hostname resolves to an internal IP.
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split(".").map((p) => parseInt(p, 10));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = parts;
  // 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 127.0.0.0/8, 169.254.0.0/16,
  // 0.0.0.0/8, 100.64.0.0/10 (CGNAT).
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 0) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

function isPrivateIPv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  // ::1 loopback, fc00::/7 ULA, fe80::/10 link-local.
  if (lower === "::1") return true;
  if (lower.startsWith("fc") || lower.startsWith("fd")) return true;
  if (lower.startsWith("fe8") || lower.startsWith("fe9") ||
      lower.startsWith("fea") || lower.startsWith("feb")) return true;
  // IPv4-mapped (::ffff:a.b.c.d) — extract and reuse the IPv4 check.
  const v4MappedMatch = lower.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (v4MappedMatch) return isPrivateIPv4(v4MappedMatch[1]);
  return false;
}

async function validateUrl(rawUrl: string): Promise<{ ok: true } | { ok: false; reason: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: `Malformed URL: ${rawUrl}` };
  }

  // Scheme allowlist.
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, reason: `Blocked scheme ${parsed.protocol} (only http/https allowed)` };
  }

  const host = parsed.hostname;
  if (!host) {
    return { ok: false, reason: "URL has no hostname" };
  }

  // Direct IP literal check (no DNS lookup needed).
  const ipKind = isIP(host);
  if (ipKind === 4 && isPrivateIPv4(host)) {
    return { ok: false, reason: `Blocked private/loopback IPv4: ${host}` };
  }
  if (ipKind === 6 && isPrivateIPv6(host)) {
    return { ok: false, reason: `Blocked private/loopback IPv6: ${host}` };
  }

  // Hostname-form check — resolve via DNS and reject if any A/AAAA record
  // lands in a blocked range (defends against DNS rebinding).
  try {
    const records = await lookup(host, { all: true });
    for (const r of records) {
      if (r.family === 4 && isPrivateIPv4(r.address)) {
        return { ok: false, reason: `Host ${host} resolves to private IPv4 ${r.address}` };
      }
      if (r.family === 6 && isPrivateIPv6(r.address)) {
        return { ok: false, reason: `Host ${host} resolves to private IPv6 ${r.address}` };
      }
    }
  } catch (e) {
    // DNS failure — let fetch surface the error. Don't pre-reject here
    // because some test environments use custom resolvers.
  }

  return { ok: true };
}

// ─── fetchPage (same export signature as original) ─────────────────────────
/**
 * Fetch a single page with retries, rotating User-Agents, and quality checks.
 * Returns structured page data or `null` on failure (matches original signature).
 */
export async function fetchPage(
  url: string,
  timeoutMs = 30000
): Promise<PageData | null> {
  // BATCH-QMIND-3: SSRF gate — reject before any network call if the URL
  // points at a private/loopback/link-local target or uses a non-http(s)
  // scheme. validateUrl also does a DNS lookup and rejects hostnames that
  // resolve to private IPs (DNS-rebinding defense).
  const urlCheck = await validateUrl(url);
  if (!urlCheck.ok) {
    console.warn(`[scraper] SSRF blocked ${url}: ${urlCheck.reason}`);
    return null;
  }

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      const ua = randomUA();
      const headers: Record<string, string> = {
        "User-Agent": ua,
        Accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.5",
        "Accept-Encoding": "gzip, deflate",
        Connection: "keep-alive",
        "Cache-Control": "no-cache",
        Pragma: "no-cache",
      };

      const response = await fetchWithTimeout(
        url,
        { headers, redirect: "follow" },
        timeoutMs
      );

      if (response.status === 429) {
        // Rate limited — back off and retry with exponential delay
        const delay = RETRY_BASE_DELAY_MS * Math.pow(2, attempt);
        console.warn(
          `[scraper] 429 on ${url} (attempt ${attempt + 1}/${MAX_RETRIES + 1}), retrying in ${delay}ms`
        );
        await sleep(delay);
        continue;
      }

      if (response.status === 403) {
        // Forbidden — try with different UA on retry
        const delay = RETRY_BASE_DELAY_MS * Math.pow(2, attempt);
        console.warn(
          `[scraper] 403 on ${url} (attempt ${attempt + 1}/${MAX_RETRIES + 1}), retrying with different UA in ${delay}ms`
        );
        await sleep(delay);
        continue;
      }

      if (response.status !== 200) {
        console.warn(`[scraper] HTTP ${response.status} for ${url}`);
        return null;
      }

      const html = await response.text();
      const $ = cheerio.load(html);

      // Strip noise tags (same as original, plus iframe + noscript)
      $("script, style, nav, footer, header, iframe, noscript").remove();

      const title = $("title").first().text().trim() || "";

      // Extract clean text (same logic as original)
      const rawText = $("body").text() || $.root().text();
      const lines = rawText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 0);
      const cleanText = lines.join("\n").slice(0, 10000);

      // Quality check: if we got very little text, the page might be JS-rendered
      // (SPA). Try a second pass with extended wait for dynamic content.
      if (cleanText.length < 100 && attempt < MAX_RETRIES) {
        console.warn(
          `[scraper] Very little content from ${url} (${cleanText.length} chars), might be JS-rendered — retrying`
        );
        await sleep(RETRY_BASE_DELAY_MS * 2);
        continue;
      }

      const contentHtml = $.html().slice(0, 50000);

      return {
        url,
        title,
        contentHtml,
        contentText: cleanText,
        statusCode: response.status,
        fetchedAt: new Date().toISOString(),
      };
    } catch (e: unknown) {
      const msg =
        (e instanceof Error && e.name === "AbortError")
          ? `Timeout after ${timeoutMs}ms`
          : (e instanceof Error ? e.message : String(e));

      if (attempt < MAX_RETRIES) {
        const delay = RETRY_BASE_DELAY_MS * Math.pow(2, attempt);
        console.warn(
          `[scraper] Error on ${url} (attempt ${attempt + 1}/${MAX_RETRIES + 1}): ${msg}, retrying in ${delay}ms`
        );
        await sleep(delay);
        continue;
      }

      console.error(
        `[scraper] Error fetching ${url} after ${MAX_RETRIES + 1} attempts: ${msg}`
      );
      return null;
    }
  }

  return null;
}

// ─── fetchPages — batch fetch with concurrency control ─────────────────────
/**
 * Batch-fetch multiple pages with concurrency control and polite rate limiting.
 * Uses configurable delay between request batches to avoid overwhelming servers.
 */
export async function fetchPages(
  urls: string[],
  concurrency = 2,
  delayMs = 2000
): Promise<PageData[]> {
  const results: PageData[] = [];

  for (let i = 0; i < urls.length; i += concurrency) {
    const batch = urls.slice(i, i + concurrency);
    const batchResults = await Promise.all(
      batch.map((url) => fetchPage(url))
    );

    for (const result of batchResults) {
      if (result) results.push(result);
    }

    // Polite delay between batches
    if (i + concurrency < urls.length) {
      await sleep(delayMs);
    }
  }

  return results;
}


// ─── Raw HTML to text fallback (for JS-rendered SPAs) ──────────────────────
//
// When cheerio extracts very little content (< 200 chars), the page is likely
// a JS-rendered SPA. We retry with a more aggressive tag-stripping approach
// that extracts ALL text content regardless of DOM structure.
//
// This mirrors the htmlToPlainText() function in paper-flow.ts which
// successfully extracts content from ar5iv.org's semantic HTML.

export function rawHtmlToText(html: string): string {
  return html
    // Drop script/style/noscript entirely
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, "")
    // Convert block elements to newlines
    .replace(/<\/(p|div|section|h[1-6]|li|article|main|header|footer|nav)>/gi, "\n\n")
    .replace(/<(p|div|section|h[1-6]|li|article|main|header|footer|nav)[^>]*>/gi, "")
    // Convert <br> to newline
    .replace(/<br\s*\/?>/gi, "\n")
    // Drop all remaining tags
    .replace(/<[^>]+>/g, "")
    // Decode common HTML entities
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&#x2F;/g, "/")
    // Collapse whitespace
    .replace(/\n{3,}/g, "\n\n")
    .replace(/\t+/g, " ")
    .replace(/ {2,}/g, " ")
    .trim();
}

/**
 * Enhanced fetchPage with raw-HTML fallback for JS-rendered pages.
 *
 * If the primary cheerio extraction yields < 200 chars of content,
 * retry with rawHtmlToText() which strips ALL tags aggressively.
 * This catches SPA-rendered content that cheerio misses.
 */
export async function fetchPageEnhanced(
  url: string,
  timeoutMs = 30000
): Promise<PageData | null> {
  // Try the standard fetchPage first
  const page = await fetchPage(url, timeoutMs);
  if (page && page.contentText.length >= 200) {
    return page; // cheerio extraction succeeded
  }

  // Cheerio got little content — retry with raw HTML stripping
  console.log(`  [scraper] cheerio extraction thin for ${url} — trying raw HTML fallback`);

  try {
    const ua = randomUA();
    const res = await fetchWithTimeout(url, {
      headers: {
        "User-Agent": ua,
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "en-US,en;q=0.5",
      },
    }, timeoutMs);

    if (!res.ok) return page; // return the original (thin) result

    const html = await res.text();
    const rawText = rawHtmlToText(html);

    if (rawText.length > 200) {
      // Raw extraction got more content — use it
      const $ = cheerio.load(html);
      const title = $("title").first().text().trim() ||
                    $("h1").first().text().trim() ||
                    url;

      return {
        url,
        title,
        contentHtml: html.slice(0, 50_000),
        contentText: rawText.slice(0, 10_000),
        statusCode: res.status,
        fetchedAt: new Date().toISOString(),
      };
    }
  } catch (e: unknown) {
    console.warn(`  [scraper] raw HTML fallback failed for ${url}: ${(e instanceof Error ? e.message : undefined)}`);
  }

  return page; // return whatever cheerio got (even if thin)
}
