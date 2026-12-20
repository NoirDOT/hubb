// ─── Daily rate path log: DGS2, DGS10, DFII10 and the SOFR-implied proxy ────
//
// Logged once a day so the change in the expectation path after each event can
// be measured. The two sources are free:
//   - FRED daily series DGS2 (2Y nominal), DGS10 (10Y nominal), DFII10 (10Y real)
//   - SOFR futures proxy from implied-path.ts (USD only, delayed)
//
// One row per UTC day, upserted by dateKey.

import { db } from "@/lib/db";
import { fetchImpliedPathProxy } from "./implied-path";
import { eventCodeFor } from "./event-store";

const FRED_OBS = "https://api.stlouisfed.org/fred/series/observations";
const TIMEOUT_MS = 20000;

export async function fetchFredLatest(
  seriesId: string
): Promise<{ date: string; value: number } | null> {
  const apiKey = process.env.FRED_API_KEY;
  if (!apiKey) return null;
  const start = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const url =
    `${FRED_OBS}?series_id=${encodeURIComponent(seriesId)}` +
    `&observation_start=${start}&sort_order=desc&limit=5` +
    `&api_key=${encodeURIComponent(apiKey)}&file_type=json`;
  try {
    const res = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "MacroBiasBot/1.0" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      console.warn(`  [RATE-PATH] FRED ${seriesId} HTTP ${res.status}`);
      return null;
    }
    const json: any = await res.json();
    const rows: Array<{ date: string; value: string }> = json?.observations ?? [];
    for (const r of rows) {
      if (r.value && r.value !== ".") {
        const v = Number(r.value);
        if (Number.isFinite(v)) return { date: r.date, value: v };
      }
    }
    return null;
  } catch (e: unknown) {
    console.warn(
      `  [RATE-PATH] FRED ${seriesId} failed: ${e instanceof Error ? e.message : String(e)}`
    );
    return null;
  }
}

export async function syncRatePath(): Promise<{
  dateKey: string;
  dgs2: number | null;
  dgs10: number | null;
  dfii10: number | null;
  sofr: number | null;
}> {
  const [dgs2, dgs10, dfii10, sofr] = await Promise.all([
    fetchFredLatest("DGS2"),
    fetchFredLatest("DGS10"),
    fetchFredLatest("DFII10"),
    fetchImpliedPathProxy().catch(() => null),
  ]);
  const dateKey = new Date().toISOString().slice(0, 10);
  const data = {
    dgs2: dgs2?.value ?? null,
    dgs10: dgs10?.value ?? null,
    dfii10: dfii10?.value ?? null,
    sofrPathJson: sofr ? JSON.stringify(sofr) : null,
    expectedChange3m: sofr?.expected_change_3m_pp ?? null,
  };
  try {
    await db.qmRatePath.upsert({
      where: { dateKey },
      create: { dateKey, ...data },
      update: data,
    });
  } catch (e: unknown) {
    console.warn(
      `  [RATE-PATH] upsert failed: ${e instanceof Error ? e.message : String(e)}`
    );
  }
  return { dateKey, dgs2: data.dgs2, dgs10: data.dgs10, dfii10: data.dfii10, sofr: data.expectedChange3m };
}

/** Recent rate path rows, oldest first. */
export async function getRatePath(days = 120): Promise<
  Array<{ dateKey: string; dgs2: number | null; dgs10: number | null; dfii10: number | null; expectedChange3m: number | null }>
> {
  try {
    const rows = await db.qmRatePath.findMany({
      orderBy: { dateKey: "desc" },
      take: days,
    });
    return rows.reverse().map((r) => ({
      dateKey: r.dateKey,
      dgs2: r.dgs2,
      dgs10: r.dgs10,
      dfii10: r.dfii10,
      expectedChange3m: r.expectedChange3m,
    }));
  } catch {
    return [];
  }
}

/** Event code helper re-export so callers can build codes from raw events. */
export { eventCodeFor };
