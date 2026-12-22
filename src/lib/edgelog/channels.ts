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

import { getDiscordWebhook, getTelegramTarget } from "@/lib/channels-routing";

// Journal scope only — macro notifications use their own credentials via
// channels-routing (macro vars with journal fallback). Read lazily per call.

export interface ChannelField {
  name: string;
  value: string;
  inline?: boolean; // Discord-only: sit fields side-by-side
}

export interface ChannelMessage {
  title: string;
  message: string;
  severity?: "low" | "medium" | "high"; // high = red on Discord, bold on Telegram
  emoji?: string; // optional prefix emoji for quick scanning
  /** Structured sections rendered as Discord embed fields / Telegram
   *  bold-labelled blocks. When omitted, "Label: value" lines are lifted
   *  out of `message` automatically. */
  fields?: ChannelField[];
  /** "Open in app" link (Discord embed URL + Telegram link button). */
  linkUrl?: string;
  linkLabel?: string;
}

const SEVERITY_COLORS = { low: 0x10b981, medium: 0xf59e0b, high: 0xef4444 } as const;

/** Macro notifications get a distinct accent so the two bots are scannable at a glance. */
const MACRO_COLORS = { low: 0x5b9eff, medium: 0x9b7eff, high: 0xff5252 } as const;

export function embedTimestamp(): string {
  return new Date().toISOString();
}

export function embedFooter(scope: "journal" | "macro", extra?: string): { text: string } {
  const brand = scope === "macro" ? "Quant Macro" : "EdgeLog";
  return { text: extra ? `${brand} · ${extra}` : brand };
}

function trunc(s: string, max: number): string {
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

/** Split a plain message into description + fields. Explicit fields win;
 *  otherwise "Label: value" lines become fields so existing callers get
 *  structured embeds without changes. */
function splitMessage(msg: ChannelMessage): { description: string; fields: ChannelField[] } {
  if (msg.fields && msg.fields.length > 0) {
    return { description: msg.message, fields: msg.fields };
  }
  const descLines: string[] = [];
  const fields: ChannelField[] = [];
  for (const line of msg.message.split("\n")) {
    const m = line.match(/^([^:\n]{2,48}):\s+(.+)$/);
    if (m && fields.length < 20) {
      // Short label + short value reads best as a metric chip (inline on
      // Discord, joined on one line for Telegram); long text stays a block.
      const name = m[1].trim();
      const value = m[2].trim();
      fields.push({ name, value, inline: name.length <= 22 && value.length <= 28 });
    } else {
      descLines.push(line);
    }
  }
  return { description: descLines.join("\n").trim(), fields };
}

/** Telegram has no inline fields: merge a run of inline fields into one
 *  "Name value · Name value" line so metric triads stay scannable. */
function telegramFieldLines(fields: ChannelField[]): string[] {
  const lines: string[] = [];
  let run: string[] = [];
  const flush = () => {
    if (run.length > 0) lines.push(run.join(" · "));
    run = [];
  };
  for (const f of fields) {
    const piece = f.inline
      ? `*${escTelegram(f.name)}* ${escTelegram(f.value)}`
      : null;
    if (piece) {
      run.push(piece);
      continue;
    }
    flush();
    lines.push(`*${escTelegram(f.name)}*\n${escTelegram(f.value)}`);
  }
  flush();
  return lines;
}

export function buildDiscordEmbed(msg: ChannelMessage, scope: "journal" | "macro" = "journal") {
  const emoji = msg.emoji ? `${msg.emoji} ` : "";
  const { description, fields } = splitMessage(msg);
  const palette = scope === "macro" ? MACRO_COLORS : SEVERITY_COLORS;
  // Discord shows the timestamp under the footer automatically, and the card
  // title should carry the content, not the brand: no author line, short
  // footer, title with emoji.
  const embed: Record<string, unknown> = {
    title: trunc(`${emoji}${msg.title}`, 256),
    color: palette[msg.severity ?? "low"],
    timestamp: embedTimestamp(),
    footer: embedFooter(scope),
  };
  if (msg.linkUrl) embed.url = msg.linkUrl;
  if (description) embed.description = trunc(description, 4096);
  if (fields.length > 0) {
    embed.fields = fields.slice(0, 25).map((f) => ({
      name: trunc(f.name, 256),
      value: trunc(f.value, 1024),
      inline: !!f.inline,
    }));
  }
  return embed;
}

function escTelegram(s: string): string {
  return s.replace(/([\\_*`\[])/g, "\\$1");
}

const TG_DIVIDER = "──────────";

export function formatTelegramText(
  msg: ChannelMessage,
  scope: "journal" | "macro" = "journal"
): string {
  // Telegram already shows the bot's name above the message, so no scope tag
  // here. Layout: title, summary, divider, stacked field blocks, divider,
  // link, and one short note for macro.
  const emoji = msg.emoji ? `${msg.emoji} ` : "";
  const { description, fields } = splitMessage(msg);
  const parts: string[] = [`${emoji}*${escTelegram(msg.title)}*`];
  if (description) parts.push(escTelegram(description));
  if (fields.length > 0) {
    parts.push(`${TG_DIVIDER}\n${telegramFieldLines(fields).join("\n")}`);
  }
  if (msg.linkUrl) {
    parts.push(`${TG_DIVIDER}\n[${escTelegram(msg.linkLabel || "Open in Quant Hub →")}](${msg.linkUrl})`);
  }
  if (scope === "macro") parts.push("_Context only, not a trade signal._");
  return trunc(parts.join("\n\n"), 4096);
}

/**
 * Push a message to all configured external channels (Discord + Telegram).
 * Fire-and-forget — never throws, returns the list of channels attempted.
 */
export async function pushToChannels(
  msg: ChannelMessage,
  scope: "journal" | "macro" = "journal"
): Promise<string[]> {
  const sent: string[] = [];
  const discordUrl = getDiscordWebhook(scope).url;
  const tg = getTelegramTarget(scope);

  // Discord
  if (discordUrl) {
    try {
      const res = await fetch(discordUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ embeds: [buildDiscordEmbed(msg, scope)] }),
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
  if (tg.token && tg.chatId) {
    try {
      const text = formatTelegramText(msg, scope);
      const res = await fetch(`https://api.telegram.org/bot${tg.token}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: tg.chatId,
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
export function getConfiguredChannels(
  scope: "journal" | "macro" = "journal"
): { discord: boolean; telegram: boolean } {
  return {
    discord: !!getDiscordWebhook(scope).url,
    telegram: !!getTelegramTarget(scope).token && !!getTelegramTarget(scope).chatId,
  };
}
