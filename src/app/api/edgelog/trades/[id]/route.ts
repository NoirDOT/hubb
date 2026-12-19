import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  // The trade id comes from the URL path. Older callers also send `id` in
  // the body; keep that as a fallback so they still work.
  const { id: pathId } = await ctx.params;
  const body = await req.json().catch(() => ({}));
  const { id: bodyId, tags, playbookId, playbookClear, ...tradeData } = body;
  const id: string | undefined = pathId || bodyId;
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });

  // Mass-assignment defense — caught in AUDIT-EDGELOG. Previously spread
  // `...tradeData` directly into db.trade.update({ data }), so a caller could
  // overwrite protected fields like `createdAt`, `ticket`, `id`, `updatedAt`.
  // Now we whitelist only the journal/annotation fields the user is allowed
  // to edit post-import. Numeric/structural fields (openPrice, lots, etc.)
  // are also whitelisted because the Trade Log UI lets users correct bad
  // imports — but `id`, `ticket`, `createdAt`, `updatedAt` are NEVER editable.
  const ALLOWED_TRADE_FIELDS = [
    "symbol", "direction", "lots", "openPrice", "closePrice", "sl", "tp",
    "profit", "commission", "swap", "netProfit", "rMultiple",
    "openTime", "closeTime", "status", "session",
    "notes", "reason", "auctionState", "chartUrl", "book", "setup", "emotion", "mistakes", "rating",
    // ── Process-journal linkage (PDF: Process Journal / Ops Manual) ──
    "processEntryId",
    "executedAsWritten",
    "deviations",
    "fixForNext",
    // ── Confluence scoring (#1) ──
    "confluenceScore",
    "confluenceChecks",
    // ── Trade type (#5 forward-testing) ──
    "tradeType",
    // ── Forward-test journal columns ──
    "sweepFirst",
    "fiveMinBos",
    "timeInTradeHours",
    "readinessScore",
    "interference",
    "entryAt50",
    "verdict",
  ] as const;

  const updateData: Record<string, unknown> = {};
  for (const key of ALLOWED_TRADE_FIELDS) {
    if (key in tradeData) {
      // JSON-stringify confluenceChecks (stored as String in schema)
      if (key === "confluenceChecks" && typeof tradeData[key] === "object") {
        updateData[key] = JSON.stringify(tradeData[key]);
        // Also compute the score
        const checks = tradeData[key] as Record<string, boolean>;
        updateData.confluenceScore = Object.values(checks).filter(Boolean).length;
      } else {
        updateData[key] = tradeData[key];
      }
    }
  }
  if (playbookId !== undefined) updateData.playbookId = playbookId;
  if (playbookClear) updateData.playbookId = null;

  let updated;
  if (tags !== undefined) {
    await db.tradeTag.deleteMany({ where: { tradeId: id } });
    updated = await db.trade.update({
      where: { id },
      data: {
        ...updateData,
        tags: tags.length > 0
          ? { create: tags.map((t: string) => ({ tag: t })) }
          : undefined,
      },
      include: { tags: true, playbook: true },
    });
  } else {
    updated = await db.trade.update({
      where: { id },
      data: updateData,
      include: { tags: true, playbook: true },
    });
  }
  return NextResponse.json(updated);
}

export async function DELETE(req: NextRequest) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  const sp = req.nextUrl.searchParams;
  const id = sp.get("id");
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });
  await db.trade.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
