// ─── Official projections and sourced 2027 dates ─────────────────────────────
//
// Official central-bank and multilateral projections (Fed SEP, ECB staff
// projections, BoJ Outlook Report, OECD Economic Outlook, IMF WEO) plus dated
// 2027 events with sources (ECB and BoJ decisions, Japan local elections,
// US debt ceiling window).
//
// These are published official figures with a publication date and source URL.
// They are NOT market data and do not feed the composite score, fair value or
// trade gates. Bank views are not stored here. If the data file is old, the
// report marks it stale so the UI can ask for a refresh from the source.

import projectionsRaw from "../../../data/macro/official-projections.json";
import calendarRaw from "../../../data/macro/official-calendar-2027.json";

export interface OfficialProjectionRow {
  metric: string;
  unit: string;
  values: Array<number | null>;
}

export interface OfficialProjectionNext {
  label: string;
  date: string | null;
}

export interface OfficialProjection {
  id: string;
  institution: string;
  document: string;
  view: string;
  published: string;
  meeting?: string | null;
  sourceUrl: string;
  basis: string;
  columns: string[];
  rows: OfficialProjectionRow[];
  next?: OfficialProjectionNext | null;
}

export interface OfficialProjectionStale {
  id: string;
  institution: string;
  reason: string;
}

export interface SourcedCalendarEntry {
  id: string;
  region: string;
  kind: "central_bank" | "election" | "window";
  institution?: string;
  event: string;
  date?: string;
  start?: string;
  end?: string;
  source: string;
  sourceUrl: string;
  note?: string;
}

export interface SourcedCalendarNote {
  region: string;
  text: string;
  source: string;
}

export interface OfficialMacroReport {
  asof: string;
  disclaimer: string;
  institutions: OfficialProjection[];
  stale: OfficialProjectionStale[];
  calendar: SourcedCalendarEntry[];
  calendarNotes: SourcedCalendarNote[];
  errors: string[];
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** Flag a projection as stale after this many days even if no next date is known. */
export const STALE_AFTER_DAYS = 210;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function validIso(value: unknown): value is string {
  return typeof value === "string" && ISO_DATE.test(value) && !Number.isNaN(Date.parse(value));
}

function ageDays(published: string, today: Date): number {
  const t = Date.parse(`${published}T00:00:00Z`);
  if (Number.isNaN(t)) return Number.POSITIVE_INFINITY;
  return Math.floor((today.getTime() - t) / DAY_MS);
}

/** Pure: stale flags for old projections or passed next-release dates. */
export function findStaleProjections(
  institutions: OfficialProjection[],
  today: Date = new Date(),
): OfficialProjectionStale[] {
  const todayIso = today.toISOString().slice(0, 10);
  const out: OfficialProjectionStale[] = [];
  for (const p of institutions) {
    const nextDate = p.next?.date ?? null;
    if (validIso(nextDate) && nextDate <= todayIso) {
      out.push({
        id: p.id,
        institution: p.institution,
        reason: `The next release date (${nextDate}) has passed. Check the source for a newer edition.`,
      });
      continue;
    }
    const age = ageDays(p.published, today);
    if (age > STALE_AFTER_DAYS) {
      out.push({
        id: p.id,
        institution: p.institution,
        reason: `Published ${p.published} (${age} days ago). Check the source for a newer edition.`,
      });
    }
  }
  return out;
}

/** Pure: earliest date of an entry (single date, else window start). */
export function calendarEntryStart(e: SourcedCalendarEntry): string {
  return e.date ?? e.start ?? "";
}

/** Pure: entries sorted by date, then id. Rejects windows without both ends. */
export function sortCalendarEntries(entries: SourcedCalendarEntry[]): SourcedCalendarEntry[] {
  return [...entries].sort((a, b) => {
    const byDate = calendarEntryStart(a).localeCompare(calendarEntryStart(b));
    return byDate !== 0 ? byDate : a.id.localeCompare(b.id);
  });
}

/** Pure: entries sorted by start date that fall in [from, from + days] (UTC). */
export function calendarInWindow(
  entries: SourcedCalendarEntry[],
  from: Date,
  days: number,
): SourcedCalendarEntry[] {
  const start = from.toISOString().slice(0, 10);
  const end = new Date(from.getTime() + days * DAY_MS).toISOString().slice(0, 10);
  return sortCalendarEntries(entries).filter((e) => {
    const s = calendarEntryStart(e);
    const last = e.end ?? e.date ?? s;
    return s <= end && last >= start;
  });
}

function buildReport(today: Date): OfficialMacroReport {
  const errors: string[] = [];
  const pRaw = projectionsRaw as {
    asof?: string;
    disclaimer?: string;
    institutions?: OfficialProjection[];
  };
  const cRaw = calendarRaw as {
    asof?: string;
    entries?: SourcedCalendarEntry[];
    notes?: SourcedCalendarNote[];
  };

  const institutions = Array.isArray(pRaw.institutions) ? pRaw.institutions : [];
  if (institutions.length === 0) errors.push("official-projections.json: no institutions");

  for (const p of institutions) {
    if (!p.id || !p.institution || !p.sourceUrl) {
      errors.push(`projection ${p.id ?? "?"}: missing id, institution or source URL`);
    }
    if (!validIso(p.published)) {
      errors.push(`projection ${p.id ?? "?"}: invalid published date`);
    }
    if (!Array.isArray(p.columns) || p.columns.length === 0) {
      errors.push(`projection ${p.id ?? "?"}: no year columns`);
    }
    if (!Array.isArray(p.rows) || p.rows.length === 0) {
      errors.push(`projection ${p.id ?? "?"}: no rows`);
      continue;
    }
    for (const row of p.rows) {
      if (!Array.isArray(row.values) || row.values.length !== p.columns.length) {
        errors.push(`projection ${p.id}: row "${row.metric}" does not match ${p.columns.length} columns`);
      }
    }
    if (!p.columns.some((c) => c.includes("2027"))) {
      errors.push(`projection ${p.id}: no 2027 column`);
    }
  }

  const rawEntries = Array.isArray(cRaw.entries) ? cRaw.entries : [];
  if (rawEntries.length === 0) errors.push("official-calendar-2027.json: no entries");
  for (const e of rawEntries) {
    if (!e.id || !e.event || !e.sourceUrl) {
      errors.push(`calendar ${e.id ?? "?"}: missing id, event or source URL`);
    }
    if (e.kind === "window") {
      if (!validIso(e.start) || !validIso(e.end) || e.date) {
        errors.push(`calendar ${e.id}: window needs start and end dates and no single date`);
      } else if (e.end < e.start) {
        errors.push(`calendar ${e.id}: window end before start`);
      }
    } else if (!validIso(e.date)) {
      errors.push(`calendar ${e.id}: invalid date`);
    }
    if (!e.sourceUrl.startsWith("https://")) {
      errors.push(`calendar ${e.id}: source URL is not https`);
    }
  }

  return {
    asof: validIso(pRaw.asof) ? pRaw.asof : today.toISOString().slice(0, 10),
    disclaimer: pRaw.disclaimer ?? "",
    institutions,
    stale: findStaleProjections(institutions, today),
    calendar: sortCalendarEntries(rawEntries),
    calendarNotes: Array.isArray(cRaw.notes) ? cRaw.notes : [],
    errors,
  };
}

/** Official projections report + sourced 2027 calendar. Static dated data. */
export function getOfficialMacroReport(today: Date = new Date()): OfficialMacroReport {
  return buildReport(today);
}
