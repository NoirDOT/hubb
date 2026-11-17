import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

const BOXES = 20;

// GET — the active stamp card (creates one if none exists).
export async function GET() {
  let card = await db.stampCard.findFirst({
    where: { isActive: true },
    orderBy: { createdAt: "desc" },
  });
  if (!card) {
    card = await db.stampCard.create({
      data: { boxes: JSON.stringify(Array(BOXES).fill({ stamped: false })) },
    });
  }
  return NextResponse.json({ card });
}

// POST { action: "stamp" | "reset", processEntryId? }
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const action = body.action || "stamp";

  let card = await db.stampCard.findFirst({
    where: { isActive: true },
    orderBy: { createdAt: "desc" },
  });
  if (!card) {
    card = await db.stampCard.create({
      data: { boxes: JSON.stringify(Array(BOXES).fill({ stamped: false })) },
    });
  }

  const boxes: { stamped: boolean; stampedAt?: string; processEntryId?: string }[] =
    JSON.parse(card.boxes || "[]");

  if (action === "reset") {
    const completed = card.completedCards + 1;
    await db.stampCard.update({
      where: { id: card.id },
      data: { isActive: false, completedCards: completed },
    });
    const fresh = await db.stampCard.create({
      data: { name: `Card #${completed + 1}`, boxes: JSON.stringify(Array(BOXES).fill({ stamped: false })) },
    });
    return NextResponse.json({ card: fresh, completedCards: completed });
  }

  // stamp: fill the next empty box
  const idx = boxes.findIndex((b) => !b.stamped);
  if (idx >= 0) {
    boxes[idx] = {
      stamped: true,
      stampedAt: new Date().toISOString(),
      processEntryId: body.processEntryId || undefined,
    };
  }
  card = await db.stampCard.update({
    where: { id: card.id },
    data: { boxes: JSON.stringify(boxes) },
  });
  return NextResponse.json({ card });
}
