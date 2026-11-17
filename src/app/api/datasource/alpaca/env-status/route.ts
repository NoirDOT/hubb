/**
 * GET /api/datasource/alpaca/env-status
 *
 * Reports whether the Alpaca API credentials are available to the backend via
 * environment variables. This endpoint is read-only — it never echoes the
 * actual key values, only their presence, so the UI can show an accurate
 * "connected" / "not connected" indicator without leaking secrets.
 *
 * The SentimentPanel uses this to decide whether to show a green "auto-
 * detected ALPACA_API_KEY from .env" banner (when envSet === true) or an
 * amber "Alpaca API not configured" warning (when envSet === false). The
 * underlying news-fetch API at /api/sentiment/news independently reads the
 * same env vars at request time, so this status check is purely
 * informational.
 *
 * Response shape:
 *   {
 *     envSet:    boolean,  // true iff both ALPACA_API_KEY and ALPACA_API_SECRET are non-empty
 *     hasKey:    boolean,  // true iff ALPACA_API_KEY is non-empty
 *     hasSecret: boolean,  // true iff ALPACA_API_SECRET is non-empty
 *     source:    "env",    // constant — indicates this endpoint checks env vars only
 *   }
 */
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET() {
  const hasKey = !!process.env.ALPACA_API_KEY;
  const hasSecret = !!process.env.ALPACA_API_SECRET;
  return NextResponse.json({
    envSet: hasKey && hasSecret,
    hasKey,
    hasSecret,
    source: "env",
  });
}
