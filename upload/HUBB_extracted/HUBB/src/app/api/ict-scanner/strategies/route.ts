import { NextResponse } from "next/server";
import type { IctStrategiesResponse } from "@/types/ict-scanner";
import { ICT_STRATEGIES } from "@/lib/ict-scanner/strategies";

export const dynamic = "force-dynamic";

// ── GET /api/ict-scanner/strategies ────────────────────────────────────
// Returns the 18 static ICT strategy definitions. Pure static — no DB read.

export async function GET() {
  try {
    const response: IctStrategiesResponse = {
      strategies: ICT_STRATEGIES,
      count: ICT_STRATEGIES.length,
    };
    return NextResponse.json(response);
  } catch (e: unknown) {
    return NextResponse.json(
      {
        strategies: [],
        count: 0,
        error: (e instanceof Error ? e.message : "failed to load strategies"),
      },
      { status: 500 }
    );
  }
}
