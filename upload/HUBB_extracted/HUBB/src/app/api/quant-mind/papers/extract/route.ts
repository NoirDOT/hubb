// ─── POST /api/quant-mind/papers/extract ─────────────────────────────────────
//
// Accepts { arxivId: string } in the body, runs the PaperFlow, returns the
// typed TreeKnowledge artifact + chunk count.
//
// Drives all LLM calls through the existing Gemini rotator (extraction pool).
// See src/lib/quant-mind/paper-flow.ts for the full pipeline.

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { runPaperFlow, parseArxivId } from "@/lib/quant-mind/paper-flow";

export const maxDuration = 120; // ar5iv + Gemini can take a while

export async function POST(req: NextRequest) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  let body: { arxivId?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON body" },
      { status: 400 }
    );
  }

  if (!body.arxivId || typeof body.arxivId !== "string") {
    return NextResponse.json(
      { error: "Missing 'arxivId' in body" },
      { status: 400 }
    );
  }

  // Validate it parses as an arXiv ID
  const parsed = parseArxivId(body.arxivId);
  if (!parsed.id) {
    return NextResponse.json(
      { error: `Invalid arXiv id: "${body.arxivId}"` },
      { status: 400 }
    );
  }

  try {
    const result = await runPaperFlow(body.arxivId);
    return NextResponse.json({
      ok: true,
      artifact: {
        id: result.artifact.id,
        arxivId: parsed.id,
        title: result.artifact.title,
        authors: result.artifact.authors,
        publishedDate: result.artifact.asOf, // for backwards compat with the UI
        asOf: result.artifact.asOf,
        availableAt: result.artifact.availableAt,
        contentHash: result.artifact.contentHash,
        warnings: result.artifact.warnings,
        nodes: result.artifact.nodes,
        extractionRef: result.artifact.extractionRef,
        sourceRef: result.artifact.sourceRef,
      },
      chunkCount: result.chunks.length,
      fullTextAvailable: result.fullTextAvailable,
    });
  } catch (e) {
    const msg = (e as Error)?.message ?? String(e);
    console.error(`[papers/extract] failed for ${body.arxivId}:`, msg);
    return NextResponse.json(
      {
        ok: false,
        error: msg,
        // Surface rate-limit exhaustion clearly so the UI can show "try again later"
        isRateLimited: /429|rate.?limit|exhausted/i.test(msg),
      },
      { status: 500 }
    );
  }
}

// GET — list recently extracted artifacts (for the Papers page UI)
export async function GET() {
  try {
    const { listArtifacts } = await import("@/lib/quant-mind/paper-flow");
    const artifacts = await listArtifacts(50);
    return NextResponse.json({ ok: true, artifacts });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: (e as Error)?.message ?? String(e) },
      { status: 500 }
    );
  }
}

