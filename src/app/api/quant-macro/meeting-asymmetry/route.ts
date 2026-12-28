// ─── /api/quant-macro/meeting-asymmetry ──────────────────────────────────────
//
// Central-bank meeting surprise asymmetry: what a hike/hold/cut would each
// surprise by, given what the free implied-path sources price. USD uses the
// front SOFR contract vs DFF; GBP uses the official BoE OIS curve when a
// meeting hint is present; others are honest no-data rows.

import { NextResponse } from "next/server";
import { getMeetingAsymmetry } from "@/lib/quant-macro/meeting-asymmetry";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    return NextResponse.json({ asof: new Date().toISOString(), rows: await getMeetingAsymmetry() });
  } catch (e: unknown) {
    return NextResponse.json(
      { asof: new Date().toISOString(), rows: [], error: e instanceof Error ? e.message : "meeting-asymmetry failed" },
      { status: 200 }
    );
  }
}
