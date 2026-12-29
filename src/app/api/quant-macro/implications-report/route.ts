// ─── /api/quant-macro/implications-report ────────────────────────────────────
//
// Scored event calls grouped by currency × event with hit rates and Wilson
// intervals. Read-only; thin groups are visible as wide intervals.

import { NextResponse } from "next/server";
import { getImplicationsReport } from "@/lib/quant-macro/implications-report";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json({ groups: await getImplicationsReport() });
  } catch (e: unknown) {
    return NextResponse.json(
      { groups: [], error: e instanceof Error ? e.message : "implications-report failed" },
      { status: 200 }
    );
  }
}
