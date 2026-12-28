// ─── /api/quant-macro/term-premium ───────────────────────────────────────────
//
// US Treasury yield decomposition (expected short-rate component + NY Fed ACM
// term premium, via FRED THREEFYTP{2,5,10}). Read-only; nulls stay null.

import { NextResponse } from "next/server";
import { getTermPremiumDecomposition } from "@/lib/quant-macro/term-premium";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json({ rows: await getTermPremiumDecomposition() });
  } catch (e: unknown) {
    return NextResponse.json(
      { rows: [], error: e instanceof Error ? e.message : "term-premium failed" },
      { status: 200 }
    );
  }
}
