import { NextResponse } from "next/server";
import { auditEnv } from "@/lib/quant-macro/env-audit";

export const dynamic = "force-dynamic";

/**
 * GET /api/quant-macro/env-audit
 *
 * Comprehensive audit of every env var the macro pipeline uses.
 * Returns the status of all 15+ keys (ok/missing/invalid/placeholder),
 * grouped by category (required/optional/flag), with clear detail
 * messages + docs URLs for each missing key.
 *
 * The UI uses this to render an EnvStatusPanel on the Hub showing exactly
 * what's connected vs missing vs invalid — so the user never has to guess
 * why a feature is producing stale/fallback data.
 */
export async function GET() {
  const result = auditEnv();
  return NextResponse.json(result);
}
