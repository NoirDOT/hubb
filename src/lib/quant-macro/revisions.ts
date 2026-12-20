// ─── Revision log: large revisions to NFP / CPI / PCE ────────────────────────
//
// Revisions can change the story days later. For each reference month we
// compare the first-release value (earliest vintage) with the latest value
// (newest vintage). A large revision raises a Day-shifter alert and is logged;
// it never changes the direction state.

import { fetchFredVintageRows, type VintageObservation } from "./fred-vintage";
import { sendAlert, alertAlreadySent } from "./alert-delivery";

export interface RevisionRow {
  seriesId: string;
  refDate: string;
  firstValue: number;
  latestValue: number;
  revision: number;
  firstReleaseDate: string;
  large: boolean;
}

export interface RevisionSeriesConfig {
  seriesId: string;
  label: string;
  /** Absolute revision threshold in series units. */
  threshold: number;
}

export const REVISION_SERIES: RevisionSeriesConfig[] = [
  { seriesId: "PAYEMS", label: "US nonfarm payrolls (thousands)", threshold: 50 },
  { seriesId: "CPIAUCSL", label: "US CPI index", threshold: 0.2 },
  { seriesId: "PCEPI", label: "US PCE price index", threshold: 0.2 },
];

/**
 * Pure: group vintage rows by reference date, compare first vs latest.
 * Only reference dates inside the last `maxAgeDays` from the latest row count.
 */
export function largeRevisions(
  rows: VintageObservation[],
  threshold: number,
  maxAgeDays = 90
): RevisionRow[] {
  if (rows.length === 0) return [];
  const byDate = new Map<string, VintageObservation[]>();
  for (const r of rows) {
    const arr = byDate.get(r.date) ?? [];
    arr.push(r);
    byDate.set(r.date, arr);
  }
  const sortedDates = Array.from(byDate.keys()).sort();
  const latestRef = sortedDates[sortedDates.length - 1];
  const latestRefMs = Date.parse(latestRef);
  const out: RevisionRow[] = [];

  for (const d of sortedDates) {
    const ms = Date.parse(d);
    if (!Number.isFinite(ms)) continue;
    if ((latestRefMs - ms) / 86400000 > maxAgeDays) continue;
    const vintages = byDate.get(d)!;
    const first = [...vintages].sort((a, b) =>
      a.realtimeStart < b.realtimeStart ? -1 : a.realtimeStart > b.realtimeStart ? 1 : 0
    )[0];
    const latest = [...vintages].sort((a, b) =>
      a.realtimeStart < b.realtimeStart ? 1 : a.realtimeStart > b.realtimeStart ? -1 : 0
    )[0];
    const revision = Math.round((latest.value - first.value) * 1000) / 1000;
    if (Math.abs(revision) >= threshold) {
      out.push({
        seriesId: "",
        refDate: d,
        firstValue: first.value,
        latestValue: latest.value,
        revision,
        firstReleaseDate: first.realtimeStart,
        large: true,
      });
    }
  }
  return out;
}

/** Fetch vintages, find large revisions, alert (cooldown 24h per series). */
export async function checkLargeRevisions(): Promise<{
  checked: number;
  large: RevisionRow[];
  alerted: number;
}> {
  let checked = 0;
  const large: RevisionRow[] = [];
  let alerted = 0;

  for (const cfg of REVISION_SERIES) {
    const rows = await fetchFredVintageRows(cfg.seriesId, "2024-01-01");
    checked++;
    if (rows.length === 0) {
      console.warn(`  [REVISIONS] ${cfg.seriesId}: no vintage rows — skipped`);
      continue;
    }
    const found = largeRevisions(rows, cfg.threshold);
    for (const f of found) {
      const row = { ...f, seriesId: cfg.seriesId };
      large.push(row);
    }
    if (found.length > 0) {
      const kind = `revision:${cfg.seriesId}`;
      if (!(await alertAlreadySent(kind, 24 * 3600 * 1000))) {
        const lines = found
          .slice(-3)
          .map(
            (r) =>
              `${r.refDate}: first ${r.firstValue} → now ${r.latestValue} (${r.revision > 0 ? "+" : ""}${r.revision})`
          );
        const res = await sendAlert({
          kind,
          title: `Large revision: ${cfg.label}`,
          message:
            `Day-shifter alert — large revision to ${cfg.label}:\n` +
            `${lines.join("\n")}\n` +
            `Revision logged. It does not change the direction state.`,
          ref: { seriesId: cfg.seriesId, rows: found },
        });
        if (res.sent) alerted++;
      }
    }
  }
  return { checked, large, alerted };
}
