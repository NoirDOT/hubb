// ─── Central-bank commentary tracker v0 (Federal Reserve) ─────────────────────
//
// The one missing CognitionMacro model with no paid-data blocker: a stored,
// point-in-time record of Fed statements / minutes / speeches / testimony,
// each labelled hawk/dove. Sources are the Fed's official RSS feeds
// (press_all.xml + speeches.xml), fetched through the same rss-parser the
// news pipeline uses. Text comes from the press-release / speech page itself.
//
// Scoring is LLM-as-measurement: callLLMPrompt returns a hawk/dove score in
// [-2, +2] with a one-sentence evidence quote. It NEVER produces advice —
// the row is a labelled document, and the payoff later is measured: score
// shifts vs subsequent 2Y moves. If the LLM is unavailable, rows stay
// "pending" and nothing is faked.
//
// Ingest runs from the weekly macro-layer job (5-min budget, 3 scorings per
// run). Bank coverage expands only when an equivalent official feed is
// confirmed (ECB/BoE/BoJ publish calendars, not clean machine-readable
// speech feeds — documented in docs/ideas-for-improvement/07).

import Parser from "rss-parser";
import { db } from "@/lib/db";
import { callLLMPrompt } from "@/lib/ai/llm-router";

const FED_FEEDS: Array<{ url: string; kinds: string[] }> = [
  { url: "https://www.federalreserve.gov/feeds/press_all.xml", kinds: ["statement", "minutes"] },
  { url: "https://www.federalreserve.gov/feeds/speeches.xml", kinds: ["speech"] },
];

const parser = new Parser({
  headers: { Accept: "application/rss+xml, application/xml, text/xml, */*" },
  timeout: 15000,
});

/** Pure: speech titles are "Bowman, Opening Remarks" — speaker before comma. */
export function parseSpeakerFromTitle(title: string, kind: string): string | null {
  if (kind === "speech" || kind === "testimony") {
    const m = /^([A-Z][a-zA-Z'’-]+),/.exec(title.trim());
    if (m) return m[1]!;
  }
  return null;
}

/** Pure: classify a Fed item from its link path. Null = not monetary-policy. */
export function classifyKindFromUrl(url: string): "statement" | "minutes" | "speech" | "testimony" | null {
  const u = url.toLowerCase();
  if (u.includes("/newsevents/speech/")) return "speech";
  if (u.includes("/newsevents/testimony/")) return "testimony";
  if (u.includes("/newsevents/pressreleases/monetary-policy")) {
    return u.includes("fomcminutes") || u.includes("minutes") ? "minutes" : "statement";
  }
  if (u.includes("fomcminutes") || u.includes("/minutes/")) return "minutes";
  return null;
}

/** Pure: strip scripts/styles/tags, collapse whitespace, cap length. */
export function extractTextFromHtml(html: string, maxChars = 8000): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxChars);
}

export interface CommentaryScore {
  score: number; // -2 .. +2
  confidence: number; // 0..100
  evidence: string;
}

export function clampScore(x: unknown): number {
  const n = typeof x === "number" && Number.isFinite(x) ? x : 0;
  return Math.round(Math.max(-2, Math.min(2, n)) * 100) / 100;
}

export function clampConfidence(x: unknown): number {
  const n = typeof x === "number" && Number.isFinite(x) ? x : 50;
  return Math.round(Math.max(0, Math.min(100, n)));
}

/**
 * Score one document with the LLM. Throws on parse failure so the caller can
 * mark the row unscoreable — a silent 0 would poison the speaker averages.
 */
export async function scoreCommentaryText(
  title: string,
  text: string
): Promise<CommentaryScore & { model: string }> {
  const prompt =
    `You are labelling a Federal Reserve document on a hawk/dove scale. This is a measurement task, not advice.\n\n` +
    `Score: -2 = clearly dovish (easing bias, growth/inflation downside concern), -1 = leaning dovish, ` +
    `0 = neutral/balanced, +1 = leaning hawkish, +2 = clearly hawkish (tightening bias, inflation concern).\n\n` +
    `Title: ${title}\n\nDocument:\n${text.slice(0, 6000)}\n\n` +
    `Reply with ONLY a JSON object: {"score": <number -2..2>, "confidence": <number 0..100>, ` +
    `"evidence": "<one short quote from the document that most drives the score>"}`;
  const content = await callLLMPrompt(prompt, { pool: "extraction", temperature: 0 });
  const m = /\{[\s\S]*\}/.exec(content);
  if (!m) throw new Error("no JSON in LLM reply");
  const parsed = JSON.parse(m[0]) as { score?: unknown; confidence?: unknown; evidence?: unknown };
  if (typeof parsed.score !== "number") throw new Error("score missing");
  return {
    score: clampScore(parsed.score),
    confidence: clampConfidence(parsed.confidence),
    evidence: typeof parsed.evidence === "string" ? parsed.evidence.slice(0, 300) : "",
    model: "llm-router:extraction",
  };
}

async function fetchArticleText(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; HUBB-macro-research)" },
    signal: AbortSignal.timeout(15000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`article HTTP ${res.status}`);
  return extractTextFromHtml(await res.text());
}

export interface IngestResult {
  scanned: number;
  inserted: number;
  skippedExisting: number;
  skippedNonMonetary: number;
  errors: number;
}

/** Ingest new monetary-policy documents from the Fed feeds. Never throws. */
export async function ingestFedCommentary(maxItems = 20): Promise<IngestResult> {
  const result: IngestResult = { scanned: 0, inserted: 0, skippedExisting: 0, skippedNonMonetary: 0, errors: 0 };
  for (const feed of FED_FEEDS) {
    try {
      const parsed = await parser.parseURL(feed.url);
      for (const item of parsed.items?.slice(0, maxItems) ?? []) {
        result.scanned++;
        const url = item.link ?? item.guid;
        if (!url) continue;
        const kind = classifyKindFromUrl(url);
        if (!kind) {
          result.skippedNonMonetary++;
          continue;
        }
        const publishedAt = item.isoDate ? new Date(item.isoDate) : new Date();
        const title = (item.title ?? url).trim();
        try {
          const existing = await db.qmCbComment.findUnique({ where: { url } });
          if (existing) {
            result.skippedExisting++;
            continue;
          }
          let text = "";
          try {
            text = await fetchArticleText(url);
          } catch {
            text = (item.contentSnippet ?? item.content ?? "").replace(/<[^>]+>/g, " ").trim();
          }
          if (!text || text.length < 80) {
            result.errors++;
            continue;
          }
          await db.qmCbComment.create({
            data: {
              bank: "FED",
              kind,
              title,
              url,
              speaker: parseSpeakerFromTitle(title, kind),
              publishedAt,
              text,
              status: "pending",
            },
          });
          result.inserted++;
        } catch {
          result.errors++;
        }
      }
    } catch {
      result.errors++;
    }
  }
  return result;
}

/** Score up to `limit` pending rows. LLM failures mark rows unscoreable only on hard parse errors. */
export async function scorePendingComments(limit = 3): Promise<{ scored: number; failed: number }> {
  let scored = 0;
  let failed = 0;
  const pending = await db.qmCbComment.findMany({
    where: { status: "pending" },
    orderBy: { publishedAt: "asc" },
    take: limit,
  });
  for (const row of pending) {
    try {
      const s = await scoreCommentaryText(row.title, row.text);
      await db.qmCbComment.update({
        where: { id: row.id },
        data: {
          score: s.score,
          confidence: s.confidence,
          model: s.model,
          scoredAt: new Date(),
          status: "scored",
        },
      });
      scored++;
    } catch {
      // Leave pending: a transient LLM outage must not burn the document.
      failed++;
    }
  }
  return { scored, failed };
}

export interface CommentarySummaryItem {
  publishedAt: string;
  kind: string;
  speaker: string | null;
  title: string;
  score: number | null;
  confidence: number | null;
  url: string;
}

export interface CommentarySummary {
  asof: string;
  windowDays: number;
  items: CommentarySummaryItem[];
  bySpeaker: Array<{ speaker: string; n: number; netScore: number | null; avgConfidence: number | null }>;
  bankNet: number | null;
  scoredCount: number;
  pendingCount: number;
}

/** Read-side summary for the Advisor panel. Never throws. */
export async function getCommentarySummary(windowDays = 45): Promise<CommentarySummary> {
  const since = new Date(Date.now() - windowDays * 86400000);
  const rows = await db.qmCbComment.findMany({
    where: { publishedAt: { gte: since } },
    orderBy: { publishedAt: "desc" },
    take: 60,
  });
  const items: CommentarySummaryItem[] = rows.map((r) => ({
    publishedAt: r.publishedAt.toISOString(),
    kind: r.kind,
    speaker: r.speaker,
    title: r.title,
    score: r.score,
    confidence: r.confidence,
    url: r.url,
  }));
  const speakerMap = new Map<string, { n: number; sum: number; scored: number; confSum: number }>();
  let netSum = 0;
  let netN = 0;
  for (const r of rows) {
    if (r.speaker && r.score != null) {
      const cur = speakerMap.get(r.speaker) ?? { n: 0, sum: 0, scored: 0, confSum: 0 };
      cur.n++;
      cur.scored++;
      cur.sum += r.score;
      cur.confSum += r.confidence ?? 0;
      speakerMap.set(r.speaker, cur);
    }
    if (r.score != null) {
      netSum += r.score;
      netN++;
    }
  }
  const bySpeaker = [...speakerMap.entries()]
    .map(([speaker, v]) => ({
      speaker,
      n: v.n,
      netScore: v.scored ? Math.round((v.sum / v.scored) * 100) / 100 : null,
      avgConfidence: v.scored ? Math.round(v.confSum / v.scored) : null,
    }))
    .sort((a, b) => (b.netScore ?? -9) - (a.netScore ?? -9));
  return {
    asof: new Date().toISOString(),
    windowDays,
    items,
    bySpeaker,
    bankNet: netN ? Math.round((netSum / netN) * 100) / 100 : null,
    scoredCount: rows.filter((r) => r.status === "scored").length,
    pendingCount: rows.filter((r) => r.status === "pending").length,
  };
}
