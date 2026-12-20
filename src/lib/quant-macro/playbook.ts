// ─── Calendar playbooks ─────────────────────────────────────────────────────
//
// For every calendar event, answer two questions before the print:
//   What does a number above the forecast mean for that currency?
//   What does a number below the forecast mean?
//
// The rule is a keyword table, not a model:
//   - A higher number is good for the currency for most releases
//     (inflation, growth, jobs added, sales, PMI, confidence).
//   - A higher number is bad for unemployment, jobless claims and the
//     unemployment rate.
//   - Events with no match get "Mixed" and say so. We do not invent a side.
//
// A pair ticket is blocked (told to wait) when a high-impact event for its base
// or quote currency is due within the guard window.

import type { CalendarEvent } from "./types";

export interface CalendarPlaybook {
  id: string;
  date: string;
  time: string;
  /** Exact UTC release instant when the calendar row carries one. */
  ts_utc?: string;
  currency: string;
  event: string;
  impact: string;
  forecast: string;
  previous: string;
  /** What a print above the forecast means for the currency. */
  above: "good" | "bad" | "mixed";
  above_means: string;
  below_means: string;
}

const GOOD_WHEN_HIGH = [
  "cpi",
  "inflation",
  "ppi",
  "gdp",
  "pmi",
  "retail sales",
  "industrial production",
  "manufacturing",
  "services",
  "employment change",
  "payroll",
  "non-farm",
  "nonfarm",
  "average earnings",
  "wage",
  "consumer confidence",
  "business confidence",
  "consumer sentiment",
  "durable goods",
  "factory orders",
  "housing starts",
  "building permits",
  "trade balance",
  "current account",
  "rate decision",
  "interest rate",
  "cash rate",
  "retail sales",
  "michigan",
  "zEW".toLowerCase(),
];

const BAD_WHEN_HIGH = ["unemployment", "jobless", "claims"];

function sideFor(event: string): "good" | "bad" | "mixed" {
  const e = event.toLowerCase();
  if (BAD_WHEN_HIGH.some((k) => e.includes(k))) return "bad";
  if (GOOD_WHEN_HIGH.some((k) => e.includes(k))) return "good";
  return "mixed";
}

/** Build one playbook per event. */
export function buildPlaybooks(events: CalendarEvent[]): CalendarPlaybook[] {
  return events.map((ev, i) => {
    // The engine's calendar rows carry `importance`; some carry `impact`.
    const raw = ev as unknown as { time?: string; impact?: string; importance?: string };
    const currency = String(ev.currency ?? "").toUpperCase();
    const side = sideFor(String(ev.event ?? ""));
    const above =
      side === "good"
        ? `Above forecast is good for ${currency}.`
        : side === "bad"
          ? `Above forecast is bad for ${currency}.`
          : `No rule for this event. Read the number against ${currency} risk appetite.`;
    const below =
      side === "good"
        ? `Below forecast is bad for ${currency}.`
        : side === "bad"
          ? `Below forecast is good for ${currency}.`
          : `No rule for this event. Watch the price reaction instead.`;
    const tsUtc = (ev as { release_ts_utc?: string; ts_utc?: string }).release_ts_utc
      ?? (ev as { ts_utc?: string }).ts_utc;
    return {
      id: `${ev.date}-${raw.time ?? ""}-${currency}-${i}`,
      date: ev.date,
      time: String(raw.time ?? ""),
      ts_utc: tsUtc,
      currency,
      event: String(ev.event ?? ""),
      impact: String(raw.impact ?? raw.importance ?? "low"),
      forecast: String(ev.forecast ?? ""),
      previous: String(ev.previous ?? ""),
      above: side,
      above_means: above,
      below_means: below,
    };
  });
}

/**
 * High-impact events due within `windowMinutes` from now, per currency.
 * Returns a map: currency → short line, e.g.
 *   "USD CPI due 13:30 — no new entry within 15 minutes."
 */
// ─── Playbook gate JSON (for MT5 EAs and ICT setups) ───────────────────────
//
// Exports a daily JSON with event risk windows in UTC. Macro is a top‑down bias
// + risk gate, not an entry trigger. EAs read this file to avoid entries during
// blackout windows around high‑impact releases.
//
// Schema:
//   {
//     "date": "2026-12-04",
//     "generated_at_utc": "2026-12-04T06:00:00Z",
//     "regime": "tightening",
//     "bias": "USD-bullish",
//     "event_risk_windows_utc": [
//       { "currency": "USD", "event": "NFP", "start_utc": "2026-12-04T13:30:00Z",
//         "end_utc": "2026-12-04T13:45:00Z", "impact": "high" }
//     ],
//     "stand_aside": ["USD", "EUR"]
//   }

export interface PlaybookGateWindow {
  currency: string;
  event: string;
  start_utc: string;
  end_utc: string;
  impact: string;
}

export interface PlaybookGateJson {
  date: string;
  generated_at_utc: string;
  regime: string;
  bias: string;
  event_risk_windows_utc: PlaybookGateWindow[];
  stand_aside: string[];
}

/**
 * Build the daily playbook gate JSON from playbooks + regime.
 * Returns a JSON string ready to write to disk or serve via API.
 */
export function buildPlaybookGateJson(
  playbooks: CalendarPlaybook[],
  regime: string = "unknown",
  bias: string = "neutral",
  blackoutMinutes: number = 15
): PlaybookGateJson {
  const now = new Date();
  const isoDate = now.toISOString().slice(0, 10);
  const windows: PlaybookGateWindow[] = [];
  const standAside = new Set<string>();

  for (const pb of playbooks) {
    if (pb.impact !== "high") continue;
    // Exact UTC instant when present; otherwise date+time parsed as UTC.
    const dueMs = pb.ts_utc
      ? Date.parse(pb.ts_utc)
      : Date.parse(`${pb.date}T${pb.time}:00Z`);
    if (!Number.isFinite(dueMs)) continue;
    if (new Date(dueMs).toISOString().slice(0, 10) !== isoDate) continue;

    const start = new Date(dueMs);
    const end = new Date(start.getTime() + blackoutMinutes * 60000);

    windows.push({
      currency: pb.currency,
      event: pb.event,
      start_utc: start.toISOString(),
      end_utc: end.toISOString(),
      impact: pb.impact,
    });
    standAside.add(pb.currency);
  }

  return {
    date: isoDate,
    generated_at_utc: now.toISOString(),
    regime,
    bias,
    event_risk_windows_utc: windows,
    stand_aside: Array.from(standAside),
  };
}

export function eventGuards(
  playbooks: CalendarPlaybook[],
  now: Date = new Date(),
  windowMinutes = 60
): Record<string, string> {
  const out: Record<string, string> = {};
  const nowMs = now.getTime();

  for (const pb of playbooks) {
    if (pb.impact !== "high") continue;
    // Compare instants inside the window, not date strings. A date-string
    // check hides an event at 00:30 UTC to a caller at 23:50 UTC and gives
    // different output under different host timezones.
    const due = pb.ts_utc
      ? Date.parse(pb.ts_utc)
      : Date.parse(`${pb.date}T${pb.time}:00Z`);
    if (!Number.isFinite(due)) continue;
    const minsAway = (due - nowMs) / 60000;
    if (minsAway < -15 || minsAway > windowMinutes) continue;
    const line =
      minsAway <= 15
        ? `${pb.currency} ${pb.event} at ${pb.time} — no new entry within 15 minutes of a release.`
        : `${pb.currency} ${pb.event} at ${pb.time} — high impact, ${Math.round(minsAway)} minutes away.`;
    if (!out[pb.currency]) out[pb.currency] = line;
  }
  return out;
}
