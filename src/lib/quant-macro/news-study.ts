// ─── News event study: does a release move the dollar? ──────────────────────
//
// The playbook says: a reading above forecast is good or bad for a currency.
// This test checks that claim on 15 years of real releases.
//
// For each event we need three things:
//   1. the release date           — FRED release calendar (exact dates)
//   2. the number released        — the FIRST-RELEASE value (ALFRED vintage),
//                                   dated by the day it was published
//   3. the market's reaction      — dollar index close on that day vs the day
//                                   before (releases print at 08:30 New York,
//                                   so the daily close contains the move)
//
// THE HONEST LIMIT: free consensus forecasts do not exist. So "surprise" here
// is the change from the previous reading, not actual minus what the market
// expected. It is a stand-in, and the results are read as "does a hotter or
// colder number move the dollar", not "does a beat of consensus move it".
//
// Events:
//   CPI            — year-over-year inflation, from CPIAUCSL
//   Nonfarm payrolls — monthly change in PAYEMS
//
// Reaction is measured for 1 day and 5 days, split by surprise bucket, and
// separately for a hiking Fed (DFF up over 6 months) and a cutting Fed.

import type { MarketCandle } from "./yahoo-fetch";
import { fetchFredFirstReleaseSeries } from "./fred-vintage";

const FRED_BASE = "https://api.stlouisfed.org/fred/series/observations";
const FRED_RELEASES = "https://api.stlouisfed.org/fred/release/dates";

const YEARS = 15;
const Z_WINDOW = 36;

export interface NewsBucket {
  label: string;
  n: number;
  mean_1d_pct: number;
  mean_5d_pct: number;
  hit_1d: number;
  t_1d: number;
  p_1d: number;
}

export interface NewsEventResult {
  event: string;
  release_id: number;
  events: number;
  surprise_definition: string;
  proxy_used: string;
  buckets: NewsBucket[];
  /** Rank correlation between surprise z and 1-day dollar move. */
  corr_z_1d: number;
  corr_z_1d_p: number;
  hiking: { n: number; mean_1d_pct: number; hit_1d: number };
  cutting: { n: number; mean_1d_pct: number; hit_1d: number };
}

export interface NewsStudyResult {
  generated_at: string;
  window: { start: string; end: string };
  events: NewsEventResult[];
  assumptions: string[];
  warnings: string[];
}

interface Obs {
  date: string;
  value: number;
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

/** Small t-test, duplicated here to keep the module standalone. */
function tTest(arr: number[]): { t: number; p: number } {
  const n = arr.length;
  if (n < 3) return { t: 0, p: 1 };
  const m = arr.reduce((s, v) => s + v, 0) / n;
  const varr = arr.reduce((s, v) => s + (v - m) ** 2, 0) / (n - 1);
  const sd = Math.sqrt(varr);
  if (!(sd > 0)) return { t: 0, p: 1 };
  return { t: m / (sd / Math.sqrt(n)), p: NaN };
}

/** Two-sided p from a t value, normal approximation (n is large here). */
function pFromT(t: number): number {
  const x = Math.abs(t) / Math.SQRT2;
  const k = 1 / (1 + 0.3275911 * x);
  const erf =
    1 -
    k *
      (0.254829592 +
        k * (-0.284496736 + k * (1.421413741 + k * (-1.453152027 + k * 1.061405429)))) *
      Math.exp(-x * x);
  return Math.max(0, Math.min(1, 1 - erf));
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

async function fetchReleaseDates(releaseId: number, from: string): Promise<string[]> {
  const key = process.env.FRED_API_KEY;
  if (!key) return [];
  const url =
    `${FRED_RELEASES}?release_id=${releaseId}` +
    `&realtime_start=${from}&include_release_dates_with_no_data=true` +
    `&sort_order=asc&limit=1000&api_key=${encodeURIComponent(key)}&file_type=json`;
  try {
    const res = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "MacroBiasBot/1.0" },
      signal: AbortSignal.timeout(25000),
    });
    if (!res.ok) return [];
    const json = await res.json();
    const rows: Array<{ date: string }> = json?.release_dates ?? [];
    return rows.map((r) => r.date).filter(Boolean);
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

function stdOf(arr: number[]): number {
  if (arr.length < 2) return 0;
  const m = arr.reduce((s, v) => s + v, 0) / arr.length;
  return Math.sqrt(arr.reduce((s, v) => s + (v - m) ** 2, 0) / (arr.length - 1));
}

function corr(x: number[], y: number[]): number {
  const n = Math.min(x.length, y.length);
  if (n < 3) return 0;
  const mx = x.slice(0, n).reduce((s, v) => s + v, 0) / n;
  const my = y.slice(0, n).reduce((s, v) => s + v, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (x[i] - mx) * (y[i] - my);
    sxx += (x[i] - mx) ** 2;
    syy += (y[i] - my) ** 2;
  }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : 0;
}

export async function runNewsStudy(): Promise<NewsStudyResult> {
  const warnings: string[] = [];
  const start = shiftDays(new Date().toISOString().slice(0, 10), -YEARS * 365);

  // ── price series, one per currency we test ───────────────────────────────
  // Positive reaction always means "that currency went up", so the same
  // table can compare a hot US CPI with a hot euro-area HICP.
  const { fetchYahooCandles } = await import("./yahoo-fetch");
  const from = new Date(Date.parse(start + "T00:00:00Z") - 30 * 86400_000);
  const to = new Date();

  const dxyRaw = await fetchYahooCandles("DX-Y.NYB", {
    period1: from,
    period2: to,
    interval: "1d",
  });
  const eurRaw = await fetchYahooCandles("EURUSD=X", {
    period1: from,
    period2: to,
    interval: "1d",
  });

  const px: Record<string, MarketCandle[]> = {};
  const proxyName: Record<string, string> = {};
  if (dxyRaw.length > 500) {
    px.USD = dxyRaw;
    proxyName.USD = "DX-Y.NYB";
  } else if (eurRaw.length > 500) {
    px.USD = eurRaw.map((c) => ({
      ...c,
      open: 1 / c.open,
      high: 1 / c.low,
      low: 1 / c.high,
      close: 1 / c.close,
    }));
    proxyName.USD = "1 / EURUSD (dollar proxy)";
    warnings.push("Dollar index history missing — used the inverse euro as the dollar proxy.");
  }
  if (eurRaw.length > 500) {
    px.EUR = eurRaw;
    proxyName.EUR = "EURUSD=X";
  }

  const idxBy: Record<string, Map<string, number>> = {};
  for (const [ccy, candles] of Object.entries(px)) {
    const m = new Map<string, number>();
    candles.forEach((c, i) => m.set(dayStr(c.timestamp), i));
    idxBy[ccy] = m;
  }

  /** Index of the first trading day on or after `date`. -1 when none. */
  function nextTradingDay(ccy: string, date: string): number {
    for (let k = 0; k < 10; k++) {
      const i = idxBy[ccy]?.get(shiftDays(date, k));
      if (i != null) return i;
    }
    return -1;
  }

  const chg = (ccy: string, at: number, days: number): number | null => {
    const series = px[ccy];
    if (!series || at < 1) return null;
    const end = Math.min(at + days, series.length - 1);
    const p0 = series[at - 1].close;
    const p1 = series[end].close;
    if (!(p0 > 0) || !(p1 > 0)) return null;
    return (p1 / p0 - 1) * 100;
  };

  // ── policy rate, for the hiking / cutting split ──────────────────────────
  const dff = await fetchFredSeries("DFF", shiftDays(start, -400));

  const events: NewsEventResult[] = [];

  // Every event is read the same way: does a hotter print lift that
  // currency? Release ids are FRED release ids (verified live).
  const specs: Array<{
    name: string;
    releaseId: number;
    series: string;
    metric: "yoy" | "change";
    proxy: "USD" | "EUR";
  }> = [
    { name: "US CPI", releaseId: 10, series: "CPIAUCSL", metric: "yoy", proxy: "USD" },
    { name: "US PPI", releaseId: 46, series: "PPIACO", metric: "yoy", proxy: "USD" },
    { name: "US PCE", releaseId: 53, series: "PCEPI", metric: "yoy", proxy: "USD" },
    {
      name: "Euro area HICP",
      releaseId: 251,
      series: "CP0000EZ19M086NEST",
      metric: "yoy",
      proxy: "EUR",
    },
    { name: "US payrolls", releaseId: 50, series: "PAYEMS", metric: "change", proxy: "USD" },
  ];

  for (const spec of specs) {
    // First-release series: each point is dated by the day that value was
    // published, so a lookup at a release date returns the print the market
    // saw, not a later revision or a not-yet-published month.
    const obsStart = shiftDays(start, -800);
    const [firstRelease, dates] = await Promise.all([
      fetchFredFirstReleaseSeries(spec.series, { observationStart: obsStart }),
      fetchReleaseDates(spec.releaseId, start),
    ]);
    const series: Obs[] = firstRelease;
    if (!series.length) {
      // Do not fall back to the revised series: it reads the wrong month.
      warnings.push(
        `${spec.name}: first-release (ALFRED) data unavailable — skipped (no revised-data look-ahead)`
      );
      continue;
    }
    if (!dates.length) {
      warnings.push(`${spec.name}: no FRED release dates — skipped`);
      continue;
    }

    // Metric value on a date, plus the value one reading earlier.
    const metricAt = (date: string): { now: number; prev: number } | null => {
      if (spec.metric === "yoy") {
        const a = valueAsOf(series, date);
        const a12 = valueAsOf(series, shiftDays(date, -365));
        const b = valueAsOf(series, shiftDays(date, -31));
        const b12 = valueAsOf(series, shiftDays(date, -396));
        if (a == null || a12 == null || b == null || b12 == null) return null;
        return { now: (a / a12 - 1) * 100, prev: (b / b12 - 1) * 100 };
      }
      const a = valueAsOf(series, date);
      const a1 = valueAsOf(series, shiftDays(date, -31));
      const b = valueAsOf(series, shiftDays(date, -31));
      const b1 = valueAsOf(series, shiftDays(date, -62));
      if (a == null || a1 == null || b == null || b1 == null) return null;
      return { now: a - a1, prev: b - b1 };
    };

    interface Row {
      date: string;
      z: number;
      r1: number;
      r5: number;
      hiking: boolean;
    }
    const rows: Row[] = [];
    const history: number[] = [];

    for (const d of dates) {
      const at = nextTradingDay(spec.proxy, d);
      if (at < 1) continue;
      const m = metricAt(d);
      if (!m) continue;
      const delta = m.now - m.prev;
      const sd = stdOf(history.slice(-Z_WINDOW));
      const z = sd > 0 ? delta / sd : 0;
      history.push(delta);

      const r1 = chg(spec.proxy, at, 1);
      const r5 = chg(spec.proxy, at, 5);
      if (r1 == null || r5 == null) continue;

      const rateNow = valueAsOf(dff, d);
      const rateBack = valueAsOf(dff, shiftDays(d, -182));
      const hiking = rateNow != null && rateBack != null ? rateNow > rateBack : false;

      rows.push({ date: d, z, r1, r5, hiking });
    }

    if (rows.length < 30) {
      warnings.push(`${spec.name}: only ${rows.length} events with price data — skipped`);
      continue;
    }

    const bucket = (label: string, test: (z: number) => boolean): NewsBucket => {
      const sub = rows.filter((r) => test(r.z));
      const a = sub.map((r) => r.r1);
      const b = sub.map((r) => r.r5);
      const tt = tTest(a);
      return {
        label,
        n: sub.length,
        mean_1d_pct: round(a.reduce((s, v) => s + v, 0) / Math.max(1, a.length), 4),
        mean_5d_pct: round(b.reduce((s, v) => s + v, 0) / Math.max(1, b.length), 4),
        hit_1d: round(a.filter((v) => v > 0).length / Math.max(1, a.length), 3),
        t_1d: round(tt.t, 2),
        p_1d: round(pFromT(tt.t), 4),
      };
    };

    const zs = rows.map((r) => r.z);
    const rs = rows.map((r) => r.r1);
    const c = corr(zs, rs);
    // p for the correlation, normal approximation: t = r*sqrt(n-2)/sqrt(1-r^2)
    const n = rows.length;
    const tCorr = Math.abs(c) < 1 ? c * Math.sqrt(n - 2) / Math.sqrt(1 - c * c) : 0;

    const hike = rows.filter((r) => r.hiking);
    const cut = rows.filter((r) => !r.hiking);

    events.push({
      event: spec.name,
      release_id: spec.releaseId,
      events: rows.length,
      surprise_definition: `change in ${spec.metric === "yoy" ? "the year-over-year rate" : "the monthly change"} vs the last reading, divided by its own 36-reading standard deviation`,
      proxy_used: `${proxyName[spec.proxy] ?? spec.proxy} (up = ${spec.proxy} stronger)`,
      buckets: [
        bucket("hot: z >= +1", (z) => z >= 1),
        bucket("in line: |z| < 1", (z) => Math.abs(z) < 1),
        bucket("cold: z <= -1", (z) => z <= -1),
      ],
      corr_z_1d: round(c, 3),
      corr_z_1d_p: round(pFromT(tCorr), 4),
      hiking: {
        n: hike.length,
        mean_1d_pct: round(
          hike.reduce((s, r) => s + r.r1, 0) / Math.max(1, hike.length),
          4
        ),
        hit_1d: round(
          hike.filter((r) => r.r1 > 0).length / Math.max(1, hike.length),
          3
        ),
      },
      cutting: {
        n: cut.length,
        mean_1d_pct: round(
          cut.reduce((s, r) => s + r.r1, 0) / Math.max(1, cut.length),
          4
        ),
        hit_1d: round(cut.filter((r) => r.r1 > 0).length / Math.max(1, cut.length), 3),
      },
    });
  }

  return {
    generated_at: new Date().toISOString(),
    window: { start, end: new Date().toISOString().slice(0, 10) },
    events,
    assumptions: [
      "Release dates come from the FRED release calendar. Only dates with real releases are used.",
      "The number released is the first-release (ALFRED) value, dated by the day it was published. Later revisions are excluded.",
      "Surprise is the change from the last reading. Free consensus forecasts do not exist, so this is not a beat or miss of expectations.",
      "The reaction is measured from the close before the release to the close on the release day, and 5 trading days later, in that currency's own price.",
      "A morning release sits inside that day's close-to-close return. Other news in the same day also counts.",
      "US PPI uses the all-commodities producer index (PPIACO), which is broader and more volatile than the headline finished-goods number.",
      "Euro area HICP is read against EURUSD, so a positive number means the euro rose.",
      "Hiking means the policy rate was higher than six months earlier on the release date.",
    ],
    warnings,
  };
}
