// ─── /api/quant-macro/cb-commentary ──────────────────────────────────────────
//
// Central-bank commentary tracker (Fed first): recent statements / minutes /
// speeches / testimony with LLM hawk/dove scores, per-speaker nets and the
// bank net over the window. Read-only; ingestion runs in the weekly
// macro-layer job.

import { NextResponse } from "next/server";
import { getCommentarySummary } from "@/lib/quant-macro/cb-commentary";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET() {
  try {
    return NextResponse.json(await getCommentarySummary(45));
  } catch (e: unknown) {
    return NextResponse.json(
      { asof: new Date().toISOString(), windowDays: 45, items: [], bySpeaker: [], bankNet: null, scoredCount: 0, pendingCount: 0, error: e instanceof Error ? e.message : "cb-commentary failed" },
      { status: 200 }
    );
  }
}
