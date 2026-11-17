// ─────────────────────────────────────────────────────────────────────────────
// PATCH /api/quant-mind/notifications/[id]
//   Body: { read?: boolean; severity?: "low"|"medium"|"high" }
//   - `read: true`  → sets readAt = now (mark as read).
//   - `read: false` → clears readAt (mark as unread — useful for triage UI).
//   - `severity`    → updates the severity column.
//   Returns: { item: NotificationRow } (the updated row).
//
// DELETE /api/quant-mind/notifications/[id]
//   Returns: { ok: true } (204-style — keeps a JSON body for client convenience).
// ─────────────────────────────────────────────────────────────────────────────

import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { deleteNotification } from "@/lib/quant-mind/notifications";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const VALID_SEVERITIES = new Set(["low", "medium", "high"]);

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  // ── Auth gate (no-op when auth disabled) ────────────────────────────────
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }

  // ── Rate limit: 10/min per IP (mutates notification rows) ──────────────
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anonymous";
  const rl = rateLimit(`post:notifications-patch:${ip}`, 10);
  if (!rl.ok) {
    return NextResponse.json(
      { error: "Rate limit exceeded. Retry shortly." },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) },
      }
    );
  }

  const { id } = await params;
  if (!id) {
    return NextResponse.json(
      { error: "Missing id in path." },
      { status: 400 }
    );
  }

  let body: { read?: boolean; severity?: string };
  try {
    body = (await req.json()) as { read?: boolean; severity?: string };
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON body." },
      { status: 400 }
    );
  }

  const data: { readAt?: Date | null; severity?: string } = {};
  if (body.read === true) data.readAt = new Date();
  else if (body.read === false) data.readAt = null;

  if (body.severity !== undefined) {
    if (!VALID_SEVERITIES.has(body.severity)) {
      return NextResponse.json(
        {
          error: `severity must be one of: ${[...VALID_SEVERITIES].join(", ")}`,
        },
        { status: 400 }
      );
    }
    data.severity = body.severity;
  }

  if (Object.keys(data).length === 0) {
    return NextResponse.json(
      { error: "No actionable fields. Send { read: boolean } and/or { severity: 'low'|'medium'|'high' }." },
      { status: 400 }
    );
  }

  try {
    const item = await db.qmNotificationLog.update({
      where: { id },
      data,
    });
    return NextResponse.json({ item });
  } catch (e: unknown) {
    // Prisma P2025 = row not found. Map to 404.
    const msg = e instanceof Error ? e.message : String(e);
    const isNotFound = /no record|not found|P2025/i.test(msg);
    return NextResponse.json(
      { error: isNotFound ? `Notification ${id} not found.` : msg },
      { status: isNotFound ? 404 : 500 }
    );
  }
}

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  // ── Auth gate (no-op when auth disabled) ────────────────────────────────
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }

  // ── Rate limit: 10/min per IP (mutates notification rows) ──────────────
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anonymous";
  const rl = rateLimit(`post:notifications-delete:${ip}`, 10);
  if (!rl.ok) {
    return NextResponse.json(
      { error: "Rate limit exceeded. Retry shortly." },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) },
      }
    );
  }

  const { id } = await params;
  if (!id) {
    return NextResponse.json(
      { error: "Missing id in path." },
      { status: 400 }
    );
  }
  await deleteNotification(id);
  // Always returns ok — deleteNotification is a no-op if the row is missing,
  // and that's the desired idempotent behavior for a DELETE endpoint.
  return NextResponse.json({ ok: true });
}
