// src/app/api/import/route.ts

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

/* ── helpers ─────────────────────────────────────────────────── */

function cleanNum(val: string | undefined): number {
  if (!val || val.trim() === "") return 0;
  // MT5 uses spaces as thousand separators: "7 228.90", "- 8.30", "1 608.66"
  // Also handles minus with space: "- 8.30"
  const cleaned = val.replace(/\s/g, "").replace(/,/g, "");
  const n = parseFloat(cleaned);
  return isNaN(n) ? 0 : n;
}

function cleanNumOrNull(val: string | undefined): number | null {
  if (!val || val.trim() === "") return null;
  const cleaned = val.replace(/\s/g, "").replace(/,/g, "");
  const n = parseFloat(cleaned);
  return isNaN(n) ? null : n;
}

function parseMT5Date(raw: string | undefined): Date | null {
  if (!raw || raw.trim() === "") return null;
  // MT5: "2026.05.05 12:02:04" → "2026-05-05 12:02:04"
  const normalized = raw.trim().replace(/(\d{4})\.(\d{2})\.(\d{2})/, "$1-$2-$3");
  const d = new Date(normalized);
  return isNaN(d.getTime()) ? null : d;
}

function splitCSVLine(line: string, delim = ","): string[] {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;
  for (const ch of line) {
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === delim && !inQuotes) {
      result.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  result.push(current);
  return result;
}

// MT5 history exports are tab-separated (or semicolon on some builds),
// not comma-separated. Splitting those rows on commas gives one cell per
// row, so every row fails the buy/sell check and nothing is imported.
// Pick the separator that the header row actually uses.
function detectDelimiter(csv: string): string {
  const lines = csv.replace(/^\uFEFF/, "").split(/\r?\n/);
  const candidate =
    lines.find((l) => {
      const s = l.toLowerCase();
      return s.includes("symbol") && (s.includes("position") || s.includes("ticket") || s.includes("instrument"));
    }) ?? lines.find((l) => l.trim()) ?? "";
  const count = (d: string) => (candidate.split(d).length - 1);
  const best = ["\t", ";", ","].reduce((a, b) => (count(b) > count(a) ? b : a), ",");
  return count(best) > 0 ? best : ",";
}

function detectSession(date: Date): string {
  // Caught in AUDIT-EDGELOG: hour 22 UTC fell through to "London" (London
  // closed at 16:00 UTC). The conditions overlap and h=22 only matches the
  // NY check (h >= 13 && h < 22) at h=21, then at h=22 it falls through.
  // Reordered to be explicit + non-overlapping, with the correct label.
  const h = date.getUTCHours();
  // Sydney: 22:00–07:00 UTC (overlaps Asia — we pick Asia for the overlap
  // since most users will be on Asian pairs, not AUD pairs).
  // Asia:   00:00–07:00 UTC (Tokyo open 00:00 UTC)
  // London: 07:00–16:00 UTC (London open 07:00, close 16:00)
  // NY:     13:00–22:00 UTC (NY open 13:00, close 22:00)
  // London/NY overlap 13:00–16:00 → label "London" (earlier session)
  // NY-only: 16:00–22:00
  // Asia-only: 00:00–07:00
  // Gap: 22:00–24:00 → NY just closed, Asia not yet open → "Asia" (Sydney
  // opens 22:00 UTC, which is the Asian session's de-facto start)
  if (h >= 7 && h < 16) return "London";
  if (h >= 16 && h < 22) return "New York";
  if (h >= 0 && h < 7) return "Asia";
  if (h >= 22) return "Asia"; // Sydney/Tokyo pre-open — Asian session
  return "London"; // unreachable, but TypeScript prefers it
}

/* ── MT5 Positions parser ────────────────────────────────────── */

interface ParsedTrade {
  ticket: number;
  symbol: string;
  direction: "buy" | "sell";
  lots: number;
  openPrice: number;
  closePrice: number | null;
  sl: number | null;
  tp: number | null;
  profit: number;
  commission: number;
  swap: number;
  netProfit: number;
  rMultiple: number | null; // risk-adjusted return: (PnL / risk). null when stopLoss missing/zero or trade open.
  openTime: Date;
  closeTime: Date | null;
  status: "open" | "closed";
  session: string | null;
  book?: string | null; // account label stamped on by the import screen
}

/**
 * Compute the R-multiple of a parsed trade.
 *
 *   For BUY:  rMultiple = (closePrice - openPrice) / |openPrice - stopLoss|
 *   For SELL: rMultiple = (openPrice - closePrice) / |openPrice - stopLoss|
 *
 * Returns null when:
 *   - stopLoss is missing or zero (no risk denominator)
 *   - closePrice is missing (open trade, not yet closed)
 *   - |openPrice - stopLoss| is zero (degenerate trade, division by zero)
 *
 * The Trade.rMultiple column is Float? (nullable). The Prisma create/update
 * paths accept `number | null`, so this helper's return type lines up.
 */
function computeRMultiple(trade: ParsedTrade): number | null {
  if (trade.sl == null || trade.sl === 0) return null;
  if (trade.closePrice == null) return null; // open trade
  const risk = Math.abs(trade.openPrice - trade.sl);
  if (risk === 0) return null; // degenerate: stop equals entry
  if (trade.direction === "buy") {
    return (trade.closePrice - trade.openPrice) / risk;
  }
  return (trade.openPrice - trade.closePrice) / risk;
}

function parseMT5Positions(csv: string, delim = ","): ParsedTrade[] {
  // Remove BOM if present and normalize line endings
  const cleaned = csv.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = cleaned.split('\n');
  const trades: ParsedTrade[] = [];

  // Find the "Positions" header row and "Orders" section boundary
  let headerRowIdx = -1;
  let dataStartIdx = -1;
  let ordersIdx = lines.length; // default: end of file

  for (let i = 0; i < lines.length; i++) {
    const low = lines[i].toLowerCase().trim();

    // Find Positions section header row (contains "time" and "position" and "symbol")
    if (
      headerRowIdx < 0 &&
      low.includes("time") &&
      (low.includes("position") || low.includes("ticket")) &&
      low.includes("symbol")
    ) {
      headerRowIdx = i;
      dataStartIdx = i + 1;
      continue;
    }

    // Find Orders section (stop parsing positions here)
    if (low.startsWith("orders") || low.startsWith('"orders')) {
      ordersIdx = i;
      break;
    }

    // Also check for "Deals" section
    if (low.startsWith("deals") || low.startsWith('"deals')) {
      ordersIdx = i;
      break;
    }
    
    // Check for "Balance", "Summary" or other non-position sections
    if ((low.startsWith("balance") || low.startsWith("summary") || low.startsWith("total")) && 
        headerRowIdx >= 0) {
      ordersIdx = i;
      break;
    }
  }

  if (headerRowIdx < 0) return trades;

  // Parse the header to get column indices
  const headerCells = splitCSVLine(lines[headerRowIdx], delim).map((h) =>
    h.toLowerCase().trim().replace(/\s+/g, "")
  );

  // Build column index map — try many aliases
  const colIdx = (aliases: string[]): number => {
    for (const a of aliases) {
      const idx = headerCells.findIndex((h) => h === a || h.includes(a));
      if (idx >= 0) return idx;
    }
    return -1;
  };

  const iTime = colIdx(["time"]); // first "time" column = open time
  const iPosition = colIdx(["position", "ticket"]);
  const iSymbol = colIdx(["symbol"]);
  const iType = colIdx(["type", "direction"]);
  const iVolume = colIdx(["volume", "lots", "size"]);
  const iPrice = colIdx(["price"]); // first "price" = open price
  const iSL = colIdx(["s/l", "sl", "stoploss"]);
  const iTP = colIdx(["t/p", "tp", "takeprofit"]);
  const iCloseTime = -1; // will be calculated as second "time" column
  const iClosePrice = -1; // will be calculated as second "price" column
  const iCommission = colIdx(["commission", "comm"]);
  const iSwap = colIdx(["swap"]);
  const iProfit = colIdx(["profit"]);

  // Find second "time" and second "price" columns (close time / close price)
  let timeCount = 0;
  let priceCount = 0;
  let iCloseTimeActual = -1;
  let iClosePriceActual = -1;
  for (let c = 0; c < headerCells.length; c++) {
    if (headerCells[c] === "time" || headerCells[c].includes("time")) {
      timeCount++;
      if (timeCount === 2) iCloseTimeActual = c;
    }
    if (headerCells[c] === "price" || headerCells[c].includes("price")) {
      priceCount++;
      if (priceCount === 2) iClosePriceActual = c;
    }
  }

  // Parse data rows
  for (let i = dataStartIdx; i < ordersIdx; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith(",") || line.startsWith('"') && line.endsWith(',,')) continue;

    const cells = splitCSVLine(line, delim);
    if (cells.length < 8) continue;

    // Get the type and validate
    const typeRaw = (cells[iType] || "").trim().toLowerCase();
    if (typeRaw !== "buy" && typeRaw !== "sell") continue;

    // Get ticket
    const ticketRaw = cells[iPosition]?.trim() || "";
    const ticket = parseInt(ticketRaw.replace(/\s/g, "")) || 0;
    if (ticket === 0) continue;

    // Get times
    const openTime = parseMT5Date(cells[iTime >= 0 ? iTime : 0]);
    const closeTime = parseMT5Date(
      iCloseTimeActual >= 0 ? cells[iCloseTimeActual] : undefined
    );

    if (!openTime) continue;

    // Get prices — use cleanNum to strip MT5 spaces
    const symbol = (cells[iSymbol] || "UNKNOWN").trim();
    const lots = cleanNum(cells[iVolume >= 0 ? iVolume : 4]);
    const openPrice = cleanNum(cells[iPrice >= 0 ? iPrice : 5]);
    const closePrice = cleanNumOrNull(
      cells[iClosePriceActual >= 0 ? iClosePriceActual : 9]
    );
    const sl = cleanNumOrNull(cells[iSL >= 0 ? iSL : 6]);
    const tp = cleanNumOrNull(cells[iTP >= 0 ? iTP : 7]);
    const commission = cleanNum(cells[iCommission >= 0 ? iCommission : 10]);
    const swap = cleanNum(cells[iSwap >= 0 ? iSwap : 11]);
    const profit = cleanNum(cells[iProfit >= 0 ? iProfit : 12]);
    const netProfit = profit + commission + swap;

    if (openPrice === 0) continue;

    const trade: ParsedTrade = {
      ticket,
      symbol,
      direction: typeRaw as "buy" | "sell",
      lots,
      openPrice,
      closePrice,
      sl,
      tp,
      profit,
      commission,
      swap,
      netProfit,
      rMultiple: null, // computed below
      openTime,
      closeTime,
      status: closeTime ? "closed" : "open",
      session: detectSession(openTime),
    };
    trade.rMultiple = computeRMultiple(trade);
    trades.push(trade);
  }

  return trades;
}

/* ── Generic CSV parser ──────────────────────────────────────── */

function parseGenericCSV(csv: string, delim = ","): ParsedTrade[] {
  const lines = csv.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return [];

  const header = splitCSVLine(lines[0], delim).map((h) =>
    h.toLowerCase().trim().replace(/\s+/g, "")
  );

  const idx = (names: string[]): number => {
    for (const n of names) {
      const i = header.findIndex((h) => h === n || h.includes(n));
      if (i >= 0) return i;
    }
    return -1;
  };

  const iTicket = idx(["ticket", "position"]);
  const iOpenTime = idx(["opentime", "open_time"]);
  const iType = idx(["type", "direction"]);
  const iVolume = idx(["volume", "lots", "lot"]);
  const iSymbol = idx(["symbol"]);
  const iPriceOpen = idx(["priceopen", "openprice", "entry", "price"]);
  const iSL = idx(["sl", "stoploss"]);
  const iTP = idx(["tp", "takeprofit"]);
  const iPriceClose = idx(["priceclose", "closeprice", "exit"]);
  const iCloseTime = idx(["closetime", "close_time"]);
  const iProfit = idx(["profit", "p&l", "pnl"]);
  const iComm = idx(["commission", "comm"]);
  const iSwap = idx(["swap"]);

  const trades: ParsedTrade[] = [];
  for (let i = 1; i < lines.length; i++) {
    const c = splitCSVLine(lines[i], delim);
    if (c.length < 3) continue;

    const ticketRaw = c[iTicket]?.trim() || "";
    const ticket = parseInt(ticketRaw.replace(/\s/g, "")) || 0;
    if (ticket === 0) continue;

    let typeRaw = (c[iType] || "").trim().toLowerCase();
    if (typeRaw === "long") typeRaw = "buy";
    if (typeRaw === "short") typeRaw = "sell";
    if (typeRaw !== "buy" && typeRaw !== "sell") continue;

    const openTimeStr = c[iOpenTime]?.trim();
    const openTime = openTimeStr
      ? parseMT5Date(openTimeStr) || new Date(openTimeStr)
      : null;
    if (!openTime || isNaN(openTime.getTime())) continue;

    const closeTimeStr = c[iCloseTime]?.trim();
    const closeTime = closeTimeStr
      ? parseMT5Date(closeTimeStr) || new Date(closeTimeStr)
      : null;

    const lots = cleanNum(c[iVolume]);
    const openPrice = cleanNum(c[iPriceOpen]);
    if (openPrice === 0) continue;

    const profit = cleanNum(c[iProfit]);
    const commission = cleanNum(c[iComm]);
    const swap = cleanNum(c[iSwap]);

    trades.push({
      ticket,
      symbol: (c[iSymbol] || "UNKNOWN").trim(),
      direction: typeRaw as "buy" | "sell",
      lots,
      openPrice,
      closePrice: cleanNumOrNull(c[iPriceClose]),
      sl: cleanNumOrNull(c[iSL]),
      tp: cleanNumOrNull(c[iTP]),
      profit,
      commission,
      swap,
      netProfit: profit + commission + swap,
      rMultiple: null, // computed below
      openTime,
      closeTime: closeTime && !isNaN(closeTime.getTime()) ? closeTime : null,
      status: closeTime && !isNaN(closeTime.getTime()) ? "closed" : "open",
      session: detectSession(openTime),
    });
  }

  // Backfill rMultiple for each trade using the formula in computeRMultiple.
  // (Generic CSV format has no R-multiple column alias to honor.)
  for (const t of trades) {
    t.rMultiple = computeRMultiple(t);
  }

  return trades;
}

/* ── Trading Journal Parser ───────────────────────────────────── */

/**
 * Read "DD/MM/YYYY" or "DD/MM/YYYY HH:MM(:SS)" as UTC.
 * The rest of this parser reads the date column as day first, so the close
 * time must use the same order. `new Date("01/12/2026")` would read it as
 * January 12 in a US locale.
 */
function parseDmyDateTime(raw: string): Date | null {
  const m = raw.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (!m) return null;
  const [, d, mo, y, hh, mm, ss] = m;
  return new Date(Date.UTC(
    Number(y), Number(mo) - 1, Number(d),
    Number(hh ?? 0), Number(mm ?? 0), Number(ss ?? 0)
  ));
}

function parseTradingJournal(csv: string, delim = ","): ParsedTrade[] {
  // Remove BOM if present and normalize line endings
  const cleaned = csv.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = cleaned.split('\n');
  const trades: ParsedTrade[] = [];

  if (lines.length < 2) return trades;

  // Parse header
  const headerCells = splitCSVLine(lines[0], delim).map((h) =>
    h.toLowerCase().trim().replace(/\s+/g, "")
  );

  // Build column index map for trading journal format
  const colIdx = (aliases: string[]): number => {
    for (const a of aliases) {
      const idx = headerCells.findIndex((h) => h === a || h.includes(a));
      if (idx >= 0) return idx;
    }
    return -1;
  };

  // Trading journal column mappings
  const iTradeId = colIdx(["tradeid", "trade", "id"]);
  const iDate = colIdx(["date"]);
  const iInstrument = colIdx(["instrument", "symbol", "pair"]);
  const iSession = colIdx(["session"]);
  const iDirection = colIdx(["direction", "type", "side"]);
  const iEntryPrice = colIdx(["entryprice", "entry", "open"]);
  const iStopLoss = colIdx(["stoploss", "sl", "stop"]);
  const iTakeProfit = colIdx(["takeprofit", "tp", "target"]);
  const iLotSize = colIdx(["lotsize", "lots", "volume", "size"]);
  const iRisk = colIdx(["risk"]);
  let iExitPrice = colIdx(["exitprice", "exit", "close"]);
  const iCloseTime = colIdx(["closetime", "close_time", "exitdate", "exit_time", "closedate", "dateclosed"]);
  // "close" also matches a "Close Time" header. Never read the time as a price.
  if (iExitPrice >= 0 && iExitPrice === iCloseTime) iExitPrice = -1;
  const iPnL = colIdx(["netprofit/loss($)", "pnl", "netp&l", "profit", "p/l"]);
  const iRR = colIdx(["rr", "riskreward"]);
  const iOutcome = colIdx(["outcome", "result", "tradoutcome"]);
  const iNotes = colIdx(["notes", "execution&psychologynotes", "comment"]);

  // Parse data rows
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    const cells = splitCSVLine(line, delim);
    if (cells.length < Math.max(iEntryPrice, iDirection) + 1) continue;

    // Get trade ID - skip non-numeric or special rows
    const tradeIdRaw = cells[iTradeId]?.trim() || "";
    
    // Skip header-like rows or initial balance rows
    if (tradeIdRaw.toLowerCase() === "initial balance" || 
        tradeIdRaw.toLowerCase() === "trade id" ||
        tradeIdRaw === "") continue;
    
    const ticket = parseInt(tradeIdRaw.replace(/\s/g, "")) || (i + 1);
    
    // Get direction and normalize
    let dirRaw = (cells[iDirection] || "").trim().toLowerCase();
    if (dirRaw === "long" || dirRaw === "buy") dirRaw = "buy";
    else if (dirRaw === "short" || dirRaw === "sell") dirRaw = "sell";
    else continue; // Skip rows without valid direction

    // Parse date (format: DD/MM/YYYY)
    // Caught in AUDIT-EDGELOG: previously used `new Date(year, month, day)`
    // which constructs the date in LOCAL time (midnight local). On UTC+
    // servers, the stored UTC instant shifts to the previous day. Now uses
    // Date.UTC so the date lands at midnight UTC regardless of server TZ.
    const dateStr = cells[iDate]?.trim() || "";
    let openTime: Date | null = null;
    
    if (dateStr) {
      // Try DD/MM/YYYY format first
      const parts = dateStr.split('/');
      if (parts.length === 3) {
        const day = parseInt(parts[0]);
        const month = parseInt(parts[1]) - 1; // JS months are 0-indexed
        const year = parseInt(parts[2]);
        
        if (!isNaN(day) && !isNaN(month) && !isNaN(year)) {
          openTime = new Date(Date.UTC(year, month, day));
          // If invalid date, try other formats
          if (isNaN(openTime.getTime())) {
            openTime = new Date(dateStr);
          }
        }
      } else {
        // Try generic date parsing
        openTime = new Date(dateStr);
      }
    }

    if (!openTime || isNaN(openTime.getTime())) continue;

    // Get prices
    const entryPrice = cleanNum(cells[iEntryPrice]);
    if (entryPrice === 0) continue;

    const exitPrice = cleanNumOrNull(cells[iExitPrice]);
    const sl = cleanNumOrNull(cells[iStopLoss]);
    const tp = cleanNumOrNull(cells[iTakeProfit]);
    const lots = cleanNum(cells[iLotSize]) || 0.1; // Default lot size if not specified
    const pnl = cleanNum(cells[iPnL]);

    // Determine session from data or auto-detect
    const sessionRaw = cells[iSession]?.trim() || "";
    let session: string | null = null;
    if (sessionRaw) {
      const sLower = sessionRaw.toLowerCase();
      if (sLower.includes("london") || sLower.includes("lon")) session = "London";
      else if (sLower.includes("new york") || sLower.includes("ny") || sLower.includes("newyork")) session = "New York";
      else if (sLower.includes("asia") || sLower.includes("tokyo") || sLower.includes("sydney")) session = "Asia";
      else session = sessionRaw;
    } else {
      session = detectSession(openTime);
    }

    // Determine status based on whether we have an exit price.
    // Caught in AUDIT-EDGELOG: previously `exitPrice ? "closed" : "open"` —
    // if exitPrice is `0` (falsy), status becomes "open" while closePrice
    // is 0 (not null). Now checks `!= null` explicitly.
    const status: "open" | "closed" = exitPrice != null ? "closed" : "open";

    // Close time. Read it from a close-time column when the file has one.
    // If there is no such column, fall back to the open time: the trade is
    // closed, but the duration is unknown (better than a fake 60 minutes).
    const closeTimeRaw = iCloseTime >= 0 ? cells[iCloseTime]?.trim() : "";
    let closeTime: Date | null = null;
    if (exitPrice != null) {
      if (closeTimeRaw) {
        const parsed = parseDmyDateTime(closeTimeRaw);
        closeTime = parsed && !isNaN(parsed.getTime()) ? parsed : openTime;
      } else {
        closeTime = openTime;
      }
    }

    // If the user provided an R-multiple column ("rr" / "riskreward"),
    // honor it. Otherwise compute via computeRMultiple from prices + stop.
    const userRRaw = iRR >= 0 ? cells[iRR]?.trim() : "";
    const userR = userRRaw ? cleanNumOrNull(userRRaw) : null;

    const trade: ParsedTrade = {
      ticket,
      symbol: (cells[iInstrument] || "UNKNOWN").trim(),
      direction: dirRaw as "buy" | "sell",
      lots,
      openPrice: entryPrice,
      closePrice: exitPrice,
      sl,
      tp,
      profit: pnl,
      commission: 0, // Not typically in trading journals
      swap: 0,
      netProfit: pnl,
      rMultiple: null, // computed below
      openTime,
      closeTime,
      status,
      session,
    };
    trade.rMultiple = userR != null ? userR : computeRMultiple(trade);
    trades.push(trade);
  }

  return trades;
}

/* ── Detect format ───────────────────────────────────────────── */

function detectFormat(csv: string): "mt5" | "trading-journal" | "generic" {
  // Clean BOM and normalize
  const cleaned = csv.replace(/^\uFEFF/, '');
  const top100 = cleaned.split(/\r?\n/).slice(0, 10).join("\n").toLowerCase();
  const headerLine = cleaned.split(/\r?\n/)[0]?.toLowerCase() || "";
  
  // Check for Trading Journal format FIRST (more specific)
  if (
    headerLine.includes("trade id") && 
    (headerLine.includes("entry price") || headerLine.includes("instrument")) &&
    (headerLine.includes("direction") || headerLine.includes("long") || headerLine.includes("short"))
  ) {
    return "trading-journal";
  }
  
  // MT5 specific markers
  if (
    top100.includes("trade history report") ||
    top100.includes("positions") ||
    (top100.includes("deal") && top100.includes("order")) ||
    top100.includes("account:") ||
    top100.includes("company:")
  ) {
    return "mt5";
  }
  
  // Check for MT5-style date format (YYYY.MM.DD)
  if (/\d{4}\.\d{2}\.\d{2}/.test(top100)) {
    return "mt5";
  }
  
  // Check for MT5 headers
  if (headerLine.includes("ticket") && 
      (headerLine.includes("open time") || headerLine.includes("position")) &&
      headerLine.includes("symbol")) {
    return "mt5";
  }
  
  return "generic";
}

/* ── POST handler ────────────────────────────────────────────── */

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
    const body = await req.json();
    const { csvContent, mode, book } = body as {
      csvContent: string;
      mode: "merge" | "replace";
      book?: string | null;
    };
    // Account label for every trade in this file (e.g. "Prop 2500").
    const bookLabel =
      typeof book === "string" && book.trim() ? book.trim() : null;

    console.log("[Import] Request received:", { 
      hasContent: !!csvContent, 
      contentLength: csvContent?.length,
      mode 
    });

    if (!csvContent || typeof csvContent !== 'string' || csvContent.trim().length === 0) {
      console.log("[Import] Error: No CSV content provided");
      return NextResponse.json(
        { error: "CSV content required. Please paste or upload a CSV/Excel file." },
        { status: 400 }
      );
    }

    // Caught in AUDIT-EDGELOG: no size limit on csvContent. A 100MB CSV
    // would crash the server (JSON body parse + in-memory string ops +
    // Prisma insert loop). Reject payloads > 10MB up front with 413.
    const MAX_CSV_BYTES = 10 * 1024 * 1024; // 10 MB
    if (csvContent.length > MAX_CSV_BYTES) {
      const sizeMb = (csvContent.length / 1024 / 1024).toFixed(1);
      return NextResponse.json(
        {
          error: "CSV content too large (" + sizeMb + " MB). Maximum allowed is 10 MB. Split your file or trim history.",
        },
        { status: 413 }
      );
    }

    // Clean BOM and normalize content
    const cleanedContent = csvContent.replace(/^\uFEFF/, '').trim();
    
    const format = detectFormat(cleanedContent);
    const delim = detectDelimiter(cleanedContent);
    console.log("[Import] Detected format:", format, "delimiter:", JSON.stringify(delim));
    
    let parsed: ParsedTrade[];
    
    try {
      if (format === "trading-journal") {
        parsed = parseTradingJournal(cleanedContent, delim);
        console.log("[Import] Trading journal parser returned:", parsed.length, "trades");
      } else if (format === "mt5") {
        parsed = parseMT5Positions(cleanedContent, delim);
        console.log("[Import] MT5 parser returned:", parsed.length, "trades");
      } else {
        parsed = parseGenericCSV(cleanedContent, delim);
        console.log("[Import] Generic parser returned:", parsed.length, "trades");
      }
    } catch (parseError) {
      console.error("[Import] Parse error:", parseError);
      const parseErrMsg = parseError instanceof Error ? parseError.message : "Unknown parsing error";
      return NextResponse.json(
        { error: "Parse error: " + parseErrMsg },
        { status: 400 }
      );
    }

    if (!parsed.length) {
      console.log("[Import] No trades parsed. First 200 chars of content:", cleanedContent.substring(0, 200));
      const firstLines = cleanedContent.split("\n").slice(0, 5).join("\n");
      const noTradesMsg =
        "No trades could be parsed from your file.\n\n" +
        "Detected format: " + format + "\n\n" +
        "Troubleshooting tips:\n" +
        "- Make sure your file has data rows (not just headers)\n" +
        "- Check that column headers match expected format\n" +
        "- For Trading Journal: Ensure you have Trade ID, Date, Direction, Entry Price columns\n" +
        "- For MT5: Export as CSV from Account History -> Report\n\n" +
        "First few lines of your file:\n" + firstLines;
      return NextResponse.json(
        { error: noTradesMsg },
        { status: 400 }
      );
    }

    if (bookLabel) {
      for (const t of parsed) t.book = bookLabel;
    }

    console.log("[Import] Successfully parsed", parsed.length, "trades. Starting database insert...");

    // Replace mode: wipe only the account this import targets. A book label
    // scopes the wipe to that book; an empty label scopes it to the default
    // book (book null or ""). Other accounts keep their history.
    if (mode === "replace") {
      const scope = bookLabel
        ? { book: bookLabel }
        : { OR: [{ book: null }, { book: "" }] };
      const doomed = await db.trade.findMany({ where: scope, select: { id: true } });
      const ids = doomed.map((t) => t.id);
      if (ids.length) {
        await db.tradeTag.deleteMany({ where: { tradeId: { in: ids } } });
        await db.trade.deleteMany({ where: { id: { in: ids } } });
      }
    }

    let inserted = 0;
    let updated = 0;
    let skipped = 0;
    const errors: string[] = [];

    for (let i = 0; i < parsed.length; i++) {
      const t = parsed[i];
      try {
        if (mode === "merge") {
          const existing = await db.trade.findUnique({
            where: { ticket: t.ticket },
          });
          if (existing) {
            // Update existing trade with new data instead of skipping
            await db.trade.update({
              where: { ticket: t.ticket },
              data: {
                symbol: t.symbol,
                direction: t.direction,
                lots: t.lots,
                openPrice: t.openPrice,
                closePrice: t.closePrice,
                sl: t.sl,
                tp: t.tp,
                profit: t.profit,
                commission: t.commission,
                swap: t.swap,
                netProfit: t.netProfit,
                rMultiple: t.rMultiple,
                openTime: t.openTime,
                closeTime: t.closeTime,
                status: t.status,
                session: t.session,
                ...(bookLabel ? { book: bookLabel } : {}),
              },
            });
            updated++;
            continue;
          }
        }
        
        // Validate required fields before create
        if (!t.symbol || !t.direction || !t.openPrice || !t.openTime) {
          errors.push("Trade " + (i + 1) + ": Missing required field (symbol=" + t.symbol + ", direction=" + t.direction + ", openPrice=" + t.openPrice + ")");
          skipped++;
          continue;
        }

        await db.trade.create({ data: t });
        inserted++;
      } catch (e: unknown) {
        const errorMsg = (e instanceof Error ? e.message : "Unknown error");
        errors.push("Trade " + (i + 1) + " (ticket " + t.ticket + "): " + errorMsg);
        skipped++;
      }
    }

    console.log("[Import] Complete:", { inserted, updated, skipped, total: parsed.length });

    const response = {
      inserted,
      updated,
      skipped,
      total: parsed.length,
      mode,
      book: bookLabel,
      format: format === "mt5" ? "MT5 Trade History" : 
             format === "trading-journal" ? "Trading Journal" : "Generic CSV",
      ...(errors.length > 0 && { errors: errors.slice(0, 10) }) // Include first 10 errors for debugging
    };
    
    return NextResponse.json(response);
  } catch (e: unknown) {
    console.error("Import error:", e);
    return NextResponse.json(
      { error: (e instanceof Error ? e.message : "Import failed") },
      { status: 500 }
    );
  }
}