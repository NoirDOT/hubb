// ─── /api/quant-macro/driver-attribution ─────────────────────────────────────
//
// Which force is moving each tracked pair (20d vs 60d correlations from
// stored daily bars)? Read-only; honest nulls when bars are missing.

import { NextResponse } from "next/server";
import { getDriverAttributionReport } from "@/lib/quant-macro/driver-attribution";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const report = await getDriverAttributionReport();
    return NextResponse.json(report);
  } catch (e: unknown) {
    return NextResponse.json(
      {
        asof: new Date().toISOString().slice(0, 10),
        window20: [],
        window60: [],
        changed: [],
        note: e instanceof Error ? e.message : "driver-attribution failed",
      },
      { status: 200 }
    );
  }
}
