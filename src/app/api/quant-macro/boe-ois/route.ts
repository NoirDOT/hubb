// ─── /api/quant-macro/boe-ois ────────────────────────────────────────────────
//
// BoE SONIA OIS-implied expected change in Bank Rate at +3m/+6m/+12m tenors
// (bp vs the 1-month spot), from the official Bank of England curve. Null
// when the curve cannot be fetched/parsed — never fabricated.

import { NextResponse } from "next/server";
import { getBoeOisPath } from "@/lib/quant-macro/boe-ois";

export const dynamic = "force-dynamic";
export const maxDuration = 90;

export async function GET() {
  try {
    return NextResponse.json({ boeOis: await getBoeOisPath() });
  } catch (e: unknown) {
    return NextResponse.json(
      { boeOis: null, error: e instanceof Error ? e.message : "boe-ois failed" },
      { status: 200 }
    );
  }
}
