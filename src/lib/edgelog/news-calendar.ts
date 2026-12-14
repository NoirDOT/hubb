// ─────────────────────────────────────────────────────────────────────────────
// news-calendar.ts — the real economic calendar, for the bot's news warning.
//
// Where the events come from:
//   • Source: ForexFactory weekly calendar feed
//     https://nfs.faireconomy.media/ff_calendar_thisweek.json
//     It is free and needs no key. It is the same page as
//     forexfactory.com/calendar, in JSON form.
//   • Coverage: Sunday to Saturday of the current week, every currency,
//     with the real release time (ISO date with the New York offset).
//   • Freshness: the feed is re-read at most every 15 minutes per server
//     instance, then kept in memory. The reply shows when it was read.
//
// Before this file the guard read the events saved inside the macro snapshot.
// That snapshot can be sample data, so the warning could name a made-up event.
// Now the guard reads this feed first. There is no sample fallback: if the
// feed cannot be read, the guard says so and warns about nothing.
// ─────────────────────────────────────────────────────────────────────────────

const FF_URL = "https://nfs.faireconomy.media/ff_calendar_thisweek.json";
const FETCH_TIMEOUT_MS = 8000;
const CACHE_MS = 15 * 60 * 1000;

export const CALENDAR_SOURCE = "ForexFactory weekly calendar (free JSON feed)";

export interface LiveCalendarEvent {
  /** Release title, e.g. "US CPI m/m". */
  event: string;
  /** Currency or country code, e.g. "USD". */
  currency: string;
  /** "High" | "Medium" | "Low" | "Holiday" | "Non-Economic". */
  impact: string;
  /** ISO time with the feed's own offset, e.g. 2026-12-14T08:30:00-05:00. */
  date: string;
}

export interface CalendarStatus {
  /** True when the live feed answered. */
  live: boolean;
  /** How many events the feed holds for this week. */
  events: number;
  /** When this server read the feed. */
  fetchedAt: Date;
  /** Short text for the bot reply. */
  note: string;
}

interface Cache {
  at: number;
  events: LiveCalendarEvent[];
}

let cache: Cache | null = null;
let status: CalendarStatus | null = null;

/** Read as JSON, with a short timeout. Throws on a bad answer. */
async function readFeed(): Promise<LiveCalendarEvent[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(FF_URL, {
      headers: { "User-Agent": "Mozilla/5.0" },
      signal: controller.signal,
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const raw: unknown = await res.json();
    if (!Array.isArray(raw)) throw new Error("feed is not a list");
    const out: LiveCalendarEvent[] = [];
    for (const row of raw as Record<string, unknown>[]) {
      const date = typeof row?.date === "string" ? row.date : "";
      const currency = typeof row?.country === "string" ? row.country.toUpperCase() : "";
      const event = typeof row?.title === "string" ? row.title : "";
      const impact = typeof row?.impact === "string" ? row.impact : "";
      if (!date || !currency || !event) continue;
      if (!isFinite(new Date(date).getTime())) continue;
      out.push({ event, currency, impact, date });
    }
    return out;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * This week's real events. Cached for 15 minutes.
 * On a failed read the last good list is used and `live` is false.
 */
export async function liveCalendarEvents(): Promise<{
  events: LiveCalendarEvent[];
  status: CalendarStatus;
}> {
  const now = Date.now();
  if (cache && now - cache.at < CACHE_MS) {
    return { events: cache.events, status: status! };
  }

  try {
    const events = await readFeed();
    cache = { at: now, events };
    status = {
      live: true,
      events: events.length,
      fetchedAt: new Date(now),
      note: `${CALENDAR_SOURCE} · ${events.length} events this week · read ${freshText(new Date(now))}`,
    };
    return { events, status };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.warn(`[news-calendar] feed read failed: ${message}`);
    if (cache) {
      status = {
        live: false,
        events: cache.events.length,
        fetchedAt: new Date(cache.at),
        note: `${CALENDAR_SOURCE} · read failed now, using the copy from ${freshText(new Date(cache.at))}`,
      };
      return { events: cache.events, status };
    }
    status = {
      live: false,
      events: 0,
      fetchedAt: new Date(now),
      note: `${CALENDAR_SOURCE} could not be read (${message}). No news check on this trade.`,
    };
    return { events: [], status };
  }
}

/** "3 min ago", "2 h ago" — how fresh the read is. */
export function freshText(at: Date, now: Date = new Date()): string {
  const min = Math.round((now.getTime() - at.getTime()) / 60000);
  if (min <= 0) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

/** The last read's status, or null before the first read. */
export function lastCalendarStatus(): CalendarStatus | null {
  return status;
}
