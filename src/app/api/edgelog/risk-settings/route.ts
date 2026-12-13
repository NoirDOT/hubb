import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { getRiskLimits, saveRiskSettings } from "@/lib/edgelog/risk-settings";

export const dynamic = "force-dynamic";

// GET /api/edgelog/risk-settings — the account size and caps in force.
export async function GET() {
  const limits = await getRiskLimits();
  return NextResponse.json(limits);
}

// PATCH /api/edgelog/risk-settings — save a new account size or cap.
// The Telegram bot reads the saved row on the next message.
export async function PATCH(req: NextRequest) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }

  const body = await req.json();
  const limits = await saveRiskSettings({
    equity: body.equity,
    perTradePct: body.perTradePct,
    maxOpenPct: body.maxOpenPct,
    maxDailyLossPct: body.maxDailyLossPct,
  });
  return NextResponse.json(limits);
}
