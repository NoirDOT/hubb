// ─── /api/quant-macro/admin-maintenance ─────────────────────────────────────
//
// One-off admin jobs behind the same admin lock as direction-state writes,
// so they can be run from the Advisor page UI instead of a terminal:
//   { action: "retag" }             quarantine unverified non-US proxy rows
//   { action: "fred-proxy" }        sync FRED proxy events (US series)
//   { action: "direction-backfill" } replay stored prints into direction states
// All idempotent and safe to re-run. The fred-proxy sync is the slow one
// (several vintage fetches); if the platform times it out, just run it again.

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import {
  retagUnverifiedProxyEvents,
  syncFredProxyEvents,
} from "@/lib/quant-macro/fred-proxy-backfill";
import { backfillDirectionStates } from "@/lib/quant-macro/direction-state-backfill";

export const dynamic = "force-dynamic";

const ACTIONS = ["retag", "fred-proxy", "direction-backfill"] as const;
type Action = (typeof ACTIONS)[number];

export async function POST(req: NextRequest) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const action = String(body.action ?? "") as Action;
  if (!ACTIONS.includes(action)) {
    return NextResponse.json(
      { error: `action must be one of: ${ACTIONS.join(", ")}` },
      { status: 400 }
    );
  }

  try {
    if (action === "retag") {
      const result = await retagUnverifiedProxyEvents();
      return NextResponse.json({ ok: true, action, ...result });
    }
    if (action === "fred-proxy") {
      const result = await syncFredProxyEvents();
      return NextResponse.json({
        ok: true,
        action,
        created: result.created,
        updated: result.updated,
        skippedConsensus: result.skippedConsensus,
        skippedUnverifiedDate: result.skippedUnverifiedDate,
        errors: result.errors,
        series: result.series.map((s) => ({
          seriesId: s.seriesId,
          currency: s.currency,
          event: s.event,
          created: s.created,
          updated: s.updated,
          errors: s.errors,
          skippedUnverifiedDate: s.skippedUnverifiedDate,
        })),
      });
    }
    const result = await backfillDirectionStates();
    return NextResponse.json({ ok: true, action, ...result });
  } catch (e: unknown) {
    return NextResponse.json(
      { ok: false, action, error: e instanceof Error ? e.message : String(e) },
      { status: 500 }
    );
  }
}
