// ─── GET /api/quant-loop/graph/[id] — Single hypothesis + lineage ──────────
//
// Returns: { hypothesis, lineage }

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { getHypothesis, getLineage } from "@/lib/quant-loop/graph";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  try {
    const { id } = await params;
    const [hypothesis, lineage] = await Promise.all([
      getHypothesis(id),
      getLineage(id),
    ]);

    if (!hypothesis) {
      return NextResponse.json(
        { error: "Hypothesis not found" },
        { status: 404 }
      );
    }

    return NextResponse.json({ hypothesis, lineage });
  } catch (e: unknown) {
    console.error("[/api/quant-loop/graph/[id]] failed:", e);
    return NextResponse.json(
      { error: (e instanceof Error ? e.message : "Hypothesis query failed") },
      { status: 500 }
    );
  }
}
