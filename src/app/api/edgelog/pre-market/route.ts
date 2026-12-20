import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";

export const dynamic = "force-dynamic";

// GET /api/edgelog/pre-market?date=YYYY-MM-DD — returns today's routine (or latest)
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const dateParam = searchParams.get("date");
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const start = dateParam ? new Date(dateParam + "T00:00:00Z") : today;
  const end = new Date(start.getTime() + 86400000);

  const routine = await db.preMarketRoutine.findFirst({
    where: { date: { gte: start, lt: end } },
    orderBy: { date: "desc" },
  });
  return NextResponse.json({ routine });
}

// POST — save the pre-market routine (upserts per day)
export async function POST(req: NextRequest) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  const body = await req.json();
  const date = body.date ? new Date(body.date) : new Date();
  const today = new Date(date);
  today.setUTCHours(0, 0, 0, 0);
  const end = new Date(today.getTime() + 86400000);

  // Find existing for today
  const existing = await db.preMarketRoutine.findFirst({
    where: { date: { gte: today, lt: end } },
  });

  const data = {
    date,
    biasJson: JSON.stringify(body.bias ?? {}),
    levelsJson: JSON.stringify(body.levels ?? {}),
    newsJson: JSON.stringify(body.news ?? []),
    session: body.session ?? "London",
    killzoneStart: body.killzoneStart ?? null,
    killzoneEnd: body.killzoneEnd ?? null,
    maxTrades: Number(body.maxTrades) || 3,
    riskPerTrade: Number(body.riskPerTrade) || 1.0,
    maxDailyRisk: Number(body.maxDailyRisk) || 3.0,
    notes: body.notes ?? null,
    preReleaseJson: JSON.stringify(body.preRelease ?? {}),
    checksJson: JSON.stringify(body.checks ?? {}),
    ...(body.readinessScore !== undefined && body.readinessScore !== null
      ? { readinessScore: Number(body.readinessScore) }
      : {}),
  };

  const routine = existing
    ? await db.preMarketRoutine.update({ where: { id: existing.id }, data })
    : await db.preMarketRoutine.create({ data });

  return NextResponse.json({ routine });
}
