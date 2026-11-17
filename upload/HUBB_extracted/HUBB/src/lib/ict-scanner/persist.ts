// ─── ICT Scanner persistence layer ──────────────────────────────────────────
//
// Wraps the Prisma `QfIctScan` + `QfIctSignal` + `QfIctLatestScan` models.
// Each scan produces one `QfIctScan` row + N `QfIctSignal` child rows.
// The singleton `QfIctLatestScan(id="current")` row points to the most
// recent scan id so `GET /api/ict-scanner` returns fast without ORDER BY.
//
// Mirrors the Python `ICTSwarmAgent._save_state()` + `agent_state.json`
// pattern from `ict_agent.py`.

import { db } from "@/lib/db";
import type {
  IctKillzone,
  IctScanConfig,
  IctScanResult,
  IctSignal,
} from "@/types/ict-scanner";

const LATEST_ID = "current";

// ─── Write helpers ────────────────────────────────────────────────────────

/**
 * Persist a fresh scan + all its signals, and update the latest-scan
 * pointer. Returns the new scan id (cuid). Never throws — on error,
 * logs and returns "".
 */
export async function saveScanResult(
  scan: IctScanResult
): Promise<string> {
  try {
    const configJson = JSON.stringify(scan.config ?? {});
    const signalsBySymbolJson = JSON.stringify(scan.signalsBySymbol ?? {});

    const created = await db.qfIctScan.create({
      data: {
        timestamp: new Date(scan.timestamp),
        timeframe: scan.timeframe,
        killzone: scan.killzone,
        symbolsScanned: scan.symbolsScanned,
        strategiesChecked: scan.strategiesChecked,
        totalSignals: scan.totalSignals,
        configJson,
        signalsBySymbolJson,
        source: scan.source,
        signals: {
          create: scan.signals.map((s) => signalToCreateInput(s)),
        },
      },
      include: { signals: true },
    });

    // Update the singleton pointer to the latest scan id
    await db.qfIctLatestScan.upsert({
      where: { id: LATEST_ID },
      create: { id: LATEST_ID, scanId: created.id, updatedAt: new Date() },
      update: { scanId: created.id, updatedAt: new Date() },
    });

    console.log(
      `  [ICT-PERSIST] scan ${created.id} saved — ${scan.totalSignals} signals, source=${scan.source}`
    );
    return created.id;
  } catch (e: unknown) {
    console.error(`  [ICT-PERSIST] saveScanResult failed: ${(e instanceof Error ? e.message : String(e))}`);
    return "";
  }
}

function signalToCreateInput(s: IctSignal) {
  return {
    timestamp: new Date(s.timestamp ?? Date.now()),
    symbol: s.symbol ?? "",
    strategyId: s.strategyId ?? "",
    // Use the human-readable strategy name (s.strategy or s.strategyName),
    // not the strategyId. Previously this wrote `s.strategyId` into the
    // strategyName column, so every persisted signal lost its strategy
    // label (the DB column ended up with a slug like 'ob_rejection'
    // instead of 'Order Block Rejection'). See worklog for details.
    strategyName: (s.strategy || s.strategyName || s.strategyId) ?? "",
    direction: s.direction,
    entry: s.entry,
    stopLoss: s.sl,
    takeProfit: s.tp,
    rr: s.rr,
    confidence: s.confidence,
    reason: s.reason,
    timeframe: s.timeframe,
    killzone: s.killzone,
  } as any;
}

// ─── Read helpers ─────────────────────────────────────────────────────────

/**
 * Load the most-recent scan (via the singleton latest-pointer) and all
 * its signals. Returns `null` if no scan has ever been run.
 */
export async function getLatestScan(): Promise<IctScanResult | null> {
  try {
    const latest = await db.qfIctLatestScan.findUnique({
      where: { id: LATEST_ID },
    });
    if (!latest?.scanId) return null;
    return await getScanById(latest.scanId);
  } catch (e: unknown) {
    console.error(`  [ICT-PERSIST] getLatestScan failed: ${(e instanceof Error ? e.message : String(e))}`);
    return null;
  }
}

/**
 * Load a single scan + its signals by id. Returns null if not found.
 */
export async function getScanById(id: string): Promise<IctScanResult | null> {
  try {
    const row = await db.qfIctScan.findUnique({
      where: { id },
      include: { signals: true },
    });
    if (!row) return null;

    let config: IctScanConfig = {};
    try {
      config = JSON.parse(row.configJson) as IctScanConfig;
    } catch {
      config = {};
    }
    let signalsBySymbol: Record<string, number> = {};
    try {
      signalsBySymbol = JSON.parse(row.signalsBySymbolJson) as Record<
        string,
        number
      >;
    } catch {
      signalsBySymbol = {};
    }

    return {
      id: row.id,
      timestamp: row.timestamp.toISOString(),
      timeframe: row.timeframe,
      symbolsScanned: row.symbolsScanned,
      strategiesChecked: row.strategiesChecked,
      totalSignals: row.totalSignals,
      signals: row.signals.map(signalRowToSignal),
      config,
      killzone: row.killzone as IctKillzone,
      signalsBySymbol,
      source: row.source as "live" | "sample",
    };
  } catch (e: unknown) {
    console.error(`  [ICT-PERSIST] getScanById failed: ${(e instanceof Error ? e.message : String(e))}`);
    return null;
  }
}

function signalRowToSignal(row: {
  timestamp: Date;
  symbol: string;
  strategyId: string;
  strategyName: string;
  direction: string;
  entry: number;
  stopLoss: number;
  takeProfit: number;
  rr: number;
  confidence: number;
  reason: string;
  timeframe: string;
  killzone: string;
}): IctSignal {
  return {
    timestamp: row.timestamp.toISOString(),
    symbol: row.symbol,
    strategy: row.strategyName,
    strategyId: row.strategyId,
    direction: row.direction as IctSignal["direction"],
    entry: row.entry,
    sl: row.stopLoss,
    tp: row.takeProfit,
    rr: row.rr,
    confidence: row.confidence,
    reason: row.reason,
    timeframe: row.timeframe,
    killzone: row.killzone as IctKillzone,
  };
}

/**
 * List the N most-recent scans (without signals — for history views).
 */
export async function listRecentScans(limit = 20) {
  try {
    const rows = await db.qfIctScan.findMany({
      orderBy: { timestamp: "desc" },
      take: limit,
    });
    return rows.map((r) => ({
      id: r.id,
      timestamp: r.timestamp.toISOString(),
      timeframe: r.timeframe,
      killzone: r.killzone,
      symbolsScanned: r.symbolsScanned,
      strategiesChecked: r.strategiesChecked,
      totalSignals: r.totalSignals,
      source: r.source,
    }));
  } catch (e: unknown) {
    console.error(`  [ICT-PERSIST] listRecentScans failed: ${(e instanceof Error ? e.message : String(e))}`);
    return [];
  }
}
