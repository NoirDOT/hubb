// ─── Prisma persistence layer for the macro engine ──────────────────────────
//
// Exposes:
//   saveMacroSnapshot(payload, source)  — upsert to QmMacroSnapshot id="current"
//                                          AND append to QmMacroSnapshotHistory
//   getMacroSnapshot()                  — read + JSON.parse the latest payload
//   getMacroSnapshotHistory(limit)      — read the last N historical snapshots
//   getMacroRegimeShifts(lookbackDays)  — detect regime-label changes
//   saveMacroRun(run)                   — create a new QmMacroRun row
//   updateMacroRun(id, updates)         — patch a QmMacroRun row by id

import { db } from "@/lib/db";
import type { MacroDataPayload } from "./types";
import { upsertMacroEvent } from "./event-store";

const SNAPSHOT_ID = "current";

/**
 * Save the latest macro payload.
 *
 * Writes to TWO tables:
 *   1. `QmMacroSnapshot` (id="current") — upserted singleton for fast UI reads.
 *   2. `QmMacroSnapshotHistory` — append-only row preserving the full time-series.
 *
 * The two writes are independent (not in a transaction) because the history
 * row is a "nice to have" for regime-shift analysis — if it fails, we still
 * want the singleton to update so the UI keeps working. Errors on the history
 * write are logged but never thrown.
 */
export async function saveMacroSnapshot(
  payload: MacroDataPayload,
  source: "live" | "sample"
): Promise<void> {
  try {
    const payloadStr = JSON.stringify(payload);
    const vix = payload.regime?.vix ?? null;
    const hyOas = payload.regime?.hy_oas ?? null;
    const regimeLabel = payload.regime?.regime_label ?? null;
    const now = new Date();

    // 1. Upsert the singleton (fast-read pointer for the UI).
    await db.qmMacroSnapshot.upsert({
      where: { id: SNAPSHOT_ID },
      create: {
        id: SNAPSHOT_ID,
        payload: payloadStr,
        source,
        vix,
        hyOas,
        regimeLabel,
        generatedAt: now,
      },
      update: {
        payload: payloadStr,
        source,
        vix,
        hyOas,
        regimeLabel,
        generatedAt: now,
      },
    });

    // 2. Append to history (never overwritten — full time-series preserved).
    try {
      await db.qmMacroSnapshotHistory.create({
        data: {
          payload: payloadStr,
          source,
          vix,
          hyOas,
          regimeLabel,
          generatedAt: now,
        },
      });
    } catch (histErr: any) {
      // History write failure is non-fatal — log and move on.
      console.warn(
        `  [PERSIST] snapshot history append failed (non-fatal): ${histErr?.message || histErr}`
      );
    }

    // 2b. Upsert calendar events into QmMacroEvent (UTC-stamped consensus).
    // Non-fatal: a failure here must not break the snapshot save.
    try {
      const calendar: any[] = Array.isArray(payload?.calendar) ? payload.calendar : [];
      for (const ev of calendar) {
        await upsertMacroEvent(ev, now, source);
      }
    } catch (evErr: any) {
      console.warn(
        `  [PERSIST] event upsert failed (non-fatal): ${evErr?.message || evErr}`
      );
    }

    // 3. Opportunistic retention — keep only the last 500 history rows (~500
    // macro runs worth of regime history at one run/day). Older rows are
    // pruned silently. This caps the table at ~50MB worst case.
    try {
      const oldRows = await db.qmMacroSnapshotHistory.findMany({
        orderBy: { generatedAt: "desc" },
        skip: 500,
        take: 200,
        select: { id: true },
      });
      if (oldRows.length > 0) {
        await db.qmMacroSnapshotHistory.deleteMany({
          where: { id: { in: oldRows.map((r) => r.id) } },
        });
      }
    } catch (pruneErr: any) {
      console.warn(
        `  [PERSIST] snapshot history prune failed (non-fatal): ${pruneErr?.message || pruneErr}`
      );
    }

    console.log(
      `  [PERSIST] snapshot saved (source=${source}, regime=${regimeLabel}, vix=${vix})`
    );
  } catch (e: unknown) {
    console.error(`  [PERSIST] saveMacroSnapshot failed: ${(e instanceof Error ? e.message : String(e))}`);
  }
}

/**
 * Read the latest macro snapshot from Prisma and JSON.parse the payload.
 * Returns `null` if the snapshot row doesn't exist (first-time users).
 *
 * The returned object includes the DB-level `source` ("live" | "sample") and
 * `generatedAt` (when the row was last written) so the UI can show whether
 * the data is simulated or live, and how old it is.
 */
export async function getMacroSnapshot(): Promise<MacroDataPayload | null> {
  try {
    const row = await db.qmMacroSnapshot.findUnique({
      where: { id: SNAPSHOT_ID },
    });
    if (!row) return null;
    try {
      const payload = JSON.parse(row.payload) as MacroDataPayload;
      // Surface the DB-level source + generatedAt so consumers can show
      // "Sample data · 5m ago" vs "Live data · 2h ago".
      payload._source = row.source as "live" | "sample";
      payload._generatedAt = row.generatedAt.toISOString();
      return payload;
    } catch {
      console.warn("  [PERSIST] snapshot payload not valid JSON — ignoring");
      return null;
    }
  } catch (e: unknown) {
    console.error(`  [PERSIST] getMacroSnapshot failed: ${(e instanceof Error ? e.message : String(e))}`);
    return null;
  }
}

/**
 * Lightweight historical snapshot row (no payload — use getMacroSnapshotHistory
 * with `includePayload: true` if you need the full blob).
 */
export interface MacroSnapshotHistoryEntry {
  id: string;
  generatedAt: Date;
  source: string;
  vix: number | null;
  hyOas: number | null;
  regimeLabel: string | null;
  payload?: MacroDataPayload;
}

/**
 * Read the last N historical macro snapshots (newest first).
 *
 * Use this for regime-shift detection and time-series visualizations. Pass
 * `includePayload: true` to get the full macro blob on each row (heavier —
 * only do this when you actually need the historical payload, e.g. to
 * reconstruct what the yield curve looked like N runs ago).
 */
export async function getMacroSnapshotHistory(
  limit = 50,
  includePayload = false
): Promise<MacroSnapshotHistoryEntry[]> {
  try {
    const rows = await db.qmMacroSnapshotHistory.findMany({
      orderBy: { generatedAt: "desc" },
      take: Math.min(Math.max(limit, 1), 500),
      select: {
        id: true,
        generatedAt: true,
        source: true,
        vix: true,
        hyOas: true,
        regimeLabel: true,
        ...(includePayload ? { payload: true } : {}),
      },
    });
    return rows.map((r) => {
      const entry: MacroSnapshotHistoryEntry = {
        id: r.id,
        generatedAt: r.generatedAt,
        source: r.source,
        vix: r.vix,
        hyOas: r.hyOas,
        regimeLabel: r.regimeLabel,
      };
      if (includePayload && typeof (r as any).payload === "string") {
        try {
          entry.payload = JSON.parse((r as any).payload) as MacroDataPayload;
        } catch {
          // ignore parse errors on individual historical rows
        }
      }
      return entry;
    });
  } catch (e: unknown) {
    console.error(`  [PERSIST] getMacroSnapshotHistory failed: ${(e instanceof Error ? e.message : String(e))}`);
    return [];
  }
}

/**
 * Detect regime-label shifts within the last `lookbackDays` days.
 *
 * Returns an array of `{ at, from, to }` entries — one per detected shift.
 * Useful for surfacing "Regime shifted from Risk-On → Risk-Off 3 days ago"
 * in the UI, and for the hypothesis-graph to tag strategy failures with
 * the active regime at test time.
 */
export async function getMacroRegimeShifts(
  lookbackDays = 30
): Promise<Array<{ at: Date; from: string | null; to: string | null }>> {
  try {
    const since = new Date(Date.now() - lookbackDays * 24 * 60 * 60 * 1000);
    const rows = await db.qmMacroSnapshotHistory.findMany({
      where: { generatedAt: { gte: since } },
      orderBy: { generatedAt: "asc" },
      select: { generatedAt: true, regimeLabel: true },
      take: 500,
    });
    const shifts: Array<{ at: Date; from: string | null; to: string | null }> = [];
    let prev: string | null = null;
    for (const r of rows) {
      const label = r.regimeLabel;
      if (label !== prev) {
        if (prev !== null || shifts.length > 0) {
          // Skip the very first row (it's the starting state, not a shift).
          shifts.push({ at: r.generatedAt, from: prev, to: label });
        }
        prev = label;
      }
    }
    return shifts;
  } catch (e: unknown) {
    console.error(`  [PERSIST] getMacroRegimeShifts failed: ${(e instanceof Error ? e.message : String(e))}`);
    return [];
  }
}

// ─── QmMacroRun helpers ─────────────────────────────────────────────────────

export interface QmMacroRunInput {
  pipeline: string;
  fredApiKeyPresent: boolean;
  status?: string;
  articlesProcessed?: number;
  cotRowsFetched?: number;
  newsItemsFetched?: number;
  calendarEvents?: number;
  pairsTested?: number;
  featuresTested?: number;
  combosTested?: number;
  durationMs?: number;
  error?: string | null;
}

/**
 * Create a new macro run record with status="running". Returns its id.
 */
export async function saveMacroRun(run: QmMacroRunInput): Promise<string> {
  try {
    const row = await db.qmMacroRun.create({
      data: {
        pipeline: run.pipeline,
        fredApiKeyPresent: run.fredApiKeyPresent,
        status: run.status ?? "running",
        articlesProcessed: run.articlesProcessed ?? 0,
        cotRowsFetched: run.cotRowsFetched ?? 0,
        newsItemsFetched: run.newsItemsFetched ?? 0,
        calendarEvents: run.calendarEvents ?? 0,
        pairsTested: run.pairsTested ?? 0,
        featuresTested: run.featuresTested ?? 0,
        combosTested: run.combosTested ?? 0,
      },
    });
    return row.id;
  } catch (e: unknown) {
    console.error(`  [PERSIST] saveMacroRun failed: ${(e instanceof Error ? e.message : String(e))}`);
    return "";
  }
}

export interface QmMacroRunUpdate {
  status?: string;
  articlesProcessed?: number;
  cotRowsFetched?: number;
  newsItemsFetched?: number;
  calendarEvents?: number;
  pairsTested?: number;
  featuresTested?: number;
  combosTested?: number;
  durationMs?: number;
  error?: string | null;
  finishedAt?: Date;
}

/**
 * Update a macro run row by id (used to mark success / failure at end).
 */
export async function updateMacroRun(
  id: string,
  updates: QmMacroRunUpdate
): Promise<void> {
  if (!id) return;
  try {
    await db.qmMacroRun.update({
      where: { id },
      data: {
        ...(updates.status !== undefined ? { status: updates.status } : {}),
        ...(updates.articlesProcessed !== undefined
          ? { articlesProcessed: updates.articlesProcessed }
          : {}),
        ...(updates.cotRowsFetched !== undefined
          ? { cotRowsFetched: updates.cotRowsFetched }
          : {}),
        ...(updates.newsItemsFetched !== undefined
          ? { newsItemsFetched: updates.newsItemsFetched }
          : {}),
        ...(updates.calendarEvents !== undefined
          ? { calendarEvents: updates.calendarEvents }
          : {}),
        ...(updates.pairsTested !== undefined
          ? { pairsTested: updates.pairsTested }
          : {}),
        ...(updates.featuresTested !== undefined
          ? { featuresTested: updates.featuresTested }
          : {}),
        ...(updates.combosTested !== undefined
          ? { combosTested: updates.combosTested }
          : {}),
        ...(updates.durationMs !== undefined
          ? { durationMs: updates.durationMs }
          : {}),
        ...(updates.error !== undefined ? { error: updates.error } : {}),
        finishedAt: updates.finishedAt ?? new Date(),
      },
    });
  } catch (e: unknown) {
    console.error(`  [PERSIST] updateMacroRun failed: ${(e instanceof Error ? e.message : String(e))}`);
  }
}
