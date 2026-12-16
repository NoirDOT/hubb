import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { db } from "@/lib/db";
import { computeTradeMetrics } from "@/lib/edgelog/compute";
import { newsNear } from "@/lib/edgelog/news-guard";
import { isBrokerTicket, tradeFingerprint } from "@/lib/edgelog/trade-fingerprint";
import { lastCalendarStatus } from "@/lib/edgelog/news-calendar";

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
  const book = sp.get("book"); // account / book label, e.g. "Main"

  const where: any = {};
  if (status && status !== "all") where.status = status;
  if (direction && direction !== "all") where.direction = direction;
  if (symbol && symbol !== "all") where.symbol = symbol;
  if (playbookId) where.playbookId = playbookId;
  if (tag) where.tags = { some: { tag } };
  if (session && session !== "all") where.session = session;
  // "Main" is the label for trades with no book set (null) — the import
  // screen and the trade drawer both leave it empty for the main account.
  if (book && book !== "all") {
    if (book === "Main") where.OR = [{ book: null }, { book: "" }];
    else where.book = book;
  }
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
    const periodOr = [
      { closeTime: { gte: since } },
      { openTime: { gte: since } },
    ];
    // The "Main" book clause above also uses OR — combine both with AND
    // so neither filter overwrites the other.
    if (where.OR && where.OR.length) {
      const bookOr = where.OR;
      delete where.OR;
      where.AND = [{ OR: bookOr }, { OR: periodOr }];
    } else {
      where.OR = periodOr;
    }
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

  // Chart pictures saved by the Telegram bot, grouped by ticket. Only the
  // small fields go out here — the picture bytes come from
  // /api/edgelog/trade-image/<id> when the browser asks for them.
  const tickets = trades.map((t) => t.ticket);
  const images = tickets.length
    ? await db.tradeImage.findMany({
        where: { ticket: { in: tickets } },
        select: { id: true, ticket: true, caption: true, createdAt: true },
        orderBy: { createdAt: "asc" },
      })
    : [];
  const byTicket = new Map<number, typeof images>();
  for (const img of images) {
    if (img.ticket == null) continue;
    const list = byTicket.get(img.ticket) ?? [];
    list.push(img);
    byTicket.set(img.ticket, list);
  }

  return NextResponse.json({
    trades: trades.map((t) => ({ ...t, images: byTicket.get(t.ticket) ?? [] })),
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
  // Auto-compute pips, riskAmount, rMultiple, netProfit, grossProfit from
  // entry/exit/SL/lots — instrument-aware (forex/JPY/gold/index/crypto).
  const symbol: string = body.symbol ?? "";
  const direction: string = body.direction ?? "buy";
  const lots = Number(body.lots) || 0;
  const entry = Number(body.entry ?? body.openPrice);
  const exit = body.exit != null && body.exit !== "" ? Number(body.exit) : (body.closePrice != null && body.closePrice !== "" ? Number(body.closePrice) : null);
  const sl = body.sl != null && body.sl !== "" ? Number(body.sl) : null;
  const tp = body.tp != null && body.tp !== "" ? Number(body.tp) : null;
  const commission = Number(body.commission) || 0;
  const swap = Number(body.swap) || 0;

  const metrics = computeTradeMetrics({
    symbol, direction, entry, exit, sl, lots, commission, swap,
    netProfit: body.netProfit ?? null,
  });

  // ── Verified trade fingerprint (optional broker ticket) ──
  // Same rule as the Telegram bot: a broker ticket + symbol hash-verifies
  // the fill; one fingerprint can only be logged once. Verified trades
  // with no explicit playbook fall back to the default playbook so they
  // count against an idea.
  let fingerprint: string | null = null;
  if (body.brokerTicket != null && body.brokerTicket !== "") {
    const bt = Number(body.brokerTicket);
    if (!isBrokerTicket(bt)) {
      return NextResponse.json(
        { error: "Broker ticket must be a number of at least 1000" },
        { status: 400 },
      );
    }
    fingerprint = tradeFingerprint({ brokerTicket: bt, symbol });
    const dupe = await db.trade.findUnique({ where: { fingerprint }, select: { ticket: true } });
    if (dupe) {
      return NextResponse.json(
        { error: `This broker ticket is already logged (trade #${dupe.ticket})` },
        { status: 409 },
      );
    }
  }
  const verifiedPlaybookId = fingerprint && !body.playbookId
    ? (await db.playbook.findFirst({ where: { isDefault: true }, select: { id: true } }).catch(() => null))?.id ?? null
    : null;

  // Build the create payload explicitly (don't spread body — it may contain
  // fields like 'entry'/'exit' that aren't Prisma columns; the schema uses
  // openPrice/closePrice).
  // ── Confluence scoring (#1): if the caller provided confluence checks,
  // compute the score (0-5). Otherwise leave null.
  const confluenceChecks = body.confluenceChecks ?? null;
  let confluenceScore: number | null = null;
  if (confluenceChecks && typeof confluenceChecks === "object") {
    const checks = confluenceChecks as Record<string, boolean>;
    confluenceScore = Object.values(checks).filter(Boolean).length;
  }
  const trade = await db.trade.create({
    data: {
      ticket: body.ticket ?? (Date.now() % 1000000000 + Math.floor(Math.random() * 1000)),
      symbol,
      direction,
      lots,
      openPrice: entry,
      closePrice: exit,
      sl,
      tp,
      commission,
      swap,
      netProfit: body.netProfit ?? metrics.netProfit,
      grossProfit: body.grossProfit ?? metrics.grossProfit,
      rMultiple: body.rMultiple ?? metrics.rMultiple,
      riskAmount: body.riskAmount ?? metrics.riskAmount,
      pips: body.pips ?? metrics.pips,
      confluenceScore,
      confluenceChecks: confluenceChecks ? JSON.stringify(confluenceChecks) : null,
      tradeType: body.tradeType ?? "live",
      // Forward-test journal columns
      sweepFirst: body.sweepFirst ?? null,
      fiveMinBos: body.fiveMinBos ?? null,
      timeInTradeHours: body.timeInTradeHours ?? null,
      readinessScore: body.readinessScore ?? null,
      interference: body.interference ?? null,
      entryAt50: body.entryAt50 ?? null,
      verdict: body.verdict ?? null,
      openTime: body.openTime ? new Date(body.openTime) : new Date(),
      closeTime: body.closeTime ? new Date(body.closeTime) : (exit != null ? new Date() : null),
      status: body.status ?? (exit != null ? "closed" : "open"),
      session: body.session ?? null,
      setup: body.setup ?? null,
      notes: body.notes ?? null,
      reason: (typeof body.reason === "string" && body.reason.trim()) ? body.reason.trim().slice(0, 300) : null,
      auctionState: ["acceptance", "rejection", "balance"].includes(body.auctionState) ? body.auctionState : null,
      chartUrl: body.chartUrl ?? null,
      book: body.book ?? null,
      emotion: body.emotion ?? null,
      mistakes: body.mistakes ?? null,
      rating: body.rating ?? null,
      playbookId: body.playbookId ?? verifiedPlaybookId,
      verified: fingerprint != null,
      fingerprint: fingerprint ?? undefined,
      tags: body.tags?.length ? { create: body.tags.map((t: string) => ({ tag: t })) } : undefined,
      // (the auction-state tag is added below when no tags were sent)
    },
    include: { tags: true, playbook: true },
  });

  // Auction state (post 5) also lands as a tag so the Trade Log tag filter
  // can split results by state. Skip it if the caller already sent tags.
  const auctionTag = ["acceptance", "rejection", "balance"].includes(body.auctionState) ? body.auctionState : null;
  const savedTrade = auctionTag && !body.tags?.length
    ? await db.trade.update({
        where: { id: trade.id },
        data: { tags: { create: [{ tag: auctionTag }] } },
        include: { tags: true, playbook: true },
      })
    : trade;

  // ── News-aware warning (#2): high or medium releases within ±30 min of the
  // trade open time. Reads the live ForexFactory weekly feed, not the macro
  // snapshot (which can hold sample events).
  let newsWarning: { hasNews: boolean; events: any[]; source: string | null } = {
    hasNews: false,
    events: [],
    source: null,
  };
  try {
    const nearby = await newsNear(symbol, trade.openTime, 30);
    newsWarning = {
      hasNews: nearby.length > 0,
      events: nearby,
      source: lastCalendarStatus()?.note ?? null,
    };
  } catch {
    // calendar unavailable — skip warning silently
  }

  return NextResponse.json({ ...savedTrade, newsWarning });
}
