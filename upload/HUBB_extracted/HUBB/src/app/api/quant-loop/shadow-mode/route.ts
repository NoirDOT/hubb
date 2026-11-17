// ─── /api/quant-loop/shadow-mode — Shadow Mode API ──────────────────────────
//
// GET:  ?hypothesisId=<id>
//       Returns the current shadow run state + results (trades + summary +
//       promotion blockers). Status="stopped" with empty trades if no run
//       is active for that hypothesis.
//
// POST: { hypothesisId, action: "start" | "promote" | "stop" }
//       • "start"   → startShadowRun(hypothesisId)
//       • "promote" → promoteShadowToLive(hypothesisId)
//       • "stop"    → stopShadowRun(hypothesisId)
//
// Auth + rate limiting
// ─────────────────────
// GET is rate-limited per IP (30/min) — cheap read.
// POST is rate-limited per IP (10/min) — start/promote/stop all touch the DB
// and (for start) open a polling interval, so the cap is tighter.

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import {
  startShadowRun,
  stopShadowRun,
  getShadowResults,
  promoteShadowToLive,
} from "@/lib/quant-loop/shadow-mode";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

// ── GET: shadow results ──────────────────────────────────────────────────────

export async function GET(req: NextRequest) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }

  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "unknown";
  const rl = rateLimit(`get:quant-loop-shadow-mode:${ip}`, 30);
  if (!rl.ok) {
    return NextResponse.json(
      {
        error: `Rate limit: max 30 requests/minute. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.`,
      },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) },
      },
    );
  }

  try {
    const url = new URL(req.url);
    const hypothesisId = url.searchParams.get("hypothesisId");
    if (!hypothesisId) {
      return NextResponse.json(
        { error: "Missing required query param: hypothesisId" },
        { status: 400 },
      );
    }
    const results = getShadowResults(hypothesisId);
    return NextResponse.json({
      ...results,
      _source: "live",
    });
  } catch (e: unknown) {
    console.error("[/api/quant-loop/shadow-mode] GET failed:", e);
    return NextResponse.json(
      {
        error: e instanceof Error ? e.message : "Shadow results query failed",
        _source: "live",
      },
      { status: 500 },
    );
  }
}

// ── POST: start / promote / stop ─────────────────────────────────────────────

export async function POST(req: NextRequest) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }

  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "unknown";
  const rl = rateLimit(`post:quant-loop-shadow-mode:${ip}`, 10);
  if (!rl.ok) {
    return NextResponse.json(
      {
        error: `Rate limit: max 10 requests/minute. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.`,
      },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) },
      },
    );
  }

  try {
    const body: any = await req.json().catch(() => ({}));
    const hypothesisId: string | undefined = body.hypothesisId;
    const action: string | undefined = body.action;

    if (!hypothesisId || typeof hypothesisId !== "string") {
      return NextResponse.json(
        { error: "Missing required field: hypothesisId (string)" },
        { status: 400 },
      );
    }

    if (action !== "start" && action !== "promote" && action !== "stop") {
      return NextResponse.json(
        {
          error: `Invalid action: ${action}. Must be one of: "start", "promote", "stop".`,
        },
        { status: 400 },
      );
    }

    if (action === "start") {
      const run = await startShadowRun(hypothesisId);
      return NextResponse.json({
        ok: run.status === "running",
        action: "start",
        run,
        _source: "live",
      });
    }

    if (action === "promote") {
      const result = await promoteShadowToLive(hypothesisId);
      return NextResponse.json({
        ok: result.success,
        action: "promote",
        result,
        _source: "live",
      });
    }

    // action === "stop"
    const run = await stopShadowRun(hypothesisId);
    return NextResponse.json({
      ok: true,
      action: "stop",
      run,
      _source: "live",
    });
  } catch (e: unknown) {
    console.error("[/api/quant-loop/shadow-mode] POST failed:", e);
    return NextResponse.json(
      {
        error: e instanceof Error ? e.message : "Shadow mode action failed",
        _source: "live",
      },
      { status: 500 },
    );
  }
}
