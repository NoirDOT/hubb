import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/edgelog/import-trades
// Accepts: application/json — { trades: ParsedTrade[] }
//
// Why this exists (not file upload):
// Vercel serverless functions have a 4.5 MB request body limit. David's
// backtesting journal is 5.7 MB → the file upload route returned
// FUNCTION_PAYLOAD_TOO_LARGE. The fix: parse the .xlsx on the CLIENT side
// (xlsx lib in the browser), then POST the parsed rows as JSON. A parsed
// trade row is ~500 bytes, so even 200 trades = ~100 KB — well under the limit.
//
// Each trade in the array:
// {
//   symbol, direction, lots, openPrice, closePrice, sl, tp,
//   netProfit, rMultiple, pips, riskAmount,
//   openTime, closeTime, status, session, setup,
//   notes, rating, ticket?
// }
// ─────────────────────────────────────────────────────────────────────────────

interface ParsedTrade {
  symbol: string;
  direction: "buy" | "sell";
  lots?: number;
  openPrice?: number;
  closePrice?: number | null;
  sl?: number | null;
  tp?: number | null;
  netProfit?: number | null;
  rMultiple?: number | null;
  pips?: number | null;
  riskAmount?: number | null;
  openTime: string;
  closeTime?: string | null;
  status?: string;
  session?: string | null;
  setup?: string | null;
  notes?: string | null;
  rating?: number | null;
  ticket?: number;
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
  try {
    const body = await req.json();
    const trades: ParsedTrade[] = body.trades ?? [];
    if (!Array.isArray(trades) || trades.length === 0) {
      return NextResponse.json({ error: "No trades in payload. Send { trades: [...] }" }, { status: 400 });
    }

    const created: any[] = [];
    let skipped = 0;

    for (let i = 0; i < trades.length; i++) {
      const t = trades[i];
      if (!t.symbol || !t.direction) {
        skipped++;
        continue;
      }
      try {
        const trade = await db.trade.create({
          data: {
            ticket: t.ticket ?? (Date.now() % 1000000000 + i),
            symbol: t.symbol.toUpperCase().replace("/", "").replace(" ", ""),
            direction: t.direction,
            lots: t.lots ?? 0,
            openPrice: t.openPrice ?? 0,
            closePrice: t.closePrice ?? null,
            sl: t.sl ?? null,
            tp: t.tp ?? null,
            netProfit: t.netProfit ?? null,
            rMultiple: t.rMultiple ?? null,
            pips: t.pips ?? null,
            riskAmount: t.riskAmount ?? null,
            openTime: t.openTime ? new Date(t.openTime) : new Date(),
            closeTime: t.closeTime ? new Date(t.closeTime) : null,
            status: t.status ?? "closed",
            session: t.session ?? null,
            setup: t.setup ?? null,
            notes: t.notes ?? null,
            rating: t.rating ?? null,
          },
        });
        created.push({ id: trade.id, symbol: trade.symbol, direction: trade.direction, rMultiple: trade.rMultiple });
      } catch {
        skipped++;
      }
    }

    return NextResponse.json({
      ok: true,
      imported: created.length,
      skipped,
      trades: created,
    });
  } catch (e: unknown) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : "import failed" },
      { status: 500 }
    );
  }
}
