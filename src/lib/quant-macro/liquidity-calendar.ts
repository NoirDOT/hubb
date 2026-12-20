// ─── Liquidity calendar ──────────────────────────────────────────────────────
//
// Holidays, month-end and quarter-end flags, and thin Asian sessions. Reactions
// in thin conditions are tagged and kept out of the main tables.
//
// Static holiday lists for 2026 and 2027 (bank holidays that close the main
// market or settle no FX). Update once a year. Weekend dates are skipped.

export const HOLIDAYS: Record<string, string[]> = {
  // ── 2026 ──
  "2026-01-01": ["USD", "EUR", "GBP", "AUD", "NZD", "CHF"],
  "2026-01-02": ["NZD", "CHF"],
  "2026-01-12": ["JPY"],
  "2026-01-19": ["USD"],
  "2026-01-26": ["AUD"],
  "2026-02-06": ["NZD"],
  "2026-02-11": ["JPY"],
  "2026-02-16": ["USD", "CAD"],
  "2026-02-23": ["JPY"],
  "2026-03-20": ["JPY"],
  "2026-04-03": ["USD", "EUR", "GBP", "AUD", "NZD", "CHF", "CAD"],
  "2026-04-06": ["EUR", "GBP", "AUD", "NZD", "CHF", "CAD"],
  "2026-04-27": ["NZD"],
  "2026-04-29": ["JPY"],
  "2026-05-01": ["EUR", "CHF"],
  "2026-05-04": ["GBP", "JPY"],
  "2026-05-05": ["JPY"],
  "2026-05-06": ["JPY"],
  "2026-05-14": ["CHF"],
  "2026-05-25": ["USD", "GBP", "CHF"],
  "2026-06-01": ["NZD"],
  "2026-06-19": ["USD"],
  "2026-07-03": ["USD"],
  "2026-07-20": ["JPY"],
  "2026-08-11": ["JPY"],
  "2026-08-31": ["GBP"],
  "2026-09-07": ["USD", "CAD"],
  "2026-09-21": ["JPY"],
  "2026-09-22": ["JPY"],
  "2026-09-23": ["JPY"],
  "2026-10-12": ["USD", "JPY"],
  "2026-10-26": ["NZD"],
  "2026-11-03": ["JPY"],
  "2026-11-11": ["USD", "CAD"],
  "2026-11-23": ["JPY"],
  "2026-11-26": ["USD"],
  "2026-12-25": ["USD", "EUR", "GBP", "AUD", "NZD", "CHF", "CAD", "JPY"],
  "2026-12-26": ["EUR", "GBP", "AUD", "NZD", "CHF", "CAD"],
  "2026-12-28": ["GBP", "AUD", "NZD", "CAD"],
  // ── 2027 (Easter 2027: Good Friday 26 Mar, Easter Monday 29 Mar) ──
  "2027-01-01": ["USD", "EUR", "GBP", "AUD", "NZD", "CHF"],
  "2027-01-11": ["JPY"],
  "2027-01-18": ["USD"],
  "2027-01-26": ["AUD"],
  "2027-02-11": ["JPY"],
  "2027-02-15": ["USD", "CAD"],
  "2027-02-23": ["JPY"],
  "2027-03-22": ["JPY"],
  "2027-03-26": ["USD", "EUR", "GBP", "AUD", "NZD", "CHF", "CAD"],
  "2027-03-29": ["EUR", "GBP", "AUD", "NZD", "CHF", "CAD"],
  "2027-04-29": ["JPY"],
  "2027-05-03": ["GBP", "JPY"],
  "2027-05-04": ["JPY"],
  "2027-05-05": ["JPY"],
  "2027-05-31": ["USD", "GBP", "CHF"],
  "2027-06-18": ["USD"],
  "2027-07-05": ["USD"],
  "2027-07-19": ["JPY"],
  "2027-08-11": ["JPY"],
  "2027-08-30": ["GBP"],
  "2027-09-06": ["USD", "CAD"],
  "2027-09-20": ["JPY"],
  "2027-09-23": ["JPY"],
  "2027-10-11": ["USD", "JPY"],
  "2027-11-03": ["JPY"],
  "2027-11-11": ["USD", "CAD"],
  "2027-11-23": ["JPY"],
  "2027-11-25": ["USD"],
  "2027-12-24": ["USD"],
  "2027-12-27": ["GBP", "AUD", "NZD", "CAD"],
  "2027-12-28": ["EUR", "GBP", "AUD", "NZD", "CHF", "CAD"],
};

export interface LiquidityFlags {
  date: string; // YYYY-MM-DD UTC
  monthEnd: boolean;
  quarterEnd: boolean;
  holidays: string[]; // currencies on holiday
  thinAsia: boolean;
  /** Saturday/Sunday (UTC): FX markets are closed or nearly so. */
  weekend: boolean;
  isThin: boolean;
  tags: string[];
}

/**
 * True when the FX week is closed: Friday from 22:00 UTC, all Saturday, and
 * Sunday before 22:00 UTC (the week reopens Sunday evening, ~Sydney open).
 * Approximate by design — exact open varies with DST, the point is that the
 * app must not present a Saturday as a trading day.
 */
export function isWeekendMarketClosed(dateUtc: Date): boolean {
  const dow = dateUtc.getUTCDay(); // 0=Sun ... 5=Fri, 6=Sat
  const hour = dateUtc.getUTCHours();
  if (dow === 6) return true;
  if (dow === 5 && hour >= 22) return true;
  if (dow === 0 && hour < 22) return true;
  return false;
}

/** Liquidity flags for one UTC day. Pure. */
export function liquidityFlags(dateUtc: Date | string): LiquidityFlags {
  const d = typeof dateUtc === "string" ? new Date(`${dateUtc.slice(0, 10)}T00:00:00Z`) : dateUtc;
  const date = d.toISOString().slice(0, 10);
  const next = new Date(d.getTime() + 86400000);
  const monthEnd = next.getUTCMonth() !== d.getUTCMonth();
  const quarterEnd = monthEnd && [2, 5, 8, 11].includes(d.getUTCMonth());
  const holidays = HOLIDAYS[date] ?? [];
  const thinAsia = holidays.some((c) => c === "JPY" || c === "AUD" || c === "NZD");

  const weekend = d.getUTCDay() === 0 || d.getUTCDay() === 6;

  const tags: string[] = [];
  if (weekend) tags.push("weekend");
  if (monthEnd) tags.push("month_end");
  if (quarterEnd) tags.push("quarter_end");
  if (thinAsia) tags.push("thin_asia");
  if (holidays.length > 0) tags.push("holiday");

  return {
    date,
    monthEnd,
    quarterEnd,
    holidays,
    thinAsia,
    weekend,
    isThin: weekend || monthEnd || quarterEnd || thinAsia || holidays.length > 0,
    tags,
  };
}

/**
 * True when a reaction around `releaseMs` happened in thin conditions and
 * should be kept out of the main table (still logged, tagged as thin).
 */
export function isThinRelease(releaseMs: number): boolean {
  return liquidityFlags(new Date(releaseMs)).isThin;
}
