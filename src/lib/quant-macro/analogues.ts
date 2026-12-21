// ─── Analogues panel: similar past setups ─────────────────────────────────────
//
// "The last N times the backdrop looked like today, what happened next?"
// Finds the nearest past macro snapshots by regime features (VIX, S&P 4-session
// change, HY OAS, risk-off probability) and reports the actual forward price
// moves (+5d / +10d trading days) from stored daily bars. No new data — it
// reuses QmMacroSnapshotHistory + QmPriceBar. Pure core + thin DB wrapper;
// every returned move is measured from real stored bars, never modelled.

import { db } from "@/lib/db";

export interface AnalogueFeatures {
  vix: number | null;
  spxChg: number | null;
  hyOas: number | null;
  pRiskOff: number | null;
}

const FEATURE_SCALES: Record<keyof AnalogueFeatures, number> = {
  vix: 5,
  spxChg: 2,
  hyOas: 1,
  pRiskOff: 0.25,
};

function numOrNull(v: unknown): number | null {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Regime features from a stored snapshot payload (defensive; nulls allowed). */
export function extractFeatures(payload: unknown): AnalogueFeatures {
  const p = (payload ?? {}) as Record<string, any>;
  const regime = (p.regime ?? {}) as Record<string, any>;
  return {
    vix: numOrNull(regime.vix),
    spxChg: numOrNull(regime.spx_chg),
    hyOas: numOrNull(regime.hy_oas),
    pRiskOff: numOrNull(regime.p_risk_off),
  };
}

/**
 * Normalized distance over features present in BOTH snapshots (RMS of
 * per-feature differences divided by fixed scales). Null when fewer than
 * two features are comparable — a one-feature "match" is not an analogue.
 */
export function featureDistance(a: AnalogueFeatures, b: AnalogueFeatures): number | null {
  const keys = Object.keys(FEATURE_SCALES) as Array<keyof AnalogueFeatures>;
  let sum = 0;
  let n = 0;
  for (const k of keys) {
    const av = a[k];
    const bv = b[k];
    if (av == null || bv == null) continue;
    const d = (av - bv) / FEATURE_SCALES[k];
    sum += d * d;
    n++;
  }
  if (n < 2) return null;
  return Math.sqrt(sum / n);
}

export interface AnalogueCandidate {
  atMs: number;
  regimeLabel: string | null;
  features: AnalogueFeatures;
}

export interface RankedAnalogue extends AnalogueCandidate {
  distance: number;
}

/**
 * Rank past snapshots by similarity to the current features. Candidates
 * inside `excludeWithinDays` of the current snapshot are skipped (recent
 * days are trivially similar and their forward window overlaps today).
 */
export function rankAnalogues(
  current: AnalogueFeatures,
  currentMs: number,
  candidates: AnalogueCandidate[],
  opts: { topN?: number; excludeWithinDays?: number } = {}
): RankedAnalogue[] {
  const topN = opts.topN ?? 8;
  const excludeMs = (opts.excludeWithinDays ?? 21) * 86400000;
  const ranked: RankedAnalogue[] = [];
  for (const c of candidates) {
    if (Math.abs(c.atMs - currentMs) < excludeMs) continue;
    const distance = featureDistance(current, c.features);
    if (distance == null) continue;
    ranked.push({ ...c, distance });
  }
  ranked.sort((x, y) => x.distance - y.distance);
  return ranked.slice(0, topN);
}

export interface CloseBar {
  tsMs: number;
  close: number;
}

/** % move from the first bar at/after `atMs` to +5 (+10) trading bars later. */
export function forwardReturns(
  bars: CloseBar[],
  atMs: number
): { d5: number | null; d10: number | null } {
  const sorted = [...bars].sort((a, b) => a.tsMs - b.tsMs);
  const idx = sorted.findIndex((b) => b.tsMs >= atMs);
  if (idx < 0 || !(sorted[idx]!.close > 0)) return { d5: null, d10: null };
  const base = sorted[idx]!.close;
  const pct = (i: number): number | null => {
    const bar = sorted[i];
    if (!bar || !(bar.close > 0)) return null;
    return Math.round(((bar.close / base - 1) * 100) * 100) / 100;
  };
  return { d5: pct(idx + 5), d10: pct(idx + 10) };
}

export function median(xs: Array<number | null>): number | null {
  const vals = xs.filter((x): x is number => x != null).sort((a, b) => a - b);
  if (vals.length === 0) return null;
  const mid = Math.floor(vals.length / 2);
  return vals.length % 2 === 1
    ? vals[mid]!
    : Math.round(((vals[mid - 1]! + vals[mid]!) / 2) * 100) / 100;
}

// ─── DB wrapper ───────────────────────────────────────────────────────────────

export interface AnalogueReportRow extends RankedAnalogue {
  forward: Record<string, { d5: number | null; d10: number | null }>;
}

export interface AnaloguesReport {
  current: { atMs: number; regimeLabel: string | null; features: AnalogueFeatures } | null;
  analogues: AnalogueReportRow[];
  medians: Record<string, { d5: number | null; d10: number | null }>;
  /** Snapshot rows scanned (thin history is surfaced, never hidden). */
  historyRows: number;
  note: string;
}

/**
 * Below this many analogues, a "distribution" is anecdote — refuse to show one.
 * 8 = the full default panel size: partial sets (e.g. 3 near-identical days)
 * must abstain rather than dress up as a base rate.
 */
export const MIN_ANALOGUES = 8;

const ANALOGUE_SYMBOLS: Array<{ pair: string; symbol: string }> = [
  { pair: "EURUSD", symbol: "EURUSD=X" },
  { pair: "GBPUSD", symbol: "GBPUSD=X" },
  { pair: "AUDCHF", symbol: "AUDCHF=X" },
  { pair: "JP225", symbol: "^N225" },
];

export async function getAnaloguesReport(
  opts: { topN?: number; historyLimit?: number } = {}
): Promise<AnaloguesReport> {
  const empty: AnaloguesReport = {
    current: null,
    analogues: [],
    medians: {},
    historyRows: 0,
    note: "No snapshot history yet — analogues appear after daily snapshots accumulate.",
  };
  let rows: Array<{ payload: string; generatedAt: Date; regimeLabel: string | null }> = [];
  try {
    rows = await db.qmMacroSnapshotHistory.findMany({
      orderBy: { generatedAt: "desc" },
      take: opts.historyLimit ?? 400,
      select: { payload: true, generatedAt: true, regimeLabel: true },
    });
  } catch {
    return empty;
  }
  if (rows.length < 10) return empty;

  const parsed = rows.map((r) => {
    let payload: unknown = null;
    try {
      payload = JSON.parse(r.payload);
    } catch {
      payload = null;
    }
    const regimeLabel =
      r.regimeLabel ??
      (payload as { regime?: { regime_label?: string } } | null)?.regime?.regime_label ??
      null;
    return {
      atMs: r.generatedAt.getTime(),
      regimeLabel,
      features: extractFeatures(payload),
    };
  });

  const current = parsed[0]!;
  const ranked = rankAnalogues(current.features, current.atMs, parsed.slice(1), {
    topN: opts.topN ?? 8,
  });
  if (ranked.length < MIN_ANALOGUES) {
    return {
      current: { atMs: current.atMs, regimeLabel: current.regimeLabel, features: current.features },
      analogues: [],
      medians: {},
      historyRows: rows.length,
      note:
        `Only ${ranked.length} comparable past snapshot(s) in ${rows.length} rows of history ` +
        `(need ≥2 shared regime features, older than 21 days) — below the minimum of ${MIN_ANALOGUES} ` +
        `for a meaningful distribution. History is still accumulating; check back after more daily snapshots.`,
    };
  }

  const fromMs = Math.min(...ranked.map((r) => r.atMs)) - 86400000;
  const barsByPair = new Map<string, CloseBar[]>();
  for (const { pair, symbol } of ANALOGUE_SYMBOLS) {
    try {
      const bars = await db.qmPriceBar.findMany({
        where: { symbol, interval: "1d", tsUtc: { gte: new Date(fromMs) } },
        orderBy: { tsUtc: "asc" },
        take: 5000,
        select: { tsUtc: true, close: true },
      });
      barsByPair.set(pair, bars.map((b) => ({ tsMs: b.tsUtc.getTime(), close: b.close })));
    } catch {
      barsByPair.set(pair, []);
    }
  }

  const analogues: AnalogueReportRow[] = ranked.map((r) => {
    const forward: AnalogueReportRow["forward"] = {};
    for (const { pair } of ANALOGUE_SYMBOLS) {
      forward[pair] = forwardReturns(barsByPair.get(pair) ?? [], r.atMs);
    }
    return { ...r, forward };
  });

  const medians: AnaloguesReport["medians"] = {};
  for (const { pair } of ANALOGUE_SYMBOLS) {
    medians[pair] = {
      d5: median(analogues.map((a) => a.forward[pair]?.d5 ?? null)),
      d10: median(analogues.map((a) => a.forward[pair]?.d10 ?? null)),
    };
  }

  return {
    current: { atMs: current.atMs, regimeLabel: current.regimeLabel, features: current.features },
    analogues,
    medians,
    historyRows: rows.length,
    note:
      `Based on ${analogues.length} analogues from ${rows.length} stored snapshots. ` +
      "Forward moves are measured from stored daily bars (+5/+10 trading days after each analogue date). " +
      "Similarity uses US risk variables only (VIX, S&P 4-session change, HY OAS, risk-off probability) — " +
      "read EURUSD/GBPUSD medians with extra care, since rate differentials drive those pairs more.",
  };
}
