import { NextResponse } from "next/server";
import { saveMacroSnapshot } from "@/lib/quant-macro/persist";
import { sampleMacroPayload } from "../macro-data/sample";

export const dynamic = "force-dynamic";

// POST /api/quant-macro/seed-macro — manually seed sample macro data.
// The GET /api/quant-macro/macro-data route auto-seeds on first visit too,
// so this endpoint is rarely needed — kept for explicit/manual re-seeding.
export async function POST() {
  try {
    await saveMacroSnapshot(sampleMacroPayload(), "sample");
    return NextResponse.json({ ok: true, source: "sample", message: "Macro snapshot seeded." });
  } catch (e: unknown) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : "seed failed" },
      { status: 500 }
    );
  }
}
