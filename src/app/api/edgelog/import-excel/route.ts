import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import * as XLSX from "xlsx";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/edgelog/import-excel
// Accepts: multipart/form-data with file=*.xlsx (David's backtesting journal)
//
// Parses the Excel format:
//   - Sheet title contains the pair (e.g. "EURAUD JULY 2023")
//   - Row with "Pair" in col A → pair name in col B (e.g. "EUR/AUD")
//   - Header row: B=S/N, C=Position, D=Day, E=Start, F=End, G=URL, H=Risk,
//                 I=Reward, J=%, K=W/L/BE, L=Notes
//   - Data rows: one per trade (or "No Trade" for discipline logging)
//
// Maps to Trade model:
//   - symbol: from sheet pair (EUR/AUD → EURAUD)
//   - direction: Long→buy, Short→sell, No Trade→skip (or mark as skipped)
//   - openTime/closeTime: from Day + Start/End (Excel serial → Date)
//   - rMultiple: Reward (the R achieved)
//   - pctReturn: the % column
//   - notes: the qualitative Notes column
//   - setup: "London KZ / Silver Bullet" (from sheet config)
//   - status: closed (W/L/BE) — No Trade rows imported as open w/ status="skipped"
// ─────────────────────────────────────────────────────────────────────────────

// Excel serial date → JS Date. Excel day 1 = 1900-01-01 (with the 1900 leap bug).
function excelSerialToDate(serial: number): Date {
  // Excel epoch: 1899-12-30 (accounting for the 1900 leap year bug)
  const ms = Math.round(serial * 86400 * 1000);
  return new Date(Date.UTC(1899, 11, 30) + ms);
}

function parsePosition(raw: string): "buy" | "sell" | "none" {
  const p = (raw || "").trim().toLowerCase();
  if (p.startsWith("long") || p === "l" || p === "buy") return "buy";
  if (p.startsWith("short") || p === "s" || p === "sell") return "sell";
  return "none"; // "No Trade"
}

function parseOutcome(raw: string): "win" | "loss" | "breakeven" | "skipped" {
  const o = (raw || "").trim().toUpperCase();
  if (o === "W" || o === "WIN") return "win";
  if (o === "L" || o === "LOSS") return "loss";
  if (o === "BE" || o === "BREAKEVEN") return "breakeven";
  return "skipped"; // "No Trade", "NULL", empty
}

function num(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : parseFloat(String(v));
  return isNaN(n) ? null : n;
}

function str(v: unknown): string {
  if (v == null) return "";
  return String(v).trim();
}

function detectSession(date: Date): string {
  const h = date.getUTCHours();
  if (h >= 7 && h < 16) return "London";
  if (h >= 16 && h < 22) return "New York";
  return "Asia";
}

export async function POST(req: NextRequest) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  try {
    const formData = await req.formData();
    const file = formData.get("file");
    if (!file || !(file instanceof File)) {
      return NextResponse.json({ error: "No file uploaded. Send multipart/form-data with a 'file' field." }, { status: 400 });
    }

    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: "array" });

    const imported: any[] = [];
    const skipped: any[] = [];

    for (const sheetName of wb.SheetNames) {
      const ws = wb.Sheets[sheetName];
      // Convert to array-of-arrays for positional access.
      const rows: unknown[][] = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null });

      // Find the pair: scan first 10 rows for a cell starting with "Pair".
      let pair = sheetName.split(" ")[0] || "UNKNOWN";
      let killzone = "";
      let silverBullet = "";
      let headerRowIdx = -1;
      for (let i = 0; i < Math.min(rows.length, 20); i++) {
        const row = rows[i];
        if (!row) continue;
        const a = str(row[0]).toLowerCase();
        if (a.startsWith("pair")) pair = str(row[1]) || pair;
        else if (a.startsWith("killzone")) killzone = str(row[1]);
        else if (a.startsWith("silver bullet")) silverBullet = str(row[1]);
        // Header row: col B (index 1) === "S/N"
        if (str(row[1]) === "S/N" || row.some(c => str(c) === "S/N")) {
          headerRowIdx = i;
        }
      }
      if (headerRowIdx === -1) {
        skipped.push({ sheet: sheetName, reason: "no header row (S/N not found)" });
        continue;
      }

      const symbol = pair.replace("/", "").replace(" ", "").toUpperCase();
      const setupLabel = [killzone, silverBullet].filter(Boolean).join(" / ") || "Backtest";

      // Data rows start after the header row.
      for (let i = headerRowIdx + 1; i < rows.length; i++) {
        const row = rows[i];
        if (!row || row.length < 3) continue;
        const sn = num(row[1]); // S/N
        const position = parsePosition(str(row[2])); // Position
        const daySerial = num(row[3]); // Day
        const startFrac = num(row[4]); // Start Time (fractional)
        const endFrac = num(row[5]); // End Time
        const url = str(row[6]); // TradingView URL
        const risk = num(row[7]); // Risk (R)
        const reward = num(row[8]); // Reward (R achieved)
        const pct = num(row[9]); // %
        const outcomeRaw = str(row[10]); // W/L/BE
        const notes = str(row[11]); // Notes

        // Skip empty rows (no S/N, no position, no outcome).
        if (sn == null && !position && !outcomeRaw) continue;

        const outcome = parseOutcome(outcomeRaw);
        const isTrade = position !== "none" && outcome !== "skipped";

        // "No Trade" rows are discipline notes, not trades. Skip them so they
        // do not become phantom open positions in the journal.
        if (!isTrade) {
          skipped.push({ sheet: sheetName, sn, reason: "No Trade row" });
          continue;
        }

        // Compute open/close times from Excel serials.
        let openTime: Date | null = null;
        let closeTime: Date | null = null;
        if (daySerial != null) {
          const dayMs = Math.floor(daySerial) * 86400 * 1000;
          const startMs = startFrac != null ? (startFrac % 1) * 86400 * 1000 : 0;
          const endMs = endFrac != null ? (endFrac % 1) * 86400 * 1000 : startMs;
          openTime = new Date(Date.UTC(1899, 11, 30) + dayMs + startMs);
          closeTime = new Date(Date.UTC(1899, 11, 30) + dayMs + endMs);
        }

        // R-multiple: reward is the R achieved (e.g. 2.5 means +2.5R on a win).
        // For losses, risk is the R lost (e.g. -1R); for BE, 0.
        let rMultiple: number | null = null;
        if (outcome === "win") rMultiple = reward;
        else if (outcome === "loss") rMultiple = risk != null ? -Math.abs(risk) : -1;
        else if (outcome === "breakeven") rMultiple = 0;

        const noteWithUrl = notes + (url ? `\n\nChart: ${url}` : "");
        // The sheet gives % return, not dollars. Keep them apart: pctReturn
        // holds the %, and netProfit stays empty (no dollar figure exists).
        const resolvedOpen = openTime ?? new Date();

        const trade = await db.trade.create({
          data: {
            ticket: Date.now() % 1000000000 + imported.length,
            symbol,
            direction: position === "sell" ? "sell" : "buy",
            lots: 0, // not in this journal format — R-based, not lot-based
            openPrice: 0, // not recorded — qualitative journal
            sl: null,
            tp: null,
            closePrice: null,
            netProfit: null,
            pctReturn: pct,
            rMultiple,
            status: "closed",
            session: detectSession(resolvedOpen),
            setup: setupLabel,
            notes: noteWithUrl || null,
            emotion: null,
            mistakes: outcome === "loss" ? "Review notes" : null,
            rating: outcome === "win" ? 4 : outcome === "loss" ? 2 : 3,
            openTime: resolvedOpen,
            closeTime: closeTime ?? resolvedOpen,
          },
        });
        imported.push({ sheet: sheetName, sn, symbol, position, outcome, rMultiple, tradeId: trade.id });
      }
    }

    return NextResponse.json({
      ok: true,
      imported: imported.length,
      skipped: skipped.length,
      skippedDetails: skipped,
      trades: imported,
    });
  } catch (e: unknown) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : "import failed" },
      { status: 500 }
    );
  }
}
