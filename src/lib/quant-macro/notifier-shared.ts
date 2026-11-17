// ─── Shared notification logging ──────────────────────────────────────────
//
// Extracted from notifier-discord.ts so that both Discord and Telegram
// notifiers can import from here without creating a circular or unnecessary
// dependency between the two channel-specific modules.

import { db } from "@/lib/db";

export interface LogNotificationArgs {
  channel: "discord" | "telegram";
  messageType: "full" | "alert" | "summary";
  payload: unknown;
  status: "ok" | "failed" | "skipped";
  error?: string;
}

/**
 * Log a notification attempt to QmNotificationLog.
 *
 * Used by both Discord and Telegram notifiers so that all sends —
 * successful, failed, or skipped — are captured in a single table
 * for audit and retry purposes.
 */
export async function logNotification(args: LogNotificationArgs): Promise<string> {
  try {
    const row = await db.qmNotificationLog.create({
      data: {
        channel: args.channel,
        messageType: args.messageType,
        payload: JSON.stringify(args.payload).slice(0, 65535),
        status: args.status,
        error: args.error || null,
      },
    });
    return row.id;
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(`[NOTIFY] logNotification failed: ${msg}`);
    return "";
  }
}
