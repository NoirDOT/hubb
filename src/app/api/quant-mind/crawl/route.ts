import { NextResponse } from "next/server";
import { crawlSources } from "@/lib/quant-mind/engine";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
// BATCH-QMIND: sampleArticles import removed — sample-data file was deleted; crawl returns whatever the live crawl produces.

export const dynamic = "force-dynamic";
export const maxDuration = 300; // up to 5 minutes for full crawl

export async function POST(req: Request) {
  // ── Auth gate (no-op when auth disabled) ────────────────────────────────
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }

  // ── Rate limit: 5/min per IP (RSS crawl is very expensive) ──────────────
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anonymous";
  const rl = rateLimit(`post:crawl:${ip}`, 5);
  if (!rl.ok) {
    return NextResponse.json(
      { error: "Rate limit exceeded. Retry shortly." },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) },
      }
    );
  }

  try {
    const body = await req.json().catch(() => ({}) as { categories?: string[] });
    const categories = Array.isArray(body?.categories) ? body.categories : undefined;

    const result = await crawlSources(categories);

    // BATCH-QMIND: sample-data fallback removed — DB is the single source of truth.
    // If the live crawl returned zero articles, return zero articles (the UI
    // already handles an empty feed gracefully).
    return NextResponse.json({
      ok: true,
      newCount: result.newCount,
      sourcesCrawled: result.sourcesCrawled,
      articles: result.articles,
      message: `Crawled ${result.sourcesCrawled} sources, found ${result.newCount} new articles.`,
    });
  } catch (e: unknown) {
    return NextResponse.json(
      {
        ok: false,
        error: (e instanceof Error ? e.message : "Crawl failed"),
        articles: [],
      },
      { status: 500 }
    );
  }
}
