// ════════════════════════════════════════════════════════════════════════
// exposure-manager.ts — Portfolio Correlation & Exposure Caps
// ════════════════════════════════════════════════════════════════════════
//
// Aggregates the currency leg exposure across all open bot/paper positions
// and flags over-concentration and synthetic over-leverage.
//
// Key idea: a EUR/USD long position is simultaneously a LONG EUR leg and a
// SHORT USD leg. If multiple bots are independently short EUR/USD, long
// USD/CHF, and long USD/JPY, the portfolio is actually one big "short EUR
// / long USD" bet — even though the symbols look diversified.
//
// Detection:
//   1. Currency exposure — decompose each position into its base/quote
//      legs (signed by direction), aggregate per currency. If any single
//      currency's |net exposure| > 30% of the total portfolio notional,
//      flag as "over_concentrated".
//   2. Synthetic over-leverage — group positions by their USD-signature
//      (long USD vs short USD). If multiple positions share the same
//      signature, they're effectively one trade — flag as
//      "synthetic_over_leverage".
//   3. Correlated pairs — flag well-known correlated pairs (EUR/USD vs
//      EUR/CHF, AUD/USD vs NZD/USD, etc.) so the dashboard can surface
//      them.
//
// `recommendedScaling` returns a per-bot scaling factor (0-1):
//   • 1.0 → keep at full size
//   • 0.5 → halve the size
//   • 0.0 → flatten the position entirely (kill the bot)
//
// Implemented from scratch — no external finance library.
// ════════════════════════════════════════════════════════════════════════

// ─── Public types ──────────────────────────────────────────────────────────

export type PositionDirection = 'long' | 'short' | 'LONG' | 'SHORT' | string;

export interface Position {
  /** Identifier of the bot/strategy owning this position. */
  botId: string;
  /** Trading pair, e.g. "EURUSD" or "EUR/USD" or "EUR-USD". */
  pair: string;
  /** Position direction. */
  direction: PositionDirection;
  /** Notional size in account currency (USD). */
  notional: number;
  /** Optional unrealized P&L (used in summary stats only). */
  pnl?: number;
  /** Optional entry price (for the trade record). */
  entryPrice?: number;
  /** Optional current mark price. */
  markPrice?: number;
}

export interface CurrencyExposure {
  ccy: string;
  /** Signed notional — positive = net long, negative = net short. */
  notional: number;
  /** Absolute notional as a fraction of total portfolio notional (0-1). */
  pct: number;
  /** "ok" | "over_concentrated" (> 30% of total) */
  status: 'ok' | 'over_concentrated';
}

export interface CorrelationRow {
  pair: string;
  direction: PositionDirection;
  /** Why this position is flagged. */
  correlationType:
    | 'correlated_basket'
    | 'synthetic_over_leverage'
    | 'shared_ccy_leg'
    | 'inverse_pair'
    | string;
  /** Other pairs that share the same USD-signature or correlated leg. */
  correlatedWith: string[];
}

export interface ExposureResult {
  currencyExposure: CurrencyExposure[];
  correlations: CorrelationRow[];
  warnings: string[];
  recommendedScaling: Record<string, number>;
  summary: {
    totalNotional: number;
    totalPositions: number;
    uniqueCurrencies: number;
    overConcentratedCurrencies: string[];
    syntheticOverLeverage: boolean;
  };
}

// ─── Constants ──────────────────────────────────────────────────────────────

const CONCENTRATION_THRESHOLD_PCT = 0.30; // 30% of total portfolio

// Known correlated FX pairs (used for the `correlations` flag list).
// Format: [pairA, pairB, kind]
const CORRELATED_PAIRS: Array<[string, string, CorrelationRow['correlationType']]> = [
  ['EURUSD', 'EURCHF', 'shared_ccy_leg'],
  ['EURUSD', 'EURGBP', 'shared_ccy_leg'],
  ['EURUSD', 'EURAUD', 'shared_ccy_leg'],
  ['AUDUSD', 'NZDUSD', 'correlated_basket'],
  ['GBPUSD', 'EURUSD', 'correlated_basket'],
  ['USDCAD', 'USDJPY', 'shared_ccy_leg'],
  ['USDJPY', 'USDCHF', 'shared_ccy_leg'],
  // Inverse pairs — long X/USD is the mirror of short USD/X.
  ['EURUSD', 'USDEUR', 'inverse_pair'],
  ['GBPUSD', 'USDGBP', 'inverse_pair'],
];

// ─── Helpers ───────────────────────────────────────────────────────────────

function normalizePair(pair: string): { base: string; quote: string; raw: string } | null {
  if (!pair || typeof pair !== 'string') return null;
  const cleaned = pair.toUpperCase().replace(/[^A-Z]/g, '');
  if (cleaned.length < 6) return null;
  // Most FX pairs are 6-char (EURUSD, GBPUSD). Handle JPY-equivalent
  // 5-char crypto pairs (BTCUSD) by treating them as BTC/USD.
  if (cleaned.length === 6) {
    return { base: cleaned.slice(0, 3), quote: cleaned.slice(3, 6), raw: cleaned };
  }
  if (cleaned.length >= 7) {
    // 7-char like BTCUSD => split as BTC/USD; XAUUSD => XAU/USD.
    return { base: cleaned.slice(0, 3), quote: cleaned.slice(3, 6), raw: cleaned };
  }
  return null;
}

function normalizeDirection(d: PositionDirection): 'long' | 'short' {
  const v = String(d ?? '').toLowerCase();
  if (v === 'long' || v === 'buy' || v === 'bull') return 'long';
  if (v === 'short' || v === 'sell' || v === 'bear') return 'short';
  // Default to long for unknown values — better than crashing.
  return 'long';
}

function signature(direction: 'long' | 'short', base: string, quote: string): string {
  // A position's "USD signature" is whether it's net long USD or net short USD.
  // If USD is the base (long EURUSD = short USD-equivalent), the USD leg is short.
  // If USD is the quote (long USDJPY = long USD), the USD leg is long.
  // We compute a per-currency signed notional instead, but the USD signature
  // is the simplest synthetic-over-leverage detector.
  if (base === 'USD' && quote !== 'USD') {
    return direction === 'long' ? 'LONG_USD' : 'SHORT_USD';
  }
  if (quote === 'USD' && base !== 'USD') {
    return direction === 'long' ? 'SHORT_USD' : 'LONG_USD';
  }
  // No USD leg (rare) — use the base ccy as the signature.
  return `${direction === 'long' ? 'LONG' : 'SHORT'}_${base}`;
}

// ─── Public API ────────────────────────────────────────────────────────────

/**
 * Compute portfolio-wide currency exposure and flag over-concentration +
 * synthetic over-leverage.
 *
 * Algorithm:
 *   1. Decompose each position into (base, quote) and sign the notional
 *      by direction: long → +notional on base, -notional on quote;
 *      short → -notional on base, +notional on quote.
 *   2. Aggregate signed notionals per currency across all positions.
 *   3. Compute |notional| / totalPortfolioNotional — flag if > 30%.
 *   4. Bucket positions by USD-signature; if any bucket has 2+ positions
 *      they are "synthetic over-leverage" candidates.
 *   5. Cross-reference CORRELATED_PAIRS to surface known basket exposure.
 *   6. Build recommendedScaling: positions in the biggest over-concentrated
 *      bucket get scaled down proportionally to bring that bucket back
 *      under the threshold; positions that fully overlap get 0.0 (flatten).
 */
export function computeExposure(positions: Position[]): ExposureResult {
  const safe = Array.isArray(positions)
    ? positions.filter(
        (p) => p && typeof p === 'object' && p.pair && p.botId && typeof p.notional === 'number',
      )
    : [];

  const warnings: string[] = [];
  const ccyNotional = new Map<string, number>();
  const totalNotional = safe.reduce((s, p) => s + Math.abs(p.notional), 0);

  // Per-position decomposed legs (for the correlations section).
  interface Decomposed {
    position: Position;
    base: string;
    quote: string;
    direction: 'long' | 'short';
    signature: string;
  }
  const decomposed: Decomposed[] = [];

  for (const p of safe) {
    const np = normalizePair(p.pair);
    if (!np) {
      warnings.push(`Unrecognized pair format: "${p.pair}" (bot ${p.botId}) — skipped.`);
      continue;
    }
    const dir = normalizeDirection(p.direction);
    // Sign the notional: long base = +notional on base, -notional on quote.
    const sign = dir === 'long' ? 1 : -1;
    ccyNotional.set(
      np.base,
      (ccyNotional.get(np.base) ?? 0) + sign * Math.abs(p.notional),
    );
    ccyNotional.set(
      np.quote,
      (ccyNotional.get(np.quote) ?? 0) - sign * Math.abs(p.notional),
    );
    decomposed.push({
      position: p,
      base: np.base,
      quote: np.quote,
      direction: dir,
      signature: signature(dir, np.base, np.quote),
    });
  }

  // 1. Currency exposure table.
  const currencyExposure: CurrencyExposure[] = [];
  const overConcentratedCurrencies: string[] = [];
  for (const [ccy, notional] of ccyNotional.entries()) {
    const absNotional = Math.abs(notional);
    const pct = totalNotional > 0 ? absNotional / totalNotional : 0;
    const status: CurrencyExposure['status'] =
      pct > CONCENTRATION_THRESHOLD_PCT ? 'over_concentrated' : 'ok';
    if (status === 'over_concentrated') {
      overConcentratedCurrencies.push(ccy);
      const side = notional > 0 ? 'long' : notional < 0 ? 'short' : 'flat';
      warnings.push(
        `Currency ${ccy} is over-concentrated: ${(pct * 100).toFixed(1)}% of portfolio ` +
          `(${side} ${absNotional.toFixed(2)} notional > ${CONCENTRATION_THRESHOLD_PCT * 100}% threshold).`,
      );
    }
    currencyExposure.push({
      ccy,
      notional: Math.round(notional * 100) / 100,
      pct: Math.round(pct * 10000) / 10000,
      status,
    });
  }
  currencyExposure.sort((a, b) => Math.abs(b.notional) - Math.abs(a.notional));

  // 2. Synthetic over-leverage detection (USD-signature buckets).
  const signatureBuckets = new Map<string, Decomposed[]>();
  for (const d of decomposed) {
    const arr = signatureBuckets.get(d.signature) ?? [];
    arr.push(d);
    signatureBuckets.set(d.signature, arr);
  }
  const syntheticOverLeverageBuckets = Array.from(signatureBuckets.entries())
    .filter(([, arr]) => arr.length >= 2)
    .sort((a, b) => b[1].length - a[1].length);

  const correlations: CorrelationRow[] = [];
  const botScaling: Record<string, number> = {};

  if (syntheticOverLeverageBuckets.length > 0) {
    warnings.push(
      `Synthetic over-leverage detected: ${syntheticOverLeverageBuckets.length} signature bucket(s) ` +
        `contain 2+ positions (${syntheticOverLeverageBuckets
          .map(([sig, arr]) => `${sig}×${arr.length}`)
          .join(', ')}). These positions effectively act as one trade.`,
    );
    for (const [sig, arr] of syntheticOverLeverageBuckets) {
      for (const d of arr) {
        correlations.push({
          pair: d.position.pair,
          direction: d.direction,
          correlationType: 'synthetic_over_leverage',
          correlatedWith: arr.filter((x) => x.position.botId !== d.position.botId).map((x) => x.position.pair),
        });
      }
      // Scale: bring the bucket's combined notional back under the threshold.
      // Each member keeps a proportional fraction so the bucket total is
      // exactly the threshold fraction of the total portfolio.
      const bucketNotional = arr.reduce((s, d) => s + Math.abs(d.position.notional), 0);
      const targetBucketNotional = totalNotional * CONCENTRATION_THRESHOLD_PCT;
      const cap = bucketNotional > 0 ? Math.min(1, targetBucketNotional / bucketNotional) : 1;
      for (const d of arr) {
        // If the cap is 0 (no total), keep the position at full size.
        const existing = botScaling[d.position.botId];
        botScaling[d.position.botId] =
          existing === undefined ? Math.round(cap * 100) / 100 : Math.min(existing, Math.round(cap * 100) / 100);
      }
    }
  }

  // 3. Known correlated pairs (basket exposure).
  for (const d of decomposed) {
    for (const [pairA, pairB, kind] of CORRELATED_PAIRS) {
      const matchA = d.position.pair.toUpperCase().replace(/[^A-Z]/g, '') === pairA;
      const matchB = d.position.pair.toUpperCase().replace(/[^A-Z]/g, '') === pairB;
      if (!matchA && !matchB) continue;
      const other = decomposed.find((x) => {
        const cleaned = x.position.pair.toUpperCase().replace(/[^A-Z]/g, '');
        return (
          x.position.botId !== d.position.botId &&
          (cleaned === pairA || cleaned === pairB)
        );
      });
      if (other) {
        correlations.push({
          pair: d.position.pair,
          direction: d.direction,
          correlationType: kind,
          correlatedWith: [other.position.pair],
        });
      }
    }
  }

  // 4. Over-concentration scaling: if a single currency is > 30% exposed,
  //    scale down the largest position in that currency first.
  for (const ccy of overConcentratedCurrencies) {
    const holders = decomposed
      .filter((d) => d.base === ccy || d.quote === ccy)
      .sort((a, b) => Math.abs(b.position.notional) - Math.abs(a.position.notional));
    if (holders.length === 0) continue;
    // Reduce the largest holder by enough to bring the ccy under the threshold.
    const ccyAbsNotional = Math.abs(ccyNotional.get(ccy) ?? 0);
    const target = totalNotional * CONCENTRATION_THRESHOLD_PCT;
    const reductionNeeded = ccyAbsNotional - target;
    if (reductionNeeded <= 0) continue;
    const largest = holders[0];
    const largestNotional = Math.abs(largest.position.notional);
    const scale = largestNotional > 0 ? Math.max(0, 1 - reductionNeeded / largestNotional) : 0;
    const newScale = Math.round(scale * 100) / 100;
    botScaling[largest.position.botId] =
      botScaling[largest.position.botId] !== undefined
        ? Math.min(botScaling[largest.position.botId], newScale)
        : newScale;
  }

  // 5. Default: every bot without an explicit override stays at 1.0.
  for (const p of safe) {
    if (botScaling[p.botId] === undefined) botScaling[p.botId] = 1.0;
  }

  // If a position is at scale 0, surface a warning.
  for (const [botId, scale] of Object.entries(botScaling)) {
    if (scale <= 0) {
      warnings.push(`Bot ${botId}: recommended scaling 0.0 — flatten immediately (over-correlated / over-concentrated).`);
    } else if (scale < 0.5) {
      warnings.push(`Bot ${botId}: recommended scaling ${scale.toFixed(2)} — significant size reduction.`);
    }
  }

  return {
    currencyExposure,
    correlations,
    warnings,
    recommendedScaling: botScaling,
    summary: {
      totalNotional: Math.round(totalNotional * 100) / 100,
      totalPositions: safe.length,
      uniqueCurrencies: ccyNotional.size,
      overConcentratedCurrencies,
      syntheticOverLeverage:
        syntheticOverLeverageBuckets.length > 0,
    },
  };
}
