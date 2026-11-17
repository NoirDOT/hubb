import { NextResponse } from "next/server";
import { runMacroPipeline } from "@/lib/quant-macro/engine";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 120; // 2 minutes — force-refresh hits FRED live

/**
 * POST /api/quant-macro/refresh-fred
 *
 * Force-refreshes the FRED economic data (policy rates, CPI, GDP,
 * unemployment, yield curve, HY OAS) by bypassing the 6h cache and
 * re-fetching all series live from the FRED API, then re-runs the full
 * macro pipeline so the snapshot reflects the latest data.
 *
 * Use this after a FOMC decision (or any central bank rate change) to
 * update the policy rate immediately instead of waiting for the 6h
 * cache TTL to expire.
 *
 * Requires FRED_API_KEY in .env (free at https://fredaccount.stlouisfed.org/apikeys).
 */
export async function POST(req: Request) {
  // Auth gate
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }

  // Rate limit: 3/min per IP (force-refresh is heavier than cached runs)
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anonymous";
  const rl = rateLimit(`post:refresh-fred:${ip}`, 3);
  if (!rl.ok) {
    return NextResponse.json(
      { error: "Rate limit exceeded. Retry shortly." },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) },
      }
    );
  }

  // Check FRED_API_KEY presence upfront so we can give a clear error
  if (!process.env.FRED_API_KEY) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "FRED_API_KEY not set in .env. Cannot force-refresh FRED data without a key. " +
          "Get a free key at https://fredaccount.stlouisfed.org/apikeys, add it to .env, " +
          "restart the dev server, then call this endpoint again.",
      },
      { status: 400 }
    );
  }

  try {
    const result = await (runMacroPipeline as any)({ forceFredRefresh: true });
    return NextResponse.json({
      ok: true,
      source: result.source,
      runId: result.runId,
      timestamp: result.payload.timestamp,
      regime: result.payload.regime?.regime_label,
      fredRefreshed: true,
      message: `FRED data force-refreshed + macro pipeline re-run. Regime: ${result.payload.regime?.regime_label}.`,
    });
  } catch (e: unknown) {
    return NextResponse.json(
      { ok: false, error: (e instanceof Error ? e.message : "FRED refresh failed") },
      { status: 500 }
    );
  }
}
