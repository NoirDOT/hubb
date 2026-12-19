// ─── Time‑of‑day effect tracker ────────────────────────────────────────────
// Tracks whether release reactions differ by day-of-week and hour-of-day.
// A Monday NFP and a Friday NFP can have different reactions.
//
// Input: array of { release_ts_utc, asset, return_pct }.
// Output: per (day, hour) bucket → avg return, count, std.

export interface ReleaseReaction {
  release_ts_utc: string;
  asset: string;
  return_pct: number;
}

export interface TimeBucket {
  day_of_week: number; // 0=Sun ... 6=Sat
  hour_utc: number;    // 0-23
  avg_return: number;
  count: number;
  std: number;
}

export interface TimeOfDayResult {
  buckets: TimeBucket[];
  note: string;
}

/** Bucket release reactions by day-of-week and hour-of-day. */
export function trackTimeOfDayEffects(
  reactions: ReleaseReaction[]
): TimeOfDayResult {
  const buckets = new Map<string, number[]>();

  for (const r of reactions) {
    const dt = new Date(r.release_ts_utc);
    const key = `${dt.getUTCDay()}-${dt.getUTCHours()}-${r.asset}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key)!.push(r.return_pct);
  }

  const result: TimeBucket[] = [];
  for (const [key, vals] of buckets) {
    const [dow, hour] = key.split("-").map(Number);
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const variance = vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length;
    result.push({
      day_of_week: dow,
      hour_utc: hour,
      avg_return: Math.round(mean * 10000) / 10000,
      count: vals.length,
      std: Math.round(Math.sqrt(variance) * 10000) / 10000,
    });
  }

  const note =
    result.length === 0
      ? "No reactions recorded."
      : `${result.length} time buckets computed. Check for day-of-week or hour effects.`;

  return { buckets: result, note };
}