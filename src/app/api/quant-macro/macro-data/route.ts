import { NextResponse } from "next/server";
import { getMacroSnapshot, saveMacroSnapshot } from "@/lib/quant-macro/persist";
import { sampleMacroPayload } from "./sample";

export const dynamic = "force-dynamic";

// Auto-seed: on a fresh DB (no snapshot), this route populates a realistic
// sample snapshot so the Quant Macro pages aren't blank on first visit.
// This is a single upsert (idempotent), NOT the 2-minute FRED+Yahoo+RSS
// pipeline — so it's safe for anonymous visitors to trigger. The real
// pipeline (POST /api/quant-macro/run-macro) overwrites this with live
// data once FRED_API_KEY + GEMINI_API_KEY are configured.

export async function GET() {
  try {
    let snapshot = await getMacroSnapshot();
    if (!snapshot) {
      // No snapshot — seed sample data, then read it back.
      await saveMacroSnapshot(sampleMacroPayload(), "sample");
      snapshot = await getMacroSnapshot();
    }
    if (!snapshot) {
      // No data and the seed failed. Say so — do not call this "live".
      return NextResponse.json(
        { error: "Could not load or seed macro data.", _source: "error", _empty: true },
        { status: 500 }
      );
    }
    return NextResponse.json({ ...snapshot, _source: snapshot._source || "live" });
  } catch (e: unknown) {
    return NextResponse.json(
      {
        error: e instanceof Error ? e.message : String(e),
        _source: "error",
        _empty: true,
      },
      { status: 500 }
    );
  }
}
