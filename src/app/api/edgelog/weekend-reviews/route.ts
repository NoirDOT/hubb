import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { pushToChannels } from "@/lib/edgelog/channels";
import { mondayOf } from "@/lib/edgelog/week-review";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET() {
  const reviews = await db.weekendReview.findMany({
    orderBy: { weekOf: "desc" },
    take: 20,
  });
  return NextResponse.json({ reviews });
}

// POST — save the weekly review (belief check + pattern summary + do/stop/pause).
// One row per week: the short week-in-review card and the long form both write
// to the same row, and each one sends only the fields it edits.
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
  const weekOf = body.weekOf ? mondayOf(new Date(body.weekOf)) : mondayOf(new Date());
  const tradesCount = Number(body.tradesCount) || 0;
  const totalR = Number(body.totalR) || 0;
  const adherencePct = Number(body.adherencePct) || 0;

  // Only the keys the caller sent. A card save must not wipe the long form.
  const patch = {
    ...(body.beliefs !== undefined ? { beliefsJson: JSON.stringify(body.beliefs || []) } : {}),
    ...(body.otherBeliefs !== undefined ? { otherBeliefs: body.otherBeliefs || null } : {}),
    ...(body.thoughtPatterns !== undefined ? { thoughtPatterns: body.thoughtPatterns || null } : {}),
    ...(body.beliefsBehind !== undefined ? { beliefsBehind: body.beliefsBehind || null } : {}),
    ...(body.doNextWeek !== undefined ? { doNextWeek: body.doNextWeek || null } : {}),
    ...(body.stopNextWeek !== undefined ? { stopNextWeek: body.stopNextWeek || null } : {}),
    ...(body.pauseDecision !== undefined ? { pauseDecision: body.pauseDecision || "continue" } : {}),
    ...(body.noteToSelf !== undefined ? { noteToSelf: body.noteToSelf || null } : {}),
    ...(body.behaviour !== undefined ? { behaviour: body.behaviour || null } : {}),
    ...(body.fixNextWeek !== undefined ? { fixNextWeek: body.fixNextWeek || null } : {}),
    ...(body.tradesCount !== undefined ? { tradesCount } : {}),
    ...(body.totalR !== undefined ? { totalR } : {}),
    ...(body.adherencePct !== undefined ? { adherencePct } : {}),
    ...(body.recurringDemons !== undefined
      ? { recurringDemons: JSON.stringify(body.recurringDemons || []) }
      : {}),
  };

  const existing = await db.weekendReview.findFirst({
    where: { weekOf },
    orderBy: { createdAt: "asc" },
  });
  const review = existing
    ? await db.weekendReview.update({ where: { id: existing.id }, data: patch })
    : await db.weekendReview.create({ data: { weekOf, ...patch } });

  // ── Notification: weekend review saved (Sunday recap) ──
  if (body.beliefs !== undefined || body.behaviour !== undefined || body.noteToSelf !== undefined) {
    const beliefsList = (body.beliefs || []).length
      ? `Beliefs flagged: ${(body.beliefs || []).length}.`
      : "No beliefs flagged.";
    void pushToChannels({
      title: "Weekend review saved",
      message: `${tradesCount} trades · ${totalR >= 0 ? "+" : ""}${totalR}R · ${adherencePct}% adherence. ${beliefsList} Decision: ${body.pauseDecision || "continue"}.`,
      severity: "low",
      emoji: "📓",
    });
  }
  return NextResponse.json({ review });
}
