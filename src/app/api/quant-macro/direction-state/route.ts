// ─── /api/quant-macro/direction-state ───────────────────────────────────────
//
// GET  returns the latest direction state per currency.
// POST sets one state by hand (admin only). The weekly/15m jobs write states
// from released Direction-setter prints; this route is the manual override
// for a central-bank statement that has no free structured source.

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import {
  getAllDirectionStates,
  saveDirectionState,
  type Stance,
} from "@/lib/quant-macro/direction-state";

export const dynamic = "force-dynamic";

const STANCES = ["hawkish", "neutral", "dovish"];
const INFLATION_TRENDS = ["rising", "falling", "flat", "unknown"];
const LABOUR_TRENDS = ["solid", "soft", "unknown"];

export async function GET() {
  const states = await getAllDirectionStates();
  return NextResponse.json({ states });
}

export async function POST(req: NextRequest) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const currency = String(body.currency ?? "").toUpperCase().trim();
  const stance = String(body.stance ?? "").toLowerCase().trim();
  const inflationTrend = String(body.inflationTrend ?? "unknown").toLowerCase().trim();
  const labourTrend = String(body.labourTrend ?? "unknown").toLowerCase().trim();
  const evidence = String(body.evidence ?? "").trim() || "Set by hand.";

  if (!/^[A-Z]{3}$/.test(currency)) {
    return NextResponse.json(
      { error: "currency must be a 3-letter code (for example USD)" },
      { status: 400 }
    );
  }
  if (!STANCES.includes(stance)) {
    return NextResponse.json(
      { error: "stance must be hawkish, neutral or dovish" },
      { status: 400 }
    );
  }
  if (!INFLATION_TRENDS.includes(inflationTrend)) {
    return NextResponse.json(
      { error: "inflationTrend must be rising, falling, flat or unknown" },
      { status: 400 }
    );
  }
  if (!LABOUR_TRENDS.includes(labourTrend)) {
    return NextResponse.json(
      { error: "labourTrend must be solid, soft or unknown" },
      { status: 400 }
    );
  }

  const state = {
    currency,
    stance: stance as Stance,
    inflationTrend,
    labourTrend,
    changedAt: new Date().toISOString(),
    evidence,
    source: "manual",
  };
  const ok = await saveDirectionState(state);
  if (!ok) {
    return NextResponse.json(
      { error: "Could not save the state. The database is not reachable." },
      { status: 503 }
    );
  }
  return NextResponse.json({ ok: true, state });
}
