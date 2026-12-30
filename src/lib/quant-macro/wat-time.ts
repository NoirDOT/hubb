// ─── West Africa Time (WAT) helpers ──────────────────────────────────────────
//
// WAT is UTC+1 all year (no daylight saving). Calendar releases arrive in
// UTC; the guide shows them in WAT for the user in Lagos.

const WAT_OFFSET_MS = 60 * 60 * 1000;

/** UTC instant -> WAT calendar date (YYYY-MM-DD) and clock time (HH:MM). */
export function watParts(input: string | number | Date): { date: string; time: string } | null {
  const ms =
    typeof input === "number"
      ? input
      : input instanceof Date
        ? input.getTime()
        : Date.parse(input);
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms + WAT_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    date: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`,
    time: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`,
  };
}

/** WAT calendar date (YYYY-MM-DD) of an instant. Defaults to now. */
export function watDateKey(input: string | number | Date = Date.now()): string {
  return watParts(input)?.date ?? "";
}

/** Release instant (UTC ms) of a snapshot calendar event, or null. */
export function calendarEventMs(ev: {
  release_ts_utc?: string;
  ts_utc?: string;
  date?: string;
  time?: string;
}): number | null {
  for (const iso of [ev.release_ts_utc, ev.ts_utc]) {
    if (iso) {
      const t = Date.parse(iso);
      if (Number.isFinite(t)) return t;
    }
  }
  if (ev.date && ev.time && ev.time !== "TBD") {
    const t = Date.parse(`${ev.date}T${ev.time}:00Z`);
    if (Number.isFinite(t)) return t;
  }
  return null;
}
