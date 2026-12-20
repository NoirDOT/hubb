// ─── /api/quant-macro/analogues ─────────────────────────────────────────────
//
// Similar past macro setups: nearest stored snapshots to today by regime
// features, with the actual forward price moves that followed them.
// Read-only; degrades to an honest empty report without snapshot history.

import { NextResponse } from "next/server";
import { getAnaloguesReport } from "@/lib/quant-macro/analogues";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const report = await getAnaloguesReport();
    return NextResponse.json(report);
  } catch (e: unknown) {
    return NextResponse.json(
      {
        current: null,
        analogues: [],
        medians: {},
        note: e instanceof Error ? e.message : "analogues failed",
      },
      { status: 200 }
    );
  }
}
