// ─── Dated political risk events ─────────────────────────────────────────────
//
// Elections, budget dates and trade deadlines. These are dated events added to
// the situation tracker. Edit data/macro/political-events.json; we do not
// invent dates here.

import raw from "../../../data/macro/political-events.json";

export interface PoliticalEvent {
  date: string; // YYYY-MM-DD
  region: string; // e.g. "US", "EU", "JP"
  event: string;
  note?: string;
}

const EVENTS: PoliticalEvent[] = Array.isArray(raw)
  ? (raw as PoliticalEvent[])
  : [];

/** Dated events from `from` to `from` + `days`. Pure. */
export function upcomingPoliticalEvents(
  from: Date = new Date(),
  days = 60
): PoliticalEvent[] {
  const start = from.toISOString().slice(0, 10);
  const end = new Date(from.getTime() + days * 86400000).toISOString().slice(0, 10);
  return EVENTS.filter((e) => typeof e.date === "string" && e.date >= start && e.date <= end).sort(
    (a, b) => (a.date < b.date ? -1 : 1)
  );
}

export function allPoliticalEvents(): PoliticalEvent[] {
  return [...EVENTS];
}
