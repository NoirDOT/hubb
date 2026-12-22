// ─── Alert delivery (Discord webhook + QmAlert log) ─────────────────────────
//
// One place for outbound cards. Every alert is written to QmAlert first so
// the scoring job can grade it against price later. Sending never throws.

import { db } from "@/lib/db";
import { getDiscordWebhook } from "@/lib/channels-routing";

export async function sendDiscordMessage(
  content: string
): Promise<{ ok: boolean; reason?: string }> {
  // Macro alerts use the macro webhook when configured (fallback: journal).
  const url = getDiscordWebhook("macro").url;
  if (!url) {
    console.warn("[ALERT] DISCORD_WEBHOOK_URL not set — alert logged only.");
    return { ok: false, reason: "no webhook configured" };
  }
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: content.slice(0, 1900) }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      console.warn(`[ALERT] Discord HTTP ${res.status}`);
      return { ok: false, reason: `HTTP ${res.status}` };
    }
    return { ok: true };
  } catch (e: unknown) {
    const reason = e instanceof Error ? e.message : String(e);
    console.warn(`[ALERT] Discord send failed: ${reason}`);
    return { ok: false, reason };
  }
}

export async function logAlert(args: {
  kind: string;
  title: string;
  message: string;
  ref?: unknown;
}): Promise<string | null> {
  try {
    const row = await db.qmAlert.create({
      data: {
        kind: args.kind,
        title: args.title,
        message: args.message,
        refJson: args.ref === undefined ? null : JSON.stringify(args.ref),
      },
    });
    return row.id;
  } catch (e: unknown) {
    console.warn(
      `[ALERT] log failed: ${e instanceof Error ? e.message : String(e)}`
    );
    return null;
  }
}

/** True when an alert with a kind prefix already fired inside `withinMs`. */
export async function alertAlreadySent(
  kindPrefix: string,
  withinMs: number
): Promise<boolean> {
  try {
    const since = new Date(Date.now() - withinMs);
    const row = await db.qmAlert.findFirst({
      where: { kind: { startsWith: kindPrefix }, createdAt: { gte: since } },
      select: { id: true },
    });
    return !!row;
  } catch {
    return false;
  }
}

/** Log to QmAlert and send to Discord. Returns the QmAlert id. */
export async function sendAlert(args: {
  kind: string;
  title: string;
  message: string;
  ref?: unknown;
}): Promise<{ id: string | null; sent: boolean }> {
  const id = await logAlert(args);
  const sent = (await sendDiscordMessage(args.message)).ok;
  return { id, sent };
}
