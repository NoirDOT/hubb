import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { pushToChannels } from "@/lib/edgelog/channels";

export const dynamic = "force-dynamic";

export async function GET() {
  const reviews = await db.weekendReview.findMany({
    orderBy: { weekOf: "desc" },
    take: 20,
  });
  return NextResponse.json({ reviews });
}

// POST — save the weekly review (belief check + pattern summary + do/stop/pause)
export async function POST(req: NextRequest) {
  const body = await req.json();
  const weekOf = body.weekOf ? new Date(body.weekOf) : lastMonday(new Date());
  const tradesCount = Number(body.tradesCount) || 0;
  const totalR = Number(body.totalR) || 0;
  const adherencePct = Number(body.adherencePct) || 0;
  const review = await db.weekendReview.create({
    data: {
      weekOf,
      beliefsJson: JSON.stringify(body.beliefs || []),
      otherBeliefs: body.otherBeliefs || null,
      thoughtPatterns: body.thoughtPatterns || null,
      beliefsBehind: body.beliefsBehind || null,
      doNextWeek: body.doNextWeek || null,
      stopNextWeek: body.stopNextWeek || null,
      pauseDecision: body.pauseDecision || "continue",
      noteToSelf: body.noteToSelf || null,
      tradesCount,
      totalR,
      adherencePct,
      recurringDemons: JSON.stringify(body.recurringDemons || []),
    },
  });
  // ── Notification: weekend review saved (Sunday recap) ──
  const beliefsList = (body.beliefs || []).length
    ? `Beliefs flagged: ${(body.beliefs || []).length}.`
    : "No beliefs flagged.";
  void pushToChannels({
    title: "Weekend review saved",
    message: `${tradesCount} trades · ${totalR >= 0 ? "+" : ""}${totalR}R · ${adherencePct}% adherence. ${beliefsList} Decision: ${body.pauseDecision || "continue"}.`,
    severity: "low",
    emoji: "📓",
  });
  return NextResponse.json({ review });
}

function lastMonday(d: Date): Date {
  const x = new Date(d);
  const day = (x.getUTCDay() + 6) % 7; // Mon=0
  x.setUTCDate(x.getUTCDate() - day);
  x.setUTCHours(0, 0, 0, 0);
  return x;
}
