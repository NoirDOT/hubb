// ─── Secondary calendar source (ForexFactory mirror) ──────────────────────────
//
// The primary calendar is nfs.faireconomy.media. This fetches the same
// publisher's .com mirror as a sanity/redundancy source: it guards against a
// single-host outage or a malformed payload from the primary, and detects
// disagreements between the two (silently losing forecasts to one bad feed
// was the original actuals-gap failure mode).
//
// Honest limit: this is the same publisher on a different host — it does NOT
// protect against ForexFactory itself being wrong/down entirely. A truly
// independent publisher needs a paid/free-key API; the comparison harness
// here (compareCalendars) is publisher-agnostic and can be pointed at one.

import type { CalendarEvent } from "./types";
import { getWeekBounds, parseTime } from "./calendar";

export const SECONDARY_CALENDAR_URL =
  "https://nfs.faireconomy.com/ff_calendar_thisweek.json";

const FETCH_TIMEOUT_MS = 20000;

/** Fetch + normalize the mirror feed. Returns [] on any failure (never throws). */
export async function fetchSecondaryCalendar(): Promise<CalendarEvent[]> {
  const events: CalendarEvent[] = [];
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(SECONDARY_CALENDAR_URL, {
      headers: { "User-Agent": "Mozilla/5.0" },
      signal: controller.signal,
    });
    if (!res.ok) {
      console.warn(`  [CAL-SECONDARY] mirror HTTP ${res.status}`);
      return [];
    }
    const raw: unknown = await res.json();
    if (!Array.isArray(raw)) {
      console.warn("  [CAL-SECONDARY] mirror returned non-array JSON - skipping");
      return [];
    }
    const { weekdays } = getWeekBounds();
    for (const ev of raw as any[]) {
      const rawDate = ev?.date || "";
      const parsed = parseTime(String(rawDate));
      const evDate = parsed.tsUtc
        ? parsed.tsUtc.slice(0, 10)
        : String(rawDate).slice(0, 10);
      if (!weekdays.has(evDate)) continue;
      const imp = String(ev?.impact || "low").toLowerCase();
      events.push({
        date: evDate,
        time: parsed.time,
        ts_utc: parsed.tsUtc ?? undefined,
        release_ts_utc: parsed.tsUtc ?? undefined,
        currency: String(ev?.country || "USD").toUpperCase(),
        event: String(ev?.title || ""),
        importance: imp as CalendarEvent["importance"],
        forecast: String(ev?.forecast || ""),
        previous: String(ev?.previous || ""),
        actual: String(ev?.actual || ""),
      });
    }
  } catch (e: unknown) {
    console.warn(
      `  [CAL-SECONDARY] fetch failed: ${e instanceof Error ? e.message : String(e)}`
    );
    return [];
  } finally {
    clearTimeout(timeout);
  }
  return events;
}

export interface CalendarComparison {
  primaryCount: number;
  secondaryCount: number;
  /** Events matched by (currency, event, release instant) in both feeds. */
  matched: number;
  /** Matched events whose forecast strings disagree (both non-empty). */
  forecastDisagreements: string[];
  /** High-importance events present in primary but missing in secondary. */
  missingInSecondary: string[];
  /** High-importance events present in secondary but missing in primary. */
  missingInPrimary: string[];
}

function comparisonKey(ev: CalendarEvent): string {
  const instant = ev.release_ts_utc ?? `${ev.date}T${ev.time}`;
  return `${String(ev.currency ?? "").toUpperCase()}|${String(ev.event ?? "").trim().toLowerCase()}|${instant}`;
}

/** Pure comparison of two normalized calendars. */
export function compareCalendars(
  primary: CalendarEvent[],
  secondary: CalendarEvent[]
): CalendarComparison {
  const secondaryByKey = new Map<string, CalendarEvent>();
  for (const ev of secondary) secondaryByKey.set(comparisonKey(ev), ev);
  const primaryKeys = new Set(primary.map(comparisonKey));

  let matched = 0;
  const forecastDisagreements: string[] = [];
  const missingInSecondary: string[] = [];
  for (const ev of primary) {
    const key = comparisonKey(ev);
    const other = secondaryByKey.get(key);
    if (!other) {
      if (String(ev.importance ?? "").toLowerCase() === "high") {
        missingInSecondary.push(`${ev.currency} ${ev.event} ${ev.date}`);
      }
      continue;
    }
    matched++;
    const f1 = String(ev.forecast ?? "").trim();
    const f2 = String(other.forecast ?? "").trim();
    if (f1 && f2 && f1 !== f2) {
      forecastDisagreements.push(
        `${ev.currency} ${ev.event} ${ev.date}: primary="${f1}" secondary="${f2}"`
      );
    }
  }

  const missingInPrimary: string[] = [];
  for (const ev of secondary) {
    if (primaryKeys.has(comparisonKey(ev))) continue;
    if (String(ev.importance ?? "").toLowerCase() === "high") {
      missingInPrimary.push(`${ev.currency} ${ev.event} ${ev.date}`);
    }
  }

  return {
    primaryCount: primary.length,
    secondaryCount: secondary.length,
    matched,
    forecastDisagreements,
    missingInSecondary,
    missingInPrimary,
  };
}
