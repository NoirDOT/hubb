// ─── Official non-US release schedules (static, hand-built) ──────────────────
//
// The FRED OECD series for EUR/GBP/JPY carry load dates, not national release
// instants — which is why their proxy rows stay quarantined from reaction
// measurement. This table encodes the *scheduled* local release times from
// the statistical offices (Eurostat, ONS, Statistics Bureau of Japan). It
// computes upcoming scheduled instants in UTC (DST-aware via Intl). Scheduled
// ≠ actual on holidays/working-day shifts, so measurement quarantine stays:
// this module is for display/planning, not for stamping measured reactions.

export interface ReleaseSchedule {
  key: string;
  label: string;
  currency: string;
  localTime: string; // "HH:mm" in the release timezone
  timeZone: string; // IANA
  /** Monthly rule: fixed day-of-month, nth weekday, or last day of month. */
  rule:
    | { kind: "day"; day: number }
    | { kind: "weekday"; weekday: number; n: number } // weekday 0=Sun..6=Sat
    | { kind: "lastDay" };
  note: string;
}

export const RELEASE_SCHEDULES: ReleaseSchedule[] = [
  {
    key: "EUR_HICP_FINAL",
    label: "Euro area HICP (final)",
    currency: "EUR",
    localTime: "10:00",
    timeZone: "Europe/Berlin",
    rule: { kind: "day", day: 18 },
    note: "Eurostat final HICP, normally around the 18th of the following month; exact day shifts for weekends/holidays.",
  },
  {
    key: "EUR_HICP_FLASH",
    label: "Euro area HICP (flash estimate)",
    currency: "EUR",
    localTime: "10:00",
    timeZone: "Europe/Berlin",
    rule: { kind: "lastDay" },
    note: "Eurostat flash, published on the last working day of the reference month (approx. by this rule).",
  },
  {
    key: "GBP_CPI",
    label: "UK CPI",
    currency: "GBP",
    localTime: "07:00",
    timeZone: "Europe/London",
    rule: { kind: "weekday", weekday: 3, n: 3 },
    note: "ONS CPI bulletin, normally the third Wednesday (07:00 London).",
  },
  {
    key: "JPY_CPI",
    label: "Japan CPI (national)",
    currency: "JPY",
    localTime: "08:30",
    timeZone: "Asia/Tokyo",
    rule: { kind: "day", day: 20 },
    note: "Statistics Bureau CPI, usually around the 20th-24th; exact day varies by month.",
  },
];

/** UTC instant for a local wall-clock time in an IANA timezone (DST-aware). */
export function zonedTimeToUtc(dateYmd: string, hhmm: string, timeZone: string): Date {
  const [y, mo, d] = dateYmd.split("-").map(Number);
  const [hh, mm] = hhmm.split(":").map(Number);
  const guessUtc = Date.UTC(y, mo - 1, d, hh, mm);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
  }).formatToParts(new Date(guessUtc));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second"));
  const offset = asUtc - guessUtc;
  return new Date(guessUtc - offset);
}

function scheduledLocalDate(sched: ReleaseSchedule, year: number, monthIdx: number): string {
  const ymd = (y: number, m: number, d: number) =>
    `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  if (sched.rule.kind === "day") {
    const lastDay = new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();
    return ymd(year, monthIdx, Math.min(sched.rule.day, lastDay));
  }
  if (sched.rule.kind === "lastDay") {
    return ymd(year, monthIdx, new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate());
  }
  const dow = new Date(Date.UTC(year, monthIdx, 1)).getUTCDay();
  const day = 1 + ((sched.rule.weekday - dow + 7) % 7) + (sched.rule.n - 1) * 7;
  const lastDay = new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();
  return ymd(year, monthIdx, Math.min(day, lastDay));
}

export interface ScheduledRelease {
  key: string;
  label: string;
  currency: string;
  instantUtc: string;
}

/** Next N scheduled releases across all schedules, soonest first. */
export function nextScheduledReleases(from: Date, count = 8): ScheduledRelease[] {
  const out: ScheduledRelease[] = [];
  for (const sched of RELEASE_SCHEDULES) {
    for (let ahead = 0; ahead < 3; ahead++) {
      const base = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + ahead, 1));
      const localDate = scheduledLocalDate(sched, base.getUTCFullYear(), base.getUTCMonth());
      const instant = zonedTimeToUtc(localDate, sched.localTime, sched.timeZone);
      if (instant.getTime() > from.getTime()) {
        out.push({ key: sched.key, label: sched.label, currency: sched.currency, instantUtc: instant.toISOString() });
        break;
      }
    }
  }
  return out.sort((a, b) => a.instantUtc.localeCompare(b.instantUtc)).slice(0, count);
}
