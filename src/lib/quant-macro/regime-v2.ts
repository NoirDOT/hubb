// ─── Phase 2: regime v2 ──────────────────────────────────────────────────────
//
// Two pieces the old regime did not have:
//   1. Rolling-refit filtered HMM: parameters are refit on a trailing window
//      and only FORWARD-filtered probabilities are kept. The old path fit on
//      the full window and returned smoothed probabilities, which leaks
//      future data into historical labels.
//   2. Policy-stance labels from vintage data direction: tightening / easing /
//      growth_shock / neutral, from DFF (Fed funds) and the unemployment rate.
//
// The HMM maths lives in @/lib/fractal/markov (fitMarkov2State). Here we
// reconstruct its parameters and run a forward-only filter.

import { fitMarkov2State } from "@/lib/fractal/markov";
import { fetchYahooCandles } from "./yahoo-fetch";
import { db } from "@/lib/db";

export interface HmmParams {
  muBull: number;
  muBear: number;
  sigma2Bull: number;
  sigma2Bear: number;
  pBullBull: number;
  pBearBear: number;
}

export interface FilteredPoint {
  index: number;
  pBear: number;
}

const LOG_2PI = Math.log(2 * Math.PI);

function logNormalPdf(x: number, mu: number, sigma2: number): number {
  if (sigma2 <= 0) return -Infinity;
  const z = (x - mu) / Math.sqrt(sigma2);
  return -0.5 * (LOG_2PI + Math.log(sigma2) + z * z);
}

/** Forward-only filter: P(s_t = bear | obs_1..t). No smoothing. */
export function forwardFilteredBearProb(returns: number[], p: HmmParams): number[] {
  const out: number[] = [];
  let aBull = 0.5;
  let aBear = 0.5;
  const pBullBear = 1 - p.pBullBull;
  const pBearBull = 1 - p.pBearBear;
  for (const r of returns) {
    const predBull = aBull * p.pBullBull + aBear * pBearBull;
    const predBear = aBull * pBullBear + aBear * p.pBearBear;
    const eBull = Math.exp(logNormalPdf(r, p.muBull, p.sigma2Bull));
    const eBear = Math.exp(logNormalPdf(r, p.muBear, p.sigma2Bear));
    const bb = predBull * eBull;
    const be = predBear * eBear;
    const total = bb + be;
    if (!Number.isFinite(total) || total <= 0) {
      aBull = predBull;
      aBear = predBear;
    } else {
      aBull = bb / total;
      aBear = be / total;
    }
    out.push(Math.max(0, Math.min(1, aBear)));
  }
  return out;
}

/** Rebuild HMM parameters from a Markov fit result. */
export function paramsFromMarkovFit(fit: {
  bull_state?: 0 | 1;
  bull_mean_daily_pct?: number;
  bear_mean_daily_pct?: number;
  bull_vol_daily_pct?: number;
  bear_vol_daily_pct?: number;
  p_bull_to_bull?: number;
  p_bear_to_bear?: number;
}): HmmParams | null {
  if (
    fit.bull_mean_daily_pct == null ||
    fit.bear_mean_daily_pct == null ||
    fit.bull_vol_daily_pct == null ||
    fit.bear_vol_daily_pct == null ||
    fit.p_bull_to_bull == null ||
    fit.p_bear_to_bear == null
  ) {
    return null;
  }
  return {
    muBull: fit.bull_mean_daily_pct / 100,
    muBear: fit.bear_mean_daily_pct / 100,
    sigma2Bull: Math.max(((fit.bull_vol_daily_pct / 100) ** 2), 1e-10),
    sigma2Bear: Math.max(((fit.bear_vol_daily_pct / 100) ** 2), 1e-10),
    pBullBull: Math.max(0.01, Math.min(0.999, fit.p_bull_to_bull)),
    pBearBear: Math.max(0.01, Math.min(0.999, fit.p_bear_to_bear)),
  };
}

/**
 * Rolling-refit filtered HMM. For each t, fit on the trailing `window`
 * returns (or all returns before t when fewer), then forward-filter over
 * that window and keep the last filtered bear probability. Refits happen
 * every `refitEvery` steps; parameters between refits are reused.
 */
export function rollingFilteredHmm(
  returns: number[],
  opts?: { window?: number; refitEvery?: number }
): FilteredPoint[] {
  const window = opts?.window ?? 250;
  const refitEvery = opts?.refitEvery ?? 20;
  const out: FilteredPoint[] = [];
  let params: HmmParams | null = null;

  for (let t = 0; t < returns.length; t++) {
    if (t < 60) continue; // not enough history for a stable first fit
    if (t % refitEvery === 0 || params == null) {
      const start = Math.max(0, t - window);
      const slice = returns.slice(start, t);
      if (slice.length >= 60) {
        try {
          const fit = fitMarkov2State(slice, { minLen: 60 });
          if (fit.status === "ok") {
            params = paramsFromMarkovFit(fit);
          }
        } catch {
          /* keep the previous parameters */
        }
      }
    }
    if (!params) continue;
    const start = Math.max(0, t - window);
    const filterSeries = returns.slice(start, t + 1);
    const probs = forwardFilteredBearProb(filterSeries, params);
    const pBear = probs[probs.length - 1];
    if (pBear != null && Number.isFinite(pBear)) {
      out.push({ index: t, pBear });
    }
  }
  return out;
}

// ─── Policy stance labels ────────────────────────────────────────────────────

export type PolicyStance = "tightening" | "easing" | "growth_shock" | "neutral";

export interface DatedValue {
  date: string; // YYYY-MM-DD
  value: number;
}

/** Value roughly `days` before the last point: the last point at or before the target date, else the first point. */
function valueDaysBack(series: DatedValue[], days: number): DatedValue | null {
  if (series.length === 0) return null;
  const last = series[series.length - 1];
  const lastMs = Date.parse(last.date);
  const target = lastMs - days * 86400000;
  let candidate = series[0];
  for (const p of series) {
    if (Date.parse(p.date) <= target) candidate = p;
    else break;
  }
  return candidate;
}

/**
 * Tightening / easing from the policy rate direction over ~90 days.
 * growth_shock when unemployment has risen fast (>= 0.5pp over ~6 months)
 * and the policy rate is not rising.
 */
export function policyStanceLabel(args: {
  dff: DatedValue[];
  unrate?: DatedValue[];
}): { stance: PolicyStance; rateChange: number | null; unemploymentChange: number | null } {
  const dff = args.dff;
  const unrate = args.unrate ?? [];
  const back = valueDaysBack(dff, 90);
  const last = dff[dff.length - 1];
  const rateChange =
    back && last ? Math.round((last.value - back.value) * 1000) / 1000 : null;

  const unBack = valueDaysBack(unrate, 180);
  const unLast = unrate[unrate.length - 1];
  const unemploymentChange =
    unBack && unLast ? Math.round((unLast.value - unBack.value) * 100) / 100 : null;

  if (unemploymentChange != null && unemploymentChange >= 0.5 && (rateChange ?? 0) <= 0) {
    return { stance: "growth_shock", rateChange, unemploymentChange };
  }
  if (rateChange != null && rateChange >= 0.25) {
    return { stance: "tightening", rateChange, unemploymentChange };
  }
  if (rateChange != null && rateChange <= -0.25) {
    return { stance: "easing", rateChange, unemploymentChange };
  }
  return { stance: "neutral", rateChange, unemploymentChange };
}

/** Trend of a monthly series over `months` months: rising | falling | flat. */
export function trendLabel(
  series: DatedValue[],
  months = 6,
  threshold = 0
): "rising" | "falling" | "flat" | "unknown" {
  if (series.length < 2) return "unknown";
  const back = valueDaysBack(series, months * 30);
  const last = series[series.length - 1];
  if (!back) return "unknown";
  const diff = last.value - back.value;
  if (diff > threshold) return "rising";
  if (diff < -threshold) return "falling";
  return "flat";
}

// ─── Fetch helpers (free FRED + Yahoo) ───────────────────────────────────────

async function fetchFredSeries(seriesId: string, months: number): Promise<DatedValue[]> {
  const apiKey = process.env.FRED_API_KEY;
  if (!apiKey) return [];
  const start = new Date(Date.now() - months * 31 * 86400000).toISOString().slice(0, 10);
  const url =
    `https://api.stlouisfed.org/fred/series/observations?series_id=${encodeURIComponent(seriesId)}` +
    `&observation_start=${start}&sort_order=asc` +
    `&api_key=${encodeURIComponent(apiKey)}&file_type=json`;
  try {
    const res = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "MacroBiasBot/1.0" },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) return [];
    const json: any = await res.json();
    const rows: Array<{ date: string; value: string }> = json?.observations ?? [];
    return rows
      .filter((r) => r.value !== "." && r.value !== undefined)
      .map((r) => ({ date: r.date.slice(0, 10), value: Number(r.value) }))
      .filter((r) => Number.isFinite(r.value));
  } catch {
    return [];
  }
}

export interface RegimeV2Result {
  policyStance: PolicyStance;
  inflationTrend: string;
  labourTrend: string;
  pBear: number | null;
  rateChange: number | null;
  unemploymentChange: number | null;
  asof: string;
}

/**
 * Compute the current regime v2 snapshot: policy-stance labels plus the last
 * rolling-refit filtered HMM bear probability on S&P 500 daily returns.
 */
export async function computeRegimeV2(): Promise<RegimeV2Result> {
  const [dff, unrate, cpi] = await Promise.all([
    fetchFredSeries("DFF", 10),
    fetchFredSeries("UNRATE", 14),
    fetchFredSeries("CPIAUCSL", 14),
  ]);
  const policy = policyStanceLabel({ dff, unrate });
  const inflationTrend = trendLabel(cpi, 6, 0.2);
  const labourTrend = trendLabel(unrate, 6, 0.0);

  let pBear: number | null = null;
  try {
    const now = new Date();
    const candles = await fetchYahooCandles("^GSPC", {
      period1: new Date(now.getTime() - 500 * 86400000),
      period2: now,
      interval: "1d",
    });
    const returns: number[] = [];
    for (let i = 1; i < candles.length; i++) {
      const prev = candles[i - 1].close;
      const cur = candles[i].close;
      if (prev > 0 && cur > 0) returns.push(Math.log(cur / prev));
    }
    if (returns.length >= 60) {
      const points = rollingFilteredHmm(returns);
      pBear = points.length > 0 ? points[points.length - 1].pBear : null;
    }
  } catch {
    pBear = null;
  }

  return {
    policyStance: policy.stance,
    inflationTrend,
    labourTrend,
    pBear: pBear == null ? null : Math.round(pBear * 1000) / 1000,
    rateChange: policy.rateChange,
    unemploymentChange: policy.unemploymentChange,
    asof: new Date().toISOString().slice(0, 10),
  };
}

// ─── Persistence + read helpers ──────────────────────────────────────────────

/** One-line regime label for the gate and the advisor note. */
export function regimeV2Label(
  r: Pick<RegimeV2Result, "policyStance" | "inflationTrend" | "labourTrend">
): string {
  return `${r.policyStance}, inflation ${r.inflationTrend}, labour ${r.labourTrend}`;
}

/** True when the snapshot is at most 14 days old (weekly job + one miss). */
export function isRegimeV2Fresh(r: RegimeV2Result, now: Date = new Date()): boolean {
  const t = Date.parse(r.asof);
  if (!Number.isFinite(t)) return false;
  return now.getTime() - t <= 14 * 86400000;
}

/** Store one weekly regime v2 snapshot. Fails soft: returns false on error. */
export async function saveRegimeV2(r: RegimeV2Result): Promise<boolean> {
  try {
    await db.qmRegimeV2Snapshot.create({
      data: {
        policyStance: r.policyStance,
        inflationTrend: r.inflationTrend,
        labourTrend: r.labourTrend,
        pBear: r.pBear,
        rateChange: r.rateChange,
        unemploymentChange: r.unemploymentChange,
        asof: r.asof,
      },
    });
    return true;
  } catch (e: unknown) {
    console.warn(
      `  [REGIME-V2] save failed: ${e instanceof Error ? e.message : String(e)}`
    );
    return false;
  }
}

/** Latest stored regime v2 snapshot, or null when none exists or DB is down. */
export async function getLatestRegimeV2(): Promise<RegimeV2Result | null> {
  try {
    const row = await db.qmRegimeV2Snapshot.findFirst({
      orderBy: { computedAt: "desc" },
    });
    if (!row) return null;
    return {
      policyStance: row.policyStance as PolicyStance,
      inflationTrend: row.inflationTrend,
      labourTrend: row.labourTrend,
      pBear: row.pBear,
      rateChange: row.rateChange,
      unemploymentChange: row.unemploymentChange,
      asof: row.asof,
    };
  } catch {
    return null;
  }
}
