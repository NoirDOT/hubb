// ─── GET /api/quant-mind/papers/list ────────────────────────────────────────
//
// Lists persisted paper artifacts (newest first).
//
// Query params:
//   ?limit=50  — max artifacts to return (default 50, max 200)

import { NextRequest, NextResponse } from "next/server";
import { listArtifacts } from "@/lib/quant-mind/paper-flow";

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const limit = Math.min(
    Math.max(parseInt(url.searchParams.get("limit") ?? "50", 10) || 50, 1),
    200
  );

  try {
    const artifacts = await listArtifacts(limit);
    return NextResponse.json({ ok: true, artifacts });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: (e as Error)?.message ?? String(e) },
      { status: 500 }
    );
  }
}

