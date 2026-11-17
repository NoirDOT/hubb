// ─── GET /api/quant-mind/library/search ─────────────────────────────────────
//
// BM25 search across all indexed knowledge chunks (papers + articles).
//
// Query params:
//   ?q=transformer+attention   — required, the query
//   ?topK=5                    — default 5, max 50
//   ?asOfCutoff=2024-01-01     — optional, ISO date — exclude chunks with asOf > this
//
// Returns scored hits with chunk text + parent artifact metadata. Each hit
// carries `asOf` so the caller can apply point-in-time filtering on the
// client too.

import { NextRequest, NextResponse } from "next/server";
import { chunkStore } from "@/lib/quant-mind/rag-lite";
import { db } from "@/lib/db";

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const q = url.searchParams.get("q")?.trim();
  const topK = Math.min(
    Math.max(parseInt(url.searchParams.get("topK") ?? "5", 10) || 5, 1),
    50
  );
  const asOfCutoffStr = url.searchParams.get("asOfCutoff");
  const asOfCutoff = asOfCutoffStr
    ? new Date(asOfCutoffStr)
    : null;

  if (!q) {
    return NextResponse.json(
      { ok: false, error: "Missing 'q' query parameter" },
      { status: 400 }
    );
  }
  if (asOfCutoff && isNaN(asOfCutoff.getTime())) {
    return NextResponse.json(
      { ok: false, error: `Invalid asOfCutoff: ${asOfCutoffStr}` },
      { status: 400 }
    );
  }

  try {
    const hits = await chunkStore.search(q, topK * 2); // over-fetch for cutoff filter

    // Apply optional point-in-time cutoff
    const filtered = asOfCutoff
      ? hits.filter((h) => new Date(h.chunk.asOf).getTime() <= asOfCutoff.getTime())
      : hits;

    // Build parent-artifact lookup map (titles for paper artifacts)
    const parentIds = [...new Set(filtered.map((h) => h.chunk.parentId))];
    const parents =
      parentIds.length > 0
        ? await db.qmPaperArtifact.findMany({
            where: { id: { in: parentIds } },
            select: { id: true, arxivId: true, title: true, authors: true, publishedDate: true },
          })
        : [];
    const parentMap = new Map(parents.map((p) => [p.id, p]));

    const results = filtered.slice(0, topK).map((h) => {
      const parent = parentMap.get(h.chunk.parentId);
      return {
        score: Number(h.score.toFixed(4)),
        chunk: {
          id: h.chunk.id,
          parentId: h.chunk.parentId,
          charStart: h.chunk.charStart,
          charEnd: h.chunk.charEnd,
          text: h.chunk.text,
          asOf: h.chunk.asOf,
          sourceUri: h.chunk.sourceUri,
        },
        parent: parent
          ? {
              arxivId: parent.arxivId,
              title: parent.title,
              authors: safeParse(parent.authors, []),
              publishedDate: parent.publishedDate?.toISOString() ?? null,
            }
          : null,
      };
    });

    return NextResponse.json({
      ok: true,
      query: q,
      topK,
      asOfCutoff: asOfCutoff?.toISOString() ?? null,
      hits: results,
      totalFound: filtered.length,
    });
  } catch (e) {
    console.error("[library/search] failed:", e);
    return NextResponse.json(
      { ok: false, error: (e as Error)?.message ?? String(e) },
      { status: 500 }
    );
  }
}

function safeParse<T>(s: string | null, fallback: T): T {
  if (!s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}

