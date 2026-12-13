// ─────────────────────────────────────────────────────────────────────────────
// news-guard.ts — warn when a trade is taken into a news release.
//
// The rule comes from your own notes and from @Capital_Hungry: do not enter on
// a release, and do not trade through a red-folder print. The site already
// warns when a saved trade sits within 30 minutes of high news. This helper
// gives the bot the same check.
//
// It only warns. It never holds a trade.
// ─────────────────────────────────────────────────────────────────────────────

import { getMacroSnapshot } from "@/lib/quant-macro/persist";

export interface NearbyNews {
  event: string;
  currency: string;
  impact: string;
  date: string;
  /** Minutes from the trade time to the event. Negative means the event is past. */
  minutes: number;
}

interface CalendarRow {
  event?: string;
  title?: string;
  name?: string;
  currency?: string;
  impact?: string;
  date?: string;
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
 * Returns [] when the calendar is empty or the snapshot cannot be read.
 */
export async function newsNear(
  symbol: string,
  when: Date = new Date(),
  windowMin = 30
): Promise<NearbyNews[]> {
  const currencies = currenciesOf(symbol);
  if (currencies.length === 0) return [];

  let calendar: CalendarRow[] = [];
  try {
    const snap = (await getMacroSnapshot()) as { calendar?: CalendarRow[] } | null;
    calendar = Array.isArray(snap?.calendar) ? snap!.calendar! : [];
  } catch {
    return [];
  }

  const whenMs = when.getTime();
  const found: NearbyNews[] = [];
  for (const row of calendar) {
    if (!row?.date || !row?.currency) continue;
    if (!currencies.includes(row.currency.toUpperCase())) continue;
    if (row.impact !== "High" && row.impact !== "Medium") continue;
    const eventMs = new Date(row.date).getTime();
    if (!isFinite(eventMs)) continue;
    const minutes = Math.round((eventMs - whenMs) / 60000);
    if (Math.abs(minutes) > windowMin) continue;
    found.push({
      event: row.event || row.title || row.name || "news release",
      currency: row.currency.toUpperCase(),
      impact: row.impact,
      date: row.date,
      minutes,
    });
  }
  return found.sort((a, b) => Math.abs(a.minutes) - Math.abs(b.minutes));
}

/** Two or three short lines for a bot reply. Empty when no news is near. */
export function newsLines(list: NearbyNews[]): string[] {
  if (list.length === 0) return [];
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
  return out;
}
