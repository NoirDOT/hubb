// ─────────────────────────────────────────────────────────────────────────────
// GET  /api/quant-mind/notifications
//   Query params:
//     ?limit=50     — cap on rows returned (default 50, max 200)
//     ?skip=0       — offset for pagination (default 0; Task 4R NotificationsPage)
//     ?unread=1     — only rows where readAt is null
//     ?type=idea    — only rows of a specific NotificationType
//   Returns: { items: NotificationRow[]; unreadCount: number; totalCount: number }
//
// POST /api/quant-mind/notifications
//   Admin / programmatic creation. Body matches notify() params:
//     { type, title, message, severity?, entityType?, entityId?, payload? }
//   Returns: { item: NotificationRow }
// ─────────────────────────────────────────────────────────────────────────────

import { NextResponse } from "next/server";
import {
  notify,
  listNotifications,
  getUnreadCount,
  type NotificationType,
} from "@/lib/quant-mind/notifications";
import { db } from "@/lib/db";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const VALID_TYPES = new Set<NotificationType>([
  "info",
  "success",
  "warning",
  "error",
  "idea",
  "backtest",
  "macro",
  "alert",
]);

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const sp = url.searchParams;

    const limitParam = parseInt(sp.get("limit") ?? "50", 10);
    const limit = Number.isFinite(limitParam) ? limitParam : 50;

    const skipParam = parseInt(sp.get("skip") ?? "0", 10);
    const skip = Number.isFinite(skipParam) && skipParam > 0 ? skipParam : 0;

    const unreadOnly = sp.get("unread") === "1";
    const typeRaw = sp.get("type");
    const type = typeRaw && VALID_TYPES.has(typeRaw as NotificationType)
      ? (typeRaw as NotificationType)
      : undefined;

    const [items, unreadCount, totalCount] = await Promise.all([
      listNotifications({ limit, skip, unreadOnly, type }),
      getUnreadCount(),
      countAll(),
    ]);

    return NextResponse.json({ items, unreadCount, totalCount });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json(
      { error: msg, items: [], unreadCount: 0, totalCount: 0 },
      { status: 500 }
    );
  }
}

async function countAll(): Promise<number> {
  try {
    return await db.qmNotificationLog.count();
  } catch {
    return 0;
  }
}

export async function POST(req: Request) {
  // BATCH-QMIND-1 fix: this endpoint creates a row in QmNotificationLog
  // (visible to the admin in the bell dropdown). Previously anonymous —
  // any caller could inject 4000-char messages into the admin's feed.
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }

  // Per-IP rate limit — 10 created notifications/minute. Generous enough
  // for programmatic burst use (e.g. an external monitor writing a batch)
  // but caps spam / runaway scripts.
  const ip =
    (req.headers.get("x-forwarded-for") || "").split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "unknown";
  const rl = rateLimit(`post:quant-mind-notifications:${ip}`, 10);
  if (!rl.ok) {
    return NextResponse.json(
      {
        error: `Rate limit: max 10 notifications/minute. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.`,
      },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) },
      }
    );
  }

  try {
    const body = (await req.json().catch(() => ({}))) as {
      type?: string;
      title?: string;
      message?: string;
      severity?: string;
      entityType?: string;
      entityId?: string;
      payload?: Record<string, unknown>;
    };

    if (!body.title || !body.message) {
      return NextResponse.json(
        { error: "title and message are required" },
        { status: 400 }
      );
    }
    if (!body.type || !VALID_TYPES.has(body.type as NotificationType)) {
      return NextResponse.json(
        {
          error: `type must be one of: ${[...VALID_TYPES].join(", ")}`,
        },
        { status: 400 }
      );
    }

    const row = await notify({
      type: body.type as NotificationType,
      title: body.title,
      message: body.message,
      severity: body.severity as
        | "low"
        | "medium"
        | "high"
        | undefined,
      entityType: body.entityType as
        | "idea"
        | "backtest"
        | "article"
        | "macro"
        | "source"
        | "trade"
        | undefined,
      entityId: body.entityId,
      payload: body.payload,
    });

    if (!row) {
      return NextResponse.json(
        { error: "Failed to persist notification (see server logs)." },
        { status: 500 }
      );
    }

    return NextResponse.json({ item: row }, { status: 201 });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
