// ─────────────────────────────────────────────────────────────────────────────
// POST /api/quant-mind/notifications/read-all
//   Marks every unread notification as read (sets readAt = now).
//   Returns: { updated: number }
//
// Idempotent — if there are zero unread rows, returns { updated: 0 } with 200.
// ─────────────────────────────────────────────────────────────────────────────

import { NextResponse } from "next/server";
import { markAllRead } from "@/lib/quant-mind/notifications";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  // ── Auth gate (no-op when auth disabled) ────────────────────────────────
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }

  // ── Rate limit: 10/min per IP (bulk-mutates notification rows) ────────
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anonymous";
  const rl = rateLimit(`post:notifications-read-all:${ip}`, 10);
  if (!rl.ok) {
    return NextResponse.json(
      { error: "Rate limit exceeded. Retry shortly." },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) },
      }
    );
  }

  try {
    const updated = await markAllRead();
    return NextResponse.json({ updated });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json(
      { error: msg, updated: 0 },
      { status: 500 }
    );
  }
}
