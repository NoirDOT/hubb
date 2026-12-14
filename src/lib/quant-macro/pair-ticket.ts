// ─── Trade ticket builder ───────────────────────────────────────────────────
//
// Turns a ranked macro pair ("Long USD/CHF", score diff 68) into an order the
// user can place: entry, stop, target, size and the reasons for the trade.
//
// Price comes from Yahoo daily candles for the FX pair. Nothing is invented:
// if there is no price for a pair, that pair gets no ticket and a warning.
//
// Rules (fixed, not tuned):
//   - entry  = last daily close (market order)
//   - stop   = entry − 1.5 × ATR(14) for a long, + for a short
//   - target = entry + 3.0 × ATR(14) for a long, − for a short  (reward = 2R)
//   - size   = (account equity × risk %) / (stop distance × USD value per unit)
//
// ATR is in price units. 1 pip = 0.01 for JPY-quoted pairs, else 0.0001.

import { fetchYahooMulti } from "./yahoo-fetch";
import type { MarketCandle } from "./yahoo-fetch";
import { CURRENCIES, PAIR_CONF_MEDIUM_DIFF } from "./constants";
import type { BestPair, CotDetail, PairTicket } from "./types";
import { pairFlow, type FlowFactors } from "./flow-score";
import {
  readPairState,
  type PairStateLabel,
  type PendingState,
} from "./pair-state";
import { evaluateAuctionAcceptance } from "./auction-acceptance";
import { futuresTickerForPair, futuresProfileRead } from "./volume-profile";

export type { PairTicket };

export const ACCOUNT_EQUITY_USD = 10_000;
export const RISK_PCT = 1;
export const ATR_PERIOD = 14;
export const STOP_ATR = 1.5;
export const TARGET_ATR = 3.0;
export const TICKET_VALID_DAYS = 7;
/** Estimated round-trip cost: spread + slippage, in pips. */
export const EST_COST_PIPS_USD_QUOTED = 1.3;
export const EST_COST_PIPS_CROSS = 1.8;

export interface TicketContext {
  attribution: Record<string, Record<string, number>>;
  composite: Record<string, number>;
  /** Latest live policy rate per currency; null when not live. */
  rates: Record<string, number | null>;
  cotDetails: Record<string, CotDetail>;
  /** Cross-market factors. Missing = empty flows (score 0, Mixed). */
  flowFactors?: FlowFactors;
  /** High-impact release lines per currency, from the calendar. */
  guards?: Record<string, string>;
  /** Last published state per pair, so a new state must confirm. */
  previousStates?: Record<string, { state: PairStateLabel; pending?: PendingState }>;
}

function pipSize(quote: string): number {
  return quote === "JPY" ? 0.01 : 0.0001;
}

function round(x: number, dp: number): number {
  const f = 10 ** dp;
  return Math.round(x * f) / f;
}

/** ATR(period) over the last `period` candles. Null when there is too little data. */
export function atr(candles: MarketCandle[], period = ATR_PERIOD): number | null {
  if (candles.length < period + 1) return null;
  let sum = 0;
  for (let i = candles.length - period; i < candles.length; i++) {
    const c = candles[i];
    const prevClose = candles[i - 1].close;
    const tr = Math.max(
      c.high - c.low,
      Math.abs(c.high - prevClose),
      Math.abs(c.low - prevClose)
    );
    if (!Number.isFinite(tr)) return null;
    sum += tr;
  }
  return sum / period;
}

function dateStr(unixSec: number): string {
  return new Date(unixSec * 1000).toISOString().slice(0, 10);
}

function parseDirectionedPair(pair: string): {
  direction: "Long" | "Short";
  base: string;
  quote: string;
} | null {
  const m = pair.match(/^(Long|Short)\s+([A-Z]{3})\/([A-Z]{3})$/);
  if (!m) return null;
  return { direction: m[1] as "Long" | "Short", base: m[2], quote: m[3] };
}

/**
 * USD value of one unit of `ccy`, from the fetched price map.
 * Returns null when no conversion price is available.
 */
function usdPerUnit(
  ccy: string,
  prices: Record<string, MarketCandle[]>
): number | null {
  if (ccy === "USD") return 1;
  const direct = prices[`${ccy}USD=X`];
  if (direct && direct.length > 0) {
    const p = direct[direct.length - 1].close;
    if (Number.isFinite(p) && p > 0) return p; // USD per unit of ccy
  }
  const inverse = prices[`USD${ccy}=X`];
  if (inverse && inverse.length > 0) {
    const p = inverse[inverse.length - 1].close;
    if (Number.isFinite(p) && p > 0) return 1 / p;
  }
  return null;
}

function driverLines(
  base: string,
  quote: string,
  direction: "Long" | "Short",
  ctx: TicketContext,
  gapPoints: number
): string[] {
  const out: string[] = [];

  const ab = ctx.attribution[base] ?? {};
  const aq = ctx.attribution[quote] ?? {};
  const pillarNames = Object.keys(ab);
  if (pillarNames.length > 0) {
    // Pillar that helps the trade most, and the one that opposes it most.
    const perPillar = pillarNames.map((name) => {
      const v = (ab[name] ?? 0) - (aq[name] ?? 0);
      return { name, v: direction === "Long" ? v : -v };
    });
    perPillar.sort((a, b) => b.v - a.v);
    const best = perPillar[0];
    const worst = perPillar[perPillar.length - 1];
    if (best) {
      const rawGap = (ab[best.name] ?? 0) - (aq[best.name] ?? 0);
      out.push(
        `${best.name}: ${base} ${fmtSigned(ab[best.name] ?? 0)} vs ${quote} ${fmtSigned(
          aq[best.name] ?? 0
        )} (gap ${fmtSigned(rawGap)})`
      );
    }
    if (worst && worst !== best && worst.v < 0) {
      const rawGap = (ab[worst.name] ?? 0) - (aq[worst.name] ?? 0);
      out.push(
        `Against: ${worst.name} gap ${fmtSigned(rawGap)} — smaller than the main driver`
      );
    }
  }

  const rb = ctx.rates[base];
  const rq = ctx.rates[quote];
  if (rb != null && rq != null) {
    const carry = direction === "Long" ? rb - rq : rq - rb;
    out.push(
      `Carry ${fmtSigned(carry).replace("+", "+")} pp: ${base} ${rb.toFixed(2)}% vs ${quote} ${rq.toFixed(2)}%`
    );
  }

  const cb = ctx.cotDetails[base];
  const cq = ctx.cotDetails[quote];
  const crowded = direction === "Long" ? cb?.crowded : cq?.crowded;
  if (crowded) {
    out.push(`Warning: ${direction === "Long" ? base : quote} COT positioning is crowded`);
  }

  out.push(`Composite gap ${gapPoints.toFixed(1)} points`);
  return out;
}

function fmtSigned(x: number): string {
  return `${x >= 0 ? "+" : ""}${x.toFixed(3)}`;
}

/**
 * Add a trade ticket to each ranked pair. Pairs with no price data keep their
 * ranking but get no ticket (and the reason is logged, not hidden).
 */
export async function attachPairTickets(
  bestPairs: BestPair[],
  ctx: TicketContext,
  opts: { accountEquity?: number; riskPct?: number } = {}
): Promise<BestPair[]> {
  const accountEquity = opts.accountEquity ?? ACCOUNT_EQUITY_USD;
  const riskPct = opts.riskPct ?? RISK_PCT;

  const parsed = bestPairs.map((p) => ({ p, d: parseDirectionedPair(p.pair ?? "") }));
  const valid = parsed.filter((x) => x.d != null) as Array<{
    p: BestPair;
    d: NonNullable<ReturnType<typeof parseDirectionedPair>>;
  }>;
  if (valid.length === 0) return bestPairs;

  const period2 = new Date();
  const period1 = new Date(period2.getTime() - 120 * 24 * 60 * 60 * 1000);

  // Pair tickers plus the USD conversion tickers we may need for sizing.
  const tickers = new Set<string>();
  for (const { d } of valid) tickers.add(`${d.base}${d.quote}=X`);
  for (const ccy of CURRENCIES) {
    if (ccy === "USD") continue;
    tickers.add(`${ccy}USD=X`);
    tickers.add(`USD${ccy}=X`);
  }

  let prices: Record<string, MarketCandle[]> = {};
  try {
    prices = await fetchYahooMulti([...tickers], { period1, period2, interval: "1d" });
  } catch (e: unknown) {
    console.warn(
      `  [TICKET] price fetch failed: ${e instanceof Error ? e.message : String(e)}`
    );
  }

  // Futures volume profiles (free Yahoo 1h bars, front contract, ~7d).
  // Profile acceptance is read in futures' own prices and translated to the
  // spot direction — never compared unit-for-unit with spot closes.
  const futuresTickers = new Set<string>();
  for (const { d } of valid) {
    const ft = futuresTickerForPair(d.base, d.quote);
    if (ft) futuresTickers.add(ft.ticker);
  }
  let futuresPrices: Record<string, MarketCandle[]> = {};
  if (futuresTickers.size > 0) {
    try {
      const fPeriod1 = new Date(period2.getTime() - 7 * 24 * 60 * 60 * 1000);
      futuresPrices = await fetchYahooMulti([...futuresTickers], { period1: fPeriod1, period2, interval: "1h" });
    } catch (e: unknown) {
      console.warn(`  [TICKET] futures profile fetch failed (daily proxy only): ${(e instanceof Error ? e.message : String(e))}`);
    }
  }

  for (const { p, d } of valid) {
    const candles = prices[`${d.base}${d.quote}=X`];
    const warnings: string[] = [];
    if (!candles || candles.length < ATR_PERIOD + 2) {
      console.warn(`  [TICKET] ${d.base}/${d.quote}: no usable price history — no ticket`);
      if (p) p.ticket = undefined;
      continue;
    }
    const last = candles[candles.length - 1];
    const entry = last.close;
    const a = atr(candles);
    if (!Number.isFinite(entry) || entry <= 0 || a == null || a <= 0) {
      console.warn(`  [TICKET] ${d.base}/${d.quote}: bad price/ATR — no ticket`);
      continue;
    }

    const long = d.direction === "Long";
    const stop = long ? entry - STOP_ATR * a : entry + STOP_ATR * a;
    const target = long ? entry + TARGET_ATR * a : entry - TARGET_ATR * a;
    const stopDistance = Math.abs(entry - stop);

    const pip = pipSize(d.quote);
    const quoteUsd = usdPerUnit(d.quote, prices);
    const baseUsd = usdPerUnit(d.base, prices);
    if (quoteUsd == null) {
      warnings.push(`No USD conversion for ${d.quote} — size not computed`);
    }
    if (baseUsd == null) {
      warnings.push(`No USD conversion for ${d.base} — notional not computed`);
    }

    const riskUsd = accountEquity * (riskPct / 100);
    // Size so that a stop-out loses exactly riskUsd.
    const units =
      quoteUsd != null ? riskUsd / (stopDistance * quoteUsd) : 0;
    const lots = units / 100_000;
    const notionalUsd = baseUsd != null ? units * baseUsd : 0;

    const gapPoints = Math.abs(p.score_diff ?? 0);
    const drivers = driverLines(d.base, d.quote, d.direction, ctx, gapPoints);

    // 20-day trend of the pair, in percent. Used for the price check.
    const trend20dPct =
      candles.length > 21 && candles[candles.length - 21].close > 0
        ? (entry / candles[candles.length - 21].close - 1) * 100
        : 0;

    // Cross-market flow for this pair.
    const flow = ctx.flowFactors
      ? pairFlow(d.base, d.quote, d.direction, ctx.flowFactors)
      : {
          score: 0,
          label: "Mixed flows" as const,
          factors: { usd: 0, risk: 0 },
          legs: [],
        };

    // Auction acceptance (daily-close proxy): a failed breakout in the trade
    // direction forces Wait; acceptance beyond the prior level counts with flow.
    const auction = evaluateAuctionAcceptance(candles, d.direction);

    // News gate (hard block): a live high-impact guard for either currency
    // forces Wait — no fresh entries into the print (Capital_Hungry rule),
    // matching the guided gate and the EdgeLog bot guard.
    const eventWarnings: string[] = [];
    if (ctx.guards?.[d.base]) eventWarnings.push(ctx.guards[d.base]);
    if (ctx.guards?.[d.quote]) eventWarnings.push(ctx.guards[d.quote]);
    const newsBlocked = eventWarnings.length > 0;

    // State + action. Holds the old state until a new one confirms.
    const read = readPairState({
      direction: d.direction,
      gapPoints: gapPoints,
      trend20dPct,
      flowScore: flow.score,
      previous: ctx.previousStates?.[`${d.base}/${d.quote}`],
      auction: { state: auction.state, direction_bias: auction.direction_bias, reason: auction.reason },
      newsBlocked,
    });

    // Futures volume-profile verdict (free intraday futures bars).
    const ft = futuresTickerForPair(d.base, d.quote);
    const futuresRead = ft
      ? futuresProfileRead(futuresPrices[ft.ticker] ?? [], d.direction, ft.invert, ft.ticker)
      : null;
    if (futuresRead) {
      if (futuresRead.direction_bias === "against" && auction.direction_bias !== "with" && read.action === "Trade") {
        read.action = "Wait";
      } else if (futuresRead.direction_bias === "with" && read.action === "Half size" && read.state === "Continuation") {
        read.action = "Trade";
      }
    }

    drivers.push(`Flows ${flow.score > 0 ? "+" : ""}${flow.score} — ${flow.label}`);
    if (newsBlocked) drivers.push(`News gate: BLOCKED — ${eventWarnings.join(" ")}`);
    drivers.push(`Auction ${auction.state} — ${auction.reason} (${auction.basis})`);
    if (futuresRead && ft) {
      drivers.push(`Futures profile ${ft.ticker}: ${futuresRead.reason}`);
    }

    const expires = new Date(Date.now() + TICKET_VALID_DAYS * 86400_000)
      .toISOString()
      .slice(0, 10);

    const ticket: PairTicket = {
      pair: `${d.base}/${d.quote}`,
      direction: d.direction,
      entry: round(entry, d.quote === "JPY" ? 3 : 5),
      entry_type: "market",
      stop: round(stop, d.quote === "JPY" ? 3 : 5),
      target: round(target, d.quote === "JPY" ? 3 : 5),
      atr14: round(a, 6),
      atr_pips: round(a / pip, 1),
      stop_pips: round(stopDistance / pip, 1),
      target_pips: round((TARGET_ATR * a) / pip, 1),
      risk_reward: round(TARGET_ATR / STOP_ATR, 2),
      lots: round(lots, 3),
      units: Math.round(units),
      notional_usd: Math.round(notionalUsd),
      risk_usd: round(riskPct > 0 && units > 0 ? riskUsd : 0, 2),
      account_equity: accountEquity,
      risk_pct: riskPct,
      est_cost_pips:
        d.quote === "USD"
          ? EST_COST_PIPS_USD_QUOTED
          : EST_COST_PIPS_CROSS,
      drivers,
      invalidation:
        `Exit if price closes through ${round(stop, d.quote === "JPY" ? 3 : 5)}. ` +
        `Exit if the composite gap falls below ${PAIR_CONF_MEDIUM_DIFF.toFixed(0)} ` +
        `points (now ${gapPoints.toFixed(1)}) at the next macro run. ` +
        `Ticket expires ${expires}.`,
      expires,
      price_time: dateStr(last.timestamp),
      source: "yahoo",
      warnings,
      flow_score: flow.score,
      flow_label: flow.label,
      flow_legs: flow.legs,
      state: read.state,
      action: read.action,
      state_reason: read.reason,
      state_pending: read.pending,
      event_warnings: eventWarnings,
      auction_state: auction.state,
      auction_reason: auction.reason,
      futures_profile: futuresRead && ft
        ? {
            ticker: ft.ticker,
            poc: futuresRead.profile.poc,
            vah: futuresRead.profile.vah,
            val: futuresRead.profile.val,
            acceptance: futuresRead.acceptance,
          }
        : null,
    };
    p.ticket = ticket;
  }

  return bestPairs;
}
