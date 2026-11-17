import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const days = parseInt(sp.get("days") || "30");
  const page = parseInt(sp.get("page") || "1");
  const limit = parseInt(sp.get("limit") || "25");
  const status = sp.get("status"); // "open" | "closed" | "all"
  const direction = sp.get("direction");
  const symbol = sp.get("symbol");
  const tag = sp.get("tag");
  const playbookId = sp.get("playbookId");
  // UX: session + winLoss filters wired up in BATCH-EDGELOG-UX.
  const session = sp.get("session"); // "London" | "New York" | "Asia" | "all"
  const winLoss = sp.get("winLoss"); // "wins" | "losses" | "breakeven" | "all"

  const where: any = {};
  if (status && status !== "all") where.status = status;
  if (direction && direction !== "all") where.direction = direction;
  if (symbol && symbol !== "all") where.symbol = symbol;
  if (playbookId) where.playbookId = playbookId;
  if (tag) where.tags = { some: { tag } };
  if (session && session !== "all") where.session = session;
  // winLoss: open trades have null netProfit so they're naturally excluded
  // by these filters. We also force status=closed so the count/total matches
  // what the UI shows (an open trade with null netProfit would be misleading
  // in a "Wins" filter even though it doesn't match the gt:0 clause).
  if (winLoss && winLoss !== "all") {
    where.status = "closed";
    if (winLoss === "wins") where.netProfit = { gt: 0 };
    else if (winLoss === "losses") where.netProfit = { lt: 0 };
    else if (winLoss === "breakeven") where.netProfit = 0;
  }

  // For period filter, we use the close time.
  // Caught in AUDIT-EDGELOG: previously used LOCAL getDate/setDate — on
  // non-UTC servers the cutoff was off by the server's TZ offset. Now uses
  // pure ms arithmetic so the cutoff is exactly N*24h ago in UTC.
  if (days > 0) {
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    where.OR = [
      { closeTime: { gte: since } },
      { openTime: { gte: since } },
    ];
  }

  const [total, trades] = await Promise.all([
    db.trade.count({ where }),
    db.trade.findMany({
      where,
      include: { tags: true, playbook: true },
      orderBy: { openTime: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);

  return NextResponse.json({
    trades,
    total,
    page,
    limit,
    pages: Math.ceil(total / limit),
  });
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
  const body = await req.json();
  // Allow direct creation (for manual entry or import)
  const { tags, ...tradeData } = body;
  const trade = await db.trade.create({
    data: {
      ...tradeData,
      ticket: tradeData.ticket ?? Math.floor(Math.random() * 1000000000),
      tags: tags?.length ? { create: tags.map((t: string) => ({ tag: t })) } : undefined,
    },
    include: { tags: true, playbook: true },
  });
  return NextResponse.json(trade);
}
