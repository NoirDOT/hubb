// ─── /api/explain-move ──────────────────────────────────────────────────────
//
// POST { symbol, timeframe, timestamp, direction?, magnitudePct? }
//
// The "Explain Move" feature — HUBB's answer to MRKT's killer feature.
// Given a symbol + timestamp + timeframe, this route:
//   1. Fetches news headlines around that timestamp (±30 min window)
//   2. Fetches economic calendar events around that timestamp
//   3. Fetches the current macro regime (for bias context)
//   4. Fetches the user's own trades around that timestamp (EdgeLog)
//   5. Feeds all of this to the LLM (callLLM — Gemini + ZAI fallback) with
//      a structured prompt that asks for a plain-English explanation
//   6. Returns the synthesized explanation + the raw data blocks (so the
//      UI can show the sources alongside the LLM's answer)
//
// This is BETTER than MRKT's feature because:
//   • MRKT doesn't have the user's own trade journal (personal context)
//   • MRKT doesn't have the macro regime (RISK_ON/OFF/NEUTRAL bias)
//   • HUBB aggregates 4 data sources; MRKT aggregates 2 (news + calendar)
//
// Note: ICT Scanner signals were removed from this aggregation because ICT
// is unproven (profitability not yet validated). When ICT is backtested and
// promoted, re-add it as a 5th data source.
//
// Auth: requireAdmin (this calls the LLM — cost vector).
// Rate limit: 10/min per IP (generous for active trading, caps abuse).

import { NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { callLLM } from "@/lib/ai/llm-router";
import { fetchNews } from "@/lib/quant-macro/news";
import { fetchCalendar } from "@/lib/quant-macro/calendar";
import { getMacroSnapshot } from "@/lib/quant-macro/persist";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// ─── Types ───────────────────────────────────────────────────────────────────

interface ExplainMoveRequest {
  symbol: string; // "XAUUSD" | "BTCUSD" | "EURUSD" | etc.
  timeframe: string; // "1m" | "5m" | "15m" | "1h" | "4h" | "1d"
  timestamp: string; // ISO 8601 — the candle's open time
  direction?: "up" | "down" | "none"; // observed move direction
  magnitudePct?: number; // observed % move (e.g. -1.2 for -1.2%)
}

interface NewsItem {
  title: string;
  source: string;
  publishedAt: string;
  impact?: "high" | "medium" | "low";
  sentiment?: "bullish" | "bearish" | "neutral";
  summary?: string;
}

interface CalendarEvent {
  date: string;
  time: string;
  currency: string;
  event: string;
  importance: string;
  forecast?: string;
  previous?: string;
  actual?: string;
}

interface IctSignalSummary {
  strategy: string;
  direction: string;
  killzone: string;
  confidence: number;
  note: string;
}

interface UserTradeSummary {
  ticket: number;
  symbol: string;
  direction: string;
  openPrice: number;
  closePrice: number | null;
  profit: number | null;
  rMultiple: number | null;
  status: string;
  openTime: string;
  closeTime: string | null;
  setup: string | null;
}

interface ExplainMoveResponse {
  symbol: string;
  timeframe: string;
  timestamp: string;
  direction: string;
  magnitudePct: number | null;
  explanation: string;
  sources: {
    news: NewsItem[];
    calendar: CalendarEvent[];
    regime: {
      label: string;
      vix?: number;
      hy_oas?: number;
      spx_chg?: number;
      gold_chg?: number;
    } | null;
    ictSignals: IctSignalSummary[];
    userTrades: UserTradeSummary[];
  };
  meta: {
    dataSourcesQueried: number;
    llmProvider: string;
    llmModel: string;
    durationMs: number;
  };
}

// ─── Helpers ────────────────────────────────────────────────────────────────

/** Parse a symbol alias to figure out which currencies/assets it touches. */
function symbolToCurrencies(symbol: string): string[] {
  const s = symbol.toUpperCase();
  // FX pairs
  if (s.length === 6 && /^[A-Z]{6}$/.test(s)) {
    return [s.slice(0, 3), s.slice(3, 6)];
  }
  // Common aliases
  if (s.includes("XAU") || s.includes("GOLD")) return ["XAU", "USD"];
  if (s.includes("XAG") || s.includes("SILVER")) return ["XAG", "USD"];
  if (s.startsWith("BTC")) return ["BTC"];
  if (s.startsWith("ETH")) return ["ETH"];
  if (s.includes("SPX") || s.includes("SP500")) return ["USD"];
  if (s.includes("DXY") || s.includes("DINIW")) return ["USD"];
  if (s.includes("NDX") || s.includes("NASDAQ")) return ["USD"];
  if (s.includes("DAX") || s.includes("GER30")) return ["EUR"];
  if (s.includes("NIKKEI") || s.includes("JP225")) return ["JPY"];
  if (s.includes("USTEC") || s.includes("US100")) return ["USD"];
  // Default: treat as USD
  return ["USD"];
}

/** Filter news items to those within ±windowMinutes of the target timestamp. */
function filterNewsByTime(
  news: any[],
  targetIso: string,
  windowMinutes = 30
): NewsItem[] {
  const target = new Date(targetIso).getTime();
  const windowMs = windowMinutes * 60 * 1000;
  return news
    .filter((n) => {
      const pubTime = n.publishedAt || n.published_date || n.fetched_at;
      if (!pubTime) return false;
      const pub = new Date(pubTime).getTime();
      if (Number.isNaN(pub)) return false;
      return Math.abs(pub - target) <= windowMs;
    })
    .map((n) => ({
      title: n.title || "",
      source: n.source_name || n.source || "unknown",
      publishedAt: n.publishedAt || n.published_date || n.fetched_at || "",
      impact: n.impact,
      sentiment: n.sentiment,
      summary: n.summary,
    }))
    .slice(0, 10); // cap at 10 headlines
}

/** Filter calendar events to those within ±windowMinutes of the target. */
function filterCalendarByTime(
  calendar: any[],
  targetIso: string,
  windowMinutes = 60
): CalendarEvent[] {
  const target = new Date(targetIso).getTime();
  const windowMs = windowMinutes * 60 * 1000;
  return calendar
    .filter((c) => {
      if (!c.date) return false;
      // Calendar events have date (YYYY-MM-DD) + time (HH:MM)
      const eventIso = c.time
        ? `${c.date}T${c.time}:00Z`
        : `${c.date}T00:00:00Z`;
      const eventTime = new Date(eventIso).getTime();
      if (Number.isNaN(eventTime)) return false;
      return Math.abs(eventTime - target) <= windowMs;
    })
    .map((c) => ({
      date: c.date,
      time: c.time || "",
      currency: c.currency || "",
      event: c.event || "",
      importance: c.importance || "low",
      forecast: c.forecast,
      previous: c.previous,
      actual: c.actual,
    }))
    .slice(0, 8);
}

/** Fetch the user's trades around the timestamp (±60 min). */
async function fetchUserTradesAround(
  symbol: string,
  targetIso: string,
  windowMinutes = 60
): Promise<UserTradeSummary[]> {
  try {
    const target = new Date(targetIso);
    const windowMs = windowMinutes * 60 * 1000;
    const start = new Date(target.getTime() - windowMs);
    const end = new Date(target.getTime() + windowMs);

    const trades = await db.trade.findMany({
      where: {
        OR: [
          // Trades opened around the timestamp
          { openTime: { gte: start, lte: end } },
          // Trades closed around the timestamp
          { closeTime: { gte: start, lte: end } },
        ],
      },
      orderBy: { openTime: "desc" },
      take: 10,
    });

    return trades.map((t) => ({
      ticket: t.ticket,
      symbol: t.symbol,
      direction: t.direction,
      openPrice: t.openPrice,
      closePrice: t.closePrice,
      profit: t.profit,
      rMultiple: t.rMultiple,
      status: t.status,
      openTime: t.openTime.toISOString(),
      closeTime: t.closeTime?.toISOString() ?? null,
      setup: t.setup,
    }));
  } catch (e) {
    // DB might be empty or unreachable — return empty array
    return [];
  }
}

/** Build the LLM prompt for synthesizing the explanation. */
function buildExplainPrompt(
  symbol: string,
  timeframe: string,
  timestamp: string,
  direction: string,
  magnitudePct: number | null,
  news: NewsItem[],
  calendar: CalendarEvent[],
  regime: ExplainMoveResponse["sources"]["regime"],
  ictSignals: IctSignalSummary[],
  userTrades: UserTradeSummary[]
): string {
  const dirLabel =
    direction === "up" ? "moved UP" : direction === "down" ? "moved DOWN" : "moved";
  const magLabel = magnitudePct != null ? ` ${magnitudePct >= 0 ? "+" : ""}${magnitudePct.toFixed(2)}%` : "";

  const parts: string[] = [];
  parts.push(`You are MRKT, an expert macro market analyst. A trader is asking you to explain a market move.`);
  parts.push(`\nSYMBOL: ${symbol}`);
  parts.push(`TIMEFRAME: ${timeframe}`);
  parts.push(`TIMESTAMP: ${timestamp} (UTC)`);
  parts.push(`OBSERVED MOVE: price ${dirLabel}${magLabel}`);
  parts.push("");

  // News block
  if (news.length > 0) {
    parts.push(`NEWS HEADLINES (within ±30 min of the move):`);
    news.forEach((n, i) => {
      parts.push(`  ${i + 1}. [${n.source}] ${n.title}${n.sentiment ? ` (${n.sentiment})` : ""}`);
    });
  } else {
    parts.push(`NEWS HEADLINES: none found in the ±30 min window.`);
  }
  parts.push("");

  // Calendar block
  if (calendar.length > 0) {
    parts.push(`ECONOMIC CALENDAR (within ±60 min of the move):`);
    calendar.forEach((c, i) => {
      parts.push(`  ${i + 1}. [${c.importance.toUpperCase()}] ${c.currency} ${c.event} at ${c.time} UTC`);
      if (c.actual) parts.push(`     Actual: ${c.actual} (Forecast: ${c.forecast ?? "—"}, Previous: ${c.previous ?? "—"})`);
      else if (c.forecast) parts.push(`     Forecast: ${c.forecast} (Previous: ${c.previous ?? "—"})`);
    });
  } else {
    parts.push(`ECONOMIC CALENDAR: no events in the ±60 min window.`);
  }
  parts.push("");

  // Regime block
  if (regime) {
    parts.push(`MACRO REGIME (current):`);
    parts.push(`  Regime: ${regime.label}`);
    if (regime.vix != null) parts.push(`  VIX: ${regime.vix.toFixed(1)}`);
    if (regime.hy_oas != null) parts.push(`  HY OAS: ${regime.hy_oas.toFixed(1)}%`);
    if (regime.spx_chg != null) parts.push(`  SPX: ${regime.spx_chg >= 0 ? "+" : ""}${regime.spx_chg.toFixed(2)}%`);
    if (regime.gold_chg != null) parts.push(`  GOLD: ${regime.gold_chg >= 0 ? "+" : ""}${regime.gold_chg.toFixed(2)}%`);
  } else {
    parts.push(`MACRO REGIME: unavailable.`);
  }
  parts.push("");

  // ICT signals block
  if (ictSignals.length > 0) {
    parts.push(`ICT/SMC SIGNALS (structural setups active around this time):`);
    ictSignals.forEach((s, i) => {
      parts.push(`  ${i + 1}. ${s.strategy} — ${s.direction} in ${s.killzone} (confidence: ${s.confidence}%)`);
      if (s.note) parts.push(`     ${s.note}`);
    });
  } else {
    parts.push(`ICT/SMC SIGNALS: none active.`);
  }
  parts.push("");

  // User trades block
  if (userTrades.length > 0) {
    parts.push(`YOUR TRADES around this time:`);
    userTrades.forEach((t, i) => {
      parts.push(`  ${i + 1}. ${t.direction.toUpperCase()} ${t.symbol} @ ${t.openPrice} (ticket ${t.ticket})`);
      if (t.closePrice != null) {
        parts.push(`     Closed @ ${t.closePrice}, P&L: ${t.profit ?? "—"}, R: ${t.rMultiple ?? "—"}`);
      } else {
        parts.push(`     Still open. Setup: ${t.setup ?? "—"}`);
      }
    });
  } else {
    parts.push(`YOUR TRADES: none around this time.`);
  }
  parts.push("");

  // The ask
  parts.push(`---`);
  parts.push(`Based on ALL the data above, explain WHY ${symbol} ${dirLabel}${magLabel} at ${timestamp}.`);
  parts.push(`\nWrite a clear, confident, 3-5 sentence explanation in plain English. Structure:`);
  parts.push(`1. Lead with the most likely cause (headline, data print, or structural setup)`);
  parts.push(`2. Connect it to the macro regime context`);
  parts.push(`3. Note if the user had a position affected (if so, empathize briefly)`);
  parts.push(`4. End with what to watch next (upcoming event, key level, or bias confirmation)`);
  parts.push(`\nDo NOT hedge with "it could be many things." Pick the most likely cause based on the data and commit. If the data is genuinely ambiguous, say so — but still pick a primary read.`);
  parts.push(`\nExplanation:`);

  return parts.join("\n");
}

// ─── POST handler ───────────────────────────────────────────────────────────

export async function POST(req: Request) {
  // ── Auth ──
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }

  // ── Rate limit ──
  const ip =
    (req.headers.get("x-forwarded-for") || "").split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "unknown";
  const rl = rateLimit(`post:explain-move:${ip}`, 10);
  if (!rl.ok) {
    return NextResponse.json(
      {
        error: `Rate limit: max 10 explain-move requests/minute. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.`,
      },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) },
      }
    );
  }

  // ── Parse body ──
  const body = (await req.json().catch(() => ({}))) as ExplainMoveRequest;
  if (!body.symbol || !body.timeframe || !body.timestamp) {
    return NextResponse.json(
      { error: "symbol, timeframe, and timestamp are required" },
      { status: 400 }
    );
  }

  const startedAt = Date.now();
  const symbol = body.symbol.toUpperCase();
  const timeframe = body.timeframe;
  const timestamp = body.timestamp;
  const direction = body.direction ?? "none";
  const magnitudePct = body.magnitudePct ?? null;

  try {
    // ── 1. Fetch data sources in parallel ──
    // ICT Scanner removed from the aggregation — it's unproven (profitability
    // not yet validated) and shouldn't influence the Explain Move synthesis
    // until it's been backtested and promoted.
    const [newsAll, calendarAll, macroSnapshot] = await Promise.all([
      fetchNews().catch(() => []),
      fetchCalendar().catch(() => []),
      getMacroSnapshot().catch(() => null),
    ]);

    // ── 2. Filter by time window ──
    const news = filterNewsByTime(newsAll, timestamp, 30);
    const calendar = filterCalendarByTime(calendarAll, timestamp, 60);

    // ── 3. Extract regime ──
    const regime = macroSnapshot?.regime
      ? {
          label: macroSnapshot.regime.regime_label ?? "NEUTRAL",
          vix: macroSnapshot.regime.vix,
          hy_oas: macroSnapshot.regime.hy_oas,
          spx_chg: macroSnapshot.regime.spx_chg,
          gold_chg: macroSnapshot.regime.gold_chg,
        }
      : null;

    // ── 4. ICT signals removed (unproven — pending backtest verification) ──
    const ictSignals: IctSignalSummary[] = [];

    // ── 5. Fetch user's trades around this time ──
    const userTrades = await fetchUserTradesAround(symbol, timestamp, 60);

    const dataSourcesQueried =
      1 + // news
      1 + // calendar
      (regime ? 1 : 0) +
      (ictSignals.length > 0 ? 1 : 0) +
      (userTrades.length > 0 ? 1 : 0);

    // ── 6. Build the LLM prompt ──
    const prompt = buildExplainPrompt(
      symbol,
      timeframe,
      timestamp,
      direction,
      magnitudePct,
      news,
      calendar,
      regime,
      ictSignals,
      userTrades
    );

    // ── 7. Call the LLM ──
    let explanation = "";
    let llmProvider = "none";
    let llmModel = "none";

    try {
      const result = await callLLM(
        [{ role: "user", content: prompt }],
        {
          pool: "chat",
          temperature: 0.4,
          maxOutputTokens: 600,
          timeoutMs: 30_000,
          maxRetries: 1,
        }
      );
      explanation = result.content.trim();
      llmProvider = result.provider;
      llmModel = result.modelUsed;
    } catch (llmErr: unknown) {
      const msg = llmErr instanceof Error ? llmErr.message : String(llmErr);
      console.error("[explain-move] LLM call failed:", msg);
      // Fallback: return the raw data without LLM synthesis
      explanation =
        `LLM synthesis unavailable (${msg}). ` +
        `Review the ${news.length} news headlines, ${calendar.length} calendar events, ` +
        `and ${ictSignals.length} ICT signals below to identify the cause.`;
    }

    const durationMs = Date.now() - startedAt;

    const response: ExplainMoveResponse = {
      symbol,
      timeframe,
      timestamp,
      direction,
      magnitudePct,
      explanation,
      sources: {
        news,
        calendar,
        regime,
        ictSignals,
        userTrades,
      },
      meta: {
        dataSourcesQueried,
        llmProvider,
        llmModel,
        durationMs,
      },
    };

    return NextResponse.json(response);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[explain-move] failed:", msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
