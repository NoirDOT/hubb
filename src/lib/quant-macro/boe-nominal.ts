// ─── UK nominal gilt spot curve (official Bank of England, free) ─────────────
//
// The BoE "GLC Nominal" daily zip publishes the official nominal gilt spot
// curve. We read the newest workbook ("2025 to present"), the "4. spot curve"
// sheet (years header row), and pull the 2Y / 5Y / 10Y spot rates for each
// dated row. Used for:
//   - the GBP 2Y yield leg in ./g10-rates
//   - UK RPI breakevens (nominal spot minus the real spot curve in ./uk-real)
//
// Zip is ~39 MB; fetched on demand and cached in memory for 24h. Honest limit:
// the workbook starts in 2025, so the 2Y history is ~2 years, the same window
// as the stored daily FX bars.

import * as XLSX from "xlsx";
import JSZip from "jszip";

const BOE_NOMINAL_ZIP =
  "https://www.bankofengland.co.uk/-/media/boe/files/statistics/yield-curves/glcnominalddata.zip";
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export interface BoeNominalRow {
  date: string;
  y2: number | null;
  y5: number | null;
  y10: number | null;
}

export interface BoeNominalDaily {
  asof: string;
  rows: BoeNominalRow[];
  source: string;
}

/** Pure: linear interpolation of a curve row at a tenor in years. */
export function interpolateYears(
  years: number[],
  values: Array<number | null>,
  target: number
): number | null {
  const pts = years
    .map((y, i) => ({ y, v: values[i] }))
    .filter((p): p is { y: number; v: number } =>
      Number.isFinite(p.y) && p.v != null && Number.isFinite(p.v)
    )
    .sort((a, b) => a.y - b.y);
  if (pts.length === 0) return null;
  const exact = pts.find((p) => Math.abs(p.y - target) < 1e-6);
  if (exact) return exact.v;
  let prev: { y: number; v: number } | null = null;
  for (const p of pts) {
    if (p.y > target) {
      if (!prev) return p.v;
      const f = (target - prev.y) / (p.y - prev.y);
      return prev.v + f * (p.v - prev.v);
    }
    prev = p;
  }
  return prev ? prev.v : null;
}

/** Pure parser for the BoE "4. spot curve" sheet as cell arrays. */
export function parseBoeNominalSpotRows(rows: unknown[][]): BoeNominalRow[] {
  const headerIdx = rows.findIndex(
    (r) => typeof r[0] === "string" && r[0].trim().toLowerCase().startsWith("years:")
  );
  if (headerIdx < 0) return [];
  const yearsRow = rows[headerIdx];
  const years: number[] = [];
  for (let i = 1; i < yearsRow.length; i++) {
    const y = yearsRow[i];
    years.push(typeof y === "number" && Number.isFinite(y) ? y : NaN);
  }
  const out: BoeNominalRow[] = [];
  for (const r of rows.slice(headerIdx + 1)) {
    const d = r[0];
    const date =
      d instanceof Date && !Number.isNaN(d.getTime())
        ? d.toISOString().slice(0, 10)
        : typeof d === "string" && /^\d{4}-\d{2}-\d{2}/.test(d)
          ? d.slice(0, 10)
          : null;
    if (!date) continue;
    const vals: Array<number | null> = years.map((_, i) => {
      const v = r[i + 1];
      return typeof v === "number" && Number.isFinite(v) ? v : null;
    });
    if (vals.every((v) => v == null)) continue;
    out.push({
      date,
      y2: interpolateYears(years, vals, 2),
      y5: interpolateYears(years, vals, 5),
      y10: interpolateYears(years, vals, 10),
    });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

let cache: { at: number; value: BoeNominalDaily | null } | null = null;

export async function getBoeNominalDaily(): Promise<BoeNominalDaily | null> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.value;
  let value: BoeNominalDaily | null = null;
  try {
    const res = await fetch(BOE_NOMINAL_ZIP, {
      signal: AbortSignal.timeout(120000),
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`BoE nominal zip HTTP ${res.status}`);
    const zip = await JSZip.loadAsync(await res.arrayBuffer());
    const names = Object.keys(zip.files).filter((n) => /\.xlsx$/i.test(n));
    if (names.length === 0) throw new Error("BoE nominal workbook not found in archive");
    const target = names.find((n) => /present/i.test(n)) ?? [...names].sort().at(-1)!;
    const buf = await zip.files[target]!.async("arraybuffer");
    const wb = XLSX.read(buf, { type: "array", cellDates: true });
    const sheet =
      wb.Sheets["4. spot curve"] ??
      wb.Sheets[wb.SheetNames.find((s) => /spot curve/i.test(s) && !/short/i.test(s)) ?? ""];
    if (!sheet) throw new Error("BoE nominal spot sheet not found in workbook");
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: true,
      defval: null,
    });
    const parsed = parseBoeNominalSpotRows(rows);
    if (parsed.length > 0) {
      const last = parsed[parsed.length - 1]!;
      value = {
        asof: last.date,
        // Keep recent rows only (2Y history + latest 5Y/10Y).
        rows: parsed.filter((r) => r.date >= "2024-01-01"),
        source: "Bank of England nominal gilt spot curve (official, daily)",
      };
    }
  } catch (e: unknown) {
    console.warn(
      `  [BOE-NOM] nominal curve failed: ${e instanceof Error ? e.message : String(e)}`
    );
  }
  cache = { at: Date.now(), value };
  return value;
}
