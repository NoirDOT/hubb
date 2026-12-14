import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  listNotifications,
  getUnreadCount,
  type NotificationType,
} from "@/lib/quant-mind/notifications";

export const dynamic = "force-dynamic";

const TYPES: NotificationType[] = [
  "info",
  "success",
  "warning",
  "error",
  "idea",
  "backtest",
  "macro",
  "alert",
];

/**
 * GET /api/quant-mind/notifications?limit=20&unread=1&type=macro&skip=0
 * Bell feed for the AppShell NotificationBell. Returns in-app rows only
 * (channel: null) — see lib/quant-mind/notifications.ts.
 */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const limit = Math.min(200, Math.max(1, parseInt(sp.get("limit") || "20", 10) || 20));
  const skip = Math.max(0, parseInt(sp.get("skip") || "0", 10) || 0);
  const unreadOnly = sp.get("unread") === "1" || sp.get("unread") === "true";
  const typeParam = sp.get("type") as NotificationType | null;

  const [items, unreadCount, totalCount] = await Promise.all([
    listNotifications({
      limit,
      skip,
      unreadOnly,
      type: typeParam && TYPES.includes(typeParam) ? typeParam : undefined,
    }),
    getUnreadCount(),
    db.qmNotificationLog.count({ where: { channel: null } }).catch(() => 0),
  ]);

  return NextResponse.json({ items, unreadCount, totalCount });
}
