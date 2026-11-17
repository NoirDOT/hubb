import { NextResponse } from "next/server";
import { getAllArticles } from "@/lib/quant-mind/persist";
import { extractAllIdeas } from "@/lib/quant-mind/engine";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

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

  // ── Rate limit: 5/min per IP (bulk LLM extraction is very expensive) ───
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anonymous";
  const rl = rateLimit(`post:extract-all:${ip}`, 5);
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
    const articles = await getAllArticles();
    if (articles.length === 0) {
      return NextResponse.json({
        ok: false,
        error: "No articles in DB. Run /api/quant-mind/crawl first.",
      });
    }
    const result = await extractAllIdeas(articles);
    return NextResponse.json({
      ok: true,
      extractedCount: result.extractedCount,
      ideas: result.ideas,
    });
  } catch (e: unknown) {
    return NextResponse.json(
      { ok: false, error: (e instanceof Error ? e.message : undefined) },
      { status: 500 }
    );
  }
}
