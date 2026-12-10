// ─── Test the MRKT claim: "trade the repricing, not the first spike" ────────
//
// MRKT (mrktedge.ai) teaches: measure the surprise, then trade the move that
// follows the first spike. That is a claim about what price does AFTER the
// release day. We have never tested it. This script does, with free data only.
//
// Inputs, all free:
//   - FRED release dates for US CPI (release 10) and US PCE (release 53)
//   - FRED daily closes: DTWEXBGS (broad dollar index), DEXUSEU (USD per EUR)
//
// For each release date `d` we take the first trading day on or after `d`:
//   ret0 = close(day 0) / close(day -1) - 1   the first spike
//   ret1 = close(day +1) / close(day 0) - 1   the next session
//   ret5 = close(day +5) / close(day 0) - 1   the next week
//
// Then we ask three questions:
//   1. Does the next session continue the first spike, or fade it?
//   2. Is the day after a release calmer or wilder than a normal day?
//   3. Does a big first spike (|ret0| >= 0.4%) fade more than a small one?
//
// Run: set -a; . ./.env.local; set +a; npx --yes tsx@4 scripts/repricing-study.ts

import { writeFileSync } from "node:fs";

const FRED_ROOT = "https://api.stlouisfed.org/fred";
const YEARS = 15;

interface Obs {
  date: string;
  value: number;
}

function normalCDF(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * ax);
  const erfApprox =
    1 -
    t *
      (0.254829592 +
        t *
          (-0.284496736 +
            t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) *
      Math.exp(-ax * ax);
  return 0.5 * (1 + sign * erfApprox);
}

function mean(a: number[]): number {
  return a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0;
}

function stdev(a: number[]): number {
  if (a.length < 2) return 0;
  const m = mean(a);
  return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1));
}

/** One-sample t-test vs 0. Returns t and the two-sided p (normal approx). */
function tTest(a: number[]): { n: number; mean: number; t: number; p: number } {
  const n = a.length;
  const m = mean(a);
  const sd = stdev(a);
  const t = sd > 0 ? m / (sd / Math.sqrt(n)) : 0;
  const p = Math.max(0, Math.min(1, 2 * (1 - normalCDF(Math.abs(t)))));
  return { n, mean: m, t, p };
}

function corr(x: number[], y: number[]): { r: number; p: number } {
  const n = Math.min(x.length, y.length);
  if (n < 3) return { r: 0, p: 1 };
  const mx = mean(x);
  const my = mean(y);
  let sxy = 0,
    sxx = 0,
    syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (x[i] - mx) * (y[i] - my);
    sxx += (x[i] - mx) ** 2;
    syy += (y[i] - my) ** 2;
  }
  if (sxx <= 0 || syy <= 0) return { r: 0, p: 1 };
  const r = sxy / Math.sqrt(sxx * syy);
  const t = Math.abs(r) < 1 ? (r * Math.sqrt(n - 2)) / Math.sqrt(1 - r * r) : 0;
  return { r, p: Math.max(0, Math.min(1, 2 * (1 - normalCDF(Math.abs(t))))) };
}

function r4(x: number): number {
  return Math.round(x * 10000) / 10000;
}

function shiftDays(date: string, days: number): string {
  return new Date(Date.parse(date + "T00:00:00Z") + days * 86400_000)
    .toISOString()
    .slice(0, 10);
}

async function fred(path: string, params: Record<string, string>): Promise<any> {
  const key = process.env.FRED_API_KEY;
  if (!key) throw new Error("FRED_API_KEY is not set");
  const url =
    `${FRED_ROOT}/${path}?` +
    new URLSearchParams({ ...params, api_key: key, file_type: "json" }).toString();
  const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`${path} HTTP ${res.status}`);
  return res.json();
}

async function series(id: string, from: string): Promise<Obs[]> {
  const json = await fred("series/observations", { series_id: id, observation_start: from });
  return (json.observations ?? [])
    .filter((o: any) => o.value && o.value !== ".")
    .map((o: any) => ({ date: o.date, value: Number(o.value) }))
    .filter((o: Obs) => Number.isFinite(o.value) && o.value > 0);
}

async function releaseDates(releaseId: number, from: string): Promise<string[]> {
  const json = await fred("release/dates", {
    release_id: String(releaseId),
    realtime_start: from,
    include_release_dates_with_no_data: "true",
    sort_order: "asc",
    limit: "1000",
  });
  return (json.release_dates ?? []).map((r: any) => r.date).filter(Boolean);
}

interface Row {
  date: string;
  ret0: number;
  ret1: number;
  ret5: number;
}

/** Build the event rows for one price series and one set of release dates. */
function buildRows(dates: string[], close: Obs[]): Row[] {
  const idx = new Map<string, number>();
  close.forEach((o, i) => idx.set(o.date, i));
  const rows: Row[] = [];
  for (const d of dates) {
    let i = -1;
    for (let k = 0; k < 10; k++) {
      const j = idx.get(shiftDays(d, k));
      if (j != null) {
        i = j;
        break;
      }
    }
    if (i < 1 || i + 5 >= close.length) continue;
    const p0 = close[i - 1].value;
    const p1 = close[i].value;
    const p2 = close[i + 1].value;
    const p6 = close[i + 5].value;
    rows.push({
      date: d,
      ret0: (p1 / p0 - 1) * 100,
      ret1: (p2 / p1 - 1) * 100,
      ret5: (p6 / p1 - 1) * 100,
    });
  }
  return rows;
}

function absMean(a: number[]): number {
  return mean(a.map((v) => Math.abs(v)));
}

function summarise(name: string, rows: Row[], all: Obs[]) {
  const ret0 = rows.map((r) => r.ret0);
  const ret1 = rows.map((r) => r.ret1);
  const ret5 = rows.map((r) => r.ret5);

  const up = rows.filter((r) => r.ret0 > 0);
  const down = rows.filter((r) => r.ret0 < 0);
  const big = rows.filter((r) => Math.abs(r.ret0) >= 0.4);
  const small = rows.filter((r) => Math.abs(r.ret0) < 0.4);

  // Baseline: every day, same length of history.
  const daily: number[] = [];
  for (let i = 1; i < all.length; i++) {
    daily.push((all[i].value / all[i - 1].value - 1) * 100);
  }

  const c01 = corr(ret0, ret1);
  const c05 = corr(ret0, ret5);

  return {
    series: name,
    events: rows.length,
    first_day: { mean_pct: r4(mean(ret0)), t: r4(tTest(ret0).t), p: r4(tTest(ret0).p) },
    next_day: {
      mean_pct: r4(mean(ret1)),
      t: r4(tTest(ret1).t),
      p: r4(tTest(ret1).p),
      after_up_mean_pct: r4(mean(up.map((r) => r.ret1))),
      after_up_n: up.length,
      after_down_mean_pct: r4(mean(down.map((r) => r.ret1))),
      after_down_n: down.length,
    },
    next_week: {
      mean_pct: r4(mean(ret5)),
      t: r4(tTest(ret5).t),
      p: r4(tTest(ret5).p),
    },
    continuation: {
      corr_ret0_ret1: r4(c01.r),
      p_ret0_ret1: r4(c01.p),
      corr_ret0_ret5: r4(c05.r),
      p_ret0_ret5: r4(c05.p),
    },
    big_spike: {
      n: big.length,
      mean_ret1_pct: r4(mean(big.map((r) => r.ret1))),
      follow_through_rate: r4(
        big.filter((r) => Math.sign(r.ret1) === Math.sign(r.ret0)).length /
          Math.max(1, big.length)
      ),
    },
    small_move: {
      n: small.length,
      mean_ret1_pct: r4(mean(small.map((r) => r.ret1))),
    },
    volatility: {
      abs_move_next_day_pct: r4(absMean(ret1)),
      abs_move_normal_day_pct: r4(absMean(daily)),
      ratio: r4(absMean(ret1) / Math.max(1e-9, absMean(daily))),
    },
  };
}

async function main() {
  console.log(
    `stats check: Φ(1.96) = ${normalCDF(1.96).toFixed(5)} (expect 0.97500)`
  );
  const start = shiftDays(new Date().toISOString().slice(0, 10), -YEARS * 365);

  const [cpiDates, pceDates, dxy, eurusd] = await Promise.all([
    releaseDates(10, start),
    releaseDates(53, start),
    series("DTWEXBGS", shiftDays(start, -30)),
    series("DEXUSEU", shiftDays(start, -30)),
  ]);

  console.log(
    `sources: CPI releases ${cpiDates.length}, PCE releases ${pceDates.length}, ` +
      `dollar index ${dxy.length} days, EURUSD ${eurusd.length} days`
  );

  const results = {
    generated_at: new Date().toISOString(),
    window: { start, end: new Date().toISOString().slice(0, 10) },
    claim_tested:
      "MRKT: the first spike after a release is not the trade; the repricing that follows is.",
    studies: [
      summarise("US CPI → broad dollar", buildRows(cpiDates, dxy), dxy),
      summarise("US CPI → EURUSD", buildRows(cpiDates, eurusd), eurusd),
      summarise("US PCE → broad dollar", buildRows(pceDates, dxy), dxy),
    ],
    limits: [
      "Prices are FRED daily closes (reference rates), not intraday quotes. The first spike inside the release minute is not visible.",
      "Surprise is not measured here. This test only asks what price does after the release day.",
      "Day 0 is the first trading day on or after the release date. A Friday release shifts the next session to Monday.",
      "Two events and 15 years give about 170 rows per series. That is enough to see a large effect, not a small one.",
    ],
  };

  for (const s of results.studies) {
    console.log(`\n── ${s.series} (n=${s.events})`);
    console.log(
      `   first day      mean ${s.first_day.mean_pct}%  p=${s.first_day.p}`
    );
    console.log(
      `   next day       mean ${s.next_day.mean_pct}%  p=${s.next_day.p}` +
        `   after up: ${s.next_day.after_up_mean_pct}% (n=${s.next_day.after_up_n})` +
        `   after down: ${s.next_day.after_down_mean_pct}% (n=${s.next_day.after_down_n})`
    );
    console.log(
      `   next week      mean ${s.next_week.mean_pct}%  p=${s.next_week.p}`
    );
    console.log(
      `   continuation   corr(day0, next day) ${s.continuation.corr_ret0_ret1} p=${s.continuation.p_ret0_ret1}` +
        `   corr(day0, week) ${s.continuation.corr_ret0_ret5} p=${s.continuation.p_ret0_ret5}`
    );
    console.log(
      `   big spike      n=${s.big_spike.n} mean next day ${s.big_spike.mean_ret1_pct}%  follows through ${(
        s.big_spike.follow_through_rate * 100
      ).toFixed(0)}%`
    );
    console.log(
      `   volatility     |next day| ${s.volatility.abs_move_next_day_pct}% vs normal ${s.volatility.abs_move_normal_day_pct}%  ratio ${s.volatility.ratio}`
    );
  }

  const out = "src/data/repricing_study_results.json";
  writeFileSync(out, JSON.stringify(results, null, 2));
  console.log(`\nwritten: ${out}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
