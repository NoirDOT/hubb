import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { db } from "@/lib/db";
import {
  computeKPIs,
  computeEquityCurve,
  type TradeWithTags,
} from "@/lib/analytics";
import { buildLiveStats } from "@/lib/edgelog/playbook-live-stats";

export const dynamic = "force-dynamic";

/** The 687-chart sheet that lives in src/data/strategy-stats.json. */
const SHEET_KEY = "strategy-687";
const SHEET_NAME = /merged|range[- ]break/i;
/** Flag row: the one-time attach has run. After this, your choice wins. */
const SHEET_SEEDED = "sheet:strategy-687:seeded";

/** True when the one-time attach already ran. */
async function sheetSeedDone(): Promise<boolean> {
  try {
    const row = await db.appSetting.findUnique({ where: { key: SHEET_SEEDED } });
    return Boolean(row);
  } catch {
    // Fail closed: a read error must not re-attach a sheet you removed.
    return true;
  }
}

/** Mark the one-time attach as done, so it never runs again. */
async function markSheetSeedDone(): Promise<void> {
  try {
    await db.appSetting.upsert({
      where: { key: SHEET_SEEDED },
      create: { key: SHEET_SEEDED },
      update: {},
    });
  } catch {
    // A setting write must not fail the request.
  }
}

/**
 * Attach the tested sheet to a playbook row, once. If any row already carries
 * a sheet key, or the flag row exists, this does nothing. After that the key
 * on the row is the only truth: a rename keeps it, and a removal stays removed.
 */
async function attachSheetOnce<T extends { id: string; name: string; isDefault: boolean; sheetKey: string | null }>(
  playbooks: T[],
): Promise<T[]> {
  if (playbooks.length === 0) return playbooks;
  if (playbooks.some((p) => p.sheetKey)) {
    // Somebody chose this already. Record the flag and keep the rows as they are.
    await markSheetSeedDone();
    return playbooks;
  }
  if (await sheetSeedDone()) return playbooks;
  const target =
    playbooks.find((p) => SHEET_NAME.test(p.name)) ??
    playbooks.find((p) => p.isDefault) ??
    playbooks[0];
  try {
    await db.playbook.update({ where: { id: target.id }, data: { sheetKey: SHEET_KEY } });
    target.sheetKey = SHEET_KEY;
  } catch {
    // A read must not fail because the attach write failed. Try again next load.
    return playbooks;
  }
  await markSheetSeedDone();
  return playbooks;
}

/** The Merged Range-Break playbook is a trend continuation playbook. */
const TREND_CONTINUATION = "Trend Continuation";

/**
 * Fix the category tag on the Merged Range-Break playbook, once, in place.
 * The row was first created with the tag Breakout. Your rule: this is a
 * trend continuation plan, not a breakout plan. This runs on each load and
 * only writes when the old tag is still there, so your later choice wins.
 */
async function fixTrendContinuationCategory<T extends { id: string; name: string; category: string | null }>(
  playbooks: T[],
): Promise<void> {
  for (const p of playbooks) {
    if (!SHEET_NAME.test(p.name)) continue;
    if (p.category !== "Breakout") continue;
    try {
      await db.playbook.update({ where: { id: p.id }, data: { category: TREND_CONTINUATION } });
      p.category = TREND_CONTINUATION;
    } catch {
      // A read must not fail because the tag fix write failed.
    }
  }
}

export async function GET() {
  // Security: requireAdmin — caught in AUDIT-EDGELOG. GET returns strategy IP
  // (rules, per-playbook equity curves). Previously unauthenticated.
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  const playbooks = await db.playbook.findMany({
    include: {
      trades: {
        where: { status: "closed", netProfit: { not: null } },
        include: { tags: true },
      },
    },
    orderBy: { createdAt: "asc" },
  });

  // The tested sheet belongs to the playbook row, not to its name. This runs
  // one time only, so a sheet you take off stays off.
  await attachSheetOnce(playbooks);
  await fixTrendContinuationCategory(playbooks);

  const result = playbooks.map((p) => {
    const trades = p.trades as TradeWithTags[];
    const kpis = computeKPIs(trades);
    const equityCurve = computeEquityCurve(trades);
    return {
      ...p,
      stats: kpis,
      // Numbers for the trades you are taking now, not the backtest.
      live: buildLiveStats(trades),
      equityCurve,
      tradeCount: trades.length,
    };
  });

  return NextResponse.json(result);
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
  const playbook = await db.playbook.create({
    data: {
      name: body.name,
      description: body.description || null,
      rules: body.rules || null,
      category: body.category || null,
      color: body.color || "var(--green)",
    },
  });
  return NextResponse.json(playbook);
}

export async function PUT(req: NextRequest) {
  // Security: requireAdmin — caught in AUDIT-EDGELOG. Previously unauthenticated.
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  const body = await req.json();
  const { id, ...data } = body;
  // Whitelist allowed fields — mass-assignment defense.
  const allowed: Record<string, unknown> = {};
  if (typeof data.name === "string") allowed.name = data.name;
  if (typeof data.description === "string" || data.description === null) allowed.description = data.description;
  if (typeof data.rules === "string" || data.rules === null) allowed.rules = data.rules;
  if (typeof data.category === "string" || data.category === null) allowed.category = data.category;
  if (typeof data.color === "string") allowed.color = data.color;
  // Sheets can be moved or removed from a playbook by hand.
  if (typeof data.sheetKey === "string" || data.sheetKey === null) allowed.sheetKey = data.sheetKey;
  // One default at a time. The Telegram bot files a trade without a name here.
  const isDefault = typeof data.isDefault === "boolean" ? data.isDefault : undefined;
  try {
    if (isDefault === true) {
      await db.playbook.updateMany({ data: { isDefault: false } });
    }
    const playbook = await db.playbook.update({
      where: { id },
      data: isDefault === undefined ? allowed : { ...allowed, isDefault },
    });
    // A hand change to the sheet is a choice. Record the flag so the one-time
    // attach never puts the sheet back.
    if ("sheetKey" in data) await markSheetSeedDone();
    return NextResponse.json(playbook);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: `Failed to update playbook: ${msg}` }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  // Security: requireAdmin — caught in AUDIT-EDGELOG. Previously unauthenticated.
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
  try {
    await db.playbook.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: `Failed to delete playbook: ${msg}` }, { status: 500 });
  }
}
