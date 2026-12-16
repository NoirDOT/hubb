import { NextRequest, NextResponse } from "next/server";
import type { Trade } from "@prisma/client";
import sharp from "sharp";
import { db } from "@/lib/db";
import { computeTradeMetrics, detectInstrument, pipsBetween } from "@/lib/edgelog/compute";
import {
  checkTradeRisk,
  checkDayRisk,
  checkDailyLoss,
  type DayRiskVerdict,
} from "@/lib/edgelog/risk-guard";
import { getRiskLimits } from "@/lib/edgelog/risk-settings";
import { isBrokerTicket, tradeFingerprint } from "@/lib/edgelog/trade-fingerprint";
import { buildWeekReview } from "@/lib/edgelog/week-review";
import { newsNear, newsLines, nextUsdRelease } from "@/lib/edgelog/news-guard";
import { getTodayStatus } from "@/lib/edgelog/today-status";
import { getMacroSnapshot } from "@/lib/quant-macro/persist";
import { buildGuidedThesis } from "@/lib/quant-macro/guided-thesis";
import { STUDY_MODULES } from "@/data/macro-study-guide";
import bundledSnapshot from "@/data/macro_last_live.json";
import { getYfinanceLivePrice } from "@/lib/yfinance-live";
import {
  parseTradeCommand,
  parseProcessCommand,
  parseCloseCommand,
  parseNoteCommand,
  parseReviewCommand,
  parseVerifyCommand,
  parseReadyCommand,
  readyScore,
} from "@/lib/edgelog/telegram-parse";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// ─────────────────────────────────────────────────────────────────────────────
// /api/edgelog/telegram — Telegram Bot webhook.
//
// GET  → setup status. Open it in a browser or with curl to see if the two env
//        vars are set and what URL to give setWebhook.
// POST → Telegram sends each message here. The bot turns the text into a trade,
//        a note, a review, a process entry, or a closed trade.
//
// Trade:    long EURUSD 1.1000 SL 1.0980 TP 1.1050 lots 0.5 ticket 987654321
// During:   note 123456789 price stalled at the Asia low, holding
// Close:    close 123456789 1.1050
// Review:   after 123456789 I cut it early, no reason
// Process:  pre EURUSD calm London sweep of Asia low, clean FVG
// Photo:    send a chart picture (caption becomes the note)
// Queries:  /check  /stats  /week  /open  /help
//
// Setup:
//   1. Talk to @BotFather, make a bot, copy the token.
//   2. Save TELEGRAM_BOT_TOKEN as a project secret.
//   3. Send one message to your bot, then run:
//      node scripts/telegram-setup.mjs https://your-app.example.com
//   4. Message the bot again. It now logs your trades.
//
// Security: the bot answers only one chat. You do not have to set
// TELEGRAM_CHAT_ID by hand: the first chat that writes is saved in the
// TelegramLink table and locked. TELEGRAM_CHAT_ID (if set) wins over the
// table. A stranger who finds the bot later gets no answer.
// ─────────────────────────────────────────────────────────────────────────────

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
// Trim guards a copy-paste space or quote in Vercel. A spaced value would
// never equal the chat id Telegram sends, and every message would refuse.
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID?.trim().replace(/^["']|["']$/g, "");
const API = (method: string) => `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/${method}`;

// Biggest photo the bot will keep. Telegram allows 20 MB; the database is
// small, and a chart screenshot is far under this.
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

interface TgPhoto {
  file_id: string;
  file_size?: number;
  width: number;
  height: number;
}

interface TgUpdate {
  message?: {
    chat: { id: number };
    from?: { first_name?: string };
    text?: string;
    caption?: string;
    photo?: TgPhoto[];
    message_id: number;
  };
  callback_query?: {
    id: string;
    data?: string;
    from?: { first_name?: string };
    message?: { chat: { id: number }; message_id: number; text?: string };
  };
}

/** One button row for the Telegram inline keyboard. */
type Keyboard = { text: string; data: string }[][];

interface Reply {
  text: string;
  keyboard?: Keyboard;
}

// ── Chat lock ───────────────────────────────────────────────────────────────
// Returns the chat id the bot answers, or null when no chat is locked yet.
// Env wins. Then the TelegramLink table. A database error returns null, so a
// broken DB never stops the logging flow (it is logged instead).

function mask(id: string) {
  return id.length <= 4 ? "****" : "****" + id.slice(-4);
}

async function getLockedChatId(): Promise<{
  chatId: string | null;
  source: "env" | "database" | "none";
}> {
  if (TELEGRAM_CHAT_ID) return { chatId: TELEGRAM_CHAT_ID, source: "env" };
  try {
    const link = await db.telegramLink.findFirst({
      orderBy: { lockedAt: "asc" },
    });
    return link
      ? { chatId: link.chatId, source: "database" }
      : { chatId: null, source: "none" };
  } catch (e) {
    console.error("[telegram] chat lock read failed:", e);
    return { chatId: null, source: "none" };
  }
}

// Save the first chat that writes. Later chats do not overwrite it.
async function lockChat(chatId: string, name?: string): Promise<boolean> {
  try {
    const count = await db.telegramLink.count();
    if (count > 0) return false;
    await db.telegramLink.create({
      data: { chatId, name: name ?? null },
    });
    console.log("[telegram] locked to chat", mask(chatId));
    return true;
  } catch (e) {
    console.error("[telegram] chat lock write failed:", e);
    return false;
  }
}

// ── Telegram API helpers ────────────────────────────────────────────────────
//
// Telegram answers every call with JSON: { ok: true } on success, or
// { ok: false, error_code, description } on failure. The old code never read
// that answer, so a refused reply (bad formatting, message too long, chat
// not found) looked like total silence to the trader. These helpers read the
// answer, log the reason, and retry once in plain text with no formatting.

interface TgResult {
  ok: boolean;
  description?: string;
  errorCode?: number;
}

// Telegram allows 1 to 4096 characters per message. Stay under it.
const TG_MAX_CHARS = 4000;

function splitTelegramText(text: string): string[] {
  if (text.length <= TG_MAX_CHARS) return [text];
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > TG_MAX_CHARS) {
    const cut = rest.lastIndexOf("\n", TG_MAX_CHARS);
    const at = cut > TG_MAX_CHARS / 2 ? cut : TG_MAX_CHARS;
    chunks.push(rest.slice(0, at));
    rest = rest.slice(at).replace(/^\n/, "");
  }
  if (rest) chunks.push(rest);
  return chunks;
}

// Drop the formatting marks so a plain retry shows clean words.
function plainText(text: string): string {
  return text.replace(/[*_`]/g, "");
}

async function tgPost(
  method: string,
  body: Record<string, unknown>,
  logKey?: string,
  chatId?: string
): Promise<TgResult> {
  try {
    const res = await fetch(API(method), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = (await res.json().catch(() => null)) as {
      ok?: boolean;
      description?: string;
      error_code?: number;
    } | null;
    if (!res.ok || !json || json.ok !== true) {
      const why = json?.description ?? `HTTP ${res.status}`;
      console.error(
        `[telegram] ${method} refused (HTTP ${res.status}, code ${json?.error_code ?? "?"}): ${why}`
      );
      if (logKey) {
        const chatLine = chatId ? `Chat: ${mask(chatId)}. ` : "";
        console.error(
          `[telegram] ${logKey} reply failed. ${chatLine}${method} was refused: ${why}`
        );
      }
      return { ok: false, description: why, errorCode: json?.error_code };
    }
    if (logKey) {
      const chatLine = chatId ? ` to chat ${mask(chatId)}` : "";
      console.log(`[telegram] ${logKey} reply sent${chatLine}`);
    }
    return { ok: true };
  } catch (e) {
    const why = e instanceof Error ? e.message : "network error";
    console.error(`[telegram] ${method} failed:`, e);
    if (logKey) {
      const chatLine = chatId ? `Chat: ${mask(chatId)}. ` : "";
      console.error(
        `[telegram] ${logKey} reply failed. ${chatLine}${why}`
      );
    }
    return { ok: false, description: why };
  }
}

async function sendMessage(
  chatId: string,
  reply: Reply,
  logKey?: string
): Promise<boolean> {
  if (!TELEGRAM_BOT_TOKEN) {
    if (logKey) {
      console.error(
        `[telegram] ${logKey} reply NOT sent: no bot token. Chat: ${mask(chatId)}. Text: ${reply.text.slice(0, 120)}`
      );
    }
    return false;
  }
  let allSent = true;
  const chunks = splitTelegramText(reply.text);
  for (let i = 0; i < chunks.length; i++) {
    const body: Record<string, unknown> = {
      chat_id: chatId,
      text: chunks[i],
      parse_mode: "Markdown",
      disable_web_page_preview: true,
    };
    // Buttons go on the last chunk only.
    if (reply.keyboard?.length && i === chunks.length - 1) {
      body.reply_markup = {
        inline_keyboard: reply.keyboard.map((row) =>
          row.map((b) => ({ text: b.text, callback_data: b.data }))
        ),
      };
    }
    const sent = await tgPost("sendMessage", body, logKey, chatId);
    if (sent.ok) continue;
    // One retry in plain text, no formatting and no buttons. A formatting
    // error then still reaches the trader instead of vanishing.
    const plain = await tgPost(
      "sendMessage",
      {
        chat_id: chatId,
        text: plainText(chunks[i]),
        disable_web_page_preview: true,
      },
      logKey,
      chatId
    );
    if (!plain.ok) {
      allSent = false;
      console.error(
        `[telegram] reply to chat ${mask(chatId)} lost twice. First: ${sent.description}. Plain retry: ${plain.description}`
      );
    }
  }
  return allSent;
}

// Take the buttons off a message and add one line of text to it.
async function editMessage(
  chatId: string,
  messageId: number,
  text: string
): Promise<void> {
  if (!TELEGRAM_BOT_TOKEN) return;
  const edited = await tgPost("editMessageText", {
    chat_id: chatId,
    message_id: messageId,
    text,
    parse_mode: "Markdown",
    disable_web_page_preview: true,
    reply_markup: { inline_keyboard: [] },
  });
  if (!edited.ok) {
    await tgPost("editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text: plainText(text),
      disable_web_page_preview: true,
      reply_markup: { inline_keyboard: [] },
    });
  }
}

async function answerCallback(id: string, text: string, alert = false): Promise<void> {
  if (!TELEGRAM_BOT_TOKEN) return;
  await tgPost("answerCallbackQuery", {
    callback_query_id: id,
    text,
    show_alert: alert,
  });
}

// ── GET: setup status ───────────────────────────────────────────────────────
//
// Also asks Telegram what it has: is the webhook set, and does it point at
// this app? If an old or wrong address is set there, Telegram calls that
// address and the bot looks dead. `webhookOk` is true only when Telegram
// holds exactly this app's webhook URL.
async function getWebhookStatus(): Promise<{
  webhookOk: boolean;
  webhookSetUrl: string | null;
  pendingUpdates: number | null;
  lastError: string | null;
}> {
  if (!TELEGRAM_BOT_TOKEN) {
    return { webhookOk: false, webhookSetUrl: null, pendingUpdates: null, lastError: null };
  }
  try {
    const res = await fetch(API("getWebhookInfo"), { method: "GET" });
    const json = (await res.json().catch(() => null)) as {
      ok?: boolean;
      result?: {
        url?: string;
        pending_update_count?: number;
        last_error_message?: string;
      };
    } | null;
    const r = json?.result;
    return {
      webhookOk: Boolean(r?.url),
      webhookSetUrl: r?.url ?? null,
      pendingUpdates: r?.pending_update_count ?? null,
      lastError: r?.last_error_message ?? null,
    };
  } catch (e) {
    console.error("[telegram] webhook check failed:", e);
    return { webhookOk: false, webhookSetUrl: null, pendingUpdates: null, lastError: null };
  }
}

export async function GET(req: NextRequest) {
  const origin = req.nextUrl.origin;
  const lock = await getLockedChatId();
  const limits = await getRiskLimits();
  const defaultPlaybook = await db.playbook
    .findFirst({ where: { isDefault: true }, select: { name: true } })
    .catch(() => null);
  const webhook = await getWebhookStatus();
  const expectedUrl = `${origin}/api/edgelog/telegram`;
  const webhookMatches = webhook.webhookSetUrl === expectedUrl;
  return NextResponse.json({
    defaultPlaybook: defaultPlaybook?.name ?? null,
    ok: Boolean(TELEGRAM_BOT_TOKEN && lock.chatId && webhook.webhookOk && webhookMatches),
    webhookOk: webhook.webhookOk && webhookMatches,
    webhookSetUrl: webhook.webhookSetUrl,
    webhookMatches,
    pendingUpdates: webhook.pendingUpdates,
    lastError: webhook.lastError,
    hasToken: Boolean(TELEGRAM_BOT_TOKEN),
    hasChatId: Boolean(lock.chatId),
    lockSource: lock.source,
    lockedChat: lock.chatId ? mask(lock.chatId) : null,
    webhookUrl: expectedUrl,
    risk: {
      equity: limits.equity,
      perTradePct: limits.perTradePct,
      perTradeAmount: limits.perTradeAmount,
      maxOpenPct: limits.maxOpenPct,
      maxOpenAmount: limits.maxOpenAmount,
      maxDailyLossPct: limits.maxDailyLossPct,
      maxDailyLossAmount: limits.maxDailyLossAmount,
      source: limits.source,
    },
    nextStep: !TELEGRAM_BOT_TOKEN
      ? "Set TELEGRAM_BOT_TOKEN as a project secret."
      : !lock.chatId
        ? "Send any message to the bot. The first chat is locked automatically."
        : !webhook.webhookOk
          ? "No webhook is set in Telegram. Run: node scripts/telegram-setup.mjs " + origin
          : !webhookMatches
            ? "Telegram points at a different address. Re-run: node scripts/telegram-setup.mjs " + origin
            : "Run: node scripts/telegram-setup.mjs " + origin,
  });
}

// ── POST: Telegram webhook ──────────────────────────────────────────────────

export async function POST(req: NextRequest) {
  const update: TgUpdate = await req.json();

  // A button press from an earlier reply.
  if (update.callback_query) {
    return await onCallback(update.callback_query);
  }

  const msg = update.message;
  if (!msg) return NextResponse.json({ ok: true });

  const chatId = String(msg.chat.id);

  // Security: one chat only. First chat locks itself. Others are refused.
  const lock = await getLockedChatId();
  let justLocked = false;
  if (!lock.chatId) {
    justLocked = await lockChat(chatId, msg.from?.first_name);
  } else if (chatId !== lock.chatId) {
    console.log("[telegram] refused chat", mask(chatId), "locked", mask(lock.chatId));
    // Answer /id and /help from any chat. No trade or other command passes.
    // A silent refusal looks like a dead bot, so tell the wrong chat its
    // own number and which chat is locked. The user can then fix the
    // TELEGRAM_CHAT_ID env value (trimmed above) or use the locked chat.
    const peek = (msg.text ?? "").trim().toLowerCase();
    if (peek === "/id" || peek === "id") {
      await sendMessage(chatId, {
        text:
          "This chat is not the locked chat, so no trade command will pass here.\n\n" +
          `Your chat ID: ${chatId}\n` +
          `Locked chat ends in: ${mask(lock.chatId)}\n\n` +
          "Send trades from the locked chat. Or set TELEGRAM_CHAT_ID to your chat ID in Vercel, with no spaces and no quotes, then redeploy.",
      });
    } else if (peek === "/help" || peek === "help" || peek === "/start") {
      await sendMessage(chatId, {
        text:
          "This chat is not the locked chat, so no trade command will pass here.\n\n" +
          "Send `/id` here to see your chat ID.\n" +
          `Locked chat ends in: ${mask(lock.chatId)}`,
      });
    }
    return NextResponse.json({ ok: false, error: "Unauthorized chat_id" });
  }

  const name = msg.from?.first_name || "Trader";
  const incomingText = msg.text?.trim() ?? "";
  const incomingLower = incomingText.toLowerCase();
  const isWeekendCommand =
    incomingLower === "weekend" ||
    incomingLower === "/weekend" ||
    incomingLower === "/weekly";
  const isWeekendNote = /^(?:weekend|weekly|sunday)\s+/i.test(incomingText);
  const weekendLogKey = isWeekendCommand
    ? "weekend command"
    : isWeekendNote
      ? "weekend note"
      : undefined;
  if (weekendLogKey) {
    // Arrival mark first: when this line is in Vercel logs, the locked
    // chat's message reached the bot. The refused-chat line never reaches here.
    console.log(
      `[telegram] ${weekendLogKey} arrived from locked chat ${mask(chatId)}`
    );
  }
  let reply: Reply;

  try {
    if (msg.photo?.length) {
      reply = await savePhoto(msg.photo, msg.caption ?? "", msg.message_id);
    } else if (msg.text) {
      reply = await handleMessage(msg.text.trim(), name, chatId);
    } else {
      return NextResponse.json({ ok: true });
    }
  } catch (e) {
    // A failed command must still answer. Silence looks like a dead bot.
    if (weekendLogKey) {
      console.error(
        `[telegram] ${weekendLogKey} failed before a reply was built:`,
        e
      );
    }
    console.error("[telegram] command failed:", e);
    reply = {
      text:
        "⚠️ That command hit an error and nothing was saved.\n" +
        "Try again, or send `/help`.\n" +
        (e instanceof Error ? e.message.slice(0, 300) : ""),
    };
  }

  if (justLocked) {
    reply.text += `\n\n🔒 _Locked to this chat. Other chats get no answer._`;
  }
  const replySent = await sendMessage(chatId, reply, weekendLogKey);
  if (weekendLogKey) {
    if (replySent) {
      console.log(
        `[telegram] ${weekendLogKey} answered. Reply sent and accepted: first line "${reply.text.split("\n")[0].slice(0, 120)}"`
      );
    } else {
      console.error(
        `[telegram] ${weekendLogKey} reply FAILED to reach locked chat ${mask(chatId)}. Look above for the refused reason.`
      );
    }
  }

  return NextResponse.json({ ok: true });
}

// ── Inline buttons ──────────────────────────────────────────────────────────
// close:<ticket>:now  → close at the live price
// close:<ticket>:be   → close at the entry price (break-even)

async function onCallback(cq: NonNullable<TgUpdate["callback_query"]>): Promise<NextResponse> {
  const chatId = String(cq.message?.chat.id ?? "");
  const messageId = cq.message?.message_id;

  const lock = await getLockedChatId();
  if (lock.chatId && chatId !== lock.chatId) {
    await answerCallback(cq.id, "Not allowed.");
    return NextResponse.json({ ok: false, error: "Unauthorized chat_id" });
  }

  const parts = (cq.data ?? "").split(":");
  if (parts[0] !== "close" || parts.length < 3) {
    await answerCallback(cq.id, "Unknown button.");
    return NextResponse.json({ ok: true });
  }
  const ticket = Number(parts[1]);
  const mode = parts[2];

  const trade = await db.trade.findUnique({ where: { ticket } });
  if (!trade) {
    await answerCallback(cq.id, "That trade is gone.", true);
    return NextResponse.json({ ok: true });
  }
  if (trade.status === "closed") {
    await answerCallback(cq.id, `Already closed at ${trade.closePrice ?? "—"}.`);
    return NextResponse.json({ ok: true });
  }

  let exit: number | null = null;
  if (mode === "be") {
    exit = trade.openPrice;
  } else {
    const live = await getYfinanceLivePrice(trade.symbol);
    exit = live?.price ?? null;
    if (exit == null) {
      await answerCallback(cq.id, "No live price right now. Send close <ticket> <price>.", true);
      return NextResponse.json({ ok: true });
    }
  }

  const result = await applyClose(trade, exit);
  await answerCallback(
    cq.id,
    `Closed ${trade.symbol} at ${exit}` +
      (result.r != null ? ` (${result.r > 0 ? "+" : ""}${result.r.toFixed(2)}R)` : "")
  );

  if (messageId) {
    const old = cq.message?.text ?? "";
    await editMessage(
      chatId,
      messageId,
      `${old}\n\n✅ *Closed at ${exit}*` +
        (result.r != null ? ` · ${result.r > 0 ? "+" : ""}${result.r.toFixed(2)}R` : "")
    );
  }
  return NextResponse.json({ ok: true });
}

// ── Text commands ───────────────────────────────────────────────────────────

async function handleMessage(text: string, name: string, chatId: string): Promise<Reply> {
  const lower = text.toLowerCase();

  // /id — show this chat's id. Only needed when you want to pin it by hand.
  if (lower === "/id" || lower === "id") {
    return {
      text: `Chat ID: \`${chatId}\`\n_The bot is pinned to this chat already. Set TELEGRAM_CHAT_ID only to choose the chat yourself._`,
    };
  }

  // bias <PAIR> <view> — set today's bias on the daily routine.
  const biasMatch = text.match(/^(?:bias|dir)\s+([A-Za-z0-9.\/]+)\s+(bullish|bearish|neutral|up|down|long|short)$/i);
  if (biasMatch) {
    const pair = biasMatch[1].toUpperCase();
    const raw = biasMatch[2].toLowerCase();
    const view = raw === "up" || raw === "long" ? "bullish" : raw === "down" || raw === "short" ? "bearish" : raw;
    const dayStart = new Date();
    dayStart.setUTCHours(0, 0, 0, 0);
    const dayEnd = new Date(dayStart.getTime() + 86400000);
    const routine = await db.preMarketRoutine.findFirst({
      where: { date: { gte: dayStart, lt: dayEnd } },
      orderBy: { date: "desc" },
    });
    let bias: Record<string, string> = {};
    if (routine) {
      try { bias = JSON.parse(routine.biasJson) as Record<string, string>; } catch { bias = {}; }
    }
    bias[pair] = view;
    const biasJson = JSON.stringify(bias);
    let savedScore: number | null = routine?.readinessScore ?? null;
    if (routine) {
      await db.preMarketRoutine.update({ where: { id: routine.id }, data: { biasJson } });
    } else {
      await db.preMarketRoutine.create({ data: { date: new Date(), biasJson } });
    }
    return {
      text: [
        `✅ *Bias saved for today*`,
        `${pair}: ${view}`,
        ...(savedScore != null ? [`Ready score today: *${savedScore} / 5*`] : []),
        ``,
        `_Today so far:_`,
        ...Object.entries(bias).map(([k, v]) => `• ${k} — ${v}`),
      ].join("\n"),
    };
  }

  // bias — show today's bias.
  if (lower === "bias" || lower === "/bias" || lower === "/routine") {
    const dayStart = new Date();
    dayStart.setUTCHours(0, 0, 0, 0);
    const dayEnd = new Date(dayStart.getTime() + 86400000);
    const routine = await db.preMarketRoutine.findFirst({
      where: { date: { gte: dayStart, lt: dayEnd } },
      orderBy: { date: "desc" },
    });
    if (!routine) {
      return { text: `No routine for today yet.\nSet the bias: \`bias EURUSD bullish\`` };
    }
    let bias: Record<string, string> = {};
    let levels: Record<string, { buySide?: string; sellSide?: string }> = {};
    try { bias = JSON.parse(routine.biasJson) as Record<string, string>; } catch { bias = {}; }
    try { levels = JSON.parse(routine.levelsJson) as Record<string, { buySide?: string; sellSide?: string }>; } catch { levels = {}; }
    const lines = [
      `*Today's routine*`,
      `Session: ${routine.session}${routine.killzoneStart ? ` ${routine.killzoneStart}–${routine.killzoneEnd ?? ""}` : ""}`,
      `Risk: ${routine.riskPerTrade}% per trade · max ${routine.maxTrades} trades`,
      ...(routine.readinessScore != null ? [`Ready score: *${routine.readinessScore} / 5*`] : []),
      ``,
      `*Bias:*`,
      ...(Object.keys(bias).length ? Object.entries(bias).map(([k, v]) => `• ${k} — ${v}`) : [`_none yet — send_ \`bias EURUSD bullish\``]),
    ];
    if (Object.keys(levels).length) {
      lines.push(``, `*Levels:*`);
      for (const [k, v] of Object.entries(levels)) lines.push(`• ${k} — buy ${v.buySide ?? "—"} · sell ${v.sellSide ?? "—"}`);
    }
    if (routine.notes) lines.push(``, `_${routine.notes.slice(0, 400)}_`);
    return { text: lines.join("\n") };
  }

  // bias chain — post 5 order: rates, then dollar, then auction.
  if (lower === "bias chain") {
    const s = await getTodayStatus();
    const biasText = Object.entries(s.bias)
      .map(([k, v]) => `${k} ${v}`)
      .join(" · ") || "none set";
    // Next High/Medium USD release (today, else this week).
    let nextNews = "no USD release found this week";
    try {
      const rel = await nextUsdRelease(new Date());
      if (rel) nextNews = `${rel.event} · ${rel.impact} · ${new Date(rel.date).toLocaleString("en-GB", { timeZone: "UTC", hour: "2-digit", minute: "2-digit", day: "2-digit", month: "short" })} UTC`;
    } catch {}
    return {
      text: [
        `*Bias chain*`,
        `1 · Rates → next USD release: ${nextNews}`,
        `2 · Dollar → bias: ${biasText}`,
        `3 · Auction → trade what it accepts; fade a fast rejection; stay flat in balance`,
        `If macro and auction disagree: trade the range or stay flat.`,
      ].join("\n"),
    };
  }

  // /guided — today's guided thesis (same builder as the Guided page/brief).
  if (lower === "/guided" || lower === "guided") {
    try {
      let snapshot = (await getMacroSnapshot().catch(() => null)) as Record<string, any> | null;
      if (!snapshot) {
        const b = bundledSnapshot as { timestamp?: string } | null;
        snapshot = b && typeof b.timestamp === "string" ? { ...b, _source: "snapshot" } : null;
      }
      if (!snapshot) {
        return { text: "No macro snapshot available yet — the daily refresh hasn't produced one." };
      }
      const limits = await getRiskLimits();
      const thesis = buildGuidedThesis(
        snapshot as any,
        { equity: limits.equity, riskPct: limits.perTradePct, riskUsd: limits.perTradeAmount },
        new Date(),
      );
      const escT = (s: unknown) => String(s).replace(/([\\_*`\[])/g, "\\$1");
      const lines = [
        `*🧭 Guided brief — ${escT(thesis.confidence)}*`,
        ``,
        escT(thesis.headline),
        ``,
        escT(thesis.plainSummary),
      ];
      if (thesis.decision === "guided_trade" && thesis.card) {
        const c = thesis.card;
        lines.push(
          ``,
          `*🎯 Trigger:* ${c.trigger}`,
          `*🛑 Stop:* ${c.stop}`,
          `*🏁 Target:* ${c.target} (${c.riskReward}R)`,
          `*💰 Size:* risk $${c.size.riskUsd.toFixed(2)} (${c.size.riskPct}% of $${c.size.equityUsd.toLocaleString()})${c.size.lots != null ? ` · ${c.size.lots} lots` : ""}`,
          `*❌ Wrong if:* ${escT(c.invalidation)}`,
        );
      } else {
        const failed = thesis.gates.filter((g) => !g.passed).map((g) => g.label);
        if (failed.length) lines.push(``, `*⛔ Blocked by:* ${escT(failed.join(", "))}`);
      }
      lines.push(``, `_Data: ${escT(thesis.source)} · ${escT(thesis.asof)}_`);
      return { text: lines.join("\n") };
    } catch (e) {
      return { text: `⚠️ Guided brief failed: ${e instanceof Error ? e.message : "unknown error"}` };
    }
  }

  // /review — study skills due for spaced review (server-synced progress).
  if (lower === "/review") {
    const row = await db.studyProgress.findUnique({ where: { id: "current" } }).catch(() => null);
    if (!row) {
      return { text: "No server study progress yet — open the Study Guide once to sync your levels." };
    }
    let prog: any;
    try {
      prog = JSON.parse(row.data);
    } catch {
      return { text: "⚠️ Study progress on the server is corrupted." };
    }
    const due = STUDY_MODULES.filter((m) => {
      const lvl = Number(prog?.levels?.[m.module] ?? 0);
      if (lvl < 3) return false;
      const ref = prog?.lastReviewAt?.[m.module] ?? prog?.level3At?.[m.module];
      return ref != null && Date.now() - new Date(ref).getTime() >= 7 * 86400000;
    });
    if (due.length === 0) {
      return { text: `🎓 No study reviews due. 🎉` };
    }
    return {
      text: [
        `*🎓 Study reviews due (${due.length})*`,
        ``,
        ...due.map((m) => `• ${m.title}`),
        ``,
        `_Open Quant Macro → Study Guide to work through them._`,
      ].join("\n"),
    };
  }

  // weekend — the short week-in-review template, numbers already filled in.
  // Sent on its own every Friday too (see /api/cron/weekend-review).
  if (lower === "weekend" || lower === "/weekend" || lower === "/weekly") {
    return { text: await buildWeekReview() };
  }

  // weekend <text> — this week's review note.
  const weekendMatch = text.match(/^(?:weekend|weekly|sunday)\s+([\s\S]+)$/i);
  if (weekendMatch) {
    const note = weekendMatch[1].trim();
    const now = new Date();
    const monday = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - ((now.getUTCDay() + 6) % 7))
    );
    const existing = await db.weekendReview.findFirst({ where: { weekOf: monday } });
    if (existing) {
      const merged = existing.noteToSelf ? `${existing.noteToSelf}\n${note}` : note;
      await db.weekendReview.update({ where: { id: existing.id }, data: { noteToSelf: merged } });
    } else {
      await db.weekendReview.create({ data: { weekOf: monday, noteToSelf: note } });
    }
    return {
      text: [
        `✅ *Weekend review saved*`,
        `Week of ${monday.toISOString().slice(0, 10)}`,
        ``,
        `_${note.slice(0, 300)}_`,
      ].join("\n"),
    };
  }

  // /help
  if (lower === "/help" || lower === "help" || lower === "/start") {
    return {
      text: [
        `*EdgeLog Bot — commands*`,
        ``,
        `_Log a trade:_`,
        "`long EURUSD 1.1000 SL 1.0980 TP 1.1050 lots 0.5 why rates down, dollar soft`",
        "`buy XAUUSD 2300 SL 2295 state acceptance`",
        ``,
        `_Add the broker order number so the trade counts against the idea:_`,
        "`long EURUSD 1.1000 SL 1.0980 ticket 987654321`",
        "`verify 123456789 987654321` — attach it later to a saved trade",
        ``,
        `_Name the playbook (optional):_`,
        "`long EURUSD 1.1000 SL 1.0980 pb Merged`",
        "`/playbooks` — the list · `default <name>` — pick the default",
        ``,
        `_Add a note while it runs:_`,
        "`note 123456789 price stalled at the Asia low, holding`",
        ``,
        `_Close a trade (buttons come with the reply):_`,
        "`close 123456789 1.1050`",
        ``,
        `_Save the review after the close:_`,
        "`after 123456789 I cut it early, no reason`",
        ``,
        `_Log a process entry (before the trade):_`,
        "`pre EURUSD calm London sweep of Asia low, FVG clean`",
        ``,
        `_Send a chart screenshot:_`,
        `Send the photo. The caption becomes the note.`,
        ``,
        `_Daily routine and weekend review:_`,
        "`bias EURUSD bullish` — today's bias \`bias chain\` — rate path, dollar, then auction · `bias` shows the day",
        "`weekend` — the week-in-review template, numbers filled in",
        "`weekend I forced two trades` — save this week's review note",
        "`ready 4 2 5` — sleep, stress, clarity (1 to 5 each)",
        ``,
        `_Which book (account):_`,
        "`long EURUSD 1.1000 SL 1.0980 pb Merged book Prop 2`",
        ``,
        `_Queries:_`,
        "`/check` — open trades with the live price and R",
        "`/id` — this chat's id",
        "`/stats` — today's trade count + R",
        "`/week` — this week's summary",
        "`/risk` — risk taken today against the 0.5% rule",
        "`/open` — trades still open, with buttons to close",
        "`/guided` — today's guided thesis · `/review` — study skills due",
      ].join("\n"),
    };
  }

  // /check — live price and R for every open trade
  if (lower === "/check" || lower === "check") {
    return await checkOpenTrades();
  }

  // /playbooks — the list, with the default marked
  if (lower === "/playbooks" || lower === "/books") {
    return await listPlaybooks();
  }

  // default <name> — the playbook used when a trade line names none
  if (/^default\s/i.test(text)) {
    return await setDefaultPlaybook(text.replace(/^default\s+/i, "").trim());
  }

  // /chart <id> — send a saved screenshot back to the phone
  const chart = lower.match(/^\/chart\s+(\S+)$/);
  if (chart) {
    const sent = await sendChart(chatId, chart[1]);
    return {
      text: sent
        ? `🖼 Sent the chart again.`
        : `⚠️ No picture with id \`${chart[1]}\`.`,
    };
  }

  // /stats — today's trades
  if (lower === "/stats") {
    const start = new Date(); start.setUTCHours(0, 0, 0, 0);
    const trades = await db.trade.findMany({
      where: { openTime: { gte: start } },
    });
    const closed = trades.filter(t => t.status === "closed");
    const totalR = closed.reduce((s, t) => s + (t.rMultiple ?? 0), 0);
    return {
      text: `*Today's stats*\nTrades: ${trades.length} (${closed.length} closed)\nTotal R: ${totalR > 0 ? "+" : ""}${totalR.toFixed(2)}R`,
    };
  }

  // /week — this week's summary. Forced trades sit apart.
  if (lower === "/week") {
    const weekAgo = new Date(Date.now() - 7 * 86400000);
    const trades = await db.trade.findMany({
      where: { openTime: { gte: weekAgo }, status: "closed" },
    });
    const wins = trades.filter(t => (t.netProfit ?? 0) > 0).length;
    const totalR = trades.reduce((s, t) => s + (t.rMultiple ?? 0), 0);
    const forcedTrades = trades.filter(t => t.forced);
    const normalTrades = trades.filter(t => !t.forced);
    const sumR = (list: typeof trades) => list.reduce((s, t) => s + (t.rMultiple ?? 0), 0);
    return {
      text: [
        `*Week summary*`,
        `Trades: ${trades.length}`,
        `Wins: ${wins} (${trades.length ? Math.round(wins / trades.length * 100) : 0}%)`,
        `Total R: ${totalR > 0 ? "+" : ""}${totalR.toFixed(2)}R`,
        ``,
        `*Normal trades*`,
        `• ${normalTrades.length} trades · ${sumR(normalTrades) > 0 ? "+" : ""}${sumR(normalTrades).toFixed(2)}R`,
        `*Forced trades*`,
        ...(forcedTrades.length ? [
          `• ${forcedTrades.length} trades · ${sumR(forcedTrades) > 0 ? "+" : ""}${sumR(forcedTrades).toFixed(2)}R`,
          `_Forced = saved with_ \`force\` _past a hold._`,
        ] : [`• none this week`]),
      ].join("\n"),
    };
  }

  // /open — open trades with close buttons
  if (lower === "/open") {
    const open = await db.trade.findMany({
      where: { status: "open" },
      orderBy: { openTime: "desc" },
      take: 15,
    });
    if (open.length === 0) return { text: `No open trades.` };
    return {
      text: [
        `*Open trades*`,
        ...open.map(t =>
          `\`${t.ticket}\` ${t.direction.toUpperCase()} ${t.symbol} @ ${t.openPrice}` +
          (t.sl != null ? ` SL ${t.sl}` : "") +
          (t.verified ? ` ✓` : ` (no broker ticket)`)
        ),
        ``,
        `_Close one:_ \`close <ticket> <exit price>\`, or tap a button.`,
      ].join("\n"),
      keyboard: closeKeyboard(open),
    };
  }

  // /risk — the day's risk against the 0.5% prop rule and the day cap
  if (lower === "/risk" || lower === "/day" || lower === "risk") {
    return await dayRiskReply();
  }

  // ready <sleep> <stress> <clarity> — today's readiness score
  if (/^ready\s/i.test(text)) {
    return await readyReply(text);
  }

  // verify <journal ticket> <broker ticket> — prove a saved trade is real
  if (/^\/?(verify|confirm)\s/i.test(text)) {
    return await verifyTrade(text);
  }

  if (/^close\s/i.test(text)) {
    return await closeTrade(text);
  }

  // Note on a trade that is still open: starts with "note" or "during"
  if (/^(note|during)\s/i.test(text)) {
    return await addTradeNote(text);
  }

  // Review of a closed trade: starts with "after", "review" or "post"
  if (/^(after|review|post)\s/i.test(text)) {
    return await addTradeReview(text);
  }

  // Trade: starts with long/buy/short/sell, or "force" then one of those
  if (/^(long|buy|short|sell|force)\s/i.test(text)) {
    return await parseTrade(text);
  }

  // Process entry: starts with "pre" or "journal"
  if (/^(pre|journal)\s/i.test(text)) {
    return await parseProcessEntry(text, name);
  }

  // Unknown — show help
  return { text: `I didn't understand that. Send \`/help\` for commands.` };
}

// Up to 5 trades, one row of two buttons each.
function closeKeyboard(trades: { ticket: number; symbol: string }[]): Keyboard {
  return trades.slice(0, 5).flatMap((t) => [
    [
      { text: `🔒 Close ${t.symbol} now`, data: `close:${t.ticket}:now` },
      { text: `⚖️ ${t.symbol} at BE`, data: `close:${t.ticket}:be` },
    ],
  ]);
}

// ── /check ──────────────────────────────────────────────────────────────────

async function checkOpenTrades(): Promise<Reply> {
  const open = await db.trade.findMany({
    where: { status: "open" },
    orderBy: { openTime: "desc" },
    take: 8,
  });
  if (open.length === 0) return { text: `No open trades. Nothing to check.` };

  const lines = [`*Open trades — now*`, ``];
  for (const t of open) {
    const live = await getYfinanceLivePrice(t.symbol);
    const dp = detectInstrument(t.symbol).decimals;
    if (!live) {
      lines.push(`\`${t.ticket}\` ${t.direction.toUpperCase()} ${t.symbol} @ ${t.openPrice} — price unavailable`);
      continue;
    }
    const dir = t.direction === "sell" ? -1 : 1;
    const pips = Math.round(pipsBetween(t.symbol, t.openPrice, live.price) * dir * 100) / 100;
    const m = computeTradeMetrics({
      symbol: t.symbol,
      direction: t.direction,
      entry: t.openPrice,
      exit: live.price,
      sl: t.sl,
      tp: t.tp,
      lots: t.lots,
    });
    const r = m.rMultiple;
    const toTarget =
      t.tp != null
        ? ` · ${Math.abs(Math.round(pipsBetween(t.symbol, live.price, t.tp) * 100) / 100)} to TP`
        : "";
    lines.push(
      `\`${t.ticket}\` ${t.direction.toUpperCase()} ${t.symbol} ${t.openPrice} → ${live.price.toFixed(dp)}`,
      `   ${pips > 0 ? "+" : ""}${pips} pips · ${r != null ? (r > 0 ? "+" : "") + r.toFixed(2) + "R" : "—"}${toTarget}`
    );
  }
  return { text: lines.join("\n"), keyboard: closeKeyboard(open) };
}

// ── Playbooks ────────────────────────────────────────────────────────────────

async function listPlaybooks(): Promise<Reply> {
  const books = await db.playbook.findMany({
    orderBy: { createdAt: "asc" },
    include: { _count: { select: { trades: true } } },
  });
  if (books.length === 0) {
    return { text: `No playbooks yet. Create one on the Playbooks page.` };
  }
  return {
    text: [
      `*Playbooks*`,
      ...books.map(
        (b) => `${b.isDefault ? "★ " : ""}${b.name} — ${b._count.trades} trades`
      ),
      ``,
      `_Name one on a trade:_ \`pb <name>\``,
      `_Set the default:_ \`default <name>\``,
    ].join("\n"),
  };
}

async function setDefaultPlaybook(name: string): Promise<Reply> {
  if (!name) {
    return { text: `Send \`default <name>\`. Send \`/playbooks\` to see the names.` };
  }
  const found = await resolvePlaybook(name);
  if (!found.id) {
    return { text: `⚠️ ${found.warn ?? `No playbook called "${name}".`}` };
  }
  await db.playbook.updateMany({ data: { isDefault: false } });
  await db.playbook.update({ where: { id: found.id }, data: { isDefault: true } });
  return {
    text: [
      `✅ *Default playbook: ${found.label}*`,
      `Trades without a playbook name now go here.`,
      ``,
      `_Insert a name:_ \`pb <name>\``,
    ].join("\n"),
  };
}

// ── Trades ──────────────────────────────────────────────────────────────────

// Find the playbook the trade belongs to. A name on the line wins. If the
// line names nothing, the playbook marked as default is used.
async function resolvePlaybook(name: string | null): Promise<{
  id: string | null;
  label: string;
  warn: string | null;
  names: string[];
}> {
  const all = await db.playbook.findMany({
    select: { id: true, name: true, isDefault: true },
    orderBy: { createdAt: "asc" },
  });
  const names = all.map((p) => p.name);

  if (all.length === 0) {
    return {
      id: null,
      label: "none",
      warn: "No playbook exists yet. Create one on the Playbooks page first.",
      names,
    };
  }

  if (name) {
    const lower = name.toLowerCase();
    const exact = all.find((p) => p.name.toLowerCase() === lower);
    if (exact) return { id: exact.id, label: exact.name, warn: null, names };
    const partial = all.filter((p) => p.name.toLowerCase().includes(lower));
    if (partial.length === 1) {
      return { id: partial[0].id, label: partial[0].name, warn: null, names };
    }
    if (partial.length > 1) {
      return {
        id: null,
        label: "none",
        warn: `"${name}" matches ${partial.length} playbooks. Use the full name.`,
        names,
      };
    }
    return {
      id: null,
      label: "none",
      warn: `No playbook called "${name}".`,
      names,
    };
  }

  const def = all.find((p) => p.isDefault);
  if (def) return { id: def.id, label: def.name, warn: null, names };
  return {
    id: null,
    label: "none",
    warn: "No default playbook is set.",
    names,
  };
}

// Log a trade from a text line. A risky trade is saved only when the line
// starts with "force", so the 0.5% rule stays visible without blocking work.
// The playbook comes from "pb <name>" on the line, else from the default.
async function parseTrade(text: string): Promise<Reply> {
  const forcing = /^force\s/i.test(text);
  let line = forcing ? text.replace(/^force\s+/i, "") : text;

  // Book first: "pb Merged book Prop 2" must keep "Prop 2" out of the name.
  const bookMatch = line.match(/\s+(?:book|acct|account)\s+(.+)$/i);
  const book = bookMatch ? bookMatch[1].trim() : null;
  if (bookMatch && bookMatch.index != null) line = line.slice(0, bookMatch.index).trim();

  const pbMatch = line.match(/\s+(?:pb|playbook|strategy)\s+(.+)$/i);
  const playbookName = pbMatch ? pbMatch[1].trim() : null;
  if (pbMatch && pbMatch.index != null) line = line.slice(0, pbMatch.index).trim();

  const parsed = parseTradeCommand(line);
  if (!parsed.ok) return { text: `⚠️ ${parsed.error}` };
  const { symbol, direction, entry, sl, tp, lots, lotsGiven, brokerTicket, reason, auctionState } =
    parsed.value;

  // Reason first (post 3): no one-line reason, no save. `force` still goes
  // past it, so a forced trade stays visible in the week review.
  if (!reason && !forcing) {
    return {
      text: [
        `⚠️ *Trade not saved — no reason*`,
        `Write one line first: why this pair, why this level.`,
        ``,
        `Example: \`${line} why rates down, dollar soft\``,
        ``,
        `_To save it anyway, send the same line with_ \`force\` _in front:_`,
        `\`force ${line}\``,
      ].join("\n"),
    };
  }

  const metrics = computeTradeMetrics({
    symbol, direction, entry, exit: null, sl, lots,
  });

  const openTrades = await db.trade.findMany({
    where: { status: "open" },
    select: { riskAmount: true },
  });
  const openRisk = openTrades.reduce((s, t) => s + (t.riskAmount ?? 0), 0);

  const limits = await getRiskLimits();
  const verdict = checkTradeRisk({
    limits,
    newRisk: metrics.riskAmount,
    openRisk,
  });

  if (!verdict.ok && !forcing) {
    return {
      text: [
        `⚠️ *Risk check failed — trade not saved*`,
        ...verdict.reasons.map((r) => `• ${r}`),
        ``,
        `Open risk now: $${verdict.openRisk.toFixed(2)} of $${limits.maxOpenAmount.toFixed(2)}`,
        `Account: $${limits.equity} · per trade ${limits.perTradePct}% · open ${limits.maxOpenPct}%`,
        ``,
        `_To save it anyway, send the same line with_ \`force\` _in front:_`,
        `\`force ${line}\``,
      ].join("\n"),
    };
  }

  // Day risk before the save: today plus this trade. At 80% of one 0.5%
  // unit or of the day cap the bot does not save. `force` still goes past it.
  const dayBefore = await dayRiskToday();
  const dayCheck = checkDayRisk({
    limits,
    dayRisk: dayBefore.total,
    extraRisk: verdict.newRisk,
  });
  if (dayCheck.warn && !forcing) {
    return {
      text: [
        `⚠️ *Day risk too high — trade not saved*`,
        `This trade risks $${verdict.newRisk.toFixed(2)}.`,
        `Risk taken today: $${dayBefore.total.toFixed(2)}`,
        `With this trade: $${dayCheck.dayRisk.toFixed(2)}`,
        ...dayCheck.lines.map((r) => `• ${r}`),
        ``,
        `_To save it anyway, send the same line with_ \`force\` _in front:_`,
        `\`force ${line}\``,
      ].join("\n"),
    };
  }

  // Daily loss before the save: net loss on trades closed today. At the
  // daily loss cap the bot holds new trades. `force` still goes past it.
  const lossToday = await dayLossToday();
  const lossCheck = checkDailyLoss({ limits, dayPnl: lossToday.pnl });
  if (lossCheck.capped && !forcing) {
    return {
      text: [
        `🛑 *Daily loss limit reached — trade not saved*`,
        `Today's closed trades lost $${lossCheck.dayLoss.toFixed(2)}.`,
        `Your limit is ${limits.maxDailyLossPct}% = $${lossCheck.cap.toFixed(2)}.`,
        `Stop for today. A new trade now is a revenge trade.`,
        ``,
        `_To save it anyway, send the same line with_ \`force\` _in front:_`,
        `\`force ${line}\``,
      ].join("\n"),
    };
  }

  // Bias and ready score before the save. A trade against today's bias,
  // or a ready score of 1 or 2, is held. `force` still goes past it.
  const routineToday = await todayRoutine();
  const biasNow = routineToday?.biasJson ? parseBiasJson(routineToday.biasJson) : {};
  const biasForSymbol = biasNow[symbol] ?? biasNow[symbol.toUpperCase()] ?? null;
  const againstBias =
    biasForSymbol === "bearish" && direction === "buy"
      ? true
      : biasForSymbol === "bullish" && direction === "sell"
        ? true
        : false;
  const readyNow = routineToday?.readinessScore ?? null;
  const lowReady = readyNow != null && readyNow <= 2;
  if ((againstBias || lowReady) && !forcing) {
    const holdLines: string[] = [];
    if (againstBias) {
      holdLines.push(
        `Your bias for ${symbol} is *${biasForSymbol}*, but this trade is ${direction.toUpperCase()}.`,
        `A trade against your own bias is a warning.`
      );
    }
    if (lowReady) {
      holdLines.push(
        `Ready score today is *${readyNow} / 5*. A score of 1 or 2 is a weak day.`,
        `Paper, or no trade is also a trade.`
      );
    }
    return {
      text: [
        `⚠️ *Trade held — not saved*`,
        ...holdLines,
        ``,
        `_To save it anyway, send the same line with_ \`force\` _in front:_`,
        `\`force ${line}\``,
      ].join("\n"),
    };
  }

  const playbook = await resolvePlaybook(playbookName);

  // No playbook, no save. A trade without one would leave the live stats
  // blind, so the bot refuses and shows the names instead.
  if (!playbook.id) {
    return {
      text: [
        `⚠️ *Trade not saved — no playbook*`,
        playbook.warn ?? "That trade has no playbook.",
        ``,
        `*Send \`/playbooks\` to see the names.* The list: `,
        ...playbook.names.map((n) => `• ${n}`),
        ``,
        `_Name one on the line:_`,
        `\`${line} pb ${playbook.names[0] ?? "<name>"}\``,
        `_Or set the default:_ \`default ${playbook.names[0] ?? "<name>"}\``,
      ].join("\n"),
    };
  }

  // ── Verified trade fingerprint ──
  // The broker ticket is the proof the bot can check on its own. With it the
  // trade gets a unique hash and the idea. Without it the trade is still saved,
  // but with no idea, so it never feeds the playbook's live stats.
  const fingerprint =
    brokerTicket != null ? tradeFingerprint({ brokerTicket, symbol }) : null;

  if (fingerprint) {
    const dupe = await db.trade.findUnique({
      where: { fingerprint },
      select: { ticket: true, symbol: true, openPrice: true },
    });
    if (dupe) {
      return {
        text: [
          `⚠️ *That trade is already in the journal*`,
          `Broker ticket ${brokerTicket} is logged as \`${dupe.ticket}\` (${dupe.symbol} @ ${dupe.openPrice}).`,
          ``,
          `_One real fill goes in the journal once._`,
        ].join("\n"),
      };
    }
  }

  const ticket = Date.now() % 1000000000;
  await db.trade.create({
    data: {
      ticket,
      symbol, direction, lots, openPrice: entry, sl, tp,
      riskAmount: metrics.riskAmount,
      status: "open",
      openTime: new Date(),
      session: null,
      // No fingerprint, no idea: an unverified line cannot feed a playbook.
      playbookId: fingerprint ? playbook.id : null,
      verified: fingerprint != null,
      fingerprint,
      forced: forcing,
      book,
      reason,
      auctionState,
      ...(auctionState ? { tags: { create: [{ tag: auctionState }] } } : {}),
    },
  });

  // News check: warn when a red or medium release sits within 30 minutes.
  // This never holds the trade. The trader still decides.
  const nearbyNews = await newsNear(symbol, new Date(), 30);

  const riskLine =
    metrics.riskAmount != null
      ? `Risk: $${metrics.riskAmount} (${((metrics.riskAmount / limits.equity) * 100).toFixed(2)}% of $${limits.equity})`
      : `Risk: — (no stop)`;

  const dayRisk = await dayRiskToday();
  const dayBlockText = dayBlock(
    checkDayRisk({ limits, dayRisk: dayCheck.baseDayRisk })
  );

  const keyboard: Keyboard = [
    [
      { text: `🔒 Close now`, data: `close:${ticket}:now` },
      { text: `⚖️ Close at BE`, data: `close:${ticket}:be` },
    ],
  ];

  if (!fingerprint) {
    return {
      text: [
        `🟡 *Trade saved — no broker ticket*`,
        `${direction.toUpperCase()} ${symbol} @ ${entry}`,
        `SL: ${sl ?? "—"} · TP: ${tp ?? "—"}`,
        riskLine,
        `Ticket: \`${ticket}\``,
        ...(reason ? [`Reason: ${reason}`] : []),
        ...(auctionState ? [`Auction: ${auctionState}`] : []),
        ``,
        `*No idea attached.* Only a trade you really took can count against a playbook.`,
        `Send the broker order number to attach it:`,
        `\`verify ${ticket} <broker ticket>\``,
        ``,
        `_Next time put it on the line:_`,
        `\`${line} ticket 987654321\``,
        ...newsLines(nearbyNews),
        ...dayBlockText,
        ``,
        `_Close it with the buttons or_ \`close ${ticket} <exit price>\``,
      ].join("\n"),
      keyboard,
    };
  }

  return {
    text: [
      `✅ *Trade logged*${forcing ? " (forced)" : ""}`,
      `${direction.toUpperCase()} ${symbol} @ ${entry}`,
      `SL: ${sl ?? "—"} · TP: ${tp ?? "—"}`,
      riskLine,
      `Playbook: ${playbook.label}`,
      ...(reason ? [`Reason: ${reason}`] : []),
      ...(auctionState ? [`Auction: ${auctionState}`] : []),
      ...(book ? [`Book: ${book}`] : []),
      `Ticket: \`${ticket}\``,
      `Verified: broker ${brokerTicket} · fingerprint \`${fingerprint}\``,
      ...(lotsGiven ? [] : [``, `_No size given — saved as 1.0 lot._`]),
      ...newsLines(nearbyNews),
      ...dayBlockText,
      ``,
      `_Close it with the buttons or_ \`close ${ticket} <exit price>\``,
    ].join("\n"),
    keyboard,
  };
}

// Today's routine row (bias + ready score), or null when none exists yet.
async function todayRoutine() {
  const dayStart = new Date();
  dayStart.setUTCHours(0, 0, 0, 0);
  const dayEnd = new Date(dayStart.getTime() + 86400000);
  return db.preMarketRoutine.findFirst({
    where: { date: { gte: dayStart, lt: dayEnd } },
    orderBy: { date: "desc" },
  });
}

function parseBiasJson(raw: string): Record<string, string> {
  try {
    const o = JSON.parse(raw) as Record<string, string>;
    return o && typeof o === "object" ? o : {};
  } catch {
    return {};
  }
}

// Risk taken today: every trade opened since UTC midnight.
async function dayRiskToday(): Promise<{ total: number; count: number }> {
  const start = new Date();
  start.setUTCHours(0, 0, 0, 0);
  const trades = await db.trade.findMany({
    where: { openTime: { gte: start } },
    select: { riskAmount: true },
  });
  const total = trades.reduce((s, t) => s + Math.abs(t.riskAmount ?? 0), 0);
  return { total: Math.round(total * 100) / 100, count: trades.length };
}

// Loss taken today: net profit on trades closed since UTC midnight.
async function dayLossToday(): Promise<{ pnl: number; count: number }> {
  const start = new Date();
  start.setUTCHours(0, 0, 0, 0);
  const trades = await db.trade.findMany({
    where: { status: "closed", closeTime: { gte: start } },
    select: { netProfit: true },
  });
  const pnl = trades.reduce((s, t) => s + (t.netProfit ?? 0), 0);
  return { pnl: Math.round(pnl * 100) / 100, count: trades.length };
}

// The day-loss lines for a trade reply and for /risk.
// Empty when today is flat, up, or still well under the cap.
function lossBlock(v: ReturnType<typeof checkDailyLoss>): string[] {
  if (!v.warn) return [];
  return [
    "",
    v.capped ? `🛑 *Daily loss limit reached*` : `⚠️ *Daily loss*`,
    ...v.lines.map((l) => `• ${l}`),
    `_Daily loss is the net loss on trades closed today. Open trades do not count yet._`,
  ];
}

// The day-risk lines for a trade reply. Empty when the risk is still low.
function dayBlock(v: DayRiskVerdict): string[] {
  if (!v.warn) return [];
  return [
    "",
    `⚠️ *Day risk*`,
    ...v.lines.map((l) => `• ${l}`),
    `_Day risk is the risk on every trade you opened today._`,
  ];
}

// -- /risk and verify and ready -------------------------------------------------

async function dayRiskReply(): Promise<Reply> {
  const limits = await getRiskLimits();
  const day = await dayRiskToday();
  const v = checkDayRisk({ limits, dayRisk: day.total });
  const pct = (r: number) => Math.round(r * 100);
  const lines = [
    `*Day risk — today*`,
    `Trades today: ${day.count}`,
    `Risk taken: $${v.dayRisk.toFixed(2)}`,
    ``,
    `One ${limits.perTradePct}% unit: $${v.unitCap.toFixed(2)} (${pct(v.unitRatio)}% used)`,
    `Day cap ${limits.maxOpenPct}%: $${v.dayCap.toFixed(2)} (${pct(v.dayRatio)}% used)`,
    `Daily loss limit ${limits.maxDailyLossPct}%: $${limits.maxDailyLossAmount.toFixed(2)}`,
    `Account: $${limits.equity} · cap source: ${limits.source}`,
  ];
  const loss = await dayLossToday();
  const lossV = checkDailyLoss({ limits, dayPnl: loss.pnl });
  if (lossV.dayLoss > 0 || lossV.capped) {
    lines.push(
      `Loss taken today: $${lossV.dayLoss.toFixed(2)} (${pct(lossV.ratio)}% of the limit)`
    );
  }
  lines.push(...lossBlock(lossV));
  if (v.warn) {
    lines.push(``, `⚠️ *Warning*`, ...v.lines.map((l) => `• ${l}`));
    lines.push(`_The prop rule is 0.5% risk on each trade. No monkey brain closes._`);
  } else {
    lines.push(``, `_Under the limit. Keep it that way._`);
  }
  return { text: lines.join("\n") };
}

// Attach the broker ticket to a trade already saved without one. The trade
// then gets the default idea and the verified flag.
async function verifyTrade(text: string): Promise<Reply> {
  const parsed = parseVerifyCommand(text);
  if (!parsed.ok) return { text: `⚠️ ${parsed.error}` };
  const { ticket, brokerTicket } = parsed.value;
  if (!isBrokerTicket(brokerTicket)) {
    return { text: `⚠️ Broker ticket \`${brokerTicket}\` is too short. Use the order number from the broker.` };
  }

  const trade = await db.trade.findUnique({ where: { ticket } });
  if (!trade) return { text: `⚠️ No trade with journal ticket \`${ticket}\`. Send \`/open\` to see the open trades.` };
  if (trade.fingerprint) return { text: `✅ Trade \`${ticket}\` is already verified (fingerprint \`${trade.fingerprint}\`).` };

  const fingerprint = tradeFingerprint({ brokerTicket, symbol: trade.symbol });
  const dupe = await db.trade.findUnique({ where: { fingerprint }, select: { ticket: true } });
  if (dupe) return { text: `⚠️ Broker ticket ${brokerTicket} is already logged as \`${dupe.ticket}\`. One real fill goes in once.` };

  const playbook = await resolvePlaybook(null);
  if (!playbook.id) {
    return {
      text: [
        `⚠️ *No default playbook, so I cannot attach an idea*`,
        playbook.warn ?? "That trade has no playbook.",
        ``,
        `Set one: _default <name>_`,
      ].join("\n"),
    };
  }

  await db.trade.update({
    where: { ticket },
    data: { verified: true, fingerprint, playbookId: playbook.id },
  });

  const day = await dayRiskToday();
  const limits = await getRiskLimits();
  const dayBlockText = dayBlock(checkDayRisk({ limits, dayRisk: day.total }));

  return {
    text: [
      `✅ *Trade verified*`,
      `${trade.direction.toUpperCase()} ${trade.symbol} @ ${trade.openPrice}`,
      `Broker: ${brokerTicket} · fingerprint \`${fingerprint}\``,
      `Playbook: ${playbook.label}`,
      ...dayBlockText,
      ``,
      `_Now it counts against the idea._`,
    ].join("\n"),
  };
}

// "ready 4 2 5" — sleep, stress, clarity, each 1 to 5. The score saves on
// today's routine, the same record the bias uses.
async function readyReply(text: string): Promise<Reply> {
  const parsed = parseReadyCommand(text);
  if (!parsed.ok) return { text: `⚠️ ${parsed.error}` };
  const { sleep, stress, clarity } = parsed.value;
  const score = readyScore(sleep, stress, clarity);

  const dayStart = new Date();
  dayStart.setUTCHours(0, 0, 0, 0);
  const dayEnd = new Date(dayStart.getTime() + 86400000);
  const routine = await db.preMarketRoutine.findFirst({
    where: { date: { gte: dayStart, lt: dayEnd } },
    orderBy: { date: "desc" },
  });
  if (routine) {
    await db.preMarketRoutine.update({ where: { id: routine.id }, data: { readinessScore: score } });
  } else {
    await db.preMarketRoutine.create({ data: { date: new Date(), readinessScore: score } });
  }

  const verdict =
    score >= 4
      ? "You are clear. Trade the plan."
      : score === 3
        ? "Middle ground. Trade small, or wait for an A+ setup."
        : "Low score. The day is against you — paper, or no trade is also a trade.";

  return {
    text: [
      `✅ *Readiness saved for today*`,
      `Sleep ${sleep} · stress ${stress} · clarity ${clarity}`,
      `Score: *${score} / 5*`,
      ``,
      verdict,
      ``,
      `_The score sits on today's routine, with the bias._`,
    ].join("\n"),
  };
}

// Write the exit, the profit and the R multiple. Used by the close command and
// by the inline buttons.
async function applyClose(
  trade: Trade,
  exit: number
): Promise<{ r: number | null; pnl: number | null; pips: number | null }> {
  const metrics = computeTradeMetrics({
    symbol: trade.symbol,
    direction: trade.direction,
    entry: trade.openPrice,
    exit,
    sl: trade.sl,
    tp: trade.tp,
    lots: trade.lots,
    commission: trade.commission,
    swap: trade.swap,
  });

  await db.trade.update({
    where: { ticket: trade.ticket },
    data: {
      closePrice: exit,
      closeTime: new Date(),
      status: "closed",
      pips: metrics.pips,
      netProfit: metrics.netProfit,
      grossProfit: metrics.grossProfit,
      riskAmount: metrics.riskAmount,
      rMultiple: metrics.rMultiple,
    },
  });

  return { r: metrics.rMultiple, pnl: metrics.netProfit, pips: metrics.pips };
}

// Close a trade by ticket: writes the exit, the profit and the R multiple.
async function closeTrade(text: string): Promise<Reply> {
  const parsed = parseCloseCommand(text);
  if (!parsed.ok) return { text: `⚠️ ${parsed.error}` };
  const { ticket, exit } = parsed.value;

  const trade = await db.trade.findUnique({ where: { ticket } });
  if (!trade) return { text: `⚠️ No trade with ticket \`${ticket}\`. Send \`/open\` to see open trades.` };
  if (trade.status === "closed") {
    return { text: `⚠️ Trade \`${ticket}\` is already closed at ${trade.closePrice}.` };
  }

  const result = await applyClose(trade, exit);

  return {
    text: [
      `✅ *Trade closed*`,
      `${trade.direction.toUpperCase()} ${trade.symbol} ${trade.openPrice} → ${exit}`,
      `P/L: ${result.pnl != null ? (result.pnl > 0 ? "+" : "") + "$" + result.pnl.toFixed(2) : "—"}`,
      `R: ${result.r != null ? (result.r > 0 ? "+" : "") + result.r.toFixed(2) + "R" : "—"}`,
      ``,
      `_Now add the reason:_ \`after ${ticket} <what you did and why>\``,
    ].join("\n"),
  };
}

// Append one stamped line to a trade's journal note. The note is one rolling
// log per trade, so a note taken during the trade and the review after the
// close sit in the order they happened. No new database column is needed.
async function appendTradeNote(
  ticket: number,
  current: string | null,
  line: string
): Promise<void> {
  await db.trade.update({
    where: { ticket },
    data: { notes: current ? `${current}\n${line}` : line },
  });
}

function utcStamp(): string {
  return new Date().toISOString().slice(11, 16);
}

// "note 123456789 price stalled at the Asia low" — a note while it runs.
async function addTradeNote(text: string): Promise<Reply> {
  const parsed = parseNoteCommand(text);
  if (!parsed.ok) return { text: `⚠️ ${parsed.error}` };
  const { ticket, body } = parsed.value;

  const trade = await db.trade.findUnique({ where: { ticket } });
  if (!trade) {
    return { text: `⚠️ No trade with ticket \`${ticket}\`. Send \`/open\` to see open trades.` };
  }
  if (trade.status !== "open") {
    return { text: `⚠️ Trade \`${ticket}\` is closed. Save a review instead: \`after ${ticket} <your text>\`` };
  }

  await appendTradeNote(ticket, trade.notes, `[${utcStamp()} UTC, during] ${body}`);

  return {
    text: [
      `📝 *Note added*`,
      `${trade.direction.toUpperCase()} ${trade.symbol} @ ${trade.openPrice}`,
      `"${body}"`,
      `Ticket: \`${ticket}\``,
      ``,
      `_Still open. Close it with_ \`close ${ticket} <exit price>\``,
    ].join("\n"),
  };
}

// "after 123456789 I cut it early, no reason" — the review once it is closed.
async function addTradeReview(text: string): Promise<Reply> {
  const parsed = parseReviewCommand(text);
  if (!parsed.ok) return { text: `⚠️ ${parsed.error}` };
  const { ticket, body } = parsed.value;

  const trade = await db.trade.findUnique({ where: { ticket } });
  if (!trade) {
    return { text: `⚠️ No trade with ticket \`${ticket}\`. Send \`/open\` to see open trades.` };
  }
  if (trade.status !== "closed") {
    return { text: `⚠️ Trade \`${ticket}\` is still open. Close it first: \`close ${ticket} <exit price>\`. A note now goes with \`note\`.` };
  }

  await appendTradeNote(ticket, trade.notes, `[${utcStamp()} UTC, after close] ${body}`);

  const r = trade.rMultiple;
  return {
    text: [
      `✅ *Review saved*`,
      `${trade.direction.toUpperCase()} ${trade.symbol} ${trade.openPrice} → ${trade.closePrice ?? "—"}`,
      `R: ${r != null ? (r > 0 ? "+" : "") + r.toFixed(2) + "R" : "—"}`,
      `"${body}"`,
      `Ticket: \`${ticket}\``,
      ``,
      `_The written reason is what the numbers cannot show._`,
    ].join("\n"),
  };
}

// ── Process entries ─────────────────────────────────────────────────────────

// Capture a pre-trade process entry.
async function parseProcessEntry(text: string, name: string): Promise<Reply> {
  const parsed = parseProcessCommand(text);
  if (!parsed.ok) return { text: `⚠️ ${parsed.error}` };
  const { instrument, thoughts, emotion } = parsed.value;

  await db.processEntry.create({
    data: {
      date: new Date(),
      instrument,
      session: null,
      timeframe: null,
      thoughts,
      emotionTag: emotion,
      futureReview: "unsure",
      declarationSigned: false,
    },
  });

  return {
    text: [
      `✅ *Process entry captured*`,
      `${instrument}${emotion ? ` · ${emotion}` : ""}`,
      `"${thoughts}"`,
      ``,
      `_Captured before the outcome — signed by ${name}_`,
    ].join("\n"),
  };
}

// ── Screenshots ─────────────────────────────────────────────────────────────

// Save a chart photo. It goes to the newest open trade. If no trade is open it
// goes to the newest trade, and if there is no trade at all it goes to the
// newest process entry. The caption becomes a note on that trade.
async function savePhoto(photo: TgPhoto[], caption: string, _messageId: number): Promise<Reply> {
  if (!TELEGRAM_BOT_TOKEN) {
    return { text: `⚠️ The bot token is missing, so I cannot download the picture.` };
  }

  const best = photo[photo.length - 1];
  if (best.file_size != null && best.file_size > MAX_PHOTO_BYTES) {
    return { text: `⚠️ That picture is too big (over 5 MB). Send a smaller copy.` };
  }

  let filePath: string | null = null;
  try {
    const info = await fetch(API(`getFile?file_id=${encodeURIComponent(best.file_id)}`));
    const json = await info.json();
    filePath = json?.result?.file_path ?? null;
  } catch (e) {
    console.error("[telegram] getFile failed:", e);
  }
  if (!filePath) {
    return { text: `⚠️ I could not fetch the picture from Telegram. Try again.` };
  }

  let bytes: Buffer;
  try {
    const file = await fetch(
      `https://api.telegram.org/file/bot${TELEGRAM_BOT_TOKEN}/${filePath}`
    );
    if (!file.ok) throw new Error(`HTTP ${file.status}`);
    bytes = Buffer.from(await file.arrayBuffer());
  } catch (e) {
    console.error("[telegram] picture download failed:", e);
    return { text: `⚠️ The picture download failed. Try again.` };
  }

  // Shrink the picture before it goes in the database. A phone screenshot is
  // often 2 to 4 MB; the same chart at 1400 px and quality 78 is about 150 to
  // 400 KB. This keeps the database small and the /chart reply fast.
  const shrunk = await shrinkImage(bytes);
  bytes = shrunk.bytes;
  const savedKb = shrunk.savedKb;

  const openTrade = await db.trade.findFirst({
    where: { status: "open" },
    orderBy: { openTime: "desc" },
  });
  const trade =
    openTrade ?? (await db.trade.findFirst({ orderBy: { openTime: "desc" } }));
  const entry = trade
    ? null
    : await db.processEntry.findFirst({ orderBy: { date: "desc" } });

  const image = await db.tradeImage.create({
    data: {
      ticket: trade?.ticket ?? null,
      entryId: entry?.id ?? null,
      caption: caption || null,
      mimeType: "image/jpeg",
      byteSize: bytes.byteLength,
      // Prisma wants a plain Uint8Array, not a Buffer.
      data: new Uint8Array(bytes),
    },
  });

  // A caption becomes a stamped note, so the chart has words next to it.
  if (trade && caption) {
    await appendTradeNote(
      trade.ticket,
      trade.notes,
      `[${utcStamp()} UTC, chart] ${caption}`
    );
  }

  const where = trade
    ? `${trade.direction.toUpperCase()} ${trade.symbol} @ ${trade.openPrice} (\`${trade.ticket}\`)`
    : entry
      ? `process entry ${entry.instrument}`
      : "the journal (no trade yet)";

  return {
    text: [
      `🖼 *Screenshot saved*`,
      `Tied to ${where}`,
      caption ? `"${caption}"` : ``,
      `Size: ${Math.round(bytes.byteLength / 1024)} KB${savedKb > 0 ? ` (was ${savedKb} KB larger)` : ""}`,
      ``,
      `_Open it:_ \`/chart ${image.id}\``,
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

// Make the chart picture smaller before it goes in the database. The same
// chart at 1400 px and quality 78 is often 5 to 10 times smaller than the
// phone screenshot, and it still reads fine on a phone screen.
async function shrinkImage(input: Buffer): Promise<{ bytes: Buffer; savedKb: number }> {
  try {
    const out = await sharp(input)
      .rotate()
      .resize({ width: 1400, height: 1400, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 78 })
      .toBuffer();
    if (out.byteLength < input.byteLength) {
      return {
        bytes: out,
        savedKb: Math.round((input.byteLength - out.byteLength) / 1024),
      };
    }
  } catch (e) {
    console.warn("[telegram] picture resize skipped:", e);
  }
  return { bytes: input, savedKb: 0 };
}

// /chart <id> — send the picture back, useful on a phone.
// Not exported: a Next route file may export only HTTP handlers and config.
async function sendChart(chatId: string, imageId: string): Promise<boolean> {
  if (!TELEGRAM_BOT_TOKEN) return false;
  const image = await db.tradeImage.findUnique({ where: { id: imageId } });
  if (!image) return false;
  const form = new FormData();
  form.append("chat_id", chatId);
  form.append(
    "photo",
    new Blob([new Uint8Array(image.data)], { type: image.mimeType }),
    `${image.id}.jpg`
  );
  if (image.caption) form.append("caption", image.caption);
  try {
    const res = await fetch(API("sendPhoto"), { method: "POST", body: form });
    return res.ok;
  } catch (e) {
    console.error("[telegram] sendPhoto failed:", e);
    return false;
  }
}
