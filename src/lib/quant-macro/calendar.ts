// ─── Economic calendar (ForexFactory RSS) ───────────────────────────────────
//
// Faithful port of `fetch_calendar()` from macro_engine_v12.py (lines 541-589).
//
// Differences vs Python:
//   - Python uses `requests.get(...).json()` on the FF weekly JSON endpoint.
//   - We use global `fetch` (Node 18+ native) with a 20s AbortController.
//   - Week-long filter (Monday through Friday of the current week).
//   - Same field mapping.
//   - BATCH-QMACRO: removed the hardcoded 4-event fallback (sample data).
//     On fetch failure or empty result, returns `[]` — the UI shows an
//     empty state instead of fabricated events.

import type { CalendarEvent } from "./types";

const FF_URL = "https://nfs.faireconomy.media/ff_calendar_thisweek.json";
const FETCH_TIMEOUT_MS = 20000;

function getWeekBounds(): { monday: string; friday: string; weekdays: Set<string> } {
  const now = new Date();
  const dayOfWeek = now.getDay(); // 0=Sun, 1=Mon, ..., 6=Sat
  const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  const fridayOffset = mondayOffset + 4;

  const monday = new Date(now);
  monday.setDate(now.getDate() + mondayOffset);

  const friday = new Date(now);
  friday.setDate(now.getDate() + fridayOffset);

  const weekdays = new Set<string>();
  for (let i = 0; i <= 4; i++) {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    weekdays.add(d.toISOString().slice(0, 10));
  }

  return {
    monday: monday.toISOString().slice(0, 10),
    friday: friday.toISOString().slice(0, 10),
    weekdays,
  };
}

function parseTime(rawTime: string): string {
  // rawTime looks like "2025-08-01T08:30:00-04:00" or "...Z"
  if (!rawTime) return "TBD";
  try {
    // Use UTC hours/minutes so the value does not depend on the server timezone.
    // Local getHours() breaks across US/UK/EU DST transitions.
    const dt = new Date(rawTime);
    if (!isNaN(dt.getTime())) {
      const hh = String(dt.getUTCHours()).padStart(2, "0");
      const mm = String(dt.getUTCMinutes()).padStart(2, "0");
      return `${hh}:${mm}`;
    }
  } catch {
    // fall through
  }
  return "TBD";
}

/**
 * Fetch this week's events (Monday through Friday) from ForexFactory.
 *
 * On any error or empty result, returns `[]` (BATCH-QMACRO: previously
 * returned a 4-event hardcoded fallback — removed per "live data only").
 */
export async function fetchCalendar(): Promise<CalendarEvent[]> {
  const events: CalendarEvent[] = [];

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const res = await fetch(FF_URL, {
      headers: { "User-Agent": "Mozilla/5.0" },
      signal: controller.signal,
    });

    if (res.ok) {
      const raw: unknown = await res.json();
      // ── Array.isArray guard ───────────────────────────────────────────────
      // ForexFactory occasionally returns a non-array JSON body (error object,
      // HTML page, or null) when their upstream is misbehaving. The unguarded
      // `for (const ev of data)` throws "data is not iterable" and crashes the
      // entire macro pipeline. Skip the calendar entirely instead.
      if (!Array.isArray(raw)) {
        console.warn(
          `  [CAL] ForexFactory returned non-array JSON — skipping calendar`,
        );
      } else {
        const data: any[] = raw;
        const { weekdays } = getWeekBounds();

        for (const ev of data) {
          const rawDate = ev?.date || "";
          const evDate = String(rawDate).slice(0, 10);
          if (!weekdays.has(evDate)) continue;

          const imp = String(ev?.impact || "low").toLowerCase();
          // Store ISO UTC timestamp for release-time computations (avoids DST breaks).
          const rawDateStr = String(rawDate);
          // Full ISO UTC timestamp (seconds + Z) so downstream Date parsing
          // does not fall back to local time / DST.
          const releaseIso = new Date(rawDateStr).toISOString();
          events.push({
            date: evDate,
            time: parseTime(rawDateStr),
            release_ts_utc: releaseIso,
            currency: String(ev?.country || "USD").toUpperCase(),
            event: String(ev?.title || ""),
            importance: imp as CalendarEvent["importance"],
            forecast: String(ev?.forecast || ""),
            previous: String(ev?.previous || ""),
            actual: String(ev?.actual || ""),
          });
        }
      }
    } else {
      console.warn(`  [CAL] ForexFactory HTTP ${res.status}`);
    }
  } catch (e: unknown) {
    if ((e instanceof Error && e.name === "AbortError")) {
      console.warn(`  [CAL] ForexFactory timed out after ${FETCH_TIMEOUT_MS}ms`);
    } else {
      console.warn(`  [CAL] ForexFactory fetch failed: ${(e instanceof Error ? e.message : String(e))}`);
    }
  } finally {
    clearTimeout(timeout);
  }

  if (events.length === 0) {
    // BATCH-QMACRO fix: removed the hardcoded 4-event fallback (sample data
    // — per user's explicit "I WANT ONLY LIVE REAL DATA" instruction).
    // ForexFactory is reliable; an empty result means either the upstream
    // is down or the current week genuinely has no events (rare but
    // possible around holidays). The UI shows an empty state.
    console.log("  [CAL] ForexFactory returned no events for this week — returning empty array (no fallback).");
    return [];
  }

  return events;
}
