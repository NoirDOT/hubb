// ─── Ranked-pair rule backtest (with costs) ─────────────────────────────────
//
// Tests the rule the live engine uses, on real daily FX prices:
//
//   1. Every 5 trading days, score each currency.
//      composite_proxy = monetary pillar + sentiment pillar, where
//      sentiment = 0.5 × COT + 0.5 × momentum — the same formula as the live
//      engine. COT comes from CFTC history (weekly, 1999 → today), read with
//      a 3-day publication lag so no future data is used.
//      Inflation and growth pillars stay 0 here (they need long FRED history
//      and move slowly). This is a proxy for the live 4-pillar composite,
//      not the same thing.
//   2. Rank the 20 major pairs by composite difference, keep the largest.
//   3. Trade it only if |diff| >= PAIR_CONF_MEDIUM_DIFF (same bar as live).
//   4. Entry: market (next day's open) or pullback (limit 0.5 × ATR(14) from
//      the signal close, valid for 3 days; no fill = no trade).
//      Stop = 1.5 × ATR(14). Target = 3.0 × ATR(14). Time stop = 20 days.
//      One position at a time.
//   5. Costs are charged: spread + slippage per side, in pips.
//
// Monetary pillar = clamp(3-month change in the policy rate / 0.5), exactly as
// the live engine computes it. Momentum pillar = clamp((r20*0.5 + r60*0.5)/0.03)
// on an equal-weight currency index built from the same pairs.
//
// No look-ahead: the signal uses closes up to the signal day only, and the
// entry is the NEXT day's open.

import { fetchYahooMulti } from "./yahoo-fetch";
import type { MarketCandle } from "./yahoo-fetch";
import {
  COT_CONTRACTS,
  CURRENCIES,
  FRED_SERIES,
  MAJOR_PAIRS,
  PAIR_CONF_MEDIUM_DIFF,
  PILLAR_WEIGHTS,
  THRESHOLD_SCALE,
} from "./constants";
import { ATR_PERIOD, EST_COST_PIPS_CROSS, EST_COST_PIPS_USD_QUOTED, STOP_ATR, TARGET_ATR } from "./pair-ticket";
import { mean, std, tTestOneSample } from "./backtest-helpers";
import { FLOW_MARKETS, flowFactorsAt, pairFlow } from "./flow-score";
import { readPairState } from "./pair-state";
import type { PairStateLabel, PendingState } from "./pair-state";

const FRED_BASE = "https://api.stlouisfed.org/fred/series/observations";
const HISTORY_DAYS = 3 * 365;
const HOLD_LIMIT_DAYS = 20;
const REBALANCE_DAYS = 5;
const SIGNAL_WARMUP = 61;
const MIN_TRADES_PER_PAIR = 1;

// ── COT history (CFTC public reporting API) ────────────────────────────────
const COT_URL = "https://publicreporting.cftc.gov/resource/jun7-fc8e.json";
/** Weeks of history used for the COT z-score (5 years). */
const COT_LOOKBACK_WEEKS = 260;
/** The report is dated Tuesday and published Friday — read it 3 days late. */
const COT_PUBLISH_LAG_DAYS = 3;
/** Extra history before the first price bar, so the window is full. */
const COT_EXTRA_DAYS = COT_LOOKBACK_WEEKS * 7 + 30;

// ── Entry rules ───────────────────────────────────────────────────────────
/** Limit distance from the signal close, in ATR. */
const PULLBACK_ATR = 0.5;
/** How many trading days the limit order stays open. */
const PULLBACK_WINDOW_DAYS = 3;

interface Obs {
  date: string;
  value: number;
}

interface CotPoint {
  date: string;
  netPct: number;
}

interface PairSeries {
  base: string;
  quote: string;
  ticker: string;
  candles: MarketCandle[];
  dateIndex: Map<string, number>; // "YYYY-MM-DD" -> candle index
}

export interface PairRuleTrade {
  pair: string;
  direction: "Long" | "Short";
  signal_date: string;
  entry_date: string;
  exit_date: string;
  entry: number;
  exit: number;
  stop: number;
  target: number;
  stop_pips: number;
  r: number;
  exit_reason: "stop" | "target" | "time";
  diff_points: number;
  hold_days: number;
  /** Limit price for a pullback entry; null for a market entry. */
  entry_limit: number | null;
  /** State read on the signal day (same rule as the live engine). */
  state: PairStateLabel;
  action: "Trade" | "Half size" | "Wait";
  flow_score: number;
  flow_label: string;
  trend_20d_pct: number;
}

/** Simple trade statistics for one rule variant. */
export interface VariantStats {
  trades: number;
  win_rate: number;
  avg_r: number;
  total_r: number;
  profit_factor: number;
  p_value: number;
  note: string;
}

export interface PairRuleBacktest {
  generated_at: string;
  window: { start: string; end: string; trading_days: number };
  pairs_tested: number;
  trades: number;
  win_rate: number;
  avg_r: number;
  expectancy_r: number;
  profit_factor: number;
  total_r: number;
  max_drawdown_r: number;
  avg_hold_days: number;
  avg_stop_pips: number;
  stop_atr: number;
  target_atr: number;
  hold_limit_days: number;
  rebalance_days: number;
  entry_mode: "market" | "pullback";
  pullback_atr: number | null;
  pullback_window_days: number | null;
  /** Signals that passed the threshold (before the entry filter). */
  signals: number;
  /** Trades taken / signals. A pullback rule can leave signals unfilled. */
  fill_rate: number;
  cot: {
    used: boolean;
    contracts_fetched: number;
    rows: number;
    lookback_weeks: number;
    publish_lag_days: number;
  };
  signal_threshold_points: number;
  cost_pips_usd_quoted: number;
  cost_pips_cross: number;
  by_pair: Record<string, { trades: number; wins: number; avg_r: number }>;
  by_year: Record<string, { trades: number; avg_r: number }>;
  /** Same trades, split by the state / action rule. */
  by_state: Record<string, VariantStats>;
  /** Filters tested on the same trade list. */
  variants: Record<string, VariantStats>;
  /** Is the average R different from 0, or is it noise? */
  significance: {
    t_stat: number;
    p_value: number;
    ci95_low_r: number;
    ci95_high_r: number;
    note: string;
  };
  assumptions: string[];
  warnings: string[];
  sample_trades: PairRuleTrade[];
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

async function fetchFredSeries(seriesId: string): Promise<Obs[]> {
  const key = process.env.FRED_API_KEY;
  if (!key) return [];
  const start = shiftDays(new Date().toISOString().slice(0, 10), -HISTORY_DAYS - 400);
  const url =
    `${FRED_BASE}?series_id=${encodeURIComponent(seriesId)}` +
    `&observation_start=${start}&api_key=${encodeURIComponent(key)}&file_type=json`;
  try {
    const res = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "MacroBiasBot/1.0" },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) {
      console.warn(`  [BT] FRED ${seriesId} HTTP ${res.status}`);
      return [];
    }
    const json = await res.json();
    const obs: Array<{ date: string; value: string }> = json?.observations ?? [];
    return obs
      .filter((o) => o.value != null && o.value !== ".")
      .map((o) => ({ date: o.date, value: Number(o.value) }))
      .filter((o) => Number.isFinite(o.value));
  } catch (e: unknown) {
    console.warn(
      `  [BT] FRED ${seriesId} failed: ${e instanceof Error ? e.message : String(e)}`
    );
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

/**
 * Weekly net non-commercial positioning per contract, from CFTC history.
 * Rows are de-duplicated to one market per report date (largest open interest).
 */
async function fetchContractHistory(
  contract: string,
  from: string,
  to: string
): Promise<CotPoint[]> {
  const where =
    `report_date_as_yyyy_mm_dd >= '${from}T00:00:00' AND ` +
    `report_date_as_yyyy_mm_dd <= '${to}T23:59:59' AND ` +
    `market_and_exchange_names like '%${contract}%'`;
  const url =
    `${COT_URL}?` +
    new URLSearchParams({
      $select:
        "report_date_as_yyyy_mm_dd,market_and_exchange_names," +
        "noncomm_positions_long_all,noncomm_positions_short_all,open_interest_all",
      $where: where,
      $order: "report_date_as_yyyy_mm_dd ASC",
      $limit: "50000",
    }).toString();

  const res = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "MacroBiasBot/1.0" },
    signal: AbortSignal.timeout(45000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const rows: any[] = await res.json();
  if (!Array.isArray(rows)) return [];

  const byDate = new Map<string, { oi: number; netPct: number }>();
  for (const r of rows) {
    const d = String(r?.report_date_as_yyyy_mm_dd ?? "").slice(0, 10);
    if (!d) continue;
    const l = Number(r?.noncomm_positions_long_all ?? 0);
    const s = Number(r?.noncomm_positions_short_all ?? 0);
    const oi = Number(r?.open_interest_all ?? 0);
    if (!Number.isFinite(l) || !Number.isFinite(s) || !(oi > 0)) continue;
    const netPct = (l - s) / oi;
    const prev = byDate.get(d);
    if (!prev || oi > prev.oi) byDate.set(d, { oi, netPct });
  }

  return [...byDate.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([date, v]) => ({ date, netPct: v.netPct }));
}

function atrAt(candles: MarketCandle[], idx: number, period = ATR_PERIOD): number {
  if (idx < period) return 0;
  let sum = 0;
  for (let i = idx - period + 1; i <= idx; i++) {
    const c = candles[i];
    const pc = candles[i - 1].close;
    sum += Math.max(c.high - c.low, Math.abs(c.high - pc), Math.abs(c.low - pc));
  }
  return sum / period;
}

export async function runPairRuleBacktest(
  opts: { invertDirection?: boolean; entryMode?: "market" | "pullback" } = {}
): Promise<PairRuleBacktest> {
  const entryMode = opts.entryMode ?? "market";
  const warnings: string[] = [];
  const now = new Date();
  const period2 = now;
  const period1 = new Date(now.getTime() - HISTORY_DAYS * 86400_000);

  const tickers = MAJOR_PAIRS.map(([b, q]) => `${b}${q}=X`);
  const priceMap = await fetchYahooMulti(tickers, { period1, period2, interval: "1d" });

  const pairs: PairSeries[] = [];
  const allDates = new Set<string>();
  for (const [base, quote] of MAJOR_PAIRS) {
    const ticker = `${base}${quote}=X`;
    const candles = priceMap[ticker] ?? [];
    if (candles.length < SIGNAL_WARMUP + 30) {
      warnings.push(`${base}/${quote}: only ${candles.length} candles — skipped`);
      continue;
    }
    const dateIndex = new Map<string, number>();
    candles.forEach((c, i) => dateIndex.set(dayStr(c.timestamp), i));
    for (const d of dateIndex.keys()) allDates.add(d);
    pairs.push({ base, quote, ticker, candles, dateIndex });
  }
  if (pairs.length === 0) {
    throw new Error("No FX price history for any pair — cannot backtest");
  }

  const dates = [...allDates].sort();
  const start = dates[0];
  const end = dates[dates.length - 1];

  // ── cross-market history for the flow score ──────────────────────────────
  // Same 8 markets as the live engine. Read once for the whole window, then
  // each signal date is scored with candles up to that date only.
  let flowMap: Record<string, MarketCandle[]> = {};
  try {
    flowMap = await fetchYahooMulti(
      FLOW_MARKETS.map((m) => m.ticker),
      { period1, period2, interval: "1d" }
    );
  } catch (e: unknown) {
    warnings.push(
      `Cross-market prices failed (${e instanceof Error ? e.message : String(e)}) — flow score is 0 for all trades.`
    );
  }
  const flowLegsLoaded = FLOW_MARKETS.filter(
    (m) => (flowMap[m.ticker] ?? []).length > 60
  ).length;
  if (flowLegsLoaded < FLOW_MARKETS.length) {
    warnings.push(
      `Only ${flowLegsLoaded}/${FLOW_MARKETS.length} linked markets have price history — flow score is weaker than live.`
    );
  }

  /** Last candle index whose date is at or before `date`. -1 when none. */
  function lastIdxAtOrBefore(candles: MarketCandle[], date: string): number {
    let lo = 0;
    let hi = candles.length - 1;
    let best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (dayStr(candles[mid].timestamp) <= date) {
        best = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return best;
  }

  // ── policy rates from FRED (no Prisma, no cache) ────────────────────────
  const rateObs: Record<string, Obs[]> = {};
  await Promise.all(
    CURRENCIES.map(async (ccy) => {
      const sid = FRED_SERIES[ccy]?.rate;
      rateObs[ccy] = sid ? await fetchFredSeries(sid) : [];
      if (rateObs[ccy].length === 0) {
        warnings.push(`${ccy}: no policy-rate history — monetary pillar is 0`);
      }
    })
  );

  // ── COT history from CFTC (same contracts as the live engine) ───────────
  const cotSeries: Record<string, CotPoint[]> = {};
  const cotFrom = shiftDays(start, -COT_EXTRA_DAYS);
  let cotRows = 0;
  let cotContracts = 0;
  await Promise.all(
    CURRENCIES.map(async (ccy) => {
      const contract = ccy === "USD" ? "DOLLAR INDEX" : COT_CONTRACTS[ccy];
      if (!contract) {
        cotSeries[ccy] = [];
        return;
      }
      try {
        const pts = await fetchContractHistory(contract, cotFrom, end);
        cotSeries[ccy] = pts;
        cotRows += pts.length;
        if (pts.length > 0) cotContracts++;
        if (pts.length === 0) warnings.push(`${ccy}: no CFTC COT history — COT score is 0`);
      } catch (e: unknown) {
        cotSeries[ccy] = [];
        warnings.push(
          `${ccy}: CFTC COT fetch failed (${e instanceof Error ? e.message : String(e)}) — COT score is 0`
        );
      }
    })
  );
  const cotUsed = cotContracts > 0;

  // ── currency index (equal-weight log price vs the other 7) ──────────────
  const indexSeries: Record<string, number[]> = {};
  for (const ccy of CURRENCIES) indexSeries[ccy] = new Array(dates.length).fill(NaN);
  for (let i = 0; i < dates.length; i++) {
    const d = dates[i];
    for (const ccy of CURRENCIES) {
      let sum = 0;
      let n = 0;
      for (const p of pairs) {
        const ci = p.dateIndex.get(d);
        if (ci == null) continue;
        const price = p.candles[ci].close;
        if (!Number.isFinite(price) || price <= 0) continue;
        const sign = p.base === ccy ? 1 : p.quote === ccy ? -1 : 0;
        if (sign === 0) continue;
        sum += sign * Math.log(price);
        n++;
      }
      if (n > 0) indexSeries[ccy][i] = sum / n;
    }
  }

  function momentumScore(ccy: string, i: number): number {
    const s = indexSeries[ccy];
    const now = s[i];
    const b20 = s[i - 20];
    const b60 = s[i - 60];
    if (!Number.isFinite(now) || !Number.isFinite(b20) || !Number.isFinite(b60)) return 0;
    const r20 = Math.exp(now - b20) - 1;
    const r60 = Math.exp(now - b60) - 1;
    return clamp((r20 * 0.5 + r60 * 0.5) / 0.03);
  }

  function monetaryScore(ccy: string, date: string): number {
    const obs = rateObs[ccy];
    if (!obs || obs.length === 0) return 0;
    const now = valueAsOf(obs, date);
    const back = valueAsOf(obs, shiftDays(date, -90));
    if (now == null || back == null) return 0;
    return clamp((now - back) / 0.5);
  }

  // COT score as of a date: z-score of the last weekly net position against
  // the trailing 5-year window, clamped and divided by 2.5 — same arithmetic
  // as computeCotScores() in cot.ts. Reads only reports published before the
  // signal date.
  const cotMemo = new Map<string, number>();
  function cotScore(ccy: string, date: string): number {
    const asOf = shiftDays(date, -COT_PUBLISH_LAG_DAYS);
    const memoKey = `${ccy}|${asOf}`;
    const hit = cotMemo.get(memoKey);
    if (hit !== undefined) return hit;

    const pts = cotSeries[ccy];
    let out = 0;
    if (pts && pts.length >= 20) {
      let lo = 0;
      let hi = pts.length - 1;
      let idx = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (pts[mid].date <= asOf) {
          idx = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      if (idx >= 20) {
        const from = Math.max(0, idx - COT_LOOKBACK_WEEKS + 1);
        const vals = pts.slice(from, idx + 1).map((p) => p.netPct);
        const m = mean(vals);
        const sd = std(vals, 0);
        out = sd > 0 ? clamp((vals[vals.length - 1] - m) / sd / 2.5) : 0;
      }
    }
    const rounded = Math.round(out * 1000) / 1000;
    cotMemo.set(memoKey, rounded);
    return rounded;
  }

  function compositeProxy(ccy: string, i: number): number {
    const sentiment =
      cotScore(ccy, dates[i]) * 0.5 + momentumScore(ccy, i) * 0.5;
    return (
      monetaryScore(ccy, dates[i]) * PILLAR_WEIGHTS.monetary +
      sentiment * PILLAR_WEIGHTS.sentiment
    );
  }

  // ── simulate ─────────────────────────────────────────────────────────────
  const trades: PairRuleTrade[] = [];
  // Last published state per pair side, so a change must confirm on 3 runs.
  // The test runs every 5 trading days, so a confirmation takes 3 runs.
  const prevStates: Record<string, { state: PairStateLabel; pending?: PendingState }> = {};
  const signalThreshold = PAIR_CONF_MEDIUM_DIFF;
  let signals = 0;
  let i = SIGNAL_WARMUP;

  while (i < dates.length - 2) {
    const comp: Record<string, number> = {};
    for (const ccy of CURRENCIES) comp[ccy] = compositeProxy(ccy, i);

    let bestDiff = 0;
    let bestPair: PairSeries | null = null;
    let bestLong = true;
    for (const p of pairs) {
      const diff = (comp[p.base] - comp[p.quote]) * 100;
      if (!Number.isFinite(diff)) continue;
      if (Math.abs(diff) > Math.abs(bestDiff)) {
        bestDiff = diff;
        bestPair = p;
        bestLong = (diff > 0) !== Boolean(opts.invertDirection);
      }
    }

    if (!bestPair || Math.abs(bestDiff) < signalThreshold) {
      i += REBALANCE_DAYS;
      continue;
    }

    // Price data for the pair on the signal day and the day after.
    const signalDate = dates[i];
    const entryDate = dates[i + 1];
    const sigIdx = bestPair.dateIndex.get(signalDate);
    const entryIdx = bestPair.dateIndex.get(entryDate);
    if (sigIdx == null || entryIdx == null) {
      i += REBALANCE_DAYS;
      continue;
    }
    const a = atrAt(bestPair.candles, sigIdx);
    if (!(a > 0)) {
      i += REBALANCE_DAYS;
      continue;
    }
    signals++;

    // ── flow + state read on the signal day ─────────────────────────────
    // No look-ahead: only candles dated at or before the signal day are used.
    const idxNow: Record<string, number> = {};
    for (const m of FLOW_MARKETS) {
      idxNow[m.ticker] = lastIdxAtOrBefore(flowMap[m.ticker] ?? [], signalDate);
    }
    const factors = flowFactorsAt(flowMap, idxNow);
    const direction: "Long" | "Short" = bestLong ? "Long" : "Short";
    const flow = pairFlow(bestPair.base, bestPair.quote, direction, {
      ...factors,
      as_of: signalDate,
    });
    const close20 = sigIdx >= 20 ? bestPair.candles[sigIdx - 20].close : NaN;
    const trend20 =
      Number.isFinite(close20) && close20 > 0
        ? (bestPair.candles[sigIdx].close / close20 - 1) * 100
        : 0;
    const stateKey = `${bestPair.base}/${bestPair.quote}/${direction}`;
    const stateRead = readPairState({
      direction,
      gapPoints: bestDiff,
      trend20dPct: trend20,
      flowScore: flow.score,
      previous: prevStates[stateKey],
    });
    prevStates[stateKey] = {
      state: stateRead.state,
      pending: stateRead.pending,
    };

    // ── entry fill ───────────────────────────────────────────────────────
    // Market: next day's open. Pullback: a limit 0.5 ATR back from the signal
    // close, good for 3 days; if it never trades, the signal is dropped.
    const signalClose = bestPair.candles[sigIdx].close;
    const entryLimit =
      entryMode === "pullback"
        ? bestLong
          ? signalClose - PULLBACK_ATR * a
          : signalClose + PULLBACK_ATR * a
        : null;

    let entry = NaN;
    let fillIdx = -1;
    if (entryMode === "market") {
      const open = bestPair.candles[entryIdx].open;
      if (Number.isFinite(open) && open > 0) {
        entry = open;
        fillIdx = entryIdx;
      }
    } else {
      const lastFillIdx = Math.min(
        entryIdx + PULLBACK_WINDOW_DAYS - 1,
        bestPair.candles.length - 1
      );
      for (let k = entryIdx; k <= lastFillIdx; k++) {
        const c = bestPair.candles[k];
        const touched = bestLong ? c.low <= entryLimit! : c.high >= entryLimit!;
        if (!touched) continue;
        // A gap through the limit fills at the open — a better price.
        const open = c.open;
        entry = bestLong
          ? Math.min(Number.isFinite(open) && open > 0 ? open : entryLimit!, entryLimit!)
          : Math.max(Number.isFinite(open) && open > 0 ? open : entryLimit!, entryLimit!);
        fillIdx = k;
        break;
      }
    }
    if (fillIdx < 0 || !Number.isFinite(entry) || entry <= 0) {
      i += REBALANCE_DAYS;
      continue;
    }

    const stopDistance = STOP_ATR * a;
    const stop = bestLong ? entry - stopDistance : entry + stopDistance;
    const target = bestLong ? entry + TARGET_ATR * a : entry - TARGET_ATR * a;

    const costPips =
      bestPair.quote === "USD" ? EST_COST_PIPS_USD_QUOTED : EST_COST_PIPS_CROSS;
    const costPrice = costPips * pipSize(bestPair.quote);

    let exitPrice = entry;
    let exitIdx = fillIdx;
    let reason: PairRuleTrade["exit_reason"] = "time";
    const lastIdx = Math.min(
      fillIdx + HOLD_LIMIT_DAYS,
      bestPair.candles.length - 1
    );

    for (let k = fillIdx; k <= lastIdx; k++) {
      const c = bestPair.candles[k];
      const hitStop = bestLong ? c.low <= stop : c.high >= stop;
      const hitTarget = bestLong ? c.high >= target : c.low <= target;
      // If both happen in one candle, assume the worse one (stop) first.
      if (hitStop) {
        exitPrice = stop;
        exitIdx = k;
        reason = "stop";
        break;
      }
      if (hitTarget) {
        exitPrice = target;
        exitIdx = k;
        reason = "target";
        break;
      }
      if (k === lastIdx) {
        exitPrice = c.close;
        exitIdx = k;
        reason = "time";
      }
    }

    const pnlPrice = bestLong ? exitPrice - entry : entry - exitPrice;
    const r = (pnlPrice - costPrice) / stopDistance;

    trades.push({
      pair: `${bestPair.base}/${bestPair.quote}`,
      direction: bestLong ? "Long" : "Short",
      signal_date: signalDate,
      entry_date: dayStr(bestPair.candles[fillIdx].timestamp),
      exit_date: dayStr(bestPair.candles[exitIdx].timestamp),
      entry: round(entry, 5),
      exit: round(exitPrice, 5),
      stop: round(stop, 5),
      target: round(target, 5),
      stop_pips: round(stopDistance / pipSize(bestPair.quote), 1),
      r: round(r, 3),
      exit_reason: reason,
      diff_points: round(Math.abs(bestDiff), 1),
      hold_days: exitIdx - fillIdx,
      entry_limit: entryLimit == null ? null : round(entryLimit, 5),
      state: stateRead.state,
      action: stateRead.action,
      flow_score: flow.score,
      flow_label: flow.label,
      trend_20d_pct: round(trend20, 1),
    });

    // Jump past the exit so trades never overlap.
    const exitDate = dayStr(bestPair.candles[exitIdx].timestamp);
    let next = i + REBALANCE_DAYS;
    while (next < dates.length && dates[next] <= exitDate) next++;
    i = next;
  }

  // ── aggregate ────────────────────────────────────────────────────────────
  const wins = trades.filter((t) => t.r > 0);
  const grossWin = wins.reduce((s, t) => s + t.r, 0);
  const grossLoss = trades.filter((t) => t.r <= 0).reduce((s, t) => s + t.r, 0);

  let curve = 0;
  let peak = 0;
  let maxDd = 0;
  for (const t of trades) {
    curve += t.r;
    if (curve > peak) peak = curve;
    const dd = curve - peak;
    if (dd < maxDd) maxDd = dd;
  }

  const byPair: Record<string, { trades: number; wins: number; avg_r: number }> = {};
  for (const t of trades) {
    const e = (byPair[t.pair] ??= { trades: 0, wins: 0, avg_r: 0 });
    e.trades++;
    if (t.r > 0) e.wins++;
    e.avg_r += t.r;
  }
  for (const [k, v] of Object.entries(byPair)) {
    if (v.trades >= MIN_TRADES_PER_PAIR) v.avg_r = round(v.avg_r / v.trades, 3);
  }

  const byYear: Record<string, { trades: number; avg_r: number }> = {};
  for (const t of trades) {
    const y = t.entry_date.slice(0, 4);
    const e = (byYear[y] ??= { trades: 0, avg_r: 0 });
    e.trades++;
    e.avg_r += t.r;
  }
  for (const [k, v] of Object.entries(byYear)) {
    v.avg_r = round(v.avg_r / v.trades, 3);
  }

  // ── is the average R real? ───────────────────────────────────────────────
  const rSeries = trades.map((t) => t.r);
  const t = tTestOneSample(rSeries, 0);
  const nTrades = rSeries.length;
  const meanR = mean(rSeries);
  const sdR = std(rSeries, 1);
  let ciLow = 0;
  let ciHigh = 0;
  if (nTrades >= 2 && sdR > 0) {
    // Bootstrap 95% interval for the mean R (deterministic seed).
    let seed = 12345;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    const means: number[] = [];
    for (let b = 0; b < 2000; b++) {
      let s = 0;
      for (let k = 0; k < nTrades; k++) {
        s += rSeries[Math.floor(rand() * nTrades)];
      }
      means.push(s / nTrades);
    }
    means.sort((a, b) => a - b);
    ciLow = means[Math.floor(0.025 * means.length)];
    ciHigh = means[Math.floor(0.975 * means.length)];
  }

  const significance = {
    t_stat: round(t.tStat, 3),
    p_value: round(t.pValue, 4),
    ci95_low_r: round(ciLow, 3),
    ci95_high_r: round(ciHigh, 3),
    note:
      nTrades < 30
        ? `Only ${nTrades} trades — too few to call an edge either way.`
        : t.pValue < 0.05
          ? `Average ${meanR >= 0 ? "gain" : "loss"} of ${round(meanR, 3)}R is statistically different from 0 at 5%.`
          : `Average ${round(meanR, 3)}R is not distinguishable from 0 at 5% — treat as no proven edge.`,
  };

  // ── does the state / action filter make the rule better? ─────────────────
  // Same trades, different filters. A filter that keeps only some trades is
  // honest here: the rule already takes one trade at a time, so removing a
  // trade never moves another trade's entry or exit.
  function variantStats(subset: PairRuleTrade[]): VariantStats {
    if (subset.length === 0) {
      return {
        trades: 0,
        win_rate: 0,
        avg_r: 0,
        total_r: 0,
        profit_factor: 0,
        p_value: 1,
        note: "No trades passed this filter.",
      };
    }
    const wr = subset.filter((x) => x.r > 0);
    const gw = wr.reduce((s, x) => s + x.r, 0);
    const gl = subset.filter((x) => x.r <= 0).reduce((s, x) => s + x.r, 0);
    const avg = subset.reduce((s, x) => s + x.r, 0) / subset.length;
    const tt = tTestOneSample(subset.map((x) => x.r), 0);
    return {
      trades: subset.length,
      win_rate: round(wr.length / subset.length, 3),
      avg_r: round(avg, 3),
      total_r: round(subset.reduce((s, x) => s + x.r, 0), 2),
      profit_factor: gl < 0 ? round(gw / Math.abs(gl), 2) : gw > 0 ? 99 : 0,
      p_value: round(tt.pValue, 4),
      note:
        subset.length < 20
          ? `Only ${subset.length} trades — too few to call an edge.`
          : tt.pValue < 0.05
            ? `Average ${round(avg, 3)}R is different from 0 at 5%.`
            : `Average ${round(avg, 3)}R is not distinguishable from 0 at 5%.`,
    };
  }

  const byState: Record<string, VariantStats> = {};
  for (const s of Array.from(new Set(trades.map((x) => x.state)))) {
    byState[s] = variantStats(trades.filter((x) => x.state === s));
  }
  for (const a of Array.from(new Set(trades.map((x) => x.action)))) {
    byState[`${a} (action)`] = variantStats(trades.filter((x) => x.action === a));
  }

  const variants: Record<string, VariantStats> = {
    all: variantStats(trades),
    "no Wait": variantStats(trades.filter((x) => x.action !== "Wait")),
    "Trade only": variantStats(trades.filter((x) => x.action === "Trade")),
    "Continuation": variantStats(trades.filter((x) => x.state === "Continuation")),
    "flow >= +10": variantStats(trades.filter((x) => x.flow_score >= 10)),
    "flow <= -10": variantStats(trades.filter((x) => x.flow_score <= -10)),
    "Reversal Risk": variantStats(trades.filter((x) => x.state === "Reversal Risk")),
  };

  return {
    generated_at: new Date().toISOString(),
    window: { start, end, trading_days: dates.length },
    pairs_tested: pairs.length,
    trades: trades.length,
    win_rate: trades.length ? round(wins.length / trades.length, 3) : 0,
    avg_r: trades.length
      ? round(trades.reduce((s, t) => s + t.r, 0) / trades.length, 3)
      : 0,
    expectancy_r: trades.length
      ? round(trades.reduce((s, t) => s + t.r, 0) / trades.length, 3)
      : 0,
    profit_factor:
      grossLoss < 0 ? round(grossWin / Math.abs(grossLoss), 2) : grossWin > 0 ? 99 : 0,
    total_r: round(trades.reduce((s, t) => s + t.r, 0), 2),
    max_drawdown_r: round(maxDd, 2),
    avg_hold_days: trades.length
      ? round(trades.reduce((s, t) => s + t.hold_days, 0) / trades.length, 1)
      : 0,
    avg_stop_pips: trades.length
      ? round(trades.reduce((s, t) => s + t.stop_pips, 0) / trades.length, 1)
      : 0,
    stop_atr: STOP_ATR,
    target_atr: TARGET_ATR,
    hold_limit_days: HOLD_LIMIT_DAYS,
    rebalance_days: REBALANCE_DAYS,
    entry_mode: entryMode,
    pullback_atr: entryMode === "pullback" ? PULLBACK_ATR : null,
    pullback_window_days: entryMode === "pullback" ? PULLBACK_WINDOW_DAYS : null,
    signals,
    fill_rate: signals > 0 ? round(trades.length / signals, 3) : 0,
    cot: {
      used: cotUsed,
      contracts_fetched: cotContracts,
      rows: cotRows,
      lookback_weeks: COT_LOOKBACK_WEEKS,
      publish_lag_days: COT_PUBLISH_LAG_DAYS,
    },
    signal_threshold_points: round(signalThreshold, 2),
    cost_pips_usd_quoted: EST_COST_PIPS_USD_QUOTED,
    cost_pips_cross: EST_COST_PIPS_CROSS,
    by_pair: byPair,
    by_year: byYear,
    by_state: byState,
    variants,
    significance,
    assumptions: [
      cotUsed
        ? `Sentiment pillar = 0.5 × COT + 0.5 × momentum. COT is CFTC weekly net non-commercial positioning (${cotRows} rows), read with a ${COT_PUBLISH_LAG_DAYS}-day publication lag and scored against a ${COT_LOOKBACK_WEEKS}-week window.`
        : `COST HISTORY MISSING: no CFTC data loaded, so the COT half of sentiment is 0. Treat this run as momentum only.`,
      `Inflation and growth pillars are 0 in this backtest (they need long FRED history and move slowly), so this is a 2-pillar proxy of the live 4-pillar composite.`,
      `Composite weights are rescaled by ${round(THRESHOLD_SCALE, 4)} (no liquidity pillar).`,
      entryMode === "pullback"
        ? `Entry is a limit ${PULLBACK_ATR}×ATR(14) back from the signal close, good for ${PULLBACK_WINDOW_DAYS} trading days. No fill = no trade.`
        : `Signal is read at the close; entry is the next day's open.`,
      `Stop and target are measured from the fill price, not the signal close.`,
      `If one candle hits both stop and target, the stop is assumed first.`,
      `COT net position is percent of open interest. One market per report date (largest open interest) is used.`,
      `USD uses the U.S. Dollar Index contract; if CFTC has no row for it, USD COT is 0.`,
      `COT history starts in 1999, so the first signals use a partial 5-year window.`,
      `Cost is charged once, at the exit, as a round turn.`,
      `Stop ${STOP_ATR}×ATR(14), target ${TARGET_ATR}×ATR(14), time stop ${HOLD_LIMIT_DAYS} trading days.`,
      `Cost: ${EST_COST_PIPS_USD_QUOTED} pips round turn for USD-quoted pairs, ${EST_COST_PIPS_CROSS} for crosses.`,
      `One position at a time; no overlapping trades.`,
      opts.invertDirection
        ? `DIAGNOSTIC RUN: direction is flipped on purpose, to test whether the ranking is inverted.`
        : `Direction follows the sign of the composite gap.`,
      `State and flow use the same fixed rules as the live engine: 20-day trend vs the gap, and the 8-market flow score.`,
      `A state change must confirm on 3 runs. The test reads a run every ${REBALANCE_DAYS} trading days, so a confirmation takes about ${REBALANCE_DAYS * 3} trading days. The live engine runs daily and confirms in 3 days.`,
      `The state is only recorded on days that produced a trade, so the test reads fewer runs than the live engine does.`,
      `A flow score of ${flowLegsLoaded < FLOW_MARKETS.length ? `only ${flowLegsLoaded}/8 markets` : "8/8 markets"} is used on the signal day, never later data.`,
      `Yahoo FX daily candles are indicative mid prices, not a broker feed.`,
    ],
    warnings,
    sample_trades: trades.slice(-10),
  };
}
