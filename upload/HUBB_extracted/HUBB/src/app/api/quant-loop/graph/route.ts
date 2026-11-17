// ─── GET /api/quant-loop/graph — Hypothesis graph stats + node list ─────────
//
// Query params:
//   ?status=failed          — filter by status
//   ?family=momentum        — filter by mechanism family
//   ?regime=RISK_OFF        — filter by regime tag
//   ?limit=50&skip=0        — pagination
//
// Returns: { stats, items, total }

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { getGraphStats, listHypotheses } from "@/lib/quant-loop/graph";
import type { HypothesisStatus, MechanismFamily, RegimeLabel } from "@/lib/quant-loop/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  try {
    const url = new URL(req.url);
    const status = url.searchParams.get("status") as HypothesisStatus | null;
    const family = url.searchParams.get("family") as MechanismFamily | null;
    const regime = url.searchParams.get("regime") as RegimeLabel | null;
    const limit = parseInt(url.searchParams.get("limit") ?? "50", 10);
    const skip = parseInt(url.searchParams.get("skip") ?? "0", 10);

    const [stats, list] = await Promise.all([
      getGraphStats(),
      listHypotheses({
        status: status ?? undefined,
        mechanismFamily: family ?? undefined,
        regimeLabel: regime ?? undefined,
        limit,
        skip,
      }),
    ]);

    return NextResponse.json({ stats, items: list.items, total: list.total });
  } catch (e: unknown) {
    console.error("[/api/quant-loop/graph] failed:", e);
    return NextResponse.json(
      { error: (e instanceof Error ? e.message : "Graph query failed") },
      { status: 500 }
    );
  }
}
