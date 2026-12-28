// ─── UK real gilt curve (official Bank of England, free) ─────────────────────
//
// The BoE "GLC Real" daily zip publishes the implied real spot curve (the
// nominal curve minus RPI expectations — market real yields, not ex-post
// policy−CPI). The "4. spot curve" sheet is semiannual from 2.5Y. We read
// 2.5Y/5Y/10Y real yields from the latest dated row and diff the 10Y against
// the US 10Y real yield (FRED DFII10) — a true market real differential.
// Zip is ~25 MB; fetched on request and cached in-memory 24h.

import * as XLSX from "xlsx";
import JSZip from "jszip";
import { fetchFredSeries } from "./fred";
import { spotAtTenor, type BoeCurvePoint } from "./boe-ois";

const BOE_REAL_ZIP =
  "https://www.bankofengland.co.uk/-/media/boe/files/statistics/yield-curves/glcrealddata.zip";
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export interface UkRealCurve {
  asof: string;
  realPct: { y2_5: number | null; y5: number | null; y10: number | null };
  /** UK 10Y real minus US 10Y real (DFII10), bp. */
  gbUsReal10yDiffBp: number | null;
  source: string;
}

/** Pure parser for the BoE real "spot curve" sheet (years header row). */
export function parseBoeRealSpot(rows: unknown[][]): { asof: string; points: BoeCurvePoint[] } | null {
  const headerIdx = rows.findIndex(
    (r) => typeof r[0] === "string" && r[0].trim().toLowerCase().startsWith("years:"),
  );
  if (headerIdx < 0) return null;
  const yearsRow = rows[headerIdx];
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
  for (let i = 1; i < yearsRow.length; i++) {
    const y = yearsRow[i];
    const v = values[i];
    if (typeof y === "number" && typeof v === "number" && Number.isFinite(v)) {
      points.push({ months: Math.round(y * 12 * 100) / 100, pct: v });
    }
  }
  return points.length ? { asof, points } : null;
}

let cache: { at: number; value: UkRealCurve | null } | null = null;

export async function getUkRealCurve(): Promise<UkRealCurve | null> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.value;
  let value: UkRealCurve | null = null;
  try {
    const res = await fetch(BOE_REAL_ZIP, { signal: AbortSignal.timeout(120000), cache: "no-store" });
    if (!res.ok) throw new Error(`BoE real zip HTTP ${res.status}`);
    const zip = await JSZip.loadAsync(await res.arrayBuffer());
    const name = Object.keys(zip.files).find((n) => /present/i.test(n) && /\.xlsx$/i.test(n));
    if (!name) throw new Error("BoE real workbook not found in archive");
    const buf = await zip.files[name].async("arraybuffer");
    const wb = XLSX.read(buf, { type: "array", cellDates: true });
    const sheet = wb.Sheets["4. spot curve"] ?? wb.Sheets[wb.SheetNames.find((s) => /spot curve/i.test(s) && !/short/i.test(s)) ?? ""];
    if (!sheet) throw new Error("BoE real spot sheet not found");
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: null });
    const parsed = parseBoeRealSpot(rows);
    if (parsed) {
      const usReal = (await fetchFredSeries("DFII10").catch(() => [] as Array<{ date: string; value: number }>)).at(-1);
      const y10 = spotAtTenor(parsed.points, 120);
      value = {
        asof: parsed.asof,
        realPct: {
          y2_5: spotAtTenor(parsed.points, 30),
          y5: spotAtTenor(parsed.points, 60),
          y10,
        },
        gbUsReal10yDiffBp:
          y10 != null && usReal && Number.isFinite(usReal.value)
            ? Math.round((y10 - usReal.value) * 100)
            : null,
        source: "Bank of England implied real spot curve (official, daily); US DFII10 via FRED",
      };
    }
  } catch (e: unknown) {
    console.warn(`  [UK-REAL] fetch failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  cache = { at: Date.now(), value };
  return value;
}
