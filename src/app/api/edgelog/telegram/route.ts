import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { computeTradeMetrics } from "@/lib/edgelog/compute";
import { pushToChannels } from "@/lib/edgelog/channels";
import {
  parseTradeCommand,
  parseProcessCommand,
  parseCloseCommand,
} from "@/lib/edgelog/telegram-parse";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// ─────────────────────────────────────────────────────────────────────────────
// /api/edgelog/telegram — Telegram Bot webhook.
//
// GET  → setup status. Open it in a browser or with curl to see if the two env
//        vars are set and what URL to give setWebhook.
// POST → Telegram sends each message here. The bot turns the text into a trade,
//        a process entry, or a closed trade.
//
// Trade:    long EURUSD 1.1000 SL 1.0980 TP 1.1050 lots 0.5
// Close:    close 123456789 1.1050
// Process:  pre EURUSD calm London sweep of Asia low, clean FVG
// Queries:  /stats  /week  /help
//
// Setup:
//   1. Talk to @BotFather, make a bot, copy the token.
//   2. Save TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID as project secrets.
//   3. Send one message to your bot, then run:
//      node scripts/telegram-setup.mjs https://your-app.example.com
//   4. Message the bot again. It now logs your trades.
//
// Security: the bot answers only the configured chat_id. A stranger who finds
// the bot gets nothing.
// ─────────────────────────────────────────────────────────────────────────────

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID;

interface TgMessage {
  message?: {
    chat: { id: number };
    from?: { first_name?: string };
    text: string;
    message_id: number;
  };
}

// ── GET: setup status ───────────────────────────────────────────────────────

export async function GET(req: NextRequest) {
  const origin = req.nextUrl.origin;
  return NextResponse.json({
    ok: Boolean(TELEGRAM_BOT_TOKEN && TELEGRAM_CHAT_ID),
    hasToken: Boolean(TELEGRAM_BOT_TOKEN),
    hasChatId: Boolean(TELEGRAM_CHAT_ID),
    webhookUrl: `${origin}/api/edgelog/telegram`,
    nextStep:
      TELEGRAM_BOT_TOKEN && TELEGRAM_CHAT_ID
        ? "Run: node scripts/telegram-setup.mjs " + origin
        : "Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in project secrets.",
  });
}

// ── POST: Telegram webhook ──────────────────────────────────────────────────

export async function POST(req: NextRequest) {
  const update: TgMessage = await req.json();
  const msg = update.message;
  if (!msg?.text) return NextResponse.json({ ok: true });

  const chatId = String(msg.chat.id);
  // Security: only allow the configured chat_id to use the bot.
  if (TELEGRAM_CHAT_ID && chatId !== TELEGRAM_CHAT_ID) {
    return NextResponse.json({ ok: false, error: "Unauthorized chat_id" });
  }

  const text = msg.text.trim();
  const reply = await handleMessage(text, msg.from?.first_name || "Trader");

  // Send the reply back to Telegram
  if (TELEGRAM_BOT_TOKEN && reply) {
    try {
      await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId,
          text: reply,
          parse_mode: "Markdown",
          disable_web_page_preview: true,
        }),
      });
    } catch (e) {
      console.error("[telegram] reply failed:", e);
    }
  }

  return NextResponse.json({ ok: true });
}

async function handleMessage(text: string, name: string): Promise<string | null> {
  const lower = text.toLowerCase();

  // /help
  if (lower === "/help" || lower === "help" || lower === "/start") {
    return [
      `*EdgeLog Bot — commands*`,
      ``,
      `_Log a trade:_`,
      "`long EURUSD 1.1000 SL 1.0980 TP 1.1050 lots 0.5`",
      "`buy XAUUSD 2300 SL 2295`",
      "`sell USDJPY 150.00 SL 150.20 lots 0.5`",
      ``,
      `_Close a trade (use the ticket from the reply):_`,
      "`close 123456789 1.1050`",
      ``,
      `_Log a process entry (before the trade):_`,
      "`pre EURUSD calm London sweep of Asia low, FVG clean`",
      ``,
      `_Queries:_`,
      "`/stats` — today's trade count + R",
      "`/week` — this week's summary",
      "`/open` — trades still open, with tickets",
    ].join("\n");
  }

  // /stats — today's trades
  if (lower === "/stats") {
    const start = new Date(); start.setUTCHours(0, 0, 0, 0);
    const trades = await db.trade.findMany({
      where: { openTime: { gte: start } },
    });
    const closed = trades.filter(t => t.status === "closed");
    const totalR = closed.reduce((s, t) => s + (t.rMultiple ?? 0), 0);
    return `*Today's stats*\nTrades: ${trades.length} (${closed.length} closed)\nTotal R: ${totalR > 0 ? "+" : ""}${totalR.toFixed(2)}R`;
  }

  // /week — this week's summary
  if (lower === "/week") {
    const weekAgo = new Date(Date.now() - 7 * 86400000);
    const trades = await db.trade.findMany({
      where: { openTime: { gte: weekAgo }, status: "closed" },
    });
    const wins = trades.filter(t => (t.netProfit ?? 0) > 0).length;
    const totalR = trades.reduce((s, t) => s + (t.rMultiple ?? 0), 0);
    return `*Week summary*\nTrades: ${trades.length}\nWins: ${wins} (${trades.length ? Math.round(wins / trades.length * 100) : 0}%)\nTotal R: ${totalR > 0 ? "+" : ""}${totalR.toFixed(2)}R`;
  }

  // /open — open trades with their tickets, so "close" is easy
  if (lower === "/open") {
    const open = await db.trade.findMany({
      where: { status: "open" },
      orderBy: { openTime: "desc" },
      take: 15,
    });
    if (open.length === 0) return `No open trades.`;
    return [
      `*Open trades*`,
      ...open.map(t =>
        `\`${t.ticket}\` ${t.direction.toUpperCase()} ${t.symbol} @ ${t.openPrice}` +
        (t.sl != null ? ` SL ${t.sl}` : "")
      ),
      ``,
      `_Close one:_ \`close <ticket> <exit price>\``,
    ].join("\n");
  }

  if (/^close\s/i.test(text)) {
    return await closeTrade(text);
  }

  // Trade: starts with long/buy/short/sell
  if (/^(long|buy|short|sell)\s/i.test(text)) {
    return await parseTrade(text);
  }

  // Process entry: starts with "pre" or "journal"
  if (/^(pre|journal)\s/i.test(text)) {
    return await parseProcessEntry(text, name);
  }

  // Unknown — show help
  return `I didn't understand that. Send \`/help\` for commands.`;
}

// Log a trade from a text line.
async function parseTrade(text: string): Promise<string> {
  const parsed = parseTradeCommand(text);
  if (!parsed.ok) return `⚠️ ${parsed.error}`;
  const { symbol, direction, entry, sl, tp, lots, lotsGiven } = parsed.value;

  const metrics = computeTradeMetrics({
    symbol, direction, entry, exit: null, sl, lots,
  });

  const ticket = Date.now() % 1000000000;
  await db.trade.create({
    data: {
      ticket,
      symbol, direction, lots, openPrice: entry, sl, tp,
      riskAmount: metrics.riskAmount,
      status: "open",
      openTime: new Date(),
      session: null,
    },
  });

  return [
    `✅ *Trade logged*`,
    `${direction.toUpperCase()} ${symbol} @ ${entry}`,
    `SL: ${sl ?? "—"} · TP: ${tp ?? "—"}`,
    `Risk: ${metrics.riskAmount != null ? "$" + metrics.riskAmount : "—"}`,
    `Ticket: \`${ticket}\``,
    ...(lotsGiven ? [] : [``, `_No size given — saved as 1.0 lot._`]),
    ``,
    `_Close it later:_ \`close ${ticket} <exit price>\``,
  ].join("\n");
}

// Close a trade by ticket: writes the exit, the profit and the R multiple.
async function closeTrade(text: string): Promise<string> {
  const parsed = parseCloseCommand(text);
  if (!parsed.ok) return `⚠️ ${parsed.error}`;
  const { ticket, exit } = parsed.value;

  const trade = await db.trade.findUnique({ where: { ticket } });
  if (!trade) return `⚠️ No trade with ticket \`${ticket}\`. Send \`/open\` to see open trades.`;
  if (trade.status === "closed") return `⚠️ Trade \`${ticket}\` is already closed at ${trade.closePrice}.`;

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
    where: { ticket },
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

  const r = metrics.rMultiple;
  const pnl = metrics.netProfit;
  return [
    `✅ *Trade closed*`,
    `${trade.direction.toUpperCase()} ${trade.symbol} ${trade.openPrice} → ${exit}`,
    `P/L: ${pnl != null ? (pnl > 0 ? "+" : "") + "$" + pnl.toFixed(2) : "—"}`,
    `R: ${r != null ? (r > 0 ? "+" : "") + r.toFixed(2) + "R" : "—"}`,
    ``,
    `_Now add the reason in the Trade Log. The numbers are done._`,
  ].join("\n");
}

// Capture a pre-trade process entry.
async function parseProcessEntry(text: string, name: string): Promise<string> {
  const parsed = parseProcessCommand(text);
  if (!parsed.ok) return `⚠️ ${parsed.error}`;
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

  return [
    `✅ *Process entry captured*`,
    `${instrument}${emotion ? ` · ${emotion}` : ""}`,
    `"${thoughts}"`,
    ``,
    `_Captured before the outcome — signed by ${name}_`,
  ].join("\n");
}
