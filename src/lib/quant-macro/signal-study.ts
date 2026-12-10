// ─── Signal event study: does the ranking pick the winning side? ─────────────
//
// The ranked-pair test trades ONE pair at a time, so 3 years gives ~55 trades
// and no answer. This test uses every day instead of every trade:
//
//   For each signal day, score all 8 currencies. For all 28 pairs, note the
//   gap (base score minus quote score) and the side it implies. Then measure
//   the pair's move over the next 1, 5 and 20 days IN THAT SIDE.
//
// Two questions:
//   1. Do larger gaps lead to better moves? (buckets by gap size)
//   2. Does a higher gap rank predict a better move? (daily rank correlation,
//      averaged, then t-tested across days)
//
// Overlapping windows inflate a t-test, so the sample steps by the horizon:
// for the 20-day horizon only every 20th day is used. That keeps every
// observation independent.
//
// Costs are charged on every observation (3 pips round turn, per pair).
//
// Composite proxy is the same as the pair backtest: monetary pillar +
// sentiment (0.5 × COT + 0.5 × momentum). Inflation and growth are not in it.

import { fetchYahooMulti } from "./yahoo-fetch";
import type { MarketCandle } from "./yahoo-fetch";
import {
  COT_CONTRACTS,
  CURRENCIES,
  FRED_SERIES,
  MAJOR_PAIRS,
  PILLAR_WEIGHTS,
} from "./constants";
import { mean, std, tTestOneSample, spearmanCorrelation } from "./backtest-helpers";

const FRED_BASE = "https://api.stlouisfed.org/fred/series/observations";
const COT_URL = "https://publicreporting.cftc.gov/resource/jun7-fc8e.json";

const YEARS = 15;
const WARMUP_DAYS = 70;
const COT_LOOKBACK_WEEKS = 260;
const COT_PUBLISH_LAG_DAYS = 3;
const COT_EXTRA_DAYS = COT_LOOKBACK_WEEKS * 7 + 60;
const COST_PIPS_ROUND_TURN = 3;
const HORIZONS = [1, 5, 20] as const;
const BUCKETS: Array<[number, number]> = [
  [0, 20],
  [20, 40],
  [40, 60],
  [60, 80],
  [80, 500],
];

interface Obs {
  date: string;
  value: number;
}

export interface BucketRow {
  gap_from: number;
  gap_to: number;
  n: number;
  mean_net_pct: number;
  hit_rate: number;
  t_stat: number;
  p_value: number;
}

export interface HorizonResult {
  horizon_days: number;
  observations: number;
  days: number;
  all_net_pct: number;
  all_t: number;
  all_p: number;
  buckets: BucketRow[];
  /** Mean daily rank correlation between gap and forward return. */
  rank_ic: number;
  rank_ic_t: number;
  rank_ic_p: number;
  /** Top bucket minus bottom bucket, in percent. */
  spread_pct: number;
  spread_t: number;
  spread_p: number;
}

export interface SignalStudyResult {
  generated_at: string;
  window: { start: string; end: string; trading_days: number };
  pairs: number;
  cost_pips_round_turn: number;
  composite: string;
  horizons: HorizonResult[];
  warnings: string[];
  notes: string[];
}

function round(x: number, dp: number): number {
  const f = 10 ** dp;
  return Math.round(x * f) / f;
}

function clamp(x: number, lo = -1, hi = 1): number {
  return Math.max(lo, Math.min(hi, x));
}

function pipSize(quote: string): number {
  return quote === "JPY" ? 0.01 : 0.0001;
}

function dayStr(unixSec: number): string {
  return new Date(unixSec * 1000).toISOString().slice(0, 10);
}

function shiftDays(date: string, days: number): string {
  const t = Date.parse(date + "T00:00:00Z") + days * 86400_000;
  return new Date(t).toISOString().slice(0, 10);
}

async function fetchFredSeries(seriesId: string, from: string): Promise<Obs[]> {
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

function valueAsOf(obs: Obs[], date: string): number | null {
  let lo = 0;
  let hi = obs.length - 1;
  let best: number | null = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (obs[mid].date <= date) {
      best = obs[mid].value;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return best;
}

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
      if (!d || !(oi > 0)) continue;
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

export async function runSignalStudy(): Promise<SignalStudyResult> {
  const warnings: string[] = [];
  const now = new Date();
  const period1 = new Date(now.getTime() - (YEARS + 1) * 365 * 86400_000);
  const period2 = new Date(now.getTime() + 86400_000);

  const tickers = MAJOR_PAIRS.map(([b, q]) => `${b}${q}=X`);
  const priceMap = await fetchYahooMulti(tickers, {
    period1,
    period2,
    interval: "1d",
  });

  interface Pair {
    base: string;
    quote: string;
    candles: MarketCandle[];
    idx: Map<string, number>;
  }
  const pairs: Pair[] = [];
  const dateSet = new Set<string>();
  for (const [base, quote] of MAJOR_PAIRS) {
    const candles = priceMap[`${base}${quote}=X`] ?? [];
    if (candles.length < WARMUP_DAYS + 30) {
      warnings.push(`${base}/${quote}: only ${candles.length} candles — skipped`);
      continue;
    }
    const idx = new Map<string, number>();
    candles.forEach((c, i) => idx.set(dayStr(c.timestamp), i));
    for (const d of idx.keys()) dateSet.add(d);
    pairs.push({ base, quote, candles, idx });
  }
  if (!pairs.length) throw new Error("no FX history");

  const dates = [...dateSet].sort();
  const start = dates[0];
  const end = dates[dates.length - 1];

  // policy rates
  const rateObs: Record<string, Obs[]> = {};
  const from = shiftDays(start, -400);
  await Promise.all(
    CURRENCIES.map(async (c) => {
      const sid = FRED_SERIES[c]?.rate;
      rateObs[c] = sid ? await fetchFredSeries(sid, from) : [];
      if (!rateObs[c].length) warnings.push(`${c}: no rate history — monetary 0`);
    })
  );

  // COT
  const cotSeries: Record<string, Array<{ date: string; netPct: number }>> = {};
  await Promise.all(
    CURRENCIES.map(async (c) => {
      const contract = c === "USD" ? "DOLLAR INDEX" : COT_CONTRACTS[c];
      cotSeries[c] = contract
        ? await fetchCot(contract, shiftDays(start, -COT_EXTRA_DAYS), end)
        : [];
      if (!cotSeries[c].length) warnings.push(`${c}: no COT history — COT 0`);
    })
  );

  // equal-weight currency index for momentum
  const index: Record<string, number[]> = {};
  for (const c of CURRENCIES) index[c] = new Array(dates.length).fill(NaN);
  for (let i = 0; i < dates.length; i++) {
    const d = dates[i];
    for (const c of CURRENCIES) {
      let sum = 0;
      let n = 0;
      for (const p of pairs) {
        const ci = p.idx.get(d);
        if (ci == null) continue;
        const price = p.candles[ci].close;
        if (!(price > 0)) continue;
        const sign = p.base === c ? 1 : p.quote === c ? -1 : 0;
        if (!sign) continue;
        sum += sign * Math.log(price);
        n++;
      }
      if (n) index[c][i] = sum / n;
    }
  }

  const momScore = (c: string, i: number) => {
    const s = index[c];
    const a = s[i];
    const b20 = s[i - 20];
    const b60 = s[i - 60];
    if (!Number.isFinite(a) || !Number.isFinite(b20) || !Number.isFinite(b60)) return 0;
    const r20 = Math.exp(a - b20) - 1;
    const r60 = Math.exp(a - b60) - 1;
    return clamp((r20 * 0.5 + r60 * 0.5) / 0.03);
  };

  const monetaryScore = (c: string, d: string) => {
    const obs = rateObs[c];
    if (!obs?.length) return 0;
    const v = valueAsOf(obs, d);
    const b = valueAsOf(obs, shiftDays(d, -90));
    if (v == null || b == null) return 0;
    return clamp((v - b) / 0.5);
  };

  const cotScore = (c: string, d: string) => {
    const pts = cotSeries[c];
    if (!pts || pts.length < 20) return 0;
    const asOf = shiftDays(d, -COT_PUBLISH_LAG_DAYS);
    let lo = 0;
    let hi = pts.length - 1;
    let at = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (pts[mid].date <= asOf) {
        at = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    if (at < 20) return 0;
    const fromI = Math.max(0, at - COT_LOOKBACK_WEEKS + 1);
    const vals = pts.slice(fromI, at + 1).map((p) => p.netPct);
    const m = mean(vals);
    const sd = std(vals, 0);
    return sd > 0 ? clamp((vals[vals.length - 1] - m) / sd / 2.5) : 0;
  };

  const composite = (c: string, i: number) => {
    const sentiment = cotScore(c, dates[i]) * 0.5 + momScore(c, i) * 0.5;
    return (
      monetaryScore(c, dates[i]) * PILLAR_WEIGHTS.monetary +
      sentiment * PILLAR_WEIGHTS.sentiment
    );
  };

  const horizons: HorizonResult[] = [];

  for (const h of HORIZONS) {
    const rows: Array<{ gap: number; ret: number; date: string }> = [];
    const icByDay: number[] = [];

    for (let i = WARMUP_DAYS; i + h < dates.length; i += h) {
      const comp: Record<string, number> = {};
      for (const c of CURRENCIES) comp[c] = composite(c, i);

      const gaps: number[] = [];
      const rets: number[] = [];
      for (const p of pairs) {
        const ci = p.idx.get(dates[i]);
        if (ci == null || ci + h >= p.candles.length) continue;
        const gap = (comp[p.base] - comp[p.quote]) * 100;
        const dir = gap >= 0 ? 1 : -1;
        const p0 = p.candles[ci].close;
        const p1 = p.candles[ci + h].close;
        if (!(p0 > 0) || !(p1 > 0)) continue;
        const gross = (p1 / p0 - 1) * dir;
        const cost = (COST_PIPS_ROUND_TURN * pipSize(p.quote)) / p0;
        const net = gross - cost;
        rows.push({ gap: Math.abs(gap), ret: net * 100, date: dates[i] });
        gaps.push(gap);
        rets.push(p1 / p0 - 1);
      }
      if (gaps.length >= 20) {
        icByDay.push(spearmanCorrelation(gaps, rets));
      }
    }

    const buckets: BucketRow[] = [];
    for (const [lo, hi] of BUCKETS) {
      const sub = rows.filter((r) => r.gap >= lo && r.gap < hi);
      const rs = sub.map((r) => r.ret);
      const tt = rs.length >= 3 ? tTestOneSample(rs, 0) : { tStat: 0, pValue: 1 };
      buckets.push({
        gap_from: lo,
        gap_to: hi === 500 ? 999 : hi,
        n: rs.length,
        mean_net_pct: round(mean(rs), 4),
        hit_rate: rs.length ? round(rs.filter((r) => r > 0).length / rs.length, 3) : 0,
        t_stat: round(tt.tStat, 2),
        p_value: round(tt.pValue, 4),
      });
    }

    const all = rows.map((r) => r.ret);
    const allT = tTestOneSample(all, 0);
    const icT = tTestOneSample(icByDay, 0);

    // Spread test: wide gaps (40+) against thin gaps (under 20), compared
    // inside the same day so the two sides see the same market. The 80+ bucket
    // is often empty, so it cannot be the top side.
    const wideRows = rows.filter((r) => r.gap >= 40);
    const thinRows = rows.filter((r) => r.gap < 20);
    const spreadByDay: number[] = [];
    for (let i = WARMUP_DAYS; i + h < dates.length; i += h) {
      const d = dates[i];
      const hiR = wideRows.filter((r) => r.date === d);
      const loR = thinRows.filter((r) => r.date === d);
      if (hiR.length && loR.length) {
        spreadByDay.push(mean(hiR.map((r) => r.ret)) - mean(loR.map((r) => r.ret)));
      }
    }
    const spreadT = tTestOneSample(spreadByDay, 0);
    const spreadPct =
      mean(wideRows.map((r) => r.ret)) - mean(thinRows.map((r) => r.ret));

    horizons.push({
      horizon_days: h,
      observations: rows.length,
      days: new Set(rows.map((r) => r.date)).size,
      all_net_pct: round(mean(all), 4),
      all_t: round(allT.tStat, 2),
      all_p: round(allT.pValue, 4),
      buckets,
      rank_ic: round(mean(icByDay), 4),
      rank_ic_t: round(icT.tStat, 2),
      rank_ic_p: round(icT.pValue, 4),
      spread_pct: round(spreadPct, 4),
      spread_t: round(spreadT.tStat, 2),
      spread_p: round(spreadT.pValue, 4),
    });
  }

  return {
    generated_at: new Date().toISOString(),
    window: { start, end, trading_days: dates.length },
    pairs: pairs.length,
    cost_pips_round_turn: COST_PIPS_ROUND_TURN,
    composite:
      "monetary (90-day rate change) + 0.5×COT + 0.5×momentum, weights rescaled for 4 pillars",
    horizons,
    warnings,
    notes: [
      "Every pair is scored, not just the top one, so the sample is in thousands.",
      "Signal days step by the horizon, so windows do not overlap and the t-test is honest.",
      "The gap is base score minus quote score, times 100. The side is the sign of the gap.",
      "Return is measured in the side the gap implies, net of 3 pips round turn.",
      "Rank IC is the daily rank correlation between gap and forward return, t-tested across days. Positive = higher gap means a better move.",
      "Spread is the 80+ gap bucket minus the 0-20 bucket, t-tested across days.",
      "Inflation and growth pillars are not in the composite here — the same limit as the trade test.",
    ],
  };
}
