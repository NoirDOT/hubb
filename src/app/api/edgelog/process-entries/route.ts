import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";

export const dynamic = "force-dynamic";

// GET /api/edgelog/process-entries?limit=50&days=7
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const limit = parseInt(sp.get("limit") || "50");
  const days = parseInt(sp.get("days") || "0");
  const where: any = {};
  if (days > 0) {
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    where.date = { gte: since };
  }
  const entries = await db.processEntry.findMany({
    where,
    orderBy: { date: "desc" },
    take: limit,
  });
  return NextResponse.json({ entries });
}

// POST — the hero: capture the pre-trade thought BEFORE the outcome exists.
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
  const entry = await db.processEntry.create({
    data: {
      date: body.date ? new Date(body.date) : new Date(),
      instrument: (body.instrument || "").toUpperCase(),
      session: body.session || null,
      timeframe: body.timeframe || null,
      setup: body.setup || null,
      playbookId: body.playbookId || null,
      thoughts: body.thoughts || "",
      emotionTag: body.emotionTag || null,
      futureReview: body.futureReview || "unsure",
      futureReviewReason: body.futureReviewReason || null,
      ifThen: body.ifThen || null,
      preMortem: body.preMortem || null,
      declarationSigned: !!body.declarationSigned,
      signature: body.signature || null,
      signedAt: body.declarationSigned ? new Date() : null,
    },
  });
  return NextResponse.json({ entry });
}
