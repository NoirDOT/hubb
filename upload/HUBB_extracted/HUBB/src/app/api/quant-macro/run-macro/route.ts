import { NextResponse } from "next/server";
import { runMacroPipeline } from "@/lib/quant-macro/engine";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 120; // 2 minutes for macro pipeline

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

  // ── Rate limit: 5/min per IP (full macro pipeline — fetchers + classify) ─
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anonymous";
  const rl = rateLimit(`post:run-macro:${ip}`, 5);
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
    const result = await runMacroPipeline();
    return NextResponse.json({
      ok: true,
      source: result.source,
      runId: result.runId,
      timestamp: result.payload.timestamp,
      regime: result.payload.regime?.regime_label,
      message: `Macro pipeline complete. Regime: ${result.payload.regime?.regime_label}, ${result.payload.news?.length || 0} news items, ${result.payload.calendar?.length || 0} calendar events.`,
    });
  } catch (e: unknown) {
    return NextResponse.json(
      { ok: false, error: (e instanceof Error ? e.message : "Macro pipeline failed") },
      { status: 500 }
    );
  }
}
