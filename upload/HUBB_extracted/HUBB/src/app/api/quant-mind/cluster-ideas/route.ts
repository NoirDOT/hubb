// ─── GET /api/quant-mind/cluster-ideas — factor archetype clustering ────────
//
// Loads all ideas from the DB, classifies each into one of 6 factor
// archetypes (volatility momentum, liquidity sweeps, carry, mean reversion,
// breakout, macro trend), groups them by archetype, and detects duplicate
// ideas (same archetype + >60% tag overlap + same source domain).
//
// Returns:
//   {
//     archetypes: [
//       { id, name, ideas: [{ id, title, confidence }] }
//     ],
//     duplicates: [
//       { a: {id,title}, b: {id,title}, similarity, archetype, reason }
//     ],
//     totals: { ideas, unique, duplicates, classified }
//   }
//
// The DB read is via getAllIdeas() from quant-mind/persist — the same
// loader the rest of QuantMind uses. The classification + dedup is pure
// and lives in factor-archetypes.ts so it can be tested independently.

import { NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { getAllIdeas } from "@/lib/quant-mind/persist";
import {
  classifyIdeaToArchetype,
  deduplicateIdeas,
  FACTOR_ARCHETYPES,
  type ArchetypeId,
} from "@/lib/quant-mind/factor-archetypes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(req: Request) {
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
  const rl = rateLimit(`get:quant-mind-cluster-ideas:${ip}`, 10);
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
    // ── Load all ideas from the DB ───────────────────────────────────────
    const ideas = await getAllIdeas();

    // ── Classify each idea into an archetype ────────────────────────────
    type IdeaCluster = { id: string; title: string; confidence: number };
    const byArchetype: Record<ArchetypeId, IdeaCluster[]> = {
      volatility_momentum: [],
      liquidity_sweeps: [],
      carry: [],
      mean_reversion: [],
      breakout: [],
      macro_trend: [],
    };

    let classified = 0;
    for (const idea of ideas) {
      const result = classifyIdeaToArchetype({
        title: idea.title,
        description: idea.description,
        tags: idea.tags,
      });
      byArchetype[result.archetype.id].push({
        id: idea.id,
        title: idea.title,
        confidence: result.confidence,
      });
      classified++;
    }

    // ── Deduplicate ──────────────────────────────────────────────────────
    const dedup = deduplicateIdeas(ideas);

    // ── Assemble the response ─────────────────────────────────────────────
    const archetypes = FACTOR_ARCHETYPES.map((a) => ({
      id: a.id,
      name: a.name,
      description: a.description,
      count: byArchetype[a.id].length,
      // Sort each archetype's ideas by descending confidence so the strongest
      // matches appear first.
      ideas: byArchetype[a.id]
        .sort((x, y) => y.confidence - x.confidence)
        .map((i) => ({ id: i.id, title: i.title, confidence: i.confidence })),
    }));

    const duplicates = dedup.duplicates.map((d) => ({
      a: { id: d.a.id, title: d.a.title, sourceUrl: d.a.source_url ?? "" },
      b: { id: d.b.id, title: d.b.title, sourceUrl: d.b.source_url ?? "" },
      similarity: d.similarity,
      archetype: d.archetype,
      tagOverlap: d.tagOverlap,
      sameSourceDomain: d.sameSourceDomain,
      reason: d.reason,
    }));

    return NextResponse.json({
      archetypes,
      duplicates,
      totals: {
        ideas: ideas.length,
        unique: dedup.unique.length,
        duplicates: dedup.duplicates.length,
        classified,
      },
      _source: "live",
    });
  } catch (e: unknown) {
    console.error("[/api/quant-mind/cluster-ideas] failed:", e);
    return NextResponse.json(
      {
        error: e instanceof Error ? e.message : "Idea clustering failed",
        _source: "live",
      },
      { status: 500 },
    );
  }
}
