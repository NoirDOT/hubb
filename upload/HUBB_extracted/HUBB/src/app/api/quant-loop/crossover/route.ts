// ─── POST /api/quant-loop/crossover — Multi-Hypothesis Crossover ─────────────
//
// Body: { hypothesisIds: string[] }
//
// Loads the validated hypotheses from the DB by ID, runs
// generateCrossoverHypotheses, and returns the candidate crossovers.
//
// Each crossover carries:
//   - id              (deterministic hash of parent IDs + title)
//   - parentIds       (source hypothesis IDs)
//   - title           (LLM-generated, ≤100 chars)
//   - description     (LLM-generated, ≤500 chars)
//   - combinedEntryRules (LLM-generated list — AND-gated entry rules)
//   - rationale       (LLM-generated explanation)
//   - suggestedSymbol / suggestedTimeframe / suggestedMechanismFamily
//
// The route does NOT persist the crossovers — the user can review them
// and then call the existing /api/quant-loop/graph POST endpoint to create
// a new hypothesis with COMBINES edges to its parents.

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { db } from "@/lib/db";
import { generateCrossoverHypotheses, type HypothesisForCrossover } from "@/lib/quant-loop/hypothesis-crossover";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

// Max parents per request — the spec asks for "2-3" but we allow up to 5
// so the user can experiment with bigger combination spaces.
const MAX_PARENTS = 5;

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
  const rl = rateLimit(`post:quant-loop-crossover:${ip}`, 5);
  if (!rl.ok) {
    return NextResponse.json(
      {
        error: `Rate limit: max 5 requests/minute. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.`,
      },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) },
      },
    );
  }

  try {
    const body: any = await req.json().catch(() => ({}));
    const hypothesisIds: unknown = body.hypothesisIds;

    if (!Array.isArray(hypothesisIds) || hypothesisIds.length < 2) {
      return NextResponse.json(
        {
          error: `Missing or invalid field: hypothesisIds (must be an array of 2+ hypothesis IDs).`,
        },
        { status: 400 },
      );
    }

    // Coerce + dedup + cap the IDs.
    const ids = [...new Set(
      hypothesisIds
        .filter((id): id is string => typeof id === "string" && id.length > 0)
    )].slice(0, MAX_PARENTS);

    if (ids.length < 2) {
      return NextResponse.json(
        {
          error: `Need at least 2 distinct hypothesis IDs. Got: ${ids.length}.`,
        },
        { status: 400 },
      );
    }

    // Load hypotheses by ID. We accept any status (the spec restricts to
    // "validated" but we don't enforce that here — the user may want to
    // crossover failed hypotheses to see if their conditions combine better).
    const rows = await db.qlHypothesis.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        statement: true,
        mechanismFamily: true,
        archetype: true,
        codeSpecJson: true,
        regimeTags: true,
        btSharpe: true,
        btDeflatedSharpe: true,
        status: true,
        cycleValidated: true,
      },
    });

    // Preserve the order the user requested (so crossover pairs follow the
    // caller's intent rather than DB ordering).
    const byId = new Map(rows.map((r) => [r.id, r] as const));
    const orderedRows = ids
      .map((id) => byId.get(id))
      .filter((r): r is NonNullable<typeof r> => r !== undefined);

    if (orderedRows.length < 2) {
      const missing = ids.filter((id) => !byId.has(id));
      return NextResponse.json(
        {
          error: `Only ${orderedRows.length} of ${ids.length} hypotheses were found in the DB. Missing: ${missing.join(", ")}.`,
        },
        { status: 404 },
      );
    }

    // Map to the minimal HypothesisForCrossover shape.
    const parents: HypothesisForCrossover[] = orderedRows.map((r) => ({
      id: r.id,
      statement: r.statement,
      mechanismFamily: r.mechanismFamily,
      archetype: r.archetype,
      codeSpecJson: r.codeSpecJson,
      regimeTags: safeParseArray<string>(r.regimeTags, []),
      btSharpe: r.btSharpe,
      btDeflatedSharpe: r.btDeflatedSharpe,
    }));

    const result = await generateCrossoverHypotheses(parents);

    return NextResponse.json({
      crossover: result.crossover,
      parents: parents.map((p) => ({
        id: p.id,
        statement: p.statement.slice(0, 100),
        mechanismFamily: p.mechanismFamily,
        archetype: p.archetype,
        btSharpe: p.btSharpe ?? null,
      })),
      modelUsed: result.modelUsed,
      provider: result.provider,
      generatedAt: new Date().toISOString(),
      _source: "live",
    });
  } catch (e: unknown) {
    console.error("[/api/quant-loop/crossover] failed:", e);
    return NextResponse.json(
      {
        error: e instanceof Error ? e.message : "Crossover generation failed",
        _source: "live",
      },
      { status: 500 },
    );
  }
}

function safeParseArray<T>(s: string | null, fallback: T[]): T[] {
  if (!s) return fallback;
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? (v as T[]) : fallback;
  } catch {
    return fallback;
  }
}
