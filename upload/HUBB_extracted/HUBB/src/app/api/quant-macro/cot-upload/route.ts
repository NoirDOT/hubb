// ── /api/quant-macro/cot-upload ─────────────────────────────────────────────
//
// Two endpoints:
//
//   GET  → returns the current COT CSV status:
//          { exists, records, lastDate, ageDays, stale, path }
//
//          - records = number of data rows (not counting header)
//          - lastDate = the maximum YYYY-MM-DD `date` across all rows
//            (NOT the last line — older files have newest first, some have
//            oldest first; the max is the only safe answer)
//          - ageDays = days since lastDate (negative if file is from the
//            future, treated as 0)
//          - stale = ageDays > 7 (COT publishes every Friday)
//
//   POST → accepts multipart/form-data with field "file" (the CSV). Saves
//          to data/cot-data.csv. Auto-detects format:
//
//            A) Our format — header contains "market_name" → save as-is.
//            B) CFTC raw  — header contains "Report_Date_as_YYYY-MM-DD" or
//               "CFTC_" → convert columns to our format before saving.
//
//          Returns { ok: true, records, lastDate } on success.

import { NextRequest, NextResponse } from "next/server";
import * as fs from "node:fs";
import * as path from "node:path";

export const dynamic = "force-dynamic";

const DATA_DIR = path.join(process.cwd(), "data");
const CSV_PATH = path.join(DATA_DIR, "cot-data.csv");
const STALE_THRESHOLD_DAYS = 7;

// ── Helpers ──────────────────────────────────────────────────────────────

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

/** Parse a single CSV line that respects quoted fields. */
function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        result.push(current);
        current = "";
      } else {
        current += ch;
      }
    }
  }
  result.push(current);
  return result;
}

interface ParsedCsv {
  headers: string[];
  rows: string[][];
}

function parseCsv(text: string): ParsedCsv {
  // Trim trailing whitespace + drop final blank line so we don't get a
  // spurious empty row.
  const trimmed = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  if (!trimmed) return { headers: [], rows: [] };
  const lines = trimmed.split("\n");
  if (lines.length === 0) return { headers: [], rows: [] };
  const headers = parseCsvLine(lines[0]).map((h) => h.trim().replace(/^"|"$/g, ""));
  const rows: string[][] = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    rows.push(parseCsvLine(line));
  }
  return { headers, rows };
}

/** Find the index of a header by case-insensitive name match. */
function findHeader(headers: string[], names: string[]): number {
  for (let i = 0; i < headers.length; i++) {
    const h = headers[i].toLowerCase();
    if (names.some((n) => h === n.toLowerCase())) return i;
  }
  for (let i = 0; i < headers.length; i++) {
    const h = headers[i].toLowerCase();
    if (names.some((n) => h.includes(n.toLowerCase()))) return i;
  }
  return -1;
}

function toNum(s: string | undefined): number {
  if (s == null) return 0;
  const v = Number(String(s).replace(/,/g, "").trim());
  return Number.isFinite(v) ? v : 0;
}

/** Convert a CFTC raw-format CSV (report_date_as_yyyy_mm_dd, market_and_exchange_names,
 *  noncomm_positions_long_all, noncomm_positions_short_all, open_interest_all, etc.)
 *  into our format (date, market_name, long_all, short_all, open_interest, net_lev, net_pct).
 */
function convertCftcToOurFormat(headers: string[], rows: string[][]): string {
  const dateIdx = findHeader(headers, ["report_date_as_yyyy_mm_dd", "report_date"]);
  const nameIdx = findHeader(headers, ["market_and_exchange_names", "market_name"]);
  const longIdx = findHeader(headers, ["noncomm_positions_long_all", "noncomm_long_all"]);
  const shortIdx = findHeader(headers, ["noncomm_positions_short_all", "noncomm_short_all"]);
  const oiIdx = findHeader(headers, ["open_interest_all", "open_interest"]);

  if (dateIdx < 0 || nameIdx < 0) {
    throw new Error(
      "CFTC CSV missing required columns (report_date_as_yyyy_mm_dd, market_and_exchange_names)",
    );
  }

  const outLines: string[] = ["date,market_name,long_all,short_all,open_interest,net_lev,net_pct"];
  for (const row of rows) {
    const dateStr = (row[dateIdx] ?? "").trim();
    if (!dateStr) continue;
    const marketName = (row[nameIdx] ?? "").trim();
    if (!marketName) continue;
    const longAll = toNum(row[longIdx]);
    const shortAll = toNum(row[shortIdx]);
    const openInterest = oiIdx >= 0 ? toNum(row[oiIdx]) : 0;
    const netLev = longAll - shortAll;
    const netPct = openInterest > 0 ? netLev / openInterest : 0;
    // Quote market_name (it always contains a comma for the CFTC format).
    outLines.push(
      `${dateStr},"${marketName.replace(/"/g, '""')}",${longAll},${shortAll},${openInterest},${netLev},${netPct.toFixed(6)}`,
    );
  }
  return outLines.join("\n") + "\n";
}

/** Determine whether the given CSV text is in our format vs CFTC raw. */
function isOurFormat(headers: string[]): boolean {
  return headers.some((h) => h.toLowerCase() === "market_name");
}

function isCftcFormat(headers: string[]): boolean {
  const lower = headers.map((h) => h.toLowerCase());
  return lower.some((h) =>
    h.includes("report_date_as_yyyy_mm_dd") ||
    h.includes("cftc_") ||
    h.includes("market_and_exchange_names"),
  );
}

// ── GET endpoint ──────────────────────────────────────────────────────────

function getCsvStatus() {
  if (!fs.existsSync(CSV_PATH)) {
    return {
      exists: false,
      records: 0,
      lastDate: null as string | null,
      ageDays: 0,
      stale: true,
      path: CSV_PATH,
    };
  }
  const text = fs.readFileSync(CSV_PATH, "utf-8");
  const { headers, rows } = parseCsv(text);
  if (rows.length === 0) {
    return {
      exists: true,
      records: 0,
      lastDate: null as string | null,
      ageDays: 0,
      stale: true,
      path: CSV_PATH,
    };
  }
  const dateIdx = findHeader(headers, ["date", "report_date_as_yyyy_mm_dd", "report_date"]);
  let lastDate: string | null = null;
  if (dateIdx >= 0) {
    for (const row of rows) {
      const d = (row[dateIdx] ?? "").trim();
      // Match YYYY-MM-DD only — skip junk.
      if (/^\d{4}-\d{2}-\d{2}$/.test(d)) {
        if (!lastDate || d > lastDate) lastDate = d;
      }
    }
  }
  const ageDays = lastDate
    ? Math.max(0, Math.floor((Date.now() - new Date(lastDate + "T00:00:00Z").getTime()) / 86400000))
    : 0;
  return {
    exists: true,
    records: rows.length,
    lastDate,
    ageDays,
    stale: ageDays > STALE_THRESHOLD_DAYS,
    path: CSV_PATH,
  };
}

// ── POST endpoint ─────────────────────────────────────────────────────────

async function handleUpload(req: NextRequest) {
  try {
    const form = await req.formData();
    const file = form.get("file");
    if (!file || !(file instanceof File)) {
      return NextResponse.json(
        { ok: false, error: "No file uploaded (field name must be 'file')" },
        { status: 400 },
      );
    }
    const text = await file.text();
    if (!text || text.trim().length === 0) {
      return NextResponse.json(
        { ok: false, error: "Uploaded file is empty" },
        { status: 400 },
      );
    }
    const { headers, rows } = parseCsv(text);
    if (headers.length === 0 || rows.length === 0) {
      return NextResponse.json(
        { ok: false, error: "CSV has no headers or no data rows" },
        { status: 400 },
      );
    }

    let outText: string;
    if (isOurFormat(headers)) {
      outText = text;
    } else if (isCftcFormat(headers)) {
      outText = convertCftcToOurFormat(headers, rows);
    } else {
      return NextResponse.json(
        {
          ok: false,
          error:
            "Unrecognized CSV format — expected either our format " +
            "(date,market_name,...) or CFTC raw (report_date_as_yyyy_mm_dd, market_and_exchange_names, ...)",
        },
        { status: 400 },
      );
    }

    ensureDataDir();
    fs.writeFileSync(CSV_PATH, outText, "utf-8");
    const status = getCsvStatus();
    return NextResponse.json(
      {
        ok: true,
        records: status.records,
        lastDate: status.lastDate,
      },
      { status: 200 },
    );
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[/api/quant-macro/cot-upload] POST failed:", msg);
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}

export async function GET() {
  try {
    const status = getCsvStatus();
    return NextResponse.json(status, { status: 200 });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[/api/quant-macro/cot-upload] GET failed:", msg);
    return NextResponse.json(
      {
        exists: false,
        records: 0,
        lastDate: null,
        ageDays: 0,
        stale: true,
        path: CSV_PATH,
        error: msg,
      },
      { status: 200 }, // 200 so the UI panel can show the error inline
    );
  }
}

export async function POST(req: NextRequest) {
  return handleUpload(req);
}
