import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { computeTradeMetrics } from "@/lib/edgelog/compute";
import { pushToChannels } from "@/lib/edgelog/channels";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/edgelog/telegram — Telegram Bot webhook.
//
// Receives Telegram update objects (message text) and parses them into trades
// or process entries. This is the "on the go" logging solution — send a
// message from your phone to your bot, it creates the record.
//
// Trade syntax (one of):
//   long EURUSD 1.1000 SL 1.0980 TP 1.1050
//   buy XAUUSD 2300 SL 2295
//   sell USDJPY 150.00 SL 150.20 lots 0.5
//   short GBPUSD entry 1.3200 sl 1.3250 tp 1.3100
//
// Process entry syntax:
//   pre EURUSD calm London sweep of Asia low, clean FVG
//   journal GBPUSD revenge I lost the last one, forcing this
//
// Other commands:
//   /help — shows syntax
//   /stats — shows today's trade count + total R
//   /week — shows this week's summary
//
// Telegram setup:
//   1. Create a bot via @BotFather → get TELEGRAM_BOT_TOKEN
//   2. Message the bot once → get your chat_id via /getUpdates
//   3. Set the webhook: https://api.telegram.org/bot<TOKEN>/setWebhook?url=https://your-vercel.app/api/edgelog/telegram
//   4. Set TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID env vars (chat_id restricts who can use the bot)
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
  if (lower === "/help" || lower === "help") {
    return [
      `*EdgeLog Bot — commands*\n`,
      `_Log a trade:_`,
      "`long EURUSD 1.1000 SL 1.0980 TP 1.1050`",
      "`buy XAUUSD 2300 SL 2295`",
      "`sell USDJPY 150.00 SL 150.20 lots 0.5`",
      "",
      "_Log a process entry (before the trade):_",
      "`pre EURUSD calm London sweep of Asia low, FVG clean`",
      "",
      "_Queries:_",
      "`/stats` — today's trade count + R",
      "`/week` — this week's summary",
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

// Parse a trade message like: "long EURUSD 1.1000 SL 1.0980 TP 1.1050 lots 0.5"
async function parseTrade(text: string): Promise<string> {
  const lower = text.toLowerCase();
  const direction = lower.startsWith("long") || lower.startsWith("buy") ? "buy" : "sell";

  // Extract symbol (first word after direction)
  const parts = text.split(/\s+/);
  const symbol = parts[1]?.toUpperCase().replace("/", "");
  if (!symbol) return `Couldn't find a symbol. Example: \`long EURUSD 1.1000 SL 1.0980\``;

  // Extract entry (first number after symbol)
  const entryMatch = text.match(/entry\s+([\d.]+)|^[\w\s]+?\s+([\d.]+)/i);
  const entry = entryMatch ? parseFloat(entryMatch[1] || entryMatch[2]) : null;

  // Extract SL, TP, lots
  const slMatch = text.match(/sl\s+([\d.]+)/i);
  const tpMatch = text.match(/tp\s+([\d.]+)/i);
  const lotsMatch = text.match(/lots?\s+([\d.]+)/i);

  const sl = slMatch ? parseFloat(slMatch[1]) : null;
  const tp = tpMatch ? parseFloat(tpMatch[1]) : null;
  const lots = lotsMatch ? parseFloat(lotsMatch[1]) : 1;

  if (entry == null || !isFinite(entry)) {
    return `Couldn't find an entry price. Example: \`long EURUSD 1.1000 SL 1.0980\``;
  }

  const metrics = computeTradeMetrics({
    symbol, direction, entry, exit: null, sl, lots,
  });

  const trade = await db.trade.create({
    data: {
      ticket: Date.now() % 1000000000,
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
    `Risk: ${metrics.riskAmount ? "$" + metrics.riskAmount : "—"}`,
    ``,
    `_Close it later with: \`close ${trade.ticket} ${symbol} <exit price>\`_`,
  ].join("\n");
}

// Parse a process entry: "pre EURUSD calm London sweep of Asia low"
async function parseProcessEntry(text: string, name: string): Promise<string> {
  const parts = text.split(/\s+/);
  // Drop the "pre"/"journal" prefix
  parts.shift();
  const symbol = parts.shift()?.toUpperCase().replace("/", "");
  const emotionMatch = text.match(/\b(calm|focused|fomo|revenge|fear|greed|bored|tilt)\b/i);
  const emotion = emotionMatch ? emotionMatch[1].toLowerCase() : null;
  const thoughts = parts.join(" ");

  if (!symbol || !thoughts) {
    return `Format: \`pre EURUSD calm London sweep of Asia low, FVG clean\``;
  }

  const entry = await db.processEntry.create({
    data: {
      date: new Date(),
      instrument: symbol,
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
    `${symbol}${emotion ? ` · ${emotion}` : ""}`,
    `"${thoughts}"`,
    ``,
    `_Captured before the outcome — signed by ${name}_`,
  ].join("\n");
}
