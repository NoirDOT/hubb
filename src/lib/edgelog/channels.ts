// ─────────────────────────────────────────────────────────────────────────────
// channels.ts — Outbound notification channels (Discord + Telegram).
//
// Extends the in-app `notify()` (which only writes to the QmNotificationLog
// table) with actual delivery to Discord (webhook) and Telegram (Bot API).
// Both are configured via env vars; missing config = channel skipped silently.
//
// Why these two channels:
//   • Discord webhook — zero-config on the receive side (just a channel URL),
//     works on phone via the Discord app. Good for a "trading desk" channel.
//   • Telegram Bot — true push to your phone. Create a bot via @BotFather,
//     message it once, get your chat ID. Most reliable cross-platform push.
//
// Web Push (PWA) is intentionally NOT included here — it requires VAPID key
// generation, a service worker, and per-device subscription management.
// Telegram achieves the same "push to my phone" goal far more simply.
//
// Design rules (matching notify()):
//   • NEVER throws. Every channel is wrapped in try/catch — a notification
//     hiccup must never break the parent flow (a stamp, a demon bump, etc.).
//   • Fire-and-forget: callers don't await delivery (the in-app row is the
//     source of truth; channel sends are best-effort).
// ─────────────────────────────────────────────────────────────────────────────

const DISCORD_WEBHOOK_URL = process.env.DISCORD_WEBHOOK_URL;
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID;

export interface ChannelMessage {
  title: string;
  message: string;
  severity?: "low" | "medium" | "high"; // high = red on Discord, bold on Telegram
  emoji?: string; // optional prefix emoji for quick scanning
}

/**
 * Push a message to all configured external channels (Discord + Telegram).
 * Fire-and-forget — never throws, returns the list of channels attempted.
 */
export async function pushToChannels(msg: ChannelMessage): Promise<string[]> {
  const sent: string[] = [];
  const emoji = msg.emoji ? `${msg.emoji} ` : "";
  const severity = msg.severity ?? "low";

  // Discord
  if (DISCORD_WEBHOOK_URL) {
    try {
      const color = severity === "high" ? 0xef4444 : severity === "medium" ? 0xf59e0b : 0x10b981;
      const res = await fetch(DISCORD_WEBHOOK_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          embeds: [{
            title: `${emoji}${msg.title}`,
            description: msg.message,
            color,
          }],
        }),
      });
      // fetch only throws on network failure — a revoked/typo'd webhook URL
      // returns 401/404 and must NOT be reported as sent.
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        console.error(
          `[channels] Discord send failed: HTTP ${res.status} ${text.slice(0, 200)}`,
        );
      } else {
        sent.push("discord");
      }
    } catch (e) {
      console.error("[channels] Discord send failed:", e instanceof Error ? e.message : e);
    }
  }

  // Telegram
  if (TELEGRAM_BOT_TOKEN && TELEGRAM_CHAT_ID) {
    try {
      const text = `${emoji}*${msg.title}*\n\n${msg.message}`;
      const res = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: TELEGRAM_CHAT_ID,
          text,
          parse_mode: "Markdown",
          disable_web_page_preview: true,
        }),
      });
      // Same rule as Discord: HTTP errors (wrong chat id → 400, bad token
      // → 401) are failures, not sends.
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        console.error(
          `[channels] Telegram send failed: HTTP ${res.status} ${text.slice(0, 200)}`,
        );
      } else {
        sent.push("telegram");
      }
    } catch (e) {
      console.error("[channels] Telegram send failed:", e instanceof Error ? e.message : e);
    }
  }

  return sent;
}

/**
 * Convenience: which channels are currently configured?
 */
export function getConfiguredChannels(): { discord: boolean; telegram: boolean } {
  return {
    discord: !!DISCORD_WEBHOOK_URL,
    telegram: !!(TELEGRAM_BOT_TOKEN && TELEGRAM_CHAT_ID),
  };
}
