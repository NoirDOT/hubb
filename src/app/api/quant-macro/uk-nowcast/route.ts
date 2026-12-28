// ─── /api/quant-macro/uk-nowcast ─────────────────────────────────────────────
//
// UCL MacroMonitor UK GDP nowcast (free public JSON, updated weekly). Null
// when the feed is unavailable — never a substitute estimate.

import { NextResponse } from "next/server";
import { getUkNowcast } from "@/lib/quant-macro/uk-nowcast";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json({ ukNowcast: await getUkNowcast() });
  } catch (e: unknown) {
    return NextResponse.json(
      { ukNowcast: null, error: e instanceof Error ? e.message : "uk-nowcast failed" },
      { status: 200 }
    );
  }
}
