import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  const demons = await db.demon.findMany({ orderBy: { count: "desc" } });
  return NextResponse.json({ demons });
}

// POST { name, action: "bump" | "reset" | "create" }
// bump = increment count + set lastSeen; reset = set count to 0; create = new demon
export async function POST(req: NextRequest) {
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
  }
  return NextResponse.json({ demon });
}
