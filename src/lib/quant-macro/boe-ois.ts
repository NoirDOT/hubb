// ─── BoE SONIA OIS implied path (official Bank of England curve) ─────────────
//
// Free source: the Bank of England publishes daily estimated OIS (SONIA)
// yield curves as a zip of workbooks. The "spot, short end" sheet gives spot
// rates by monthly tenor. The expected change in Bank Rate by tenor T is
// approximated as spot(T) − spot(1m): SONIA trades a few bp below Bank Rate,
// but the *change* is what meeting pricing measures. This is the same curve
// family the BoE itself uses for its market-implied path. Labelled
// curve-implied, not a forecast. ECB/BoJ equivalents have no confirmed free
// machine-readable OIS endpoint (see docs/ideas-for-improvement/05-*.md).

import * as XLSX from "xlsx";
import JSZip from "jszip";

const BOE_OIS_ZIP =
  "https://www.bankofengland.co.uk/-/media/boe/files/statistics/yield-curves/oisddata.zip";
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export interface BoeCurvePoint {
  months: number;
  pct: number;
}

export interface BoeOiSPath {
  /** Date of the latest curve row in the file (YYYY-MM-DD). */
  asof: string;
  /** Expected change vs the 1-month spot, in bp, at each tenor. */
  changeBp: { m3: number | null; m6: number | null; m12: number | null };
  source: string;
}

/** Pure: spot-rate interpolation in percent at a tenor in months. */
export function spotAtTenor(points: BoeCurvePoint[], months: number): number | null {
  if (points.length === 0) return null;
  const sorted = [...points].sort((a, b) => a.months - b.months);
  const exact = sorted.find((p) => Math.abs(p.months - months) < 0.01);
  if (exact) return exact.pct;
  let prev: BoeCurvePoint | null = null;
  for (const p of sorted) {
    if (p.months > months) {
      if (!prev) return p.pct;
      const f = (months - prev.months) / (p.months - prev.months);
      return prev.pct + f * (p.pct - prev.pct);
    }
    prev = p;
  }
  return prev?.pct ?? null;
}

/** Pure: implied changes (bp) at 3/6/12m vs the 1-month spot. */
export function impliedChangesBp(
  points: BoeCurvePoint[],
): { m3: number | null; m6: number | null; m12: number | null } {
  const base = spotAtTenor(points, 1);
  const delta = (m: number): number | null => {
    const s = spotAtTenor(points, m);
    if (base == null || s == null) return null;
    return Math.round((s - base) * 100);
  };
  return { m3: delta(3), m6: delta(6), m12: delta(12) };
}

/**
 * Pure parser for the BoE "spot, short end" sheet as cell arrays: finds the
 * "months:" header row and the last dated data row, returns curve points.
 */
export function parseBoeSpotShortEnd(rows: unknown[][]): { asof: string; points: BoeCurvePoint[] } | null {
  const headerIdx = rows.findIndex(
    (r) => typeof r[0] === "string" && r[0].trim().toLowerCase().startsWith("months:"),
  );
  if (headerIdx < 0) return null;
  const monthsRow = rows[headerIdx];
  let asof: string | null = null;
  let values: unknown[] | null = null;
  for (const r of rows.slice(headerIdx + 1)) {
    const d = r[0];
    const date =
      d instanceof Date
        ? d.toISOString().slice(0, 10)
        : typeof d === "string" && /^\d{4}-\d{2}-\d{2}/.test(d)
          ? d.slice(0, 10)
          : null;
    if (date && r.some((v) => typeof v === "number")) {
      asof = date;
      values = r;
    }
  }
  if (!asof || !values) return null;
  const points: BoeCurvePoint[] = [];
  for (let i = 1; i < monthsRow.length; i++) {
    const m = monthsRow[i];
    const v = values[i];
    if (typeof m === "number" && typeof v === "number" && Number.isFinite(v)) {
      points.push({ months: Math.round(m * 100) / 100, pct: v });
    }
  }
  return points.length ? { asof, points } : null;
}

let cache: { at: number; value: { asof: string; points: BoeCurvePoint[] } | null } | null = null;

/** Latest parsed spot curve (raw monthly-tenor points), 24h in-memory cache. */
export async function getBoeOisSpotCurve(): Promise<{ asof: string; points: BoeCurvePoint[] } | null> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.value;
  let value: { asof: string; points: BoeCurvePoint[] } | null = null;
  try {
    const res = await fetch(BOE_OIS_ZIP, { signal: AbortSignal.timeout(60000), cache: "no-store" });
    if (!res.ok) throw new Error(`BoE OIS zip HTTP ${res.status}`);
    const zip = await JSZip.loadAsync(await res.arrayBuffer());
    const names = Object.keys(zip.files).filter((n) => /present/i.test(n) && /\.xlsx$/i.test(n));
    if (names.length === 0) throw new Error("BoE OIS workbook not found in archive");
    const buf = await zip.files[names[0]].async("arraybuffer");
    const wb = XLSX.read(buf, { type: "array", cellDates: true });
    const sheet = wb.Sheets["3. spot, short end"] ?? wb.Sheets[wb.SheetNames.find((s) => /spot, short/i.test(s)) ?? ""];
    if (!sheet) throw new Error("BoE OIS spot sheet not found");
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: null });
    value = parseBoeSpotShortEnd(rows);
  } catch (e: unknown) {
    console.warn(`  [BOE] OIS path failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  cache = { at: Date.now(), value };
  return value;
}

export async function getBoeOisPath(): Promise<BoeOiSPath | null> {
  const parsed = await getBoeOisSpotCurve();
  if (!parsed) return null;
  return {
    asof: parsed.asof,
    changeBp: impliedChangesBp(parsed.points),
    source: "Bank of England SONIA OIS curve (official, daily)",
  };
}
