// ─────────────────────────────────────────────────────────────────────────────
// GET /api/quant-mind/hypothesis-graph
//
// Returns the accumulated hypothesis lessons (the self-improving loop's memory)
// with filters + aggregate stats. Powers the HypothesisGraphPage.
//
// Query params:
//   ?strategyType=mean_reversion   — filter by strategy type
//   ?assetClass=equities           — filter by asset class
//   ?failureMode=low_sharpe        — filter by failure mode
//   ?verdict=failed                — filter by verdict
//   ?limit=50                      — page size (default 50, max 200)
//   ?skip=0                        — offset for pagination
//   ?stats=1                       — return ONLY aggregate stats (no items)
//
// Returns:
//   { items: SimilarHypothesis[], total: number, stats: HypothesisGraphStats }
//
// When ?stats=1, items is [] and only stats is populated (lighter query for
// the dashboard cards).
// ─────────────────────────────────────────────────────────────────────────────

import { NextResponse } from "next/server";
import {
  listLessons,
  getHypothesisGraphStats,
} from "@/lib/quant-mind/hypothesis-graph";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const sp = url.searchParams;

  const strategyType = sp.get("strategyType") || undefined;
  const assetClass = sp.get("assetClass") || undefined;
  const failureMode = sp.get("failureMode") || undefined;
  const verdict = sp.get("verdict") || undefined;
  const statsOnly = sp.get("stats") === "1";

  const limitParam = parseInt(sp.get("limit") ?? "50", 10);
  const limit = Number.isFinite(limitParam) && limitParam > 0
    ? Math.min(limitParam, 200)
    : 50;
  const skipParam = parseInt(sp.get("skip") ?? "0", 10);
  const skip = Number.isFinite(skipParam) && skipParam > 0 ? skipParam : 0;

  try {
    if (statsOnly) {
      const stats = await getHypothesisGraphStats(1000);
      return NextResponse.json({ items: [], total: 0, stats });
    }

    const [{ items, total }, stats] = await Promise.all([
      listLessons({ strategyType, assetClass, failureMode, verdict, limit, skip }),
      getHypothesisGraphStats(1000),
    ]);

    return NextResponse.json({ items, total, stats });
  } catch (e: unknown) {
    const errMsg = e instanceof Error ? e.message : String(e);
    console.error("[hypothesis-graph] GET failed:", errMsg);
    return NextResponse.json(
      { error: `Failed to load hypothesis graph: ${errMsg}` },
      { status: 500 }
    );
  }
}
