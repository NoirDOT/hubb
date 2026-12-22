// ─── Channel routing: journal vs macro credentials ────────────────────────────
//
// Two bots/webhooks so journal and macro notifications can be separated:
//   journal (default): DISCORD_WEBHOOK_URL / TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID
//   macro:             DISCORD_WEBHOOK_URL_MACRO / TELEGRAM_BOT_TOKEN_MACRO /
//                      TELEGRAM_CHAT_ID_MACRO
// Macro vars fall back to the journal vars when unset, so behaviour is
// unchanged until the macro vars are set in Vercel. Journal sends NEVER use
// macro credentials. All reads are lazy (function calls, not module consts)
// so env changes apply without code edits. Secrets only ever live in env.

export type ChannelScope = "journal" | "macro";

export interface DiscordTarget {
  url: string | null;
  scope: ChannelScope;
}

export interface TelegramTarget {
  token: string | null;
  chatId: string | null;
  scope: ChannelScope;
}

function envAny(...names: string[]): string | null {
  for (const name of names) {
    const v = process.env[name];
    if (v && v.trim()) return v.trim();
  }
  return null;
}

/** Discord webhook for a scope. Macro falls back to the journal webhook. */
export function getDiscordWebhook(scope: ChannelScope): DiscordTarget {
  if (scope === "macro") {
    const macro = envAny("DISCORD_WEBHOOK_URL_MACRO");
    if (macro) return { url: macro, scope: "macro" };
    return { url: envAny("DISCORD_WEBHOOK_URL"), scope: "journal-fallback" as ChannelScope };
  }
  return { url: envAny("DISCORD_WEBHOOK_URL"), scope: "journal" };
}

/** Telegram bot+chat for a scope. Macro falls back to journal credentials. */
export function getTelegramTarget(scope: ChannelScope): TelegramTarget {
  if (scope === "macro") {
    const token = envAny("TELEGRAM_BOT_TOKEN_MACRO");
    const chatId = envAny("TELEGRAM_CHAT_ID_MACRO");
    if (token || chatId) {
      // Bot token and chat belong together: never mix macro bot with journal chat.
      return {
        token: token ?? null,
        chatId: chatId ?? null,
        scope: "macro",
      };
    }
    return {
      token: envAny("TELEGRAM_BOT_TOKEN"),
      chatId: envAny("TELEGRAM_CHAT_ID"),
      scope: "journal-fallback" as ChannelScope,
    };
  }
  return {
    token: envAny("TELEGRAM_BOT_TOKEN"),
    chatId: envAny("TELEGRAM_CHAT_ID"),
    scope: "journal",
  };
}

/** Human-readable routing state for health/UI surfaces (never secrets). */
export function channelRoutingStatus(): {
  discord: { journal: boolean; macro: boolean; macroUsesFallback: boolean };
  telegram: { journal: boolean; macro: boolean; macroUsesFallback: boolean };
} {
  const jd = getDiscordWebhook("journal");
  const md = getDiscordWebhook("macro");
  const jt = getTelegramTarget("journal");
  const mt = getTelegramTarget("macro");
  return {
    discord: {
      journal: !!jd.url,
      macro: !!md.url,
      macroUsesFallback: md.scope !== "macro",
    },
    telegram: {
      journal: !!(jt.token && jt.chatId),
      macro: !!(mt.token && mt.chatId),
      macroUsesFallback: mt.scope !== "macro",
    },
  };
}
