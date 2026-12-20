import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { pushToChannels } from "@/lib/edgelog/channels";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET() {
  const demons = await db.demon.findMany({ orderBy: { count: "desc" } });
  return NextResponse.json({ demons });
}

// POST { name, action: "bump" | "reset" | "create" }
// bump = increment count + set lastSeen; reset = set count to 0; create = new demon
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
  const name = (body.name || "").trim();
  const action = body.action || "bump";

  if (!name) return NextResponse.json({ error: "name required" }, { status: 400 });

  let demon = await db.demon.findUnique({ where: { name } });

  if (action === "create" && !demon) {
    demon = await db.demon.create({
      data: { name, description: body.description || null, killSwitchThreshold: Number(body.killSwitchThreshold) || 3 },
    });
    return NextResponse.json({ demon });
  }
  if (!demon) {
    return NextResponse.json({ error: "demon not found" }, { status: 404 });
  }

  if (action === "reset") {
    demon = await db.demon.update({ where: { id: demon.id }, data: { count: 0, lastSeen: null } });
  } else {
    // bump
    demon = await db.demon.update({
      where: { id: demon.id },
      data: { count: { increment: 1 }, lastSeen: new Date() },
    });
    // ── Notification trigger: kill-switch breached ──
    // When the count hits the threshold, push STOP TRADING to Discord + Telegram.
    if (demon.count >= demon.killSwitchThreshold) {
      // Only push on the exact breach tick (count === threshold) to avoid spamming.
      if (demon.count === demon.killSwitchThreshold) {
        void pushToChannels({
          title: "STOP TRADING — Kill-switch breached",
          message: `Demon "${demon.name}" hit its kill-switch threshold (${demon.killSwitchThreshold}). Step away from the screen, do a Boss Mode review.`,
          severity: "high",
          emoji: "🛑",
        });
      }
    }
  }
  return NextResponse.json({ demon });
}
