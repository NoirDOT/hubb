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

/**
 * Keep the tested sheet on a real playbook row. If no playbook carries a
 * sheet key yet, attach it to the best match. This runs once, then the key
 * stays on the row, so a rename cannot hide the numbers.
 */
async function attachSheetIfMissing<T extends { id: string; name: string; isDefault: boolean; sheetKey: string | null }>(
  playbooks: T[],
): Promise<T[]> {
  if (playbooks.length === 0) return playbooks;
  if (playbooks.some((p) => p.sheetKey)) return playbooks;
  const target =
    playbooks.find((p) => SHEET_NAME.test(p.name)) ??
    playbooks.find((p) => p.isDefault) ??
    playbooks[0];
  try {
    await db.playbook.update({ where: { id: target.id }, data: { sheetKey: SHEET_KEY } });
    target.sheetKey = SHEET_KEY;
  } catch {
    // A read must not fail because the attach write failed. The card stays
    // hidden only until the next load tries again.
  }
  return playbooks;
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

  // The tested sheet belongs to the playbook row, not to its name.
  await attachSheetIfMissing(playbooks);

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
