// ─── /api/quant-macro/world-bank ─────────────────────────────────────────────
//
// Latest World Bank external-balance indicators per G8 currency (current
// account % GDP, reserves, external debt % GNI, GDP growth). Free API, no
// key; annual data with publication lag. Read-only; nulls stay null.

import { NextResponse } from "next/server";
import { getWorldBankExternalBalance } from "@/lib/quant-macro/world-bank";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    const rows = await getWorldBankExternalBalance();
    return NextResponse.json({ rows, source: "World Bank API (api.worldbank.org/v2)" });
  } catch (e: unknown) {
    return NextResponse.json(
      { rows: [], error: e instanceof Error ? e.message : "world-bank failed" },
      { status: 200 }
    );
  }
}
