// ─── GET /api/quant-loop/meta-critic — Latest meta-critic report ────────────
//
// Returns: MetaCriticReport | null

import { NextResponse } from "next/server";
import { getLatestReport } from "@/lib/quant-loop/meta-critic";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const report = await getLatestReport();
    return NextResponse.json({ report });
  } catch (e: unknown) {
    console.error("[/api/quant-loop/meta-critic] failed:", e);
    return NextResponse.json(
      { error: (e instanceof Error ? e.message : "Meta-critic query failed") },
      { status: 500 }
    );
  }
}
