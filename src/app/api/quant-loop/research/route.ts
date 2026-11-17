// ─── POST /api/quant-loop/research — Dry-run hypothesis generation ──────────
//
// Body:
//   {
//     "regimeLabel": "RISK_OFF",         // required
//     "targetFamily": "mean_reversion"   // optional
//   }
//
// Returns: { hypothesis, rawResponse, attempts }
//
// This is a DRY RUN — it generates a hypothesis via the Research Agent but
// does NOT create a QlHypothesis row, run the AST gate, or backtest.
// Use POST /api/quant-loop/cycle with { dryRun: true } for the full dry-run flow.

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { generateHypothesis } from "@/lib/quant-loop/research-agent";
import type { MechanismFamily, RegimeLabel } from "@/lib/quant-loop/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 180;

export async function POST(req: NextRequest) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  try {
    const body = await req.json().catch(() => ({}));
    const regimeLabel = body.regimeLabel as RegimeLabel | undefined;
    if (!regimeLabel) {
      return NextResponse.json(
        { error: "regimeLabel is required (RISK_ON | RISK_OFF | NEUTRAL)" },
        { status: 400 }
      );
    }
    const targetFamily = body.targetFamily as MechanismFamily | undefined;

    const result = await generateHypothesis({
      regimeLabel,
      targetFamily,
      cycleNumber: 0, // dry-run — no cycle context
      maxRetries: 3,
    });

    return NextResponse.json(result);
  } catch (e: unknown) {
    console.error("[/api/quant-loop/research] failed:", e);
    return NextResponse.json(
      { error: (e instanceof Error ? e.message : "Hypothesis generation failed") },
      { status: 500 }
    );
  }
}
