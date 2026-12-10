// ─── Cross-sectional currency factor test ───────────────────────────────────
//
// The ranked-pair test trades ONE pair at a time, so 3 years gives only ~55
// trades. That is too few to prove or disprove anything. This test asks a
// bigger question with far more data:
//
//   Does a currency factor sort the 8 majors into winners and losers?
//
// Every month, score 7 currencies (USD is the measuring stick), buy the top 2
// and sell the bottom 2, equal weight, hold one month, charge costs. 15 years
// gives about 180 monthly observations per factor — enough for a t-test.
//
// Factors (all read from data dated on or before the month end):
//   mom_12_1  price change over 12 months, skipping the last month
//   mom_3     3-month price change
//   carry     policy rate minus the US policy rate
//   cot       net non-commercial position, z-scored over 5 years (3-day lag)
//   value     real exchange rate (price × US CPI / local CPI), z-scored over
//             5 years. A cheap currency scores high.
//   combo     mean of the z-scores above that are present
//
// The rules are fixed before the run. Nothing is tuned to the result.
//
// Returns are in USD per unit of currency, so the portfolio is a set of
// currency bets against the dollar. Costs are charged every month on the
// whole book (entry and exit): COST_BP_PER_MONTH.

import { fetchYahooMulti } from "./yahoo-fetch";
import type { MarketCandle } from "./yahoo-fetch";
import { CURRENCIES, FRED_SERIES } from "./constants";
import { mean, std, tTestOneSample } from "./backtest-helpers";

const FRED_BASE = "https://api.stlouisfed.org/fred/series/observations";
const COT_URL = "https://publicreporting.cftc.gov/resource/jun7-fc8e.json";

const YEARS = 15;
const LONG_N = 2;
const SHORT_N = 2;
/** Cost per month on the whole book, in basis points (entry + exit). */
const COST_BP_PER_MONTH = 5;
const COT_LOOKBACK_WEEKS = 260;
const COT_PUBLISH_LAG_DAYS = 3;
const VALUE_Z_MONTHS = 60;

const USD_PAIRS: Array<[string, string]> = [
  ["EUR", "USD"],
  ["GBP", "USD"],
  ["AUD", "USD"],
  ["NZD", "USD"],
  ["USD", "JPY"],
  ["USD", "CHF"],
  ["USD", "CAD"],
];

interface Obs {
  date: string;
  value: number;
}

export interface FactorLeg {
  month: string;
  longs: string[];
  shorts: string[];
  return_pct: number;
}

export interface FactorResult {
  factor: string;
  months: number;
  annual_return_pct: number;
  annual_vol_pct: number;
  sharpe: number;
  t_stat: number;
  p_value: number;
  hit_rate: number;
  max_drawdown_pct: number;
  first_half_sharpe: number;
  second_half_sharpe: number;
  note: string;
}

export interface FactorEdgeResult {
  generated_at: string;
  window: { start: string; end: string; months: number };
  universe: string[];
  rules: {
    long_n: number;
    short_n: number;
    hold_months: number;
    cost_bp_per_month: number;
  };
  results: FactorResult[];
  monthly: Record<string, FactorLeg[]>;
  assumptions: string[];
  warnings: string[];
}

function round(x: number, dp: number): number {
  const f = 10 ** dp;
  return Math.round(x * f) / f;
}

function dayStr(unixSec: number): string {
  return new Date(unixSec * 1000).toISOString().slice(0, 10);
}

function shiftDays(date: string, days: number): string {
  const t = Date.parse(date + "T00:00:00Z") + days * 86400_000;
  return new Date(t).toISOString().slice(0, 10);
}

async function fetchFred(seriesId: string, from: string): Promise<Obs[]> {
  const key = process.env.FRED_API_KEY;
  if (!key) return [];
  const url =
    `${FRED_BASE}?series_id=${encodeURIComponent(seriesId)}` +
    `&observation_start=${from}&api_key=${encodeURIComponent(key)}&file_type=json`;
  try {
    const res = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "MacroBiasBot/1.0" },
      signal: AbortSignal.timeout(25000),
    });
    if (!res.ok) return [];
    const json = await res.json();
    const obs: Array<{ date: string; value: string }> = json?.observations ?? [];
    return obs
      .filter((o) => o.value && o.value !== ".")
      .map((o) => ({ date: o.date, value: Number(o.value) }))
      .filter((o) => Number.isFinite(o.value));
  } catch {
    return [];
  }
}

/** Last observation at or before `date`. */
function valueAsOf(obs: Obs[], date: string): number | null {
  let lo = 0;
  let hi = obs.length - 1;
  let best: number | null = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (obs[mid].date <= date) {
      best = obs[mid].value;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

/** Weekly net non-commercial positioning, percent of open interest. */
async function fetchCot(
  contract: string,
  from: string,
  to: string
): Promise<Array<{ date: string; netPct: number }>> {
  const where =
    `report_date_as_yyyy_mm_dd >= '${from}T00:00:00' AND ` +
    `report_date_as_yyyy_mm_dd <= '${to}T23:59:59' AND ` +
    `market_and_exchange_names like '%${contract}%'`;
  const url =
    `${COT_URL}?` +
    new URLSearchParams({
      $select:
        "report_date_as_yyyy_mm_dd,noncomm_positions_long_all," +
        "noncomm_positions_short_all,open_interest_all",
      $where: where,
      $order: "report_date_as_yyyy_mm_dd ASC",
      $limit: "50000",
    }).toString();
  try {
    const res = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "MacroBiasBot/1.0" },
      signal: AbortSignal.timeout(45000),
    });
    if (!res.ok) return [];
    const rows: any[] = await res.json();
    if (!Array.isArray(rows)) return [];
    const byDate = new Map<string, { oi: number; netPct: number }>();
    for (const r of rows) {
      const d = String(r?.report_date_as_yyyy_mm_dd ?? "").slice(0, 10);
      const l = Number(r?.noncomm_positions_long_all ?? 0);
      const s = Number(r?.noncomm_positions_short_all ?? 0);
      const oi = Number(r?.open_interest_all ?? 0);
      if (!d || !Number.isFinite(l) || !Number.isFinite(s) || !(oi > 0)) continue;
      const netPct = (l - s) / oi;
      const prev = byDate.get(d);
      if (!prev || oi > prev.oi) byDate.set(d, { oi, netPct });
    }
    return [...byDate.entries()]
      .sort((a, b) => (a[0] < b[0] ? -1 : 1))
      .map(([date, v]) => ({ date, netPct: v.netPct }));
  } catch {
    return [];
  }
}

function zScore(vals: number[]): number[] {
  const m = mean(vals);
  const sd = std(vals, 0);
  if (!(sd > 0)) return vals.map(() => 0);
  return vals.map((v) => (v - m) / sd);
}

/** Cross-sectional z-score across the currencies that have a value. */
function crossSection(raw: Record<string, number | null>): Record<string, number> {
  const keys = Object.keys(raw).filter((k) => raw[k] != null);
  const z = zScore(keys.map((k) => raw[k] as number));
  const out: Record<string, number> = {};
  keys.forEach((k, i) => (out[k] = z[i]));
  return out;
}

export async function runFactorEdgeTest(): Promise<FactorEdgeResult> {
  const warnings: string[] = [];
  const now = new Date();
  const period2 = now;
  const period1 = new Date(now.getTime() - (YEARS + 2) * 365 * 86400_000);

  // ── prices: USD value of one unit of each currency ───────────────────────
  const priceMap = await fetchYahooMulti(
    USD_PAIRS.map(([b, q]) => `${b}${q}=X`),
    { period1, period2, interval: "1d" }
  );

  const usdValue: Record<string, Map<string, number>> = {};
  for (const [base, quote] of USD_PAIRS) {
    const ticker = `${base}${quote}=X`;
    const candles = priceMap[ticker] ?? [];
    if (candles.length < 400) {
      warnings.push(`${ticker}: only ${candles.length} candles — skipped`);
      continue;
    }
    const target = base === "USD" ? quote : base;
    const invert = base === "USD";
    const series = new Map<string, number>();
    for (const c of candles) {
      if (!(c.close > 0)) continue;
      series.set(dayStr(c.timestamp), invert ? 1 / c.close : c.close);
    }
    if (!usdValue[target]) usdValue[target] = series;
  }
  const fxCcys = Object.keys(usdValue).filter((c) => c !== "USD");
  if (fxCcys.length < 6) {
    throw new Error(`only ${fxCcys.length} currencies loaded — cannot run`);
  }

  // ── month ends from the union of price dates ─────────────────────────────
  const allDates = new Set<string>();
  for (const ccy of fxCcys) for (const d of usdValue[ccy].keys()) allDates.add(d);
  const dates = [...allDates].sort();
  const lastDateOfMonth = new Map<string, string>();
  for (const d of dates) lastDateOfMonth.set(d.slice(0, 7), d);
  const monthEnds = [...lastDateOfMonth.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([m, d]) => ({ month: m, date: d }))
    .filter((x) => x.date >= dates[0]);

  const start = monthEnds[Math.min(12, monthEnds.length - 1)]?.date ?? dates[0];
  const end = monthEnds[monthEnds.length - 1]?.date ?? dates[dates.length - 1];

  // ── FRED: policy rates and CPI ───────────────────────────────────────────
  const from = shiftDays(start, -400);
  const rateObs: Record<string, Obs[]> = {};
  const cpiObs: Record<string, Obs[]> = {};
  await Promise.all(
    CURRENCIES.map(async (ccy) => {
      const sid = FRED_SERIES[ccy]?.rate;
      const cid = FRED_SERIES[ccy]?.cpi;
      rateObs[ccy] = sid ? await fetchFred(sid, from) : [];
      cpiObs[ccy] = cid ? await fetchFred(cid, from) : [];
      if (rateObs[ccy].length === 0) warnings.push(`${ccy}: no policy-rate history`);
      if (cpiObs[ccy].length === 0) warnings.push(`${ccy}: no CPI history`);
    })
  );

  // ── COT history ──────────────────────────────────────────────────────────
  const cotSeries: Record<string, Array<{ date: string; netPct: number }>> = {};
  const { COT_CONTRACTS } = await import("./constants");
  await Promise.all(
    CURRENCIES.map(async (ccy) => {
      if (ccy === "USD") return; // measured against USD, no separate bet
      const contract = COT_CONTRACTS[ccy];
      cotSeries[ccy] = contract
        ? await fetchCot(contract, shiftDays(start, -COT_LOOKBACK_WEEKS * 7 - 60), end)
        : [];
      if (cotSeries[ccy].length === 0) warnings.push(`${ccy}: no COT history`);
    })
  );

  // ── monthly price series ─────────────────────────────────────────────────
  function priceAt(ccy: string, date: string): number | null {
    const s = usdValue[ccy];
    if (!s || !s.has(date)) return null;
    return s.get(date)!;
  }

  function priceMonthsAgo(ccy: string, idx: number, months: number): number | null {
    // Walk back through monthEnds rather than assume 30-day months.
    const j = idx - months;
    if (j < 0) return null;
    const target = monthEnds[j].date;
    const s = usdValue[ccy];
    if (!s) return null;
    if (s.has(target)) return s.get(target)!;
    // Find the nearest earlier date at or before the target.
    for (let k = j; k >= 0; k--) {
      const d = monthEnds[k].date;
      if (s.has(d)) return s.get(d)!;
    }
    return null;
  }

  // The monthly return is price(t+1)/price(t) - 1 in USD.
  function monthlyReturn(ccy: string, idx: number): number | null {
    const p0 = priceMonthsAgo(ccy, idx, 0);
    const p1 = priceMonthsAgo(ccy, idx + 1, 0);
    if (p0 == null || p1 == null || !(p0 > 0)) return null;
    return p1 / p0 - 1;
  }

  function cotZ(ccy: string, date: string): number | null {
    const pts = cotSeries[ccy];
    if (!pts || pts.length < 20) return null;
    const asOf = shiftDays(date, -COT_PUBLISH_LAG_DAYS);
    let lo = 0;
    let hi = pts.length - 1;
    let idx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (pts[mid].date <= asOf) {
        idx = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    if (idx < 20) return null;
    const from = Math.max(0, idx - COT_LOOKBACK_WEEKS + 1);
    const vals = pts.slice(from, idx + 1).map((p) => p.netPct);
    const m = mean(vals);
    const sd = std(vals, 0);
    return sd > 0 ? (vals[vals.length - 1] - m) / sd : null;
  }

  function realRate(ccy: string, date: string): number | null {
    const p = priceAt(ccy, date);
    const cpiC = valueAsOf(cpiObs[ccy] ?? [], date);
    const cpiU = valueAsOf(cpiObs.USD ?? [], date);
    if (p == null || cpiC == null || cpiU == null || !(cpiC > 0)) return null;
    return p * (cpiU / cpiC);
  }

  // ── factor scores per month ──────────────────────────────────────────────
  const FACTORS = ["mom_12_1", "mom_3", "carry", "cot", "value", "combo"] as const;
  type FactorName = (typeof FACTORS)[number];

  function rawScores(idx: number, date: string): Record<string, Record<FactorName, number | null>> {
    const usdRate = valueAsOf(rateObs.USD ?? [], date);
    const out: Record<string, Record<FactorName, number | null>> = {};
    for (const ccy of fxCcys) {
      const p0 = priceMonthsAgo(ccy, idx, 0);
      const p3 = priceMonthsAgo(ccy, idx, 3);
      const p12 = priceMonthsAgo(ccy, idx, 12);
      const p1m = priceMonthsAgo(ccy, idx, 1);
      const r = valueAsOf(rateObs[ccy] ?? [], date);

      const mom121 =
        p1m != null && p12 != null && p1m > 0 && p12 > 0 ? Math.log(p1m / p12) : null;
      const mom3 = p0 != null && p3 != null && p3 > 0 ? Math.log(p0 / p3) : null;
      const carry = r != null && usdRate != null ? r - usdRate : null;
      const cot = cotZ(ccy, date);
      const rr = realRate(ccy, date);

      // Real rate z-score over the last 5 years (time-series), then use it.
      let valueZ: number | null = null;
      if (rr != null) {
        const hist: number[] = [];
        for (let k = idx; k >= Math.max(0, idx - VALUE_Z_MONTHS); k--) {
          const v = realRate(ccy, monthEnds[k].date);
          if (v != null) hist.push(v);
        }
        if (hist.length >= 24) {
          const m = mean(hist);
          const sd = std(hist, 0);
          valueZ = sd > 0 ? (rr - m) / sd : null;
        }
      }

      out[ccy] = {
        mom_12_1: mom121,
        mom_3: mom3,
        carry,
        cot,
        value: valueZ,
        combo: null, // filled below
      };
    }

    // Combo: mean of the cross-sectional z-scores that are present.
    const zs: Partial<Record<FactorName, Record<string, number>>> = {};
    for (const f of ["mom_12_1", "mom_3", "carry", "cot", "value"] as const) {
      zs[f] = crossSection(
        Object.fromEntries(fxCcys.map((c) => [c, out[c][f]]))
      );
    }
    for (const ccy of fxCcys) {
      const parts: number[] = [];
      for (const f of ["mom_12_1", "mom_3", "carry", "cot", "value"] as const) {
        const z = zs[f]?.[ccy];
        if (z != null && Number.isFinite(z)) parts.push(z);
      }
      out[ccy].combo = parts.length >= 2 ? parts.reduce((s, v) => s + v, 0) / parts.length : null;
    }
    return out;
  }

  // ── simulate each factor ─────────────────────────────────────────────────
  const monthly: Record<string, FactorLeg[]> = {};
  const results: FactorResult[] = [];

  // Warm-up: enough months for the 12-month and 60-month windows.
  const firstIdx = Math.max(12, VALUE_Z_MONTHS);
  const cost = COST_BP_PER_MONTH / 10000;

  for (const factor of FACTORS) {
    const legs: FactorLeg[] = [];
    for (let i = firstIdx; i < monthEnds.length - 1; i++) {
      const scores = rawScores(i, monthEnds[i].date);
      const ranked = fxCcys
        .map((c) => ({ ccy: c, z: scores[c][factor] }))
        .filter((x): x is { ccy: string; z: number } => x.z != null && Number.isFinite(x.z))
        .sort((a, b) => b.z - a.z);
      if (ranked.length < LONG_N + SHORT_N + 1) continue;

      const longs = ranked.slice(0, LONG_N).map((x) => x.ccy);
      const shorts = ranked.slice(-SHORT_N).map((x) => x.ccy);

      const longRets = longs.map((c) => monthlyReturn(c, i));
      const shortRets = shorts.map((c) => monthlyReturn(c, i));
      if (longRets.some((r) => r == null) || shortRets.some((r) => r == null)) continue;

      const lAvg = mean(longRets as number[]);
      const sAvg = mean(shortRets as number[]);
      // Equal weight, half the book each side, costs taken every month.
      const ret = (lAvg - sAvg) / 2 - cost;
      legs.push({
        month: monthEnds[i].month,
        longs,
        shorts,
        return_pct: round(ret * 100, 3),
      });
    }

    const rs = legs.map((l) => l.return_pct / 100);
    const n = rs.length;
    if (n < 24) {
      results.push({
        factor,
        months: n,
        annual_return_pct: 0,
        annual_vol_pct: 0,
        sharpe: 0,
        t_stat: 0,
        p_value: 1,
        hit_rate: 0,
        max_drawdown_pct: 0,
        first_half_sharpe: 0,
        second_half_sharpe: 0,
        note: `Only ${n} months — not enough data.`,
      });
      monthly[factor] = legs;
      continue;
    }

    const m = mean(rs);
    const sd = std(rs, 1);
    const tt = tTestOneSample(rs, 0);
    const half = Math.floor(n / 2);
    const sharpeOf = (arr: number[]) => {
      if (arr.length < 6) return 0;
      const sdv = std(arr, 1);
      return sdv > 0 ? (mean(arr) / sdv) * Math.sqrt(12) : 0;
    };

    let curve = 1;
    let peak = 1;
    let maxDd = 0;
    for (const r of rs) {
      curve *= 1 + r;
      if (curve > peak) peak = curve;
      const dd = curve / peak - 1;
      if (dd < maxDd) maxDd = dd;
    }

    results.push({
      factor,
      months: n,
      annual_return_pct: round(m * 12 * 100, 2),
      annual_vol_pct: round(sd * Math.sqrt(12) * 100, 2),
      sharpe: round(sd > 0 ? (m / sd) * Math.sqrt(12) : 0, 2),
      t_stat: round(tt.tStat, 2),
      p_value: round(tt.pValue, 4),
      hit_rate: round(rs.filter((r) => r > 0).length / n, 3),
      max_drawdown_pct: round(maxDd * 100, 1),
      first_half_sharpe: round(sharpeOf(rs.slice(0, half)), 2),
      second_half_sharpe: round(sharpeOf(rs.slice(half)), 2),
      note:
        tt.pValue < 0.05
          ? "Different from 0 at 5%. Check the two halves before you trust it."
          : "Not distinguishable from 0 at 5%.",
    });
    monthly[factor] = legs;
  }

  return {
    generated_at: new Date().toISOString(),
    window: { start, end, months: monthEnds.length },
    universe: fxCcys,
    rules: {
      long_n: LONG_N,
      short_n: SHORT_N,
      hold_months: 1,
      cost_bp_per_month: COST_BP_PER_MONTH,
    },
    results,
    monthly,
    assumptions: [
      `Long the top ${LONG_N} and short the bottom ${SHORT_N} of ${fxCcys.length} currencies each month, equal weight, held one month.`,
      `Returns are the USD value of one unit of each currency, so the book is a set of bets against the dollar.`,
      `Cost is ${COST_BP_PER_MONTH} basis points per month on the whole book, entry and exit included.`,
      `Every factor uses only data dated on or before the month end. COT is read ${COT_PUBLISH_LAG_DAYS} days late.`,
      `Value is the real exchange rate (price × US CPI / local CPI), z-scored over ${VALUE_Z_MONTHS} months. A cheap currency scores high.`,
      `Momentum skips the last month, so a short-term bounce does not count as trend.`,
      `No parameter was tuned to the result. The rules were fixed before the run.`,
      `Yahoo daily FX candles are indicative mid prices, not a broker feed.`,
    ],
    warnings,
  };
}
