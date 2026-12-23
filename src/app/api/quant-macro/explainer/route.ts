// ─── /api/quant-macro/explainer ──────────────────────────────────────────────
//
// The long-form macro explainer: model table, per-model reasoning with FX
// implications, combined read, per-currency notes, week ahead. Read-only;
// built from the stored engine data. Also delivered to the macro channels
// after the daily brief. Every number comes from the engine, never the text.

import { NextResponse } from "next/server";
import { buildMacroExplainer, renderExplainer } from "@/lib/quant-macro/macro-explainer";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    const explainer = await buildMacroExplainer();
    return NextResponse.json({ explainer, text: renderExplainer(explainer) });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "explainer failed" },
      { status: 500 }
    );
  }
}
