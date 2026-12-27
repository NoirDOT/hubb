// ─── Dominant-driver attribution for the four tracked pairs ───────────────────
//
// For EURUSD, GBPUSD, AUDCHF and JP225: over rolling 20d and 60d windows,
// which force best explains daily closes?
//   rates   — change in the pair's 2Y yield differential (bp)
//   risk    — S&P 500 daily return (equities up = risk-on)
//   oil     — WTI daily return (material where relevant)
//   local   — pair-specific spread/rate proxy (see DRIVER_DEFS)
//
// Correlations are Pearson r on aligned daily observations. The dominant
// driver is the largest |r|; a change flag fires when the 20d winner differs
// from the 60d winner. This is descriptive attribution, not a forecast and
// not causal proof: with few observations it must be read with its n and R².
//
// Data: stored QmPriceBar daily rows (pairs + ^VIX/^TNX/GC=F/CL=F/ES=F context)
// plus the stored USD rate path. Non-USD 2Y differentials are NOT available
// daily in the stored tables, so the generic "rates" driver uses the USD 2Y
// change only where a US leg exists, and is omitted otherwise rather than
// fabricated. The local proxies below use stored series only:
//   EURUSD: ^TNX (US 10Y) change as the US-rates leg (labelled as such)
//   GBPUSD: ^TNX change (US leg)
//   AUDCHF: CL=F (AUD oil beta) — labelled oil/rates mix handled as oil
//   JP225 : ^TNX change vs Nikkei (US rates spillover) labelled rates

import { db } from "@/lib/db";
import { getPriceBars, type Bar } from "./price-bars";

export type DriverKey = "rates" | "risk" | "oil" | "local";

export interface DriverScore {
  key: DriverKey;
  label: string;
  /** Pearson r in [-1, 1], or null when not computable. */
  correlation: number | null;
  /** Share of variance explained (r²), 0..1. */
  r2: number | null;
  n: number;
}

export interface PairDriverAttribution {
  pair: string;
  windowDays: number;
  /** Observations used (aligned daily returns/changes). */
  n: number;
  drivers: DriverScore[];
  dominant: DriverScore | null;
  /** Plain implication for the dominant driver, from its sign. */
  read: string;
}

export interface DriverAttributionReport {
  asof: string;
  window20: PairDriverAttribution[];
  window60: PairDriverAttribution[];
  /** Pairs whose 20d dominant driver differs from their 60d dominant driver. */
  changed: Array<{ pair: string; from: string; to: string }>;
  note: string;
}

export const TRACKED_PAIRS: Array<{ pair: string; symbol: string }> = [
  { pair: "EURUSD", symbol: "EURUSD=X" },
  { pair: "GBPUSD", symbol: "GBPUSD=X" },
  { pair: "AUDCHF", symbol: "AUDCHF=X" },
  { pair: "JP225", symbol: "^N225" },
];

interface DriverDef {
  key: DriverKey;
  label: string;
  /** Stored Yahoo symbol whose daily % change (or yield change for ^TNX) drives. */
  symbol: string;
  /** ^TNX is a yield in percent; use bp change. Others use % returns. */
  isYield: boolean;
}

function driversForPair(pair: string): DriverDef[] {
  const base: DriverDef[] = [
    { key: "risk", label: "Risk sentiment (S&P 500)", symbol: "ES=F", isYield: false },
    { key: "oil", label: "Oil (WTI)", symbol: "CL=F", isYield: false },
  ];
  if (pair === "EURUSD" || pair === "GBPUSD") {
    return [{ key: "rates", label: "US rates (10Y yield)", symbol: "^TNX", isYield: true }, ...base];
  }
  if (pair === "AUDCHF") {
    // AUD is the oil/risk leg; CHF is the haven quote. Oil + risk dominate.
    return base;
  }
  // JP225: Nikkei vs US rates/risk.
  return [{ key: "rates", label: "US rates spillover (10Y yield)", symbol: "^TNX", isYield: true }, ...base];
}

/** Align two daily series on UTC date (YYYY-MM-DD), returns paired values. */
export function alignDailySeries(
  a: Array<{ dateKey: string; value: number }>,
  b: Array<{ dateKey: string; value: number }>
): Array<[number, number]> {
  const mapB = new Map(b.map((x) => [x.dateKey, x.value]));
  const out: Array<[number, number]> = [];
  for (const x of a) {
    const bv = mapB.get(x.dateKey);
    if (bv != null && Number.isFinite(x.value) && Number.isFinite(bv)) out.push([x.value, bv]);
  }
  return out;
}

export function pearson(xs: number[], ys: number[]): number | null {
  const n = Math.min(xs.length, ys.length);
  if (n < 8) return null;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < n; i++) { mx += xs[i]!; my += ys[i]!; }
  mx /= n; my /= n;
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) {
    const ax = xs[i]! - mx;
    const ay = ys[i]! - my;
    num += ax * ay; dx += ax * ax; dy += ay * ay;
  }
  if (!(dx > 0) || !(dy > 0)) return null;
  const r = num / Math.sqrt(dx * dy);
  return Number.isFinite(r) ? Math.max(-1, Math.min(1, Math.round(r * 1000) / 1000)) : null;
}

function dailyChanges(bars: Bar[], isYield: boolean): Array<{ dateKey: string; value: number }> {
  const sorted = [...bars].sort((a, b) => a.tsUtc - b.tsUtc);
  const out: Array<{ dateKey: string; value: number }> = [];
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1]!;
    const cur = sorted[i]!;
    const key = new Date(cur.tsUtc).toISOString().slice(0, 10);
    if (isYield) {
      out.push({ dateKey: key, value: (cur.close - prev.close) * 100 }); // bp
    } else if (prev.close > 0) {
      out.push({ dateKey: key, value: (cur.close / prev.close - 1) * 100 }); // %
    }
  }
  return out;
}

function attributePair(
  pair: string,
  symbol: string,
  barsBySymbol: Map<string, Bar[]>,
  windowDays: number
): PairDriverAttribution {
  const pairBars = barsBySymbol.get(symbol) ?? [];
  const pairChg = dailyChanges(pairBars, false).slice(-windowDays);
  const scores: DriverScore[] = [];
  let nCommon = pairChg.length;
  for (const def of driversForPair(pair)) {
    const defBars = barsBySymbol.get(def.symbol) ?? [];
    const defChg = dailyChanges(defBars, def.isYield).slice(-windowDays - 5);
    const pairs = alignDailySeries(pairChg, defChg);
    const xs = pairs.map((p) => p[0]);
    const ys = pairs.map((p) => p[1]);
    const r = pearson(xs, ys);
    scores.push({
      key: def.key,
      label: def.label,
      correlation: r,
      r2: r == null ? null : Math.round(r * r * 1000) / 1000,
      n: pairs.length,
    });
    if (pairs.length > 0) nCommon = Math.min(nCommon, pairs.length);
  }
  const ranked = scores
    .filter((s) => s.correlation != null)
    .sort((a, b) => Math.abs(b.correlation!) - Math.abs(a.correlation!));
  const dominant = ranked[0] ?? null;
  let read = "No dominant driver passes the sample threshold.";
  if (dominant && dominant.correlation != null) {
    const r = dominant.correlation;
    const strength = Math.abs(r) >= 0.5 ? "strongly" : Math.abs(r) >= 0.3 ? "moderately" : "weakly";
    const dir = r >= 0 ? "same direction as" : "opposite to";
    read = `${dominant.label} ${strength} tracked ${pair} over ${windowDays}d (r=${r.toFixed(2)}, n=${dominant.n}): the pair moves ${dir} it.`;
  }
  return { pair, windowDays, n: nCommon, drivers: scores, dominant, read };
}

/**
 * Build driver attribution from stored daily bars. Returns honest nulls when
 * bars are missing — never fabricated correlations.
 */
export async function getDriverAttributionReport(
  now: Date = new Date()
): Promise<DriverAttributionReport> {
  const from = new Date(now.getTime() - 100 * 86400000);
  const symbols = Array.from(new Set([
    ...TRACKED_PAIRS.map((p) => p.symbol),
    "ES=F", "CL=F", "^TNX", "^VIX",
  ]));
  const barsBySymbol = new Map<string, Bar[]>();
  for (const symbol of symbols) {
    barsBySymbol.set(symbol, await getPriceBars(symbol, "1d", from, now, 200));
  }

  const window20 = TRACKED_PAIRS.map((p) => attributePair(p.pair, p.symbol, barsBySymbol, 20));
  const window60 = TRACKED_PAIRS.map((p) => attributePair(p.pair, p.symbol, barsBySymbol, 60));
  const changed: DriverAttributionReport["changed"] = [];
  for (const w60 of window60) {
    const w20 = window20.find((x) => x.pair === w60.pair);
    if (w20?.dominant && w60.dominant && w20.dominant.key !== w60.dominant.key) {
      changed.push({ pair: w60.pair, from: w60.dominant.label, to: w20.dominant.label });
    }
  }

  return {
    asof: now.toISOString().slice(0, 10),
    window20,
    window60,
    changed,
    note: "Descriptive rolling correlations from stored daily bars (Pearson r on aligned daily changes). Rates uses the US 10Y yield change as the stored US-rates leg — see the 2Y differential dashboard for the spread view. Small samples: read with n and R², not as a forecast.",
  };
}

/** DB presence check (used by the API to label stale/empty honestly). */
export async function hasStoredBars(symbol: string): Promise<boolean> {
  try {
    const row = await db.qmPriceBar.findFirst({ where: { symbol, interval: "1d" }, select: { id: true } });
    return !!row;
  } catch {
    return false;
  }
}
