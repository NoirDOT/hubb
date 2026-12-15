// ─────────────────────────────────────────────────────────────────────────────
// notifications.ts — In-app notification helper.
//
// Persists user-facing notifications to the `QmNotificationLog` Prisma table
// (the in-app feed half — the same table also holds the legacy Discord /
// Telegram audit rows; those fields are left null here). Other features call
// `notify(...)` on success/error milestones (backtest run finished, AI briefing
// ready, ideas extracted, …). The AppShell bell dropdown reads via
// `listNotifications()` / `getUnreadCount()` and marks read via `markRead()`.
//
// Design rules:
//   • NEVER throws. `notify()` is always wrapped in try/catch and silently
//     logs on failure — a notification hiccup must never break the parent
//     flow (a backtest POST, a briefing pipeline run, an idea extraction).
//   • Payload is JSON-stringified and capped at 65535 chars (SQLite TEXT can
//     hold more, but a sane cap keeps the listing payload small).
//   • `type` / `severity` / `entityType` are open string unions in TS but
//     stored as plain strings in SQLite (Prisma can't enforce enums on
//     SQLite). Writers must stick to the documented union values.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db";
import type { QmNotificationLog } from "@prisma/client";

// ── Public types ────────────────────────────────────────────────────────────

export type NotificationType =
  | "info"
  | "success"
  | "warning"
  | "error"
  | "idea"
  | "backtest"
  | "macro"
  | "alert";

export type NotificationChannel = "in_app" | "email" | "webhook";

export type NotificationSeverity = "low" | "medium" | "high";

export type NotificationEntityType =
  | "idea"
  | "backtest"
  | "article"
  | "macro"
  | "source"
  | "trade";

/** The Prisma row shape — what callers can expect from list/get/create. */
export type NotificationRow = QmNotificationLog;

export interface NotifyParams {
  type: NotificationType;
  title: string;
  message: string;
  severity?: NotificationSeverity;
  entityType?: NotificationEntityType;
  entityId?: string;
  /** Arbitrary structured payload — JSON-stringified before storage. */
  payload?: Record<string, unknown>;
}

export interface ListOptions {
  limit?: number;
  /** Skip the first N rows (offset). Used by the paginated NotificationsPage
   *  — Task 4R. Defaults to 0. Clamped to ≥ 0 in `listNotifications`. */
  skip?: number;
  unreadOnly?: boolean;
  type?: NotificationType;
}

// ── Constants ───────────────────────────────────────────────────────────────

const PAYLOAD_MAX_CHARS = 65535;
const DEFAULT_LIST_LIMIT = 50;
const MAX_LIST_LIMIT = 200;

// ── Writers ─────────────────────────────────────────────────────────────────

/**
 * Persist a notification row. NEVER throws — catches all errors and logs.
 * Returns the created row on success, or `null` on failure (so callers can
 * `await notify(...)` without a try/catch if they don't care about the row).
 */
export async function notify(
  params: NotifyParams
): Promise<NotificationRow | null> {
  try {
    const payloadJson = params.payload
      ? JSON.stringify(params.payload).slice(0, PAYLOAD_MAX_CHARS)
      : "{}";

    const row = await db.qmNotificationLog.create({
      data: {
        type: params.type,
        title: params.title.slice(0, 500),
        message: params.message.slice(0, 4000),
        severity: params.severity ?? null,
        entityType: params.entityType ?? null,
        entityId: params.entityId ?? null,
        payload: payloadJson,
        // Legacy audit fields left null — this row is from the in-app path.
        channel: null,
        messageType: null,
        status: "ok",
      },
    });
    return row;
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(`[notifications] notify() failed: ${msg}`);
    return null;
  }
}

// ── Readers ─────────────────────────────────────────────────────────────────

/**
 * List notifications, newest first. Honors limit (default 50, max 200),
 * `skip` (offset, default 0 — used by the paginated NotificationsPage),
 * `unreadOnly` (filters rows where `readAt` is null), and optional `type`.
 */
export async function listNotifications(
  opts: ListOptions = {}
): Promise<NotificationRow[]> {
  const limit = Math.min(
    Math.max(1, opts.limit ?? DEFAULT_LIST_LIMIT),
    MAX_LIST_LIMIT
  );
  const skip = Math.max(0, opts.skip ?? 0);

  // channel:null scopes to in-app rows only — legacy Discord/Telegram audit
  // rows share this table but have no title/message and never get readAt set,
  // so they'd permanently pollute the bell's list and unread count.
  const where: {
    channel?: null;
    readAt?: null;
    type?: string;
  } = { channel: null };
  if (opts.unreadOnly) where.readAt = null;
  if (opts.type) where.type = opts.type;

  try {
    return await db.qmNotificationLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
      skip,
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(`[notifications] listNotifications() failed: ${msg}`);
    return [];
  }
}

/** Count of unread rows (readAt is null). Returns 0 on error. */
export async function getUnreadCount(): Promise<number> {
  try {
    return await db.qmNotificationLog.count({
      where: { readAt: null, channel: null },
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(`[notifications] getUnreadCount() failed: ${msg}`);
    return 0;
  }
}

// ── Mutators ────────────────────────────────────────────────────────────────

/** Mark a single notification as read (sets `readAt` to now). No-op if missing. */
export async function markRead(id: string): Promise<void> {
  try {
    await db.qmNotificationLog.update({
      where: { id },
      data: { readAt: new Date() },
    });
  } catch (e: unknown) {
    // Prisma throws P2025 if the row doesn't exist — that's fine, treat as
    // a no-op. Any other error is logged but never rethrown.
    const msg = e instanceof Error ? e.message : String(e);
    console.error(`[notifications] markRead(${id}) failed: ${msg}`);
  }
}

/** Mark every unread notification as read. Returns the count actually updated. */
export async function markAllRead(): Promise<number> {
  try {
    const res = await db.qmNotificationLog.updateMany({
      where: { readAt: null, channel: null },
      data: { readAt: new Date() },
    });
    return res.count;
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(`[notifications] markAllRead() failed: ${msg}`);
    return 0;
  }
}

/** Delete a single notification by id. No-op if missing. */
export async function deleteNotification(id: string): Promise<void> {
  try {
    await db.qmNotificationLog.delete({ where: { id } });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(`[notifications] deleteNotification(${id}) failed: ${msg}`);
  }
}
