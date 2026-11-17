// ─── /api/quant-loop/performance-decay — Walk-Forward Performance Decay ─────
//
// GET:  Loads cycle history (QlCycleRun rows), groups by hypothesis, runs
//       computeDecayScore, and returns the per-hypothesis decay analysis.
//
// POST: { hypothesisId, action: "demote" | "keep" }
//       • "demote" → marks the hypothesis as "decayed" (sets status="decayed")
//         so the Thompson sampler deprioritizes it.
//       • "keep"  → no-op (the user has acknowledged the decay but chosen
//         to keep the hypothesis active).

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { db } from "@/lib/db";
import { computeDecayScore, type CycleResult } from "@/lib/quant-loop/performance-decay";
import { updateHypothesis, getHypothesis } from "@/lib/quant-loop/graph";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

// ── GET: decay analysis ──────────────────────────────────────────────────────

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
  const rl = rateLimit(`get:quant-loop-performance-decay:${ip}`, 10);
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
    // Load all cycle runs that have a hypothesisId + btSharpe (we need both
    // to compute decay). Order by cycleNumber ascending so the per-hypothesis
    // grouping below can use array order as a chronological proxy.
    const url = new URL(req.url);
    const limitParam = url.searchParams.get("limit");
    const limit = limitParam ? Math.min(parseInt(limitParam, 10) || 200, 1000) : 200;

    const rows = await db.qlCycleRun.findMany({
      where: {
        hypothesisId: { not: null },
        btSharpe: { not: null },
      },
      orderBy: { cycleNumber: "asc" },
      take: limit,
      select: {
        cycleNumber: true,
        hypothesisId: true,
        btSharpe: true,
        regimeLabel: true,
        startedAt: true,
      },
    });

    // ── Hydrate hypothesis names in a single query ────────────────────────
    const hypothesisIds = [...new Set(rows.map((r) => r.hypothesisId).filter(Boolean))] as string[];
    const hypotheses = hypothesisIds.length > 0
      ? await db.qlHypothesis.findMany({
          where: { id: { in: hypothesisIds } },
          select: { id: true, statement: true, status: true },
        })
      : [];
    const nameById = new Map<string, string>();
    const statusById = new Map<string, string>();
    for (const h of hypotheses) {
      nameById.set(h.id, h.statement);
      statusById.set(h.id, h.status);
    }

    // Build CycleResult[] for the pure helper
    const cycles: CycleResult[] = rows.map((r) => ({
      cycleNumber: r.cycleNumber,
      hypothesisId: r.hypothesisId!,
      hypothesisName: (nameById.get(r.hypothesisId!) ?? "").slice(0, 80),
      btSharpe: r.btSharpe,
      startedAt: r.startedAt instanceof Date ? r.startedAt.toISOString() : r.startedAt,
      regimeLabel: r.regimeLabel,
    }));

    const report = computeDecayScore(cycles);

    // Enrich each hypothesis entry with the current DB status so the UI can
    // show "already demoted" badges.
    const enrichedHypotheses = report.details.hypotheses.map((h) => ({
      ...h,
      currentStatus: statusById.get(h.id) ?? "unknown",
    }));

    return NextResponse.json({
      decayScore: report.decayScore,
      recommendation: report.recommendation,
      details: {
        ...report.details,
        hypotheses: enrichedHypotheses,
      },
      summary: report.summary,
      cyclesAnalyzed: cycles.length,
      _source: "live",
    });
  } catch (e: unknown) {
    console.error("[/api/quant-loop/performance-decay] GET failed:", e);
    return NextResponse.json(
      {
        error: e instanceof Error ? e.message : "Decay analysis failed",
        _source: "live",
      },
      { status: 500 },
    );
  }
}

// ── POST: demote / keep ──────────────────────────────────────────────────────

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
  const rl = rateLimit(`post:quant-loop-performance-decay:${ip}`, 10);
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
    const action: "demote" | "keep" =
      body.action === "keep" ? "keep" : "demote";

    if (!hypothesisId || typeof hypothesisId !== "string") {
      return NextResponse.json(
        { error: "Missing required field: hypothesisId (string)" },
        { status: 400 },
      );
    }

    // Verify the hypothesis exists before patching.
    const existing = await getHypothesis(hypothesisId);
    if (!existing) {
      return NextResponse.json(
        { error: `Hypothesis not found: ${hypothesisId}` },
        { status: 404 },
      );
    }

    if (action === "demote") {
      // Set status to "decayed" — this is the lifecycle stage that the
      // Thompson sampler deprioritizes. The hypothesis is NOT deleted; its
      // lineage + failure logs are preserved for future research.
      const updated = await updateHypothesis(hypothesisId, {
        status: "decayed",
      });
      console.info(
        `[performance-decay] Hypothesis ${hypothesisId} demoted (status: ${existing.status} → decayed).`,
      );
      return NextResponse.json({
        ok: true,
        action: "demote",
        hypothesisId,
        previousStatus: existing.status,
        newStatus: updated?.status ?? "decayed",
        _source: "live",
      });
    }

    // action === "keep" — no status change, just acknowledge.
    console.info(
      `[performance-decay] Hypothesis ${hypothesisId} decay acknowledged (status kept: ${existing.status}).`,
    );
    return NextResponse.json({
      ok: true,
      action: "keep",
      hypothesisId,
      status: existing.status,
      message: "Decay acknowledged. Hypothesis remains active.",
      _source: "live",
    });
  } catch (e: unknown) {
    console.error("[/api/quant-loop/performance-decay] POST failed:", e);
    return NextResponse.json(
      {
        error: e instanceof Error ? e.message : "Decay action failed",
        _source: "live",
      },
      { status: 500 },
    );
  }
}
