// ─── /api/quant-macro/projections ────────────────────────────────────────────
//
// Official 2027 projections (Fed SEP, ECB staff, BoJ Outlook, OECD, IMF) and
// sourced 2027 dates (ECB/BoJ meetings, Japan local elections, US debt ceiling
// window). Dated official data only; bank views are not included. Read-only.

import { NextResponse } from "next/server";
import { getOfficialMacroReport } from "@/lib/quant-macro/official-projections";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json(getOfficialMacroReport());
  } catch (e: unknown) {
    return NextResponse.json(
      {
        institutions: [],
        stale: [],
        calendar: [],
        calendarNotes: [],
        errors: [e instanceof Error ? e.message : "projections failed"],
      },
      { status: 200 },
    );
  }
}
