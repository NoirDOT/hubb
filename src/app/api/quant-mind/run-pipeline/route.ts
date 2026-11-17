import { NextResponse } from "next/server";
import { runFullPipeline } from "@/lib/quant-mind/engine";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 600; // 10 min for full pipeline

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

  // ── Rate limit: 5/min per IP (full pipeline = crawl + extract + report) ─
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anonymous";
  const rl = rateLimit(`post:run-pipeline:${ip}`, 5);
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
    const body = await req
      .json()
      .catch(() => ({}) as { categories?: string[] });
    const categories = Array.isArray(body?.categories)
      ? body.categories
      : undefined;

    const result = await runFullPipeline(categories);
    return NextResponse.json({
      ok: true,
      newArticles: result.articles.length,
      totalIdeas: result.ideas.length,
      reportId: result.report.report_id ?? result.report.id,
      message: `Pipeline complete. ${result.articles.length} articles, ${result.ideas.length} ideas, report ${result.report.report_id ?? result.report.id}.`,
    });
  } catch (e: unknown) {
    return NextResponse.json(
      { ok: false, error: (e instanceof Error ? e.message : undefined) },
      { status: 500 }
    );
  }
}
