// ─── Composite score + macro fundamentals (4-pillar model) ─────────────────
//
// Faithful port of:
//   - `compute_macro_fundamentals()` (Python lines 631-681)
//   - `build_composite()`            (Python lines 686-702)
//   - `compute_momentum_scores()`    (Python lines 388-413)
//   - `compute_commodity_scores()`   (Python lines 415-437)
//
// Pillar weights (sum = 1.0):
//   monetary: 0.28/0.85, inflation: 0.22/0.85, growth: 0.20/0.85,
//   sentiment: 0.15/0.85
//
// The old "liquidity" pillar (weight 0.15) is gone: it was always 0.0 because
// there is no live liquidity series for all 8 currencies. See constants.ts.
//
// Per-currency composite = weighted sum of:
//   c_m = monetary  * w.monetary
//   c_i = inflation * w.inflation
//   c_g = growth    * w.growth
//   c_s = (cot*0.5 + mom*0.5) * w.sentiment
//
// Composite range is now -1 to +1 with a real ceiling of 1.0.

export const COMPOSITE_EFFECTIVE_MAX = 1.0;

import {
  CURRENCIES,
  COMMODITY_TICKERS,
  FRED_SERIES,
  KNOWN_RATES,
  LAST_MOVE,
  MOM_TICKERS,
  PILLAR_WEIGHTS,
} from "./constants";
import { fetchYahooMulti } from "./yahoo-fetch";
import type {
  CompositeResult,
  CurrencyDetails,
  CurrencyFieldSources,
  DetailsMap,
  FredDataMap,
  FredObservation,
  FredSeries,
  MacroFundamentalsResult,
} from "./types";
import {
  OFFICIAL_RATE_CCYS,
  type PolicyRatesReport,
} from "./policy-rates";
import type { OfficialFundamentalsReport } from "./official-fundamentals";

/** Every fundamentals field we track provenance for. */
const DETAIL_FIELDS: Array<keyof CurrencyDetails> = [
  "current_rate",
  "policy_path_3m",
  "cpi_yoy",
  "unemp",
  "unemp_chg_6m",
  "gdp_yoy",
  "yield10y",
  "cpi_yoy_chg_3m",
  "gdp_yoy_chg_1y",
  "cpi_mom3_avg",
  "gdp_yoy_next_trend",
];

// ─── helpers ──────────────────────────────────────────────────────────────

function clamp(x: number, lo = -1, hi = 1): number {
  return Math.max(lo, Math.min(hi, x));
}

function round(x: number, dp = 3): number {
  const f = 10 ** dp;
  return Math.round(x * f) / f;
}

function safeLastValue(series?: FredSeries): number | null {
  if (!Array.isArray(series) || series.length === 0) return null;
  for (let i = series.length - 1; i >= 0; i--) {
    const v = series[i].value;
    if (Number.isFinite(v)) return v;
  }
  return null;
}

// ── Python `s.index.get_indexer([three_months_ago], method='nearest')` ──
// We need to find the closest observation to a given date.

// Tolerances for findClosestIndex below — a match further from the target
// than this is treated as "no data", not "close enough". Without this,
// a series with a gap (discontinued, delayed release, short history)
// would silently return its single nearest observation even if that's a
// year away from the date being asked for — this exact function is
// referenced in two prior bug-fix comments below (BUG 2, BUG 3), both of
// which were wrong-lookback bugs that this guard would have caught.
const LOOKBACK_TOLERANCE_MS = {
  threeMonths: 45 * 24 * 60 * 60 * 1000, // ~45 days either side of a 3-month lookback
  sixMonths: 45 * 24 * 60 * 60 * 1000,
  oneYear: 60 * 24 * 60 * 60 * 1000, // wider, to tolerate quarterly-reported series
} as const;

function findClosestIndex(
  series: FredSeries,
  targetMs: number,
  maxDiffMs: number = Infinity
): number {
  let best = -1;
  let bestDiff = Infinity;
  for (let i = 0; i < series.length; i++) {
    const t = new Date(series[i].date).getTime();
    if (Number.isNaN(t)) continue;
    const diff = Math.abs(t - targetMs);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = i;
    }
  }
  if (best >= 0 && bestDiff > maxDiffMs) return -1; // closest match is too far to trust
  return best;
}

/** YoY % change of a level series closest to targetMs (needs a point ~1y earlier). */
function yoyAtMs(series: FredSeries, targetMs: number): number | null {
  const idx = findClosestIndex(series, targetMs, LOOKBACK_TOLERANCE_MS.oneYear);
  if (idx < 0) return null;
  const idxBack = findClosestIndex(series, targetMs - 365 * 24 * 60 * 60 * 1000, LOOKBACK_TOLERANCE_MS.oneYear);
  if (idxBack < 0) return null;
  const back = series[idxBack].value;
  const now = series[idx].value;
  if (!back || !Number.isFinite(now) || !Number.isFinite(back)) return null;
  return (now / back - 1) * 100;
}

/** Closest observation value to targetMs within maxDiffMs (for already-YoY series). */
function valueAtMs(series: FredSeries, targetMs: number, maxDiffMs: number): number | null {
  const idx = findClosestIndex(series, targetMs, maxDiffMs);
  if (idx < 0) return null;
  const v = series[idx].value;
  return Number.isFinite(v) ? v : null;
}

// ─── Composite v2 pillar scores (exported for tests) ──────────────────────
//
// v1 scored levels only. v2 keeps each pillar in [-1, 1] but blends:
//   monetary: realised 3m policy path (50%) + ex-post real rate
//             (policy rate − CPI YoY, 50%, only when CPI is present).
//             NOTE: policy_path_3m is the *realised* past change, not an
//             OIS/futures-implied expected path — this repo has no OIS feed,
//             so the priced-in path enters only through yields/momentum in
//             the sentiment pillar. Labelled honestly, not dressed up.
//   inflation: level vs 2% target (50%) + 3m change in YoY (50%).
//   growth: GDP YoY level (40%) + GDP YoY change vs 1y ago (35%) +
//             unemployment change over 6m, inverted (25%). Missing
//             components are dropped and weights renormalised.
export function scoreMonetaryPillar(
  policyPath3m: number | undefined,
  realRate: number | null,
  impliedPath3m?: number | null,
): number {
  const hasImplied = impliedPath3m != null && Number.isFinite(impliedPath3m);
  const parts: Array<{ score: number; weight: number }> = [];
  if (policyPath3m != null && Number.isFinite(policyPath3m)) {
    parts.push({ score: clamp(policyPath3m / 0.5), weight: hasImplied ? 0.35 : 0.5 });
  }
  if (realRate != null && Number.isFinite(realRate)) {
    parts.push({ score: clamp(realRate / 3), weight: hasImplied ? 0.35 : 0.5 });
  }
  if (hasImplied) {
    // Futures-implied expected change over the next ~3m (USD proxy, see
    // implied-path.ts). ±0.5pp expected move saturates the component.
    parts.push({ score: clamp((impliedPath3m as number) / 0.5), weight: 0.3 });
  }
  if (parts.length === 0) return 0;
  const wSum = parts.reduce((s, p) => s + p.weight, 0);
  return clamp(parts.reduce((s, p) => s + p.score * p.weight, 0) / wSum);
}

export function scoreInflationPillar(
  cpiYoy: number | undefined,
  cpiYoyChg3m: number | undefined,
): number {
  if (cpiYoy == null || !Number.isFinite(cpiYoy)) return 0;
  const level = clamp((cpiYoy - 2.0) / 4.0);
  if (cpiYoyChg3m == null || !Number.isFinite(cpiYoyChg3m)) return level;
  return clamp(0.5 * level + 0.5 * clamp(cpiYoyChg3m / 1.5));
}

export function scoreGrowthPillar(
  gdpYoy: number | undefined,
  gdpYoyChg1y: number | undefined,
  unempChg6m: number | undefined,
): number {
  const parts: Array<{ score: number; weight: number }> = [];
  if (gdpYoy != null && Number.isFinite(gdpYoy)) parts.push({ score: clamp(gdpYoy / 3), weight: 0.4 });
  if (gdpYoyChg1y != null && Number.isFinite(gdpYoyChg1y)) {
    parts.push({ score: clamp(gdpYoyChg1y / 2), weight: 0.35 });
  }
  if (unempChg6m != null && Number.isFinite(unempChg6m)) {
    parts.push({ score: clamp(-unempChg6m / 1.0), weight: 0.25 });
  }
  if (parts.length === 0) return 0;
  const wSum = parts.reduce((s, p) => s + p.weight, 0);
  return clamp(parts.reduce((s, p) => s + p.score * p.weight, 0) / wSum);
}

// ─── computeMacroFundamentals (port of Python lines 631-681) ────────────
//
// Per currency: extract current_rate, policy_path_3m, cpi_yoy, unemp,
// unemp_chg_6m, gdp_yoy, yield10y from FRED. When FRED data is empty the
// hardcoded KNOWN_RATES / LAST_MOVE values are still filled in for display,
// but they are tagged as "fallback" in `sources`, listed in `warnings`, and
// give a monetary score of 0 — they never count as live data.
export async function computeMacroFundamentals(
  fredData: FredDataMap,
  opts?: {
    usdImpliedPath3m?: number | null;
    policyRates?: PolicyRatesReport | null;
    officialFundamentals?: OfficialFundamentalsReport | null;
  },
): Promise<MacroFundamentalsResult> {
  const monetarySc: Record<string, number> = {};
  const inflationSc: Record<string, number> = {};
  const growthSc: Record<string, number> = {};
  const details: DetailsMap = {};
  const sources: Record<string, CurrencyFieldSources> = {};
  const asOfMap: Record<string, Record<string, string>> = {};
  const warnings: string[] = [];

  for (const ccy of CURRENCIES) {
    const d = fredData[ccy] || {};
    const det: Partial<CurrencyDetails> = {};
    const src: CurrencyFieldSources = {};

    // ── policy rate + 3m path ────────────────────────────────────────────────
    // USD/EUR/GBP come from FRED. CAD/AUD/NZD/CHF/JPY come from official
    // central-bank / BIS feeds (policy-rates.ts). Those five NEVER fall back to
    // the stale FRED IRSTCI01* series: if the official fetch fails the rate is
    // labelled fallback and the monetary score is 0.
    const official = opts?.policyRates?.rates?.[ccy] ?? null;
    const officialCcy = (OFFICIAL_RATE_CCYS as readonly string[]).includes(ccy);
    if (officialCcy) {
      if (official && official.value != null) {
        det.current_rate = round(official.value, 2);
        src.current_rate = "official";
        const hist = official.history ?? [];
        const lastDate = official.date ?? (hist.length ? hist[hist.length - 1]!.date : null);
        if (hist.length > 0 && lastDate) {
          const norm = hist.map((p) => ({
            date: p.date.length === 7 ? `${p.date}-01` : p.date,
            value: p.value,
          }));
          const lastMs = new Date(lastDate.length === 7 ? `${lastDate}-01` : lastDate).getTime();
          const idx = findClosestIndex(
            norm,
            lastMs - 3 * 30 * 24 * 60 * 60 * 1000,
            LOOKBACK_TOLERANCE_MS.threeMonths,
          );
          if (idx >= 0) {
            det.policy_path_3m = round(official.value - norm[idx]!.value, 3);
            src.policy_path_3m = "official";
          } else {
            src.policy_path_3m = "missing";
          }
        } else {
          src.policy_path_3m = "missing";
        }
      } else {
        det.current_rate = KNOWN_RATES[ccy] ?? 0;
        src.current_rate = "fallback";
        src.policy_path_3m = "missing";
        warnings.push(`${ccy}: official policy-rate feed unavailable — rate shown as fallback, monetary pillar set to 0.`);
      }
    } else {
      const rateSeries = d.rate;
      if (rateSeries && rateSeries.length > 0) {
        const lastVal = safeLastValue(rateSeries);
        if (lastVal != null) {
          det.current_rate = round(lastVal, 2);
          src.current_rate = "fred";
        } else {
          det.current_rate = KNOWN_RATES[ccy] ?? 0;
          src.current_rate = "fallback";
        }

        // policy_path_3m = current - (closest value to 3 months ago) in percentage points
        const lastObs = rateSeries[rateSeries.length - 1];
        const lastMs = new Date(lastObs.date).getTime();
        const threeMonthsAgoMs = lastMs - 3 * 30 * 24 * 60 * 60 * 1000; // ~3 months
        const idx = findClosestIndex(rateSeries, threeMonthsAgoMs, LOOKBACK_TOLERANCE_MS.threeMonths);
        if (idx >= 0) {
          const back = rateSeries[idx].value;
          det.policy_path_3m = round(lastVal! - back, 3);
          src.policy_path_3m = "fred";
        } else {
          det.policy_path_3m = (LAST_MOVE[ccy] ?? 0) * 0.25;
          src.policy_path_3m = "fallback";
        }
      } else {
        det.current_rate = KNOWN_RATES[ccy] ?? 0;
        det.policy_path_3m = (LAST_MOVE[ccy] ?? 0) * 0.25;
        src.current_rate = "fallback";
        src.policy_path_3m = "fallback";
      }
    }

    // ── CPI YoY (BUG 2 fix: 1y lookback for both quarterly & monthly) ──
    // v2: also the 3m change in YoY (momentum), via yoyAtMs(last-3m).
    // Official CPI (OECD SDMX: GBP/JPY/AUD/CAD/NZD/CHF) replaces stale FRED.
    // USD and EUR still read FRED (current).
    const offRow = opts?.officialFundamentals?.byCcy?.[ccy];
    const cpiSeries = offRow?.cpi?.points?.length ? offRow.cpi.points : d.cpi;
    const cpiSource: "fred" | "official" | "missing" = offRow?.cpi?.points?.length
      ? "official"
      : cpiSeries && cpiSeries.length > 0
        ? "fred"
        : "missing";
    if (cpiSeries && cpiSeries.length > 0) {
      const lastObs = cpiSeries[cpiSeries.length - 1];
      const lastMs = new Date(lastObs.date).getTime();
      const oneYearAgoMs = lastMs - 365 * 24 * 60 * 60 * 1000;
      const idx = findClosestIndex(cpiSeries, oneYearAgoMs, LOOKBACK_TOLERANCE_MS.oneYear);
      if (idx >= 0) {
        const back = cpiSeries[idx].value;
        if (back && back !== 0) {
          det.cpi_yoy = round((lastObs.value / back - 1) * 100, 2);
        }
      }
      if (det.cpi_yoy != null) {
        const yoy3mAgo = yoyAtMs(cpiSeries, lastMs - 3 * 30 * 24 * 60 * 60 * 1000);
        if (yoy3mAgo != null) det.cpi_yoy_chg_3m = round(det.cpi_yoy - yoy3mAgo, 3);
      }
      // Nowcast-lite: average of the last 3 monthly CPI changes (trend pace,
      // not a forecast model — labelled as trend wherever surfaced).
      // Quarterly CPI (e.g. NZD) is skipped: three quarters would not be a
      // monthly pace.
      if (offRow?.cpi?.frequency !== "Q" && cpiSeries.length >= 4) {
        const mom: number[] = [];
        for (let i = cpiSeries.length - 3; i < cpiSeries.length; i++) {
          const prev = cpiSeries[i - 1]?.value;
          const cur = cpiSeries[i]?.value;
          if (prev && cur && Number.isFinite(prev) && Number.isFinite(cur)) mom.push((cur / prev - 1) * 100);
        }
        if (mom.length === 3) det.cpi_mom3_avg = round(mom.reduce((s, v) => s + v, 0) / 3, 3);
      }
      if (det.cpi_yoy != null) src.cpi_yoy = cpiSource;
      if (det.cpi_yoy_chg_3m != null) src.cpi_yoy_chg_3m = cpiSource;
      if (det.cpi_mom3_avg != null) src.cpi_mom3_avg = cpiSource;
    }

    // ── Unemployment + 6m change ──
    // EUR uses Eurostat une_rt_m (official); other currencies use FRED.
    const unempSeries = offRow?.unemp?.points?.length ? offRow.unemp.points : d.unemp;
    const unempSource: "fred" | "official" | "missing" = offRow?.unemp?.points?.length
      ? "official"
      : unempSeries && unempSeries.length > 0
        ? "fred"
        : "missing";
    if (unempSeries && unempSeries.length > 0) {
      const lastVal = safeLastValue(unempSeries);
      if (lastVal != null) {
        det.unemp = round(lastVal, 2);
        const lastObs = unempSeries[unempSeries.length - 1];
        const lastMs = new Date(lastObs.date).getTime();
        const sixMonthsAgoMs = lastMs - 6 * 30 * 24 * 60 * 60 * 1000;
        const idx = findClosestIndex(unempSeries, sixMonthsAgoMs, LOOKBACK_TOLERANCE_MS.sixMonths);
        if (idx >= 0) {
          det.unemp_chg_6m = round(lastVal - unempSeries[idx].value, 2);
        }
        src.unemp = unempSource;
        if (det.unemp_chg_6m != null) src.unemp_chg_6m = unempSource;
      }
    }
    if (ccy === "EUR" && unempSource === "missing") {
      warnings.push("EUR: official unemployment unavailable (Eurostat) — unemployment fields set to null.");
    }

    // ── GDP YoY ──
    // v2: also the 1y change in YoY (is growth momentum rising or fading?).
    // NZD supplies an official YoY growth series (Stats NZ); CHF uses FRED
    // CLVMNACSCAB1GQCH (level); all others use their FRED level series.
    const gdpSeries = offRow?.gdp?.points?.length ? offRow.gdp.points : d.gdp;
    const gdpSource: "fred" | "official" | "missing" = offRow?.gdp?.points?.length
      ? "official"
      : gdpSeries && gdpSeries.length > 0
        ? "fred"
        : "missing";
    const gdpKind = offRow?.gdp?.points?.length ? offRow.gdp.kind : "level";
    if (gdpSeries && gdpSeries.length > 0) {
      const lastObs = gdpSeries[gdpSeries.length - 1];
      const lastMs = new Date(lastObs.date).getTime();
      const oneYearAgoMs = lastMs - 365 * 24 * 60 * 60 * 1000;
      if (gdpKind === "yoy") {
        det.gdp_yoy = round(lastObs.value, 2);
        const prior = valueAtMs(gdpSeries, oneYearAgoMs, LOOKBACK_TOLERANCE_MS.oneYear);
        if (prior != null) {
          det.gdp_yoy_chg_1y = round(det.gdp_yoy - prior, 3);
          det.gdp_yoy_next_trend = round(det.gdp_yoy + det.gdp_yoy_chg_1y / 4, 3);
        }
      } else {
        const idx = findClosestIndex(gdpSeries, oneYearAgoMs, LOOKBACK_TOLERANCE_MS.oneYear);
        if (idx >= 0) {
          const back = gdpSeries[idx].value;
          if (back && back !== 0) {
            det.gdp_yoy = round((lastObs.value / back - 1) * 100, 2);
          }
        }
        if (det.gdp_yoy != null) {
          const yoy1yAgo = yoyAtMs(gdpSeries, oneYearAgoMs);
          if (yoy1yAgo != null) {
            det.gdp_yoy_chg_1y = round(det.gdp_yoy - yoy1yAgo, 3);
            // Nowcast-lite: damped trend extrapolation (labelled trend, not a forecast model).
            det.gdp_yoy_next_trend = round(det.gdp_yoy + det.gdp_yoy_chg_1y / 4, 3);
          }
        }
      }
      if (det.gdp_yoy != null) src.gdp_yoy = gdpSource;
      if (det.gdp_yoy_chg_1y != null) src.gdp_yoy_chg_1y = gdpSource;
      if (det.gdp_yoy_next_trend != null) src.gdp_yoy_next_trend = gdpSource;
    }

    // ── 10Y yield ──
    // EUR uses the ECB AAA euro-area spot curve (proxy, official); the old
    // FRED IRLTLT01EZM156N series stops in 2026-01. Other currencies use FRED.
    const offY10 = offRow?.yield10y?.points;
    const y10Series = offY10?.length ? offY10 : d.yield10y;
    if (y10Series && y10Series.length > 0) {
      const lastVal = safeLastValue(y10Series);
      if (lastVal != null) {
        det.yield10y = round(lastVal, 2);
        src.yield10y = offY10?.length ? "official" : "fred";
      }
    }
    if (ccy === "EUR" && !offY10?.length) {
      warnings.push("EUR: official 10Y yield unavailable (ECB AAA spot curve) — 10Y field set to null.");
    }

    // ── Provenance for the remaining fields ──
    // Nothing below writes a substitute value: a field is either a FRED
    // observation or it stays undefined ("missing"). The loop only records
    // which of the two happened, and keeps the fallback flags set above.
    for (const f of DETAIL_FIELDS) {
      if (!src[f]) src[f] = det[f] != null ? "fred" : "missing";
    }

    details[ccy] = det;
    sources[ccy] = src;
    // Per-field as-of: latest observation date actually used per factor.
    const asOfCcy: Record<string, string> = {};
    for (const [factor, series] of Object.entries(d)) {
      if (Array.isArray(series) && series.length > 0) {
        const lastDate = String((series[series.length - 1] as { date?: string })?.date ?? "").slice(0, 10);
        if (lastDate) asOfCcy[factor] = lastDate;
      }
    }
    if (officialCcy && official && official.value != null && official.date) {
      asOfCcy.rate = official.date.slice(0, 10);
    }
    if (offRow?.cpi?.points?.length) {
      asOfCcy.cpi = offRow.cpi.points[offRow.cpi.points.length - 1]!.date;
    }
    if (offRow?.unemp?.points?.length) {
      asOfCcy.unemp = offRow.unemp.points[offRow.unemp.points.length - 1]!.date;
    }
    if (offRow?.gdp?.points?.length) {
      asOfCcy.gdp = offRow.gdp.points[offRow.gdp.points.length - 1]!.date;
    }
    if (offRow?.yield10y?.points?.length) {
      asOfCcy.yield10y = offRow.yield10y.points[offRow.yield10y.points.length - 1]!.date;
    }
    asOfMap[ccy] = asOfCcy;

    // ── Scores ──
    // A hardcoded rate is not a live rate. Scoring the KNOWN_RATES fallback
    // would put stale numbers into the composite and into every pair ranked
    // from it, so a non-live rate contributes nothing here and is reported
    // in `warnings` instead.
    const rateIsLive =
      (src.current_rate === "fred" || src.current_rate === "official") &&
      (src.policy_path_3m === "fred" || src.policy_path_3m === "official");
    // v2 monetary: realised policy path blended with ex-post real rate
    // (rate − CPI YoY) when CPI is live. Same live-data gate as v1.
    const realRate =
      rateIsLive &&
      det.cpi_yoy != null &&
      (src.cpi_yoy === "fred" || src.cpi_yoy === "official")
        ? (det.current_rate ?? 0) - det.cpi_yoy
        : null;
    monetarySc[ccy] = rateIsLive
      ? scoreMonetaryPillar(
          det.policy_path_3m,
          realRate,
          ccy === "USD" ? opts?.usdImpliedPath3m ?? null : null,
        )
      : 0;
    if (!rateIsLive) {
      warnings.push(
        `${ccy}: policy rate or 3m path is not live (${src.current_rate}/${src.policy_path_3m}). ` +
          `Monetary pillar set to 0 for ${ccy}.`
      );
    }
    inflationSc[ccy] = scoreInflationPillar(det.cpi_yoy, det.cpi_yoy_chg_3m);
    if (src.cpi_yoy === "missing") {
      warnings.push(`${ccy}: CPI YoY missing. Inflation pillar treated as neutral.`);
    }
    growthSc[ccy] = scoreGrowthPillar(det.gdp_yoy, det.gdp_yoy_chg_1y, det.unemp_chg_6m);
    if (src.gdp_yoy === "missing") {
      warnings.push(`${ccy}: GDP YoY missing. Growth pillar treated as neutral.`);
    }
  }

  return {
    monetary_sc: monetarySc,
    inflation_sc: inflationSc,
    growth_sc: growthSc,
    details,
    sources,
    asOf: asOfMap,
    warnings,
  };
}

// ─── buildComposite (port of Python lines 686-702) ────────────────────────
export function buildComposite(
  monetarySc: Record<string, number>,
  inflationSc: Record<string, number>,
  growthSc: Record<string, number>,
  cotScores: Record<string, number>,
  momScores: Record<string, number>
): CompositeResult {
  const composite: Record<string, number> = {};
  const attribution: Record<string, any> = {};

  for (const ccy of CURRENCIES) {
    const cM = (monetarySc[ccy] ?? 0) * PILLAR_WEIGHTS.monetary;
    const cI = (inflationSc[ccy] ?? 0) * PILLAR_WEIGHTS.inflation;
    const cG = (growthSc[ccy] ?? 0) * PILLAR_WEIGHTS.growth;
    const cS =
      ((cotScores[ccy] ?? 0) * 0.5 + (momScores[ccy] ?? 0) * 0.5) *
      PILLAR_WEIGHTS.sentiment;

    composite[ccy] = round(cM + cI + cG + cS, 3);
    attribution[ccy] = {
      Monetary: round(cM, 3),
      Inflation: round(cI, 3),
      Growth: round(cG, 3),
      Sentiment: round(cS, 3),
    };
  }

  return { composite, attribution };
}

// ─── computeMomentumScores (port of Python lines 388-413) ────────────────
//
// Fetches 8 FX ETFs via Yahoo (120d period, 1d candles). Computes:
//   r20 = last / last[-21] - 1   (20-day return)
//   r60 = last / last[-61] - 1   (60-day return)
//   score = clamp((r20*0.5 + r60*0.5) / 0.03, [-1, 1])
export async function computeMomentumScores(): Promise<Record<string, number>> {
  const scores: Record<string, number> = {};
  for (const c of CURRENCIES) scores[c] = 0;

  const tickers = Object.values(MOM_TICKERS);
  const period2 = new Date();
  const period1 = new Date(period2.getTime() - 120 * 24 * 60 * 60 * 1000);

  try {
    const prices = await fetchYahooMulti(tickers, {
      period1,
      period2,
      interval: "1d",
    });

    for (const [ccy, tk] of Object.entries(MOM_TICKERS)) {
      const candles = prices[tk];
      if (!candles || candles.length <= 65) continue;
      const last = candles[candles.length - 1].close;
      const r20Back = candles[candles.length - 21]?.close;
      const r60Back = candles[candles.length - 61]?.close;
      if (!r20Back || !r60Back || !r20Back || !r60Back) continue;
      const r20 = last / r20Back - 1;
      const r60 = last / r60Back - 1;
      scores[ccy] = round(clamp((r20 * 0.5 + r60 * 0.5) / 0.03), 3);
    }
  } catch (e: unknown) {
    console.warn(`  [MOM] fetch failed: ${(e instanceof Error ? e.message : String(e))}`);
  }

  return scores;
}

// ─── computeCommodityScores (port of Python lines 415-437) ────────────────
//
// Fetches commodity futures (60d, 1d candles). Computes:
//   chg = last / last[-20] - 1   (20-day return)
//   score = clamp(chg / 0.04) * dir
export async function computeCommodityScores(): Promise<Record<string, number>> {
  const scores: Record<string, number> = {};
  for (const c of CURRENCIES) scores[c] = 0;

  // Unique tickers
  const tickerSet = new Set<string>();
  for (const v of Object.values(COMMODITY_TICKERS)) tickerSet.add(v.ticker);
  const tickers = [...tickerSet];

  const period2 = new Date();
  const period1 = new Date(period2.getTime() - 60 * 24 * 60 * 60 * 1000);

  try {
    const prices = await fetchYahooMulti(tickers, {
      period1,
      period2,
      interval: "1d",
    });

    for (const [ccy, meta] of Object.entries(COMMODITY_TICKERS)) {
      const candles = prices[meta.ticker];
      if (!candles || candles.length < 20) continue;
      const last = candles[candles.length - 1].close;
      const back = candles[candles.length - 20].close;
      if (!back || back === 0) continue;
      const chg = last / back - 1;
      scores[ccy] = round(clamp(chg / 0.04) * meta.dir, 3);
    }
  } catch (e: unknown) {
    console.warn(`  [COMM] fetch failed: ${(e instanceof Error ? e.message : String(e))}`);
  }

  return scores;
}


// MACROSYNERGY: CIP Carry Signal (understanding-the-dollar-cross-currency-basis)
export interface CIPCarryScore { ccy: string; rateDifferential: number; carryScore: number; signal: "CARRY_LONG" | "CARRY_SHORT" | "NEUTRAL"; }
export function computeCIPCarryScore(rates: Record<string, number>, usdRate: number = 5.25): CIPCarryScore[] {
  const result: CIPCarryScore[] = []; const maxDiff = 5.0;
  for (const [ccy, rate] of Object.entries(rates)) { if (ccy === "USD") continue; const diff = rate - usdRate; const cs = Math.max(-1, Math.min(1, diff / maxDiff)); result.push({ ccy, rateDifferential: diff, carryScore: cs, signal: cs > 0.3 ? "CARRY_LONG" : cs < -0.3 ? "CARRY_SHORT" : "NEUTRAL" }); }
  return result.sort((a, b) => b.carryScore - a.carryScore);
}
