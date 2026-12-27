// ─── /api/quant-macro/relative-value ─────────────────────────────────────────
//
// Pair relative-value dashboard: 2Y differential, ex-post real policy
// differential, relative surprise momentum, lean, and financial conditions.
// Read-only; missing legs are null, never invented.

import { NextResponse } from "next/server";
import { getMacroSnapshot } from "@/lib/quant-macro/persist";
import { getRelativeValueReport } from "@/lib/quant-macro/relative-value";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    const snap = (await getMacroSnapshot()) as Record<string, any> | null;
    const vix = typeof snap?.regime?.vix === "number" ? snap.regime.vix : null;
    const hyOas = typeof snap?.regime?.hy_oas === "number" ? snap.regime.hy_oas : null;
    const report = await getRelativeValueReport({ vix, hyOas });
    return NextResponse.json(report);
  } catch (e: unknown) {
    return NextResponse.json(
      {
        asof: new Date().toISOString().slice(0, 10),
        rows: [],
        conditions: { vix: null, hyOas: null },
        sources: [],
        error: e instanceof Error ? e.message : "relative-value failed",
      },
      { status: 200 }
    );
  }
}
