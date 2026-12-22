// ─── Telegram FX Notifier — TypeScript port of telegram_notifier.py ───────
//
// Faithful port of the Python `TelegramNotifier`-equivalent module. The Python
// file is ~390 lines and bundles:
//   • A news analysis engine (`analyze_news`) that scores headlines and
//     produces "what to prepare for" bullets.
//   • 9 section builders (`section_*`).
//   • A `run_notifier()` orchestrator that sends each section as a separate
//     Telegram message (rate-limited).
//
// In our TS port:
//   • The `TelegramNotifier` class exposes the two public methods named in the
//     spec: `sendMacroReport()` and `sendAlert()`.
//   • Bot token + chat ID come from `process.env.TELEGRAM_BOT_TOKEN` and
//     `process.env.TELEGRAM_CHAT_ID`. Missing ⇒ stub `{ ok: false, reason }`.
//   • HTTP is `fetch()` only — no requests library.
//   • Markdown V1 (parse_mode = "Markdown") is preserved verbatim from the
//     Python source. The spec mentions "Markdown V2" but the Python file uses
//     V1 — we preserve the original behaviour to remain a faithful port.
//   • Every send is wrapped in `logNotification()` (imported from
//     notifier-discord.ts) so QmNotificationLog captures both channels.

import { getTelegramTarget } from "@/lib/channels-routing";
import { getMacroSnapshot } from "./persist";
import type {
  BestPair,
  CalendarEvent,
  CentralBank,
  CotDetail,
  MacroDataPayload,
  NewsItem,
} from "./types";
import { logNotification } from "./notifier-discord";

// ─── Config ────────────────────────────────────────────────────────────────

export interface TelegramNotifierConfig {
  botToken?: string;
  chatId?: string;
  sendDelayMs?: number; // rate-limit between sections (Python: 1.2s)
}

export interface SendResult {
  ok: boolean;
  reason?: string;
  error?: string;
  sections?: number;
  webhook?: string;
}

// ─── Constants — ported verbatim from Python lines 28-33 ───────────────────

export const FLAGS: Record<string, string> = {
  USD: "🇺🇸",
  EUR: "🇪🇺",
  GBP: "🇬🇧",
  JPY: "🇯🇵",
  AUD: "🇦🇺",
  CAD: "🇨🇦",
  NZD: "🇳🇿",
  CHF: "🇨🇭",
};

export const SAFE_HAVENS = new Set(["USD", "JPY", "CHF"]);
export const COMMODITY_FX = new Set(["AUD", "CAD", "NZD"]);

export const BULLISH_KW: string[] = [
  "rate hike",
  "hawkish",
  "beat",
  "surplus",
  "strong",
  "upgrade",
  "rally",
  "higher",
  "optimism",
  "tightening",
];

export const BEARISH_KW: string[] = [
  "rate cut",
  "dovish",
  "miss",
  "deficit",
  "weak",
  "downgrade",
  "slump",
  "lower",
  "recession",
  "easing",
];

// ─── Helpers — ported from Python lines 46-58 ──────────────────────────────

function scoreBar(score: number, width = 8): string {
  const w = Math.max(0, Math.min(width, Math.round((score / 100) * width)));
  return "█".repeat(w) + "░".repeat(width - w);
}

function biasIcon(bias?: string): string {
  const b = (bias || "").toUpperCase();
  if (["HAWKISH", "BULLISH", "BUY"].includes(b)) return "🟢";
  if (["DOVISH", "BEARISH", "SELL"].includes(b)) return "🔴";
  return "🟡";
}

function safeFloat(v: unknown, fallback = 0): number {
  if (typeof v === "number") return v;
  if (typeof v === "string") {
    const n = parseFloat(v.replace("%", "").replace("bp", ""));
    return Number.isFinite(n) ? n : fallback;
  }
  return fallback;
}

function utcNow(): Date {
  return new Date();
}

function utcIso(): string {
  return utcNow().toISOString();
}

function utcFmt(fmt: "date" | "datetime"): string {
  // Python: datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
  const d = utcNow();
  const y = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, "0");
  const da = String(d.getUTCDate()).padStart(2, "0");
  if (fmt === "date") return `${y}-${mo}-${da}`;
  const h = String(d.getUTCHours()).padStart(2, "0");
  const mi = String(d.getUTCMinutes()).padStart(2, "0");
  return `${y}-${mo}-${da} ${h}:${mi} UTC`;
}

// ─── News analysis engine — port of analyze_news (Python lines 60-161) ────

export interface NewsAnalysis {
  themes: string[];
  bullish: string[];
  bearish: string[];
  preparation: string[];
  watch_list: string[];
  upcoming_high_impact: number;
}

export function analyzeNews(
  newsItems: NewsItem[],
  calendar: CalendarEvent[]
): NewsAnalysis {
  const affected: Record<string, number> = {};
  const themes: string[] = [];
  const bullishCcy = new Set<string>();
  const bearishCcy = new Set<string>();

  for (const item of newsItems.slice(0, 12)) {
    const title = (item.title || "").toLowerCase();
    const ccy = item.currency || "";
    const sent = item.sentiment || "Neutral";
    const imp = (item.impact || "Low") as string;
    const weight = imp.toLowerCase() === "high" ? 2 : 1;
    if (!(ccy in affected)) affected[ccy] = 0;
    affected[ccy] += weight;
    if (sent === "Bullish") bullishCcy.add(ccy);
    if (sent === "Bearish") bearishCcy.add(ccy);
    const bull = BULLISH_KW.filter((k) => title.includes(k)).length;
    const bear = BEARISH_KW.filter((k) => title.includes(k)).length;
    if (bull > bear) bullishCcy.add(ccy);
    else if (bear > bull) bearishCcy.add(ccy);
  }

  const allTitles = newsItems
    .slice(0, 10)
    .map((n) => (n.title || "").toLowerCase())
    .join(" ");

  if (/\b(inflation|cpi|pce)\b/.test(allTitles))
    themes.push("Inflation pressures in focus");
  if (/\b(rate|fomc|ecb|boj|rba)\b/.test(allTitles))
    themes.push("Central bank rhetoric dominant");
  if (/\b(recession|gdp|contraction)\b/.test(allTitles))
    themes.push("Growth concerns weighing");
  if (/\b(geopolit|war|conflict|sanction)\b/.test(allTitles))
    themes.push("Geopolitical risk elevated");
  if (/\b(risk-off|safe haven|vix|fear)\b/.test(allTitles))
    themes.push("Risk-off flows detected");
  if (/\b(oil|crude|opec)\b/.test(allTitles))
    themes.push("Energy markets driving commodity FX");

  const upcomingHigh = calendar.filter(
    (e) => (e.importance || "low").toLowerCase() === "high"
  );

  const preparation: string[] = [];
  const bullOnly = [...bullishCcy].filter((c) => !bearishCcy.has(c));
  const bearOnly = [...bearishCcy].filter((c) => !bullishCcy.has(c));

  for (const ccy of bullOnly) {
    const flag = FLAGS[ccy] || "";
    if (SAFE_HAVENS.has(ccy)) {
      preparation.push(
        `• ${flag} ${ccy} strength likely — risk-off flows supportive. Watch USD/JPY/CHF pairs for continuation.`
      );
    } else if (COMMODITY_FX.has(ccy)) {
      preparation.push(
        `• ${flag} ${ccy} bid — commodity sentiment positive. AUD/CAD/NZD longs vs safe-havens viable.`
      );
    } else {
      preparation.push(`• ${flag} ${ccy} bullish fundamentals. Favour ${ccy} longs on dips.`);
    }
  }

  for (const ccy of bearOnly) {
    const flag = FLAGS[ccy] || "";
    if (SAFE_HAVENS.has(ccy)) {
      preparation.push(
        `• ${flag} ${ccy} under pressure — risk-on favoured. Reduce safe-haven longs.`
      );
    } else if (COMMODITY_FX.has(ccy)) {
      preparation.push(
        `• ${flag} ${ccy} weak — commodity/growth outlook negative. Avoid longs, look for shorts.`
      );
    } else {
      preparation.push(`• ${flag} ${ccy} bearish tone. Fade rallies, don't chase longs.`);
    }
  }

  for (const ev of upcomingHigh.slice(0, 3)) {
    const ccy = ev.currency || "?";
    const flag = FLAGS[ccy] || "";
    const evt = ev.event || "?";
    const timeStr = ev.time || "?";
    const fcst = ev.forecast || "";
    const prev = ev.previous || "";
    preparation.push(
      `• ⚠️ ${flag} ${ccy} — ${evt} at ${timeStr} UTC` +
        (fcst ? ` | Fcst: ${fcst}` : "") +
        (prev ? ` | Prev: ${prev}` : "") +
        " → Stay flat or hedge before release."
    );
  }

  if (!preparation.length) {
    preparation.push(
      "• No strong directional signals from recent news. Wait for higher-conviction setups."
    );
  }

  const topCcys = Object.entries(affected)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([c]) => c);
  const pairsMap: Record<string, string[]> = {
    USD: ["EUR/USD", "USD/JPY", "GBP/USD"],
    EUR: ["EUR/USD", "EUR/JPY", "EUR/GBP"],
    GBP: ["GBP/USD", "GBP/JPY", "GBP/CAD"],
    JPY: ["USD/JPY", "GBP/JPY", "EUR/JPY"],
    AUD: ["AUD/USD", "AUD/JPY", "AUD/NZD"],
    CAD: ["USD/CAD", "CAD/JPY", "GBP/CAD"],
    NZD: ["NZD/USD", "NZD/JPY", "AUD/NZD"],
    CHF: ["USD/CHF", "EUR/CHF", "GBP/CHF"],
  };
  const watch: string[] = [];
  const seen = new Set<string>();
  for (const ccy of topCcys) {
    for (const pair of pairsMap[ccy] || []) {
      if (!seen.has(pair)) {
        seen.add(pair);
        watch.push(pair);
      }
      if (watch.length >= 5) break;
    }
    if (watch.length >= 5) break;
  }

  return {
    themes,
    bullish: [...bullishCcy],
    bearish: [...bearishCcy],
    preparation,
    watch_list: watch,
    upcoming_high_impact: upcomingHigh.length,
  };
}

// ─── Section builders — port of section_* (Python lines 163-331) ──────────

interface NormalizedData {
  timestamp?: string;
  regime?: MacroDataPayload["regime"];
  central_banks?: CentralBank[];
  best_pairs?: BestPair[];
  cot?: MacroDataPayload["cot"];
  news?: NewsItem[];
  calendar?: CalendarEvent[];
  pair_analysis?: MacroDataPayload["pair_analysis"];
}

function normalizePayload(payload: MacroDataPayload): NormalizedData {
  return {
    timestamp: payload.timestamp,
    regime: payload.regime,
    central_banks: payload.central_banks,
    best_pairs: payload.best_pairs,
    cot: payload.cot,
    news: payload.news,
    calendar: payload.calendar,
    pair_analysis: payload.pair_analysis,
  };
}

function sectionHeader(data: NormalizedData): string {
  const ts = data.timestamp || utcFmt("datetime");
  const r = data.regime;
  const regime = r?.regime_label || "NEUTRAL";
  const emoji = regime === "RISK_ON" ? "🟢" : regime === "RISK_OFF" ? "🔴" : "🟡";
  const vix = r?.vix ?? "—";
  const spx = r?.spx_chg ?? 0;
  return (
    `⚡ *QuantMacro FX Brief*\n` +
    `_${ts}_\n\n` +
    `${emoji} *Regime: ${regime}*  |  VIX: \`${vix}\`  |  SPX 5D: \`${spx >= 0 ? "+" : ""}${spx.toFixed(2)}%\``
  );
}

function sectionSetups(data: NormalizedData): string {
  const pairs = data.best_pairs || [];
  const cbs = new Map((data.central_banks || []).map((cb) => [cb.currency, cb]));
  const lines = ["🎯 *TOP SETUPS*"];
  for (const p of pairs.slice(0, 5)) {
    const ps = p.pair || "";
    const clean = ps.replace("Long ", "").replace("Short ", "");
    const icon = ps.includes("Long") ? "🟢" : "🔴";
    const conf = p.confidence || "?";
    const diff = p.score_diff ?? 0;
    const note = p.note || "";
    let carryStr = "";
    const parts = clean.split("/");
    if (parts.length === 2) {
      const base = cbs.get(parts[0]);
      const quote = cbs.get(parts[1]);
      const carry =
        safeFloat(base?.policy_rate, 0) - safeFloat(quote?.policy_rate, 0);
      carryStr = `Carry: \`${carry >= 0 ? "+" : ""}${carry.toFixed(2)}%\``;
    }
    const tk = p.ticket;
    const ticketLine = tk
      ? `\n└ ${tk.state} / ${tk.action} · flows ${tk.flow_score >= 0 ? "+" : ""}${tk.flow_score}` +
        `\n└ Entry \`${tk.entry}\` Stop \`${tk.stop}\` Target \`${tk.target}\`` +
        ` · ${tk.lots >= 0.01 ? `${tk.lots.toFixed(2)} lots` : `${tk.units} units`} · $${tk.risk_usd.toFixed(0)} risk`
      : "";
    lines.push(
      `${icon} *${ps}* \\[${conf}\\] Δ\`${diff}\` ${carryStr}\n└ _${note}_${ticketLine}`
    );
  }
  return lines.join("\n\n");
}

function sectionCbDivergence(data: NormalizedData): string {
  const cbs = new Map((data.central_banks || []).map((cb) => [cb.currency, cb]));
  const lines = ["🏛️ *CENTRAL BANK DIVERGENCE*"];
  const pairsToCheck: Array<[string, string, string]> = [
    ["GBP", "JPY", "BoE vs BoJ"],
    ["USD", "JPY", "Fed vs BoJ"],
    ["AUD", "JPY", "RBA vs BoJ"],
    ["EUR", "JPY", "ECB vs BoJ"],
    ["GBP", "CHF", "BoE vs SNB"],
    ["USD", "CAD", "Fed vs BoC"],
  ];
  for (const [base, quote, label] of pairsToCheck) {
    const bc = cbs.get(base);
    const qc = cbs.get(quote);
    if (!bc || !qc) continue;
    const diff =
      safeFloat(bc.policy_rate, 0) - safeFloat(qc.policy_rate, 0);
    if (Math.abs(diff) < 0.5) continue;
    const bb = String(bc.bias || "NEUTRAL").toUpperCase();
    const qb = String(qc.bias || "NEUTRAL").toUpperCase();
    const arrow =
      (bb === "HAWKISH" || bb === "NEUTRAL") && qb === "DOVISH"
        ? "🟢 Long"
        : (qb === "HAWKISH" || qb === "NEUTRAL") && bb === "DOVISH"
        ? "🔴 Short"
        : "🟡 Neutral";
    const flagB = FLAGS[base] || "";
    const flagQ = FLAGS[quote] || "";
    lines.push(
      `${arrow} *${flagB}${base}/${flagQ}${quote}* \`${diff >= 0 ? "+" : ""}${diff.toFixed(
        2
      )}%\` gap — ${label}`
    );
  }
  return lines.join("\n");
}

function sectionCot(data: NormalizedData): string {
  const cot = (data.cot as Record<string, CotDetail> | undefined) || {};
  const lines = ["📊 *COT POSITIONING*"];
  const entries = Object.entries(cot)
    .filter(([ccy]) => ccy in FLAGS)
    .sort((a, b) => ((b[1] as CotDetail)?.percentile ?? 0.5) - ((a[1] as CotDetail)?.percentile ?? 0.5));
  for (const [ccy, d] of entries) {
    const detail = d as CotDetail;
    const pct = detail.percentile ?? 0.5;
    const net = detail.net_long_k ?? 0;
    const crowd = detail.crowded ? "⚠️ CROWDED" : "";
    const bar = scoreBar(pct * 100, 6);
    lines.push(
      `${FLAGS[ccy] || ""} *${ccy}* \`${net >= 0 ? "+" : ""}${net.toFixed(1)}K\` \`${bar}\` ${Math.round(
        pct * 100
      )}% ${crowd}`
    );
  }
  return lines.join("\n");
}

function sectionNewsAnalysis(data: NormalizedData): string {
  const news = data.news || [];
  const calendar = data.calendar || [];
  const analysis = analyzeNews(news, calendar);
  const lines = ["📰 *NEWS ANALYSIS — WHAT TO PREPARE FOR*\n"];
  if (analysis.themes.length) {
    lines.push("*Key Themes:*");
    for (const t of analysis.themes) lines.push(`  → ${t}`);
    lines.push("");
  }
  if (analysis.bullish.length) {
    const bullFlags = analysis.bullish.map((c) => (FLAGS[c] || "") + c).join(" ");
    lines.push(`*Bullish news flow:* ${bullFlags}`);
  }
  if (analysis.bearish.length) {
    const bearFlags = analysis.bearish.map((c) => (FLAGS[c] || "") + c).join(" ");
    lines.push(`*Bearish news flow:* ${bearFlags}`);
  }
  if (analysis.upcoming_high_impact > 0) {
    lines.push(`\n⏰ *${analysis.upcoming_high_impact} high-impact events upcoming — caution advised*`);
  }
  lines.push("\n*📋 What to prepare for:*");
  for (const bullet of analysis.preparation) lines.push(bullet);
  if (analysis.watch_list.length) {
    lines.push(`\n*👁️ Pairs to watch:* ${analysis.watch_list.join(" | ")}`);
  }
  return lines.join("\n");
}

function sectionTopNews(data: NormalizedData): string {
  const news = data.news || [];
  const lines = ["🗞️ *TOP HEADLINES*"];
  for (const n of news.slice(0, 6)) {
    const imp = String(n.impact || "LOW").toUpperCase();
    const sent = n.sentiment || "Neutral";
    const ccy = n.currency || "?";
    const flag = FLAGS[ccy] || "🌐";
    const icon = sent === "Bullish" ? "🟢" : sent === "Bearish" ? "🔴" : "⚪";
    const tag = imp === "HIGH" ? `[${imp}]` : "";
    lines.push(`${tag}${icon} ${flag}${ccy}: ${(n.title || "").slice(0, 80)}`);
  }
  return lines.join("\n");
}

function sectionCalendar(data: NormalizedData): string {
  const events = data.calendar || [];
  const lines = ["📅 *CALENDAR (Today/Tomorrow)*"];
  for (const ev of events.slice(0, 8)) {
    const imp = String(ev.importance || "low").toLowerCase();
    const dot = imp === "high" ? "🔴" : imp === "medium" ? "🟠" : "⚫";
    const ccy = ev.currency || "?";
    const fcst = ev.forecast ? `  Fcst:\`${ev.forecast}\`` : "";
    const prev = ev.previous ? `  Prev:\`${ev.previous}\`` : "";
    const actual = ev.actual ? `  ✅\`${ev.actual}\`` : "";
    lines.push(
      `${dot} \`${ev.time || "?"}\` ${FLAGS[ccy] || ""}*${ccy}* — ${(ev.event || "").slice(
        0,
        40
      )}${fcst}${prev}${actual}`
    );
  }
  return lines.length > 1 ? lines.join("\n") : "📅 *CALENDAR* — No events found.";
}

function sectionPairOverview(data: NormalizedData): string {
  const pa = data.pair_analysis || {};
  const lines = ["💱 *PAIR OVERVIEW*"];
  for (const pair of [
    "EUR/USD",
    "GBP/USD",
    "USD/JPY",
    "AUD/USD",
    "USD/CAD",
    "NZD/USD",
    "GBP/JPY",
    "USD/CHF",
  ]) {
    const info = pa[pair];
    if (!info) continue;
    const score = info.score ?? 50;
    const icon = biasIcon(info.bias);
    const bar = scoreBar(score, 5);
    const label = info.label || "Neutral";
    lines.push(`${icon} *${pair}* \`${score}/100\` \`${bar}\` ${label}`);
  }
  return lines.join("\n");
}

function sectionWatchlist(data: NormalizedData): string {
  const pairs = data.best_pairs || [];
  const news = data.news || [];
  const cal = data.calendar || [];
  const analysis = analyzeNews(news, cal);
  const lines = [
    "🧠 *WHAT TO MONITOR*",
    "",
    "*Timeframe:*  D1/W1 analysis → H4/H1 execution",
    "",
    "*Pairs with edge right now:*",
  ];
  for (const p of pairs.slice(0, 4)) {
    const ps = p.pair || "";
    const conf = p.confidence || "?";
    lines.push(`  • *${ps}* \\[${conf}\\] — await H4 OB/FVG entry`);
  }
  if (analysis.watch_list.length) {
    lines.push("", "*Also watch (news-driven):*");
    for (const w of analysis.watch_list.slice(0, 4)) lines.push(`  • ${w}`);
  }
  lines.push(
    "",
    "*Risk Management:*",
    "  • Reduce size 30min before High Impact news",
    "  • No new trades during first 5min post-release",
    "  • CROWDED COT positions = higher reversal risk"
  );
  return lines.join("\n");
}

// ─── HTTP send helpers ─────────────────────────────────────────────────────

async function sendTelegram(
  text: string,
  botToken: string,
  chatId: string
): Promise<{ ok: boolean; error?: string }> {
  const url = `https://api.telegram.org/bot${botToken}/sendMessage`;
  try {
    const resp = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: "Markdown",
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (resp.status === 200) return { ok: true };
    const txt = await resp.text().catch(() => "");
    return { ok: false, error: `Telegram ${resp.status}: ${txt.slice(0, 200)}` };
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, error: msg };
  }
}

// ─── TelegramNotifier class ────────────────────────────────────────────────

export class TelegramNotifier {
  config: Required<TelegramNotifierConfig>;

  constructor(config?: Partial<TelegramNotifierConfig>) {
    this.config = {
      botToken: config?.botToken ?? getTelegramTarget("macro").token ?? "",
      chatId: config?.chatId ?? getTelegramTarget("macro").chatId ?? "",
      sendDelayMs: config?.sendDelayMs ?? 1200,
    };
  }

  protected resolveCreds(): { botToken: string; chatId: string } | null {
    const { botToken, chatId } = this.config;
    if (!botToken || !chatId) return null;
    return { botToken, chatId };
  }

  /**
   * Send the full 10-section brief. Mirrors Python `run_notifier()`.
   *
   * If `payload` is omitted, the latest snapshot is read from Prisma.
   */
  async sendMacroReport(
    payload?: MacroDataPayload | null
  ): Promise<SendResult> {
    const data = payload ?? (await getMacroSnapshot());
    if (!data) return { ok: false, reason: "no macro snapshot available" };

    const creds = this.resolveCreds();
    if (!creds) {
      console.warn(
        "[TELEGRAM] TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID not set — skipping send."
      );
      const logId = await logNotification({
        channel: "telegram",
        messageType: "full",
        payload: { timestamp: data.timestamp, skipped: true },
        status: "skipped",
        error: "no token or chat id configured",
      });
      return { ok: false, reason: "no token or chat id configured", webhook: logId };
    }

    const normalized = normalizePayload(data);
    const sections = [
      sectionHeader(normalized),
      sectionSetups(normalized),
      sectionCbDivergence(normalized),
      sectionCot(normalized),
      sectionNewsAnalysis(normalized),
      sectionTopNews(normalized),
      sectionCalendar(normalized),
      sectionPairOverview(normalized),
      sectionWatchlist(normalized),
    ];

    console.log(
      `[TELEGRAM] Sending ${sections.length} sections to Telegram...`
    );

    let sentOk = 0;
    let lastError: string | undefined;
    for (let i = 0; i < sections.length; i++) {
      const r = await sendTelegram(sections[i], creds.botToken, creds.chatId);
      if (r.ok) sentOk++;
      else lastError = r.error;
      console.log(
        `  ${r.ok ? "✅" : "❌"} Section ${i + 1}/${sections.length}`
      );
      // Python: time.sleep(1.2)
      await new Promise((r2) => setTimeout(r2, this.config.sendDelayMs));
    }

    const ok = sentOk === sections.length;
    const logId = await logNotification({
      channel: "telegram",
      messageType: "full",
      payload: {
        sections: sections.length,
        sentOk,
        timestamp: data.timestamp,
      },
      status: ok ? "ok" : "failed",
      error: lastError,
    });

    if (ok) console.log("[TELEGRAM] ✅ All sections delivered.");
    return {
      ok,
      sections: sentOk,
      error: lastError,
      webhook: logId,
    };
  }

  /**
   * Send a short alert message (regime change / surprise). Mirrors the
   * spirit of `send_4h_update(delta_only=True)` for Telegram — a single
   * short message rather than the full 10-section brief.
   */
  async sendAlert(
    payload?: MacroDataPayload | null
  ): Promise<SendResult> {
    const data = payload ?? (await getMacroSnapshot());
    if (!data) return { ok: false, reason: "no macro snapshot available" };

    const creds = this.resolveCreds();
    if (!creds) {
      console.warn(
        "[TELEGRAM] TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID not set — skipping alert."
      );
      const logId = await logNotification({
        channel: "telegram",
        messageType: "alert",
        payload: { timestamp: data.timestamp, skipped: true },
        status: "skipped",
        error: "no token or chat id configured",
      });
      return { ok: false, reason: "no token or chat id configured", webhook: logId };
    }

    const normalized = normalizePayload(data);
    const r = data.regime;
    const regime = r?.regime_label || "NEUTRAL";
    const emoji = regime === "RISK_ON" ? "🟢" : regime === "RISK_OFF" ? "🔴" : "🟡";
    const pairs = (normalized.best_pairs || []).slice(0, 3);
    const setupLines = pairs
      .map(
        (p) =>
          `• *${p.pair}* \\[${p.confidence || "?"}\\] Δ\`${p.score_diff ?? 0}\``
      )
      .join("\n");
    const text =
      `⚡ *QuantMacro Alert*\n` +
      `_${normalized.timestamp || utcFmt("datetime")}_\n\n` +
      `${emoji} *Regime: ${regime}* | VIX: \`${r?.vix ?? "—"}\` | HY OAS: \`${r?.hy_oas ?? "—"}bps\`\n\n` +
      `*Top setups:*\n${setupLines || "_No high-probability setups._"}\n\n` +
      `_Await H4/H1 confirmation. News is directional bias only._`;

    const sendRes = await sendTelegram(text, creds.botToken, creds.chatId);
    const logId = await logNotification({
      channel: "telegram",
      messageType: "alert",
      payload: { text: text.slice(0, 1000), timestamp: data.timestamp },
      status: sendRes.ok ? "ok" : "failed",
      error: sendRes.error,
    });
    return {
      ok: sendRes.ok,
      error: sendRes.error,
      sections: sendRes.ok ? 1 : 0,
      webhook: logId,
    };
  }
}

// TelegramNotifier is exported above; no module-level singleton needed.
