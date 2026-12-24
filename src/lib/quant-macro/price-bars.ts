// ─── Price bars: fetch (Yahoo) + store (QmPriceBar) + read ──────────────────
//
// Instruments and proxies from the plan:
//   EURUSD=X, GBPUSD=X, AUDCHF=X, ^N225 (traded pairs)
//   ^VIX, DX-Y.NYB, GC=F, CL=F, ES=F, ^TNX (context)
//
// Yahoo limits: 15m history is about 60 days, 60m about 730 days. We fetch
// 15m for 20 days and 1h for 400 days each run, and 1d for 2 years. Stored
// bars are upserted by (symbol, interval, tsUtc), so re-runs only add new ones.
// Free data only. Yahoo can rate-limit; every failure is logged, not thrown.

import { db } from "@/lib/db";
import { fetchYahooCandles } from "./yahoo-fetch";

export const PRICE_SYMBOLS = [
  "EURUSD=X",
  "GBPUSD=X",
  "AUDCHF=X",
  "^N225",
  "^VIX",
  "DX-Y.NYB",
  "GC=F",
  "CL=F",
  "ES=F",
  "^TNX",
] as const;

export type StoredInterval = "15m" | "1h" | "1d";

export interface Bar {
  tsUtc: number; // epoch ms
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

const YAHOO_INTERVAL: Record<StoredInterval, "15m" | "60m" | "1d"> = {
  "15m": "15m",
  "1h": "60m",
  "1d": "1d",
};

const LOOKBACK_DAYS: Record<StoredInterval, number> = {
  "15m": 20,
  "1h": 400,
  "1d": 730,
};

export async function syncPriceBars(opts?: {
  symbols?: readonly string[];
  intervals?: StoredInterval[];
}): Promise<{ fetched: number; stored: number; errors: number }> {
  const symbols = opts?.symbols ?? PRICE_SYMBOLS;
  const intervals = opts?.intervals ?? (["15m", "1h", "1d"] as StoredInterval[]);
  let fetched = 0;
  let stored = 0;
  let errors = 0;
  const now = new Date();

  // Run all symbol-interval combinations in parallel.
  const tasks: Array<Promise<void>> = [];
  for (const symbol of symbols) {
    for (const interval of intervals) {
      tasks.push((async () => {
        const period1 = new Date(now.getTime() - LOOKBACK_DAYS[interval] * 24 * 60 * 60 * 1000);
        try {
          const candles = await fetchYahooCandles(symbol, {
            period1,
            period2: now,
            interval: YAHOO_INTERVAL[interval],
          });
          fetched += candles.length;
          if (candles.length === 0) return;

          const rows = candles
            .filter(
              (c) =>
                Number.isFinite(c.close) &&
                Number.isFinite(c.open) &&
                Number.isFinite(c.high) &&
                Number.isFinite(c.low)
            )
            .map((c) => ({
              symbol,
              interval,
              tsUtc: new Date(c.timestamp * 1000),
              open: c.open,
              high: c.high,
              low: c.low,
              close: c.close,
              volume: Number.isFinite(c.volume) ? c.volume : null,
              source: "yahoo",
            }));
          if (rows.length === 0) return;

          // Chunked inserts keep the statement size small.
          for (let i = 0; i < rows.length; i += 500) {
            const chunk = rows.slice(i, i + 500);
            try {
              const res = await db.qmPriceBar.createMany({
                data: chunk,
                skipDuplicates: true,
              });
              stored += res.count;
            } catch (e: unknown) {
              errors++;
              console.warn(
                `  [BARS] insert failed ${symbol} ${interval}: ${e instanceof Error ? e.message : String(e)}`
              );
            }
          }
        } catch (e: unknown) {
          errors++;
          console.warn(
            `  [BARS] fetch failed ${symbol} ${interval}: ${e instanceof Error ? e.message : String(e)}`
          );
        }
      })());
    }
  }
  await Promise.all(tasks);

  return { fetched, stored, errors };
}

/** Read stored bars in ascending time order. */
export async function getPriceBars(
  symbol: string,
  interval: StoredInterval,
  from?: Date,
  to?: Date,
  limit = 5000
): Promise<Bar[]> {
  try {
    const where: any = { symbol, interval };
    if (from || to) {
      where.tsUtc = {};
      if (from) where.tsUtc.gte = from;
      if (to) where.tsUtc.lte = to;
    }
    const rows = await db.qmPriceBar.findMany({
      where,
      orderBy: { tsUtc: "asc" },
      take: limit,
    });
    return rows.map((r) => ({
      tsUtc: r.tsUtc.getTime(),
      open: r.open,
      high: r.high,
      low: r.low,
      close: r.close,
      volume: r.volume ?? undefined,
    }));
  } catch (e: unknown) {
    console.warn(
      `  [BARS] read failed ${symbol} ${interval}: ${e instanceof Error ? e.message : String(e)}`
    );
    return [];
  }
}

/** Latest stored bar close, or null. */
export async function latestClose(
  symbol: string,
  interval: StoredInterval = "1d"
): Promise<{ tsUtc: number; close: number } | null> {
  try {
    const row = await db.qmPriceBar.findFirst({
      where: { symbol, interval },
      orderBy: { tsUtc: "desc" },
    });
    if (!row) return null;
    return { tsUtc: row.tsUtc.getTime(), close: row.close };
  } catch {
    return null;
  }
}
