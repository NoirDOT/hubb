// ─── Macro event store (UTC-stamped consensus + actuals) ────────────────────
//
// One row per distinct (currency, event, release_ts_utc) in QmMacroEvent.
// Backfilled from QmMacroSnapshotHistory payloads (each snapshot carries a
// `calendar` array of CalendarEvent). Consensus (forecast) is the LAST value
// seen before release; actual is the FIRST non-empty value seen after release.
//
// This is the moat for the v2 reaction model:
//   surprise_z = (actual - consensus) / rolling std of past surprises.

import { db } from "@/lib/db";
import type { CalendarEvent } from "./types";

export interface MacroEventRow {
  id: string;
  currency: string;
  event: string;
  releaseTsUtc: Date;
  importance: string;
  forecast: string | null;
  previous: string | null;
  actual: string | null;
  firstSeenAt: Date;
  lastSeenAt: Date;
  source: string;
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

/** Upsert a single calendar event into QmMacroEvent. */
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

  const forecast = ev.forecast != null ? String(ev.forecast).trim() : null;
  const previous = ev.previous != null ? String(ev.previous).trim() : null;
  const actualRaw = ev.actual != null ? String(ev.actual).trim() : "";
  const actual = actualRaw && actualRaw !== "" ? actualRaw : null;

  try {
    const existing = await db.qmMacroEvent.findUnique({
      where: { currency_event_releaseTsUtc: { currency, event, releaseTsUtc } },
    });

    if (!existing) {
      await db.qmMacroEvent.create({
        data: {
          currency,
          event,
          releaseTsUtc,
          importance: String(ev.importance ?? "low").toLowerCase(),
          forecast: forecast || null,
          previous: previous || null,
          actual,
          firstSeenAt: seenAt,
          lastSeenAt: seenAt,
          source,
        },
      });
    } else {
      // Update lastSeenAt always.
      const updates: Record<string, unknown> = { lastSeenAt: seenAt };
      // Forecast: last value seen wins (consensus drifts as release approaches).
      if (forecast) updates.forecast = forecast;
      // Previous: last value seen wins.
      if (previous) updates.previous = previous;
      // Actual: first non-empty wins (don't overwrite a real actual with empty).
      if (actual && !existing.actual) updates.actual = actual;
      // Importance: keep the highest seen.
      const impRank: Record<string, number> = { low: 0, medium: 1, high: 2 };
      if ((impRank[String(ev.importance ?? "low").toLowerCase()] ?? 0) > (impRank[existing.importance] ?? 0)) {
        updates.importance = String(ev.importance ?? "low").toLowerCase();
      }
      await db.qmMacroEvent.update({
        where: { id: existing.id },
        data: updates,
      });
    }
  } catch (e: unknown) {
    console.warn(`  [EVENT-STORE] upsert failed for ${currency} ${event}: ${(e instanceof Error ? e.message : String(e))}`);
  }
}

/** Backfill QmMacroEvent from all QmMacroSnapshotHistory rows. */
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
    console.error(`  [EVENT-STORE] backfill failed: ${(e instanceof Error ? e.message : String(e))}`);
    errors++;
  }

  return { rowsScanned, eventsProcessed, errors };
}

/** Read macro events with optional filters. */
export async function getMacroEvents(opts?: {
  currency?: string;
  event?: string;
  from?: Date;
  to?: Date;
  importance?: string;
  limit?: number;
}): Promise<MacroEventRow[]> {
  try {
    const where: any = {};
    if (opts?.currency) where.currency = opts.currency.toUpperCase();
    if (opts?.event) where.event = { contains: opts.event, mode: "insensitive" };
    if (opts?.importance) where.importance = opts.importance.toLowerCase();
    if (opts?.from || opts?.to) {
      where.releaseTsUtc = {};
      if (opts.from) where.releaseTsUtc.gte = opts.from;
      if (opts.to) where.releaseTsUtc.lte = opts.to;
    }
    const rows = await db.qmMacroEvent.findMany({
      where,
      orderBy: { releaseTsUtc: "desc" },
      take: opts?.limit ?? 500,
    });
    return rows.map((r) => ({
      id: r.id,
      currency: r.currency,
      event: r.event,
      releaseTsUtc: r.releaseTsUtc,
      importance: r.importance,
      forecast: r.forecast,
      previous: r.previous,
      actual: r.actual,
      firstSeenAt: r.firstSeenAt,
      lastSeenAt: r.lastSeenAt,
      source: r.source,
    }));
  } catch (e: unknown) {
    console.error(`  [EVENT-STORE] getMacroEvents failed: ${(e instanceof Error ? e.message : String(e))}`);
    return [];
  }
}