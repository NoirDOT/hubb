// ─── Macro event store (UTC-stamped consensus + actuals) ────────────────────
//
// One row per distinct (currency, event, release_ts_utc) in QmEvent.
// Backfilled from QmMacroSnapshotHistory payloads (each snapshot carries a
// `calendar` array of CalendarEvent). forecastFirst is the first forecast
// seen; forecastLast is the LAST value seen before release; actual is the
// FIRST non-empty value seen after release.
//
// This is the moat for the v2 reaction model:
//   surprise_z = (actual - consensus) / rolling std of past surprises.

import { db } from "@/lib/db";
import type { CalendarEvent } from "./types";

export interface MacroEventRow {
  id: string;
  currency: string;
  event: string;
  eventCode: string;
  releaseTsUtc: Date;
  importance: string;
  forecastFirst: string | null;
  forecastLast: string | null;
  previous: string | null;
  actual: string | null;
  surpriseKind: string;
  firstSeenAt: Date;
  lastSeenAt: Date;
  source: string;
}

/** Stable event code such as USD_CPI or USD_NON_FARM_PAYROLLS. */
export function eventCodeFor(currency: string, event: string): string {
  const slug = event
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  return `${currency.toUpperCase()}_${slug || "EVENT"}`;
}

/**
 * Forecast-archive eligibility (pure): a forecast only counts as
 * point-in-time knowledge when it was seen strictly before the release and
 * carries a value. Post-release sightings are never archived as expectations.
 */
export function shouldArchiveForecast(
  seenAtMs: number,
  releaseMs: number,
  forecast: string | null | undefined,
): boolean {
  return Boolean(forecast && forecast.trim()) && seenAtMs < releaseMs;
}

/** Archive one pre-release forecast sighting. Failures never break the upsert. */
async function archiveForecast(args: {
  eventCode: string;
  currency: string;
  event: string;
  releaseTsUtc: Date;
  forecast: string;
  seenAt: Date;
  source: string;
}): Promise<void> {
  if (!shouldArchiveForecast(args.seenAt.getTime(), args.releaseTsUtc.getTime(), args.forecast)) return;
  try {
    await db.qmForecastSnapshot.create({ data: args });
  } catch {
    // Duplicate (same eventCode+release+forecast seen again) or table not
    // pushed yet — the archive is append-mostly plumbing, never fatal.
  }
}

/** Parse a CalendarEvent into a UTC release instant, or null if unparseable. */
export function parseReleaseTsUtc(ev: CalendarEvent): Date | null {
  // Prefer the explicit UTC instant when present.
  const iso = (ev as any).release_ts_utc ?? (ev as any).ts_utc;
  if (iso) {
    const d = new Date(iso);
    if (!isNaN(d.getTime())) return d;
  }
  // Fall back to date + time (UTC-normalized at ingest after the UTC fix).
  if (ev.date && ev.time && ev.time !== "TBD") {
    const d = new Date(`${ev.date}T${ev.time}:00Z`);
    if (!isNaN(d.getTime())) return d;
  }
  // Last resort: date only (midnight UTC).
  if (ev.date) {
    const d = new Date(`${ev.date}T00:00:00Z`);
    if (!isNaN(d.getTime())) return d;
  }
  return null;
}

/** Upsert a single calendar event into QmEvent. */
export async function upsertMacroEvent(
  ev: CalendarEvent,
  seenAt: Date,
  source: string
): Promise<void> {
  const releaseTsUtc = parseReleaseTsUtc(ev);
  if (!releaseTsUtc) return;

  const currency = String(ev.currency ?? "USD").toUpperCase();
  const event = String(ev.event ?? "").trim();
  if (!event) return;
  const eventCode = eventCodeFor(currency, event);

  const forecast = ev.forecast != null ? String(ev.forecast).trim() : null;
  const previous = ev.previous != null ? String(ev.previous).trim() : null;
  const actualRaw = ev.actual != null ? String(ev.actual).trim() : "";
  const actual = actualRaw && actualRaw !== "" ? actualRaw : null;
  const importance = String(ev.importance ?? "low").toLowerCase();

  try {
    const existing = await db.qmEvent.findUnique({
      where: { currency_event_releaseTsUtc: { currency, event, releaseTsUtc } },
    });

    if (!existing) {
      await db.qmEvent.create({
        data: {
          currency,
          event,
          eventCode,
          releaseTsUtc,
          importance,
          forecastFirst: forecast || null,
          forecastLast: forecast || null,
          previous: previous || null,
          actual,
          surpriseKind: forecast ? "consensus" : "none",
          firstSeenAt: seenAt,
          lastSeenAt: seenAt,
          source,
        },
      });
    } else {
      const updates: Record<string, unknown> = { lastSeenAt: seenAt };
      // Forecast: first value seen is kept; last seen wins for forecastLast.
      if (forecast) {
        if (!existing.forecastFirst) updates.forecastFirst = forecast;
        updates.forecastLast = forecast;
        if (existing.surpriseKind === "none") updates.surpriseKind = "consensus";
      }
      // Previous: last value seen wins.
      if (previous) updates.previous = previous;
      // Actual: first non-empty wins (don't overwrite a real actual with empty).
      if (actual && !existing.actual) updates.actual = actual;
      // Importance: keep the highest seen.
      const impRank: Record<string, number> = { low: 0, medium: 1, high: 2 };
      if ((impRank[importance] ?? 0) > (impRank[existing.importance] ?? 0)) {
        updates.importance = importance;
      }
      await db.qmEvent.update({
        where: { id: existing.id },
        data: updates,
      });
    }
    if (forecast) {
      void archiveForecast({ eventCode, currency, event, releaseTsUtc, forecast, seenAt, source });
    }
  } catch (e: unknown) {
    console.warn(
      `  [EVENT-STORE] upsert failed for ${currency} ${event}: ${e instanceof Error ? e.message : String(e)}`
    );
  }
}

export interface ForecastSpec {
  eventCode: string;
  currency: string;
  event: string;
  forecastValue: number | null;
  /** The date this forecast was known (point-in-time provenance). */
  asOfUtc: string;
}

/**
 * Store a forecast with its as-of date so a later revision never overwrites
 * the original expectation. Never writes an actual: forecasts only.
 */
export async function storeForecastAsOf(args: {
  spec: ForecastSpec;
  releaseMs: number;
}): Promise<{ upserted: boolean }> {
  const { spec, releaseMs } = args;
  const asOfUtc = new Date(spec.asOfUtc).toISOString();
  const releaseTsUtc = new Date(releaseMs);
  try {
    await db.qmEvent.upsert({
      where: {
        currency_event_releaseTsUtc: {
          currency: spec.currency,
          event: spec.event,
          releaseTsUtc,
        },
      },
      update: {
        forecastLast: spec.forecastValue != null ? String(spec.forecastValue) : null,
        forecastFirst: spec.forecastValue != null ? String(spec.forecastValue) : null,
        lastSeenAt: new Date(asOfUtc),
        source: "point-in-time",
      },
      create: {
        currency: spec.currency,
        event: spec.event,
        eventCode: spec.eventCode,
        releaseTsUtc,
        forecastLast: spec.forecastValue != null ? String(spec.forecastValue) : null,
        forecastFirst: spec.forecastValue != null ? String(spec.forecastValue) : null,
        previous: null,
        actual: null,
        surpriseKind: "proxy",
        source: "point-in-time",
        firstSeenAt: new Date(asOfUtc),
        lastSeenAt: new Date(asOfUtc),
      },
    });
    return { upserted: true };
  } catch {
    return { upserted: false };
  }
}

/** Backfill QmEvent from all QmMacroSnapshotHistory rows. */
export async function backfillMacroEventsFromHistory(): Promise<{
  rowsScanned: number;
  eventsProcessed: number;
  errors: number;
}> {
  let rowsScanned = 0;
  let eventsProcessed = 0;
  let errors = 0;

  try {
    const rows = await db.qmMacroSnapshotHistory.findMany({
      orderBy: { generatedAt: "asc" },
      select: { id: true, payload: true, generatedAt: true, source: true },
    });

    for (const row of rows) {
      rowsScanned++;
      let payload: any;
      try {
        payload = JSON.parse(row.payload);
      } catch {
        errors++;
        continue;
      }
      const calendar: CalendarEvent[] = Array.isArray(payload?.calendar) ? payload.calendar : [];
      for (const ev of calendar) {
        try {
          await upsertMacroEvent(ev, row.generatedAt, row.source ?? "backfill");
          eventsProcessed++;
        } catch {
          errors++;
        }
      }
    }
  } catch (e: unknown) {
    console.error(
      `  [EVENT-STORE] backfill failed: ${e instanceof Error ? e.message : String(e)}`
    );
    errors++;
  }

  return { rowsScanned, eventsProcessed, errors };
}

/** Read macro events with optional filters. */
export async function getMacroEvents(opts?: {
  currency?: string;
  event?: string;
  eventCode?: string;
  from?: Date;
  to?: Date;
  importance?: string;
  limit?: number;
}): Promise<MacroEventRow[]> {
  try {
    const where: any = {};
    if (opts?.currency) where.currency = opts.currency.toUpperCase();
    if (opts?.event) where.event = { contains: opts.event, mode: "insensitive" };
    if (opts?.eventCode) where.eventCode = opts.eventCode;
    if (opts?.importance) where.importance = opts.importance.toLowerCase();
    if (opts?.from || opts?.to) {
      where.releaseTsUtc = {};
      if (opts.from) where.releaseTsUtc.gte = opts.from;
      if (opts.to) where.releaseTsUtc.lte = opts.to;
    }
    const rows = await db.qmEvent.findMany({
      where,
      orderBy: { releaseTsUtc: "desc" },
      take: opts?.limit ?? 500,
    });
    return rows.map((r) => ({
      id: r.id,
      currency: r.currency,
      event: r.event,
      eventCode: r.eventCode,
      releaseTsUtc: r.releaseTsUtc,
      importance: r.importance,
      forecastFirst: r.forecastFirst,
      forecastLast: r.forecastLast,
      previous: r.previous,
      actual: r.actual,
      surpriseKind: r.surpriseKind,
      firstSeenAt: r.firstSeenAt,
      lastSeenAt: r.lastSeenAt,
      source: r.source,
    }));
  } catch (e: unknown) {
    console.error(
      `  [EVENT-STORE] getMacroEvents failed: ${e instanceof Error ? e.message : String(e)}`
    );
    return [];
  }
}
