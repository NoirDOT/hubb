// ─── /api/quant-macro/release-times ──────────────────────────────────────────
//
// Next scheduled non-US releases (Eurostat/ONS/Japan schedules, DST-aware
// UTC instants). Scheduled ≠ actual on holidays — planning aid only.

import { NextResponse } from "next/server";
import { nextScheduledReleases } from "@/lib/quant-macro/release-times";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({ releases: nextScheduledReleases(new Date(), 8) });
}
