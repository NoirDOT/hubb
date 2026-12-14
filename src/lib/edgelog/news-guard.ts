// ─────────────────────────────────────────────────────────────────────────────
// news-guard.ts — warn when a trade is taken into a news release.
//
// The rule comes from your own notes and from @Capital_Hungry: do not enter on
// a release, and do not trade through a red-folder print. The site already
// warns when a saved trade sits within 30 minutes of high news. This helper
// gives the bot the same check.
//
// It only warns. It never holds a trade.
//
// Where the events come from: the live ForexFactory weekly feed, read through
// news-calendar.ts. The old version read the macro snapshot, which can hold
// sample events. That is gone: no live feed, no news line.
// ─────────────────────────────────────────────────────────────────────────────

import { liveCalendarEvents, lastCalendarStatus, freshText } from "./news-calendar";

export interface NearbyNews {
  event: string;
  currency: string;
  impact: string;
  date: string;
  /** Minutes from the trade time to the event. Negative means the event is past. */
  minutes: number;
}

/** Currencies to watch for a symbol: EURUSD → EUR + USD. */
export function currenciesOf(symbol: string): string[] {
  const s = symbol.toUpperCase().replace(/[^A-Z]/g, "");
  const out: string[] = [];
  if (s.length >= 6) {
    out.push(s.slice(0, 3), s.slice(3, 6));
  } else if (s === "GOLD" || s === "XAUUSD") {
    out.push("USD", "XAU");
  } else if (s === "US30" || s === "US500" || s === "NAS100") {
    out.push("USD");
  }
  return [...new Set(out.filter((c) => c.length === 3))];
}

/**
 * High or medium news for this symbol within `windowMin` minutes of `when`.
 * Returns [] when no live event is close, or when the feed cannot be read.
 */
export async function newsNear(
  symbol: string,
  when: Date = new Date(),
  windowMin = 30
): Promise<NearbyNews[]> {
  const currencies = currenciesOf(symbol);
  if (currencies.length === 0) return [];

  let events;
  try {
    ({ events } = await liveCalendarEvents());
  } catch {
    return [];
  }

  const whenMs = when.getTime();
  const found: NearbyNews[] = [];
  for (const row of events) {
    if (!currencies.includes(row.currency)) continue;
    const impact = row.impact.toLowerCase();
    if (impact !== "high" && impact !== "medium") continue;
    const eventMs = new Date(row.date).getTime();
    if (!isFinite(eventMs)) continue;
    const minutes = Math.round((eventMs - whenMs) / 60000);
    if (Math.abs(minutes) > windowMin) continue;
    found.push({
      event: row.event,
      currency: row.currency,
      impact: row.impact,
      date: row.date,
      minutes,
    });
  }
  return found.sort((a, b) => Math.abs(a.minutes) - Math.abs(b.minutes));
}

/** The next High/Medium USD release, or null. Feeds the bias-chain reply. */
export async function nextUsdRelease(when: Date = new Date()): Promise<NearbyNews | null> {
  let events;
  try { ({ events } = await liveCalendarEvents()); } catch { return null; }
  const t = when.getTime();
  let best: NearbyNews | null = null;
  for (const row of events) {
    if (row.currency !== "USD") continue;
    const impact = row.impact.toLowerCase();
    if (impact !== "high" && impact !== "medium") continue;
    const ms = new Date(row.date).getTime();
    if (!isFinite(ms) || ms < t) continue;
    if (!best || ms < new Date(best.date).getTime()) {
      best = { event: row.event, currency: row.currency, impact: row.impact, date: row.date, minutes: Math.round((ms - t) / 60000) };
    }
  }
  return best;
}

/** One line that says where the events came from and how fresh they are. */
export function newsSourceLine(): string {
  const s = lastCalendarStatus();
  if (!s) return "";
  const fresh = freshText(s.fetchedAt);
  if (!s.live && s.events === 0) {
    return `_News calendar: ${s.note}_`;
  }
  return `_News calendar: ForexFactory · read ${fresh}_`;
}

/**
 * Two or three short lines for a bot reply, then the source line.
 * Always shows the source line, so you can see what the check read.
 */
export function newsLines(list: NearbyNews[]): string[] {
  const source = newsSourceLine();
  if (list.length === 0) {
    return source ? ["", source] : [];
  }
  const out = ["", "📰 *News near this trade*"];
  for (const n of list.slice(0, 3)) {
    const when =
      n.minutes === 0
        ? "now"
        : n.minutes > 0
          ? `in ${n.minutes} min`
          : `${Math.abs(n.minutes)} min ago`;
    out.push(`• ${n.currency} ${n.impact}: ${n.event} — ${when}`);
  }
  out.push("_Do not enter on the release. Wait 30 minutes, then trade the confirmed move._");
  if (source) out.push(source);
  return out;
}
