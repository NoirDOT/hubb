// ─── ICT Scanner Engine ──────────────────────────────────────────────────────
//
// Faithful TypeScript port of `ict_agent.py`'s `ICTSwarmAgent` class —
// specifically the `scan_market()` and `_check_strategy_signal()` methods
// (lines 439-758 of the Python source).
//
// Architecture mirrors the Python:
//
//   1. Determine current killzone from UTC hour (london/new_york/asian/off)
//   2. For each instrument, fetch 5 days of 15m bars (default) via Yahoo
//   3. Enrich bars with ATR(14), EMA20, EMA50, PDH/PDL, premium/discount
//   4. For each active strategy, run `_checkStrategySignal()` which:
//        - Pattern-matches the strategy name to choose a detection branch
//        - Tests the latest bar for the setup conditions
//        - Returns an IctSignal or null
//        - Applies killzone_bonus (+0.10 confidence if session aligns)
//   5. Aggregate per-symbol signals into a single scan result
//
// The 5 detection branches in the Python source are (with name-pattern
// dispatch):
//   - "premium" | "discount"  → Premium/Discount Fade
//   - "pdh" + "rejection|short" → PDH Rejection Short
//   - "pdl" + "support|long"  → PDL Support Long
//   - "liquidity" | "sweep"   → Liquidity Sweep Reversal
//   - "order" + "block"       → Order Block Mitigation
//   - ("fair"|"fvg"|"value") + "gap" → Fair Value Gap Fill
//
// The additional 9 ICT canonical strategies reuse these primitives with
// session gating — same approach as the Python (which never produced
// duplicate signals per strategy per scan).

import type {
  IctBar,
  IctEnrichedBar,
  IctKillzone,
  IctScanConfig,
  IctScanResult,
  IctSignal,
  IctStrategy,
} from "@/types/ict-scanner";
import { enrichBars, fetchIctBarsMulti } from "./market-data";
import {
  ICT_ALL_INSTRUMENTS,
  filterStrategies,
  getStrategyById,
} from "./strategies";

// ─── Killzone detection — mirrors Python's `_current_killzone()` ──────────

export function currentKillzone(date = new Date()): IctKillzone {
  const hour = date.getUTCHours();
  if (hour >= 7 && hour <= 10) return "london";
  if (hour >= 12 && hour <= 16) return "new_york";
  if (hour >= 0 && hour <= 4) return "asian";
  return "off_session";
}

// ─── Confidence helpers ──────────────────────────────────────────────────
//
// Mirrors Python's `confidence = min(1.0, expectancy*3 + killzone_bonus)`.
// We use the strategy's research `confidence` field (already 0-1) as the
// base, then apply the killzone bonus capped at 1.0 — same shape as Python.

function clampConfidence(base: number, killzoneBonus: number): number {
  return Math.min(1.0, base + killzoneBonus);
}

function killzoneBonus(strategy: IctStrategy, killzone: IctKillzone): number {
  const name = strategy.name.toLowerCase();
  const tags = strategy.tags.map((t) => t.toLowerCase());
  if (killzone === "london" && (name.includes("london") || tags.includes("london"))) {
    return 0.1;
  }
  if (killzone === "new_york" && (name.includes("ny") || name.includes("new york") || tags.includes("new-york") || tags.includes("ny"))) {
    return 0.1;
  }
  if (killzone === "asian" && (name.includes("asian") || name.includes("asia") || tags.includes("asian"))) {
    return 0.1;
  }
  return 0;
}

// ─── Pattern detection helpers ───────────────────────────────────────────

function nameMatches(strategy: IctStrategy, ...needles: string[]): boolean {
  const name = strategy.name.toLowerCase();
  return needles.every((n) => name.includes(n));
}

function idMatches(strategy: IctStrategy, ...needles: string[]): boolean {
  const id = strategy.id.toLowerCase();
  return needles.every((n) => id.includes(n));
}

// ─── Signal-detection branches (mirror Python `_check_strategy_signal`) ──
//
// Each branch returns an `IctSignal` or `null`. We pass the enriched bars
// + the latest bar so the branches can compute their own entry/SL/TP.
//
// The Python uses `strategy['expectancy']` for confidence base; we use
// `strategy.confidence` (research-derived 0-1 value), then apply the
// killzone bonus.

interface ScanContext {
  strategy: IctStrategy;
  bars: IctEnrichedBar[];
  latest: IctEnrichedBar;
  pdh: number;
  pdl: number;
  atr: number;
  symbol: string;
  killzone: IctKillzone;
  timeframe: string;
}

function makeSignal(
  ctx: ScanContext,
  direction: IctSignal["direction"],
  entry: number,
  sl: number,
  tp: number,
  rr: number,
  reason: string
): IctSignal {
  const bonus = killzoneBonus(ctx.strategy, ctx.killzone);
  const confidence = clampConfidence(ctx.strategy.confidence, bonus);
  return {
    timestamp: new Date().toISOString(),
    symbol: ctx.symbol,
    strategy: ctx.strategy.name,
    strategyId: ctx.strategy.id,
    direction,
    entry,
    sl,
    tp,
    rr,
    confidence,
    reason,
    timeframe: ctx.timeframe,
    killzone: ctx.killzone,
  };
}

// ── Branch 1: Premium / Discount Fade ────────────────────────────────────
function checkPremiumDiscountFade(ctx: ScanContext): IctSignal | null {
  const { latest, pdh, pdl, atr } = ctx;
  const dailyRange = pdh - pdl;
  if (dailyRange <= 0) return null;
  const position = (latest.close - pdl) / dailyRange;

  if (position < 0.3) {
    // Discount zone → LONG
    const sl = pdl - atr * 0.3;
    const tp = pdh;
    const rr = Math.abs(latest.close - sl) / Math.abs(tp - latest.close || 1e-9);
    return makeSignal(
      ctx,
      "LONG",
      latest.close,
      sl,
      tp,
      rr,
      `Price in discount zone (${(position * 100).toFixed(1)}%), near PDL`
    );
  }
  if (position > 0.7) {
    // Premium zone → SHORT
    const sl = pdh + atr * 0.3;
    const tp = pdl;
    const rr = Math.abs(sl - latest.close) / Math.abs(latest.close - tp || 1e-9);
    return makeSignal(
      ctx,
      "SHORT",
      latest.close,
      sl,
      tp,
      rr,
      `Price in premium zone (${(position * 100).toFixed(1)}%), near PDH`
    );
  }
  return null;
}

// ── Branch 2: PDH Rejection Short ─────────────────────────────────────────
function checkPdhRejection(ctx: ScanContext): IctSignal | null {
  const { latest, pdh, pdl, atr } = ctx;
  if (Math.abs(latest.high - pdh) >= atr * 0.3) return null;
  if (latest.close >= latest.open) return null; // bearish bar required
  const sl = pdh + atr * 0.2;
  const tp = pdl;
  const rr = Math.abs(latest.close - sl) / Math.abs(latest.close - tp || 1e-9);
  return makeSignal(
    ctx,
    "SHORT",
    latest.close,
    sl,
    tp,
    rr,
    `PDH rejection detected, PDH=${pdh.toFixed(5)}`
  );
}

// ── Branch 3: PDL Support Long ────────────────────────────────────────────
function checkPdlSupport(ctx: ScanContext): IctSignal | null {
  const { latest, pdh, pdl, atr } = ctx;
  if (Math.abs(latest.low - pdl) >= atr * 0.3) return null;
  if (latest.close <= latest.open) return null; // bullish bar required
  const sl = pdl - atr * 0.2;
  const tp = pdh;
  const rr = Math.abs(latest.close - sl) / Math.abs(tp - latest.close || 1e-9);
  return makeSignal(
    ctx,
    "LONG",
    latest.close,
    sl,
    tp,
    rr,
    `PDL support found, PDL=${pdl.toFixed(5)}`
  );
}

// ── Branch 4: Liquidity Sweep Reversal ─────────────────────────────────────
// ── FIX #2 from Python: exclude current bar from min/max lookback ──────
function checkLiquiditySweep(ctx: ScanContext): IctSignal | null {
  const { bars, latest, atr, strategy } = ctx;
  if (bars.length < 11) {
    if (bars.length < 2) return null;
    const recentLows = Math.min(...bars.slice(0, -1).map((b) => b.low));
    const recentHighs = Math.max(...bars.slice(0, -1).map((b) => b.high));
    return sweepSignal(ctx, recentLows, recentHighs);
  }
  const lookback = bars.slice(-11, -1); // last 10 bars excluding current
  const recentLows = Math.min(...lookback.map((b) => b.low));
  const recentHighs = Math.max(...lookback.map((b) => b.high));

  // Bullish sweep: low breaks below recent low, close back above
  if (latest.low < recentLows && latest.close > recentLows) {
    const sl = latest.low - atr * 0.2;
    const tp = latest.close + atr * 3;
    return makeSignal(
      ctx,
      "LONG",
      latest.close,
      sl,
      tp,
      3.0,
      `Bullish liquidity sweep below ${recentLows.toFixed(5)}`
    );
  }
  // Bearish sweep: high breaks above recent high, close back below
  if (latest.high > recentHighs && latest.close < recentHighs) {
    const sl = latest.high + atr * 0.2;
    const tp = latest.close - atr * 3;
    return makeSignal(
      ctx,
      "SHORT",
      latest.close,
      sl,
      tp,
      3.0,
      `Bearish liquidity sweep above ${recentHighs.toFixed(5)}`
    );
  }

  // ── Additional strategy-specific sweep logic ──────────────────────────
  // Asian-range-sweep-fvg / asia-high-low-sweep / judas-swing: also try
  // an Asian-session-high/low sweep (00:00-06:00 UTC).
  if (
    idMatches(strategy, "asian") ||
    idMatches(strategy, "asia") ||
    idMatches(strategy, "judas")
  ) {
    const sig = checkAsiaRangeSweep(ctx);
    if (sig) return sig;
  }

  return null;
}

// Helper for the simpler bullish/bearish sweep cases used above.
function sweepSignal(
  ctx: ScanContext,
  recentLows: number,
  recentHighs: number
): IctSignal | null {
  const { latest, atr } = ctx;
  if (latest.low < recentLows && latest.close > recentLows) {
    const sl = latest.low - atr * 0.2;
    const tp = latest.close + atr * 3;
    return makeSignal(
      ctx,
      "LONG",
      latest.close,
      sl,
      tp,
      3.0,
      `Bullish liquidity sweep below ${recentLows.toFixed(5)}`
    );
  }
  if (latest.high > recentHighs && latest.close < recentHighs) {
    const sl = latest.high + atr * 0.2;
    const tp = latest.close - atr * 3;
    return makeSignal(
      ctx,
      "SHORT",
      latest.close,
      sl,
      tp,
      3.0,
      `Bearish liquidity sweep above ${recentHighs.toFixed(5)}`
    );
  }
  return null;
}

// ── Branch 5: Order Block Mitigation ──────────────────────────────────────
// ── FIX #7 from Python: uses bar[-3] as the OB zone ─────────────────────
function checkOrderBlock(ctx: ScanContext): IctSignal | null {
  const { bars, latest, atr, strategy } = ctx;
  if (bars.length < 5) return null;
  const obBar = bars[bars.length - 3];
  const obHigh = obBar.high;
  const obLow = obBar.low;
  const price = latest.close;
  if (price < obLow || price > obHigh) return null;

  // Bullish reaction: current bar closes bullish inside OB → LONG
  if (latest.close > latest.open) {
    const sl = obLow - atr * 0.2;
    const tp = price + atr * 2.5;
    return makeSignal(
      ctx,
      "LONG",
      price,
      sl,
      tp,
      2.5,
      `Price returned to bullish Order Block zone [${obLow.toFixed(5)}–${obHigh.toFixed(5)}], bullish reaction`
    );
  }
  // Bearish reaction: current bar closes bearish inside OB → SHORT
  if (latest.close < latest.open) {
    const sl = obHigh + atr * 0.2;
    const tp = price - atr * 2.5;
    return makeSignal(
      ctx,
      "SHORT",
      price,
      sl,
      tp,
      2.5,
      `Price returned to bearish Order Block zone [${obLow.toFixed(5)}–${obHigh.toFixed(5)}], bearish reaction`
    );
  }

  // CISD + OB Rejection: stronger opposite-direction rejection inside OB.
  if (idMatches(strategy, "cisd")) {
    // Bullish OB rejected by bearish close → SHORT
    if (obBar.close > obBar.open && latest.close < latest.open) {
      const sl = obHigh + atr * 0.2;
      const tp = price - atr * 2.5;
      return makeSignal(
        ctx,
        "SHORT",
        price,
        sl,
        tp,
        2.5,
        `CISD: bearish rejection of bullish OB at [${obLow.toFixed(5)}–${obHigh.toFixed(5)}] — state of delivery changed`
      );
    }
    // Bearish OB rejected by bullish close → LONG
    if (obBar.close < obBar.open && latest.close > latest.open) {
      const sl = obLow - atr * 0.2;
      const tp = price + atr * 2.5;
      return makeSignal(
        ctx,
        "LONG",
        price,
        sl,
        tp,
        2.5,
        `CISD: bullish rejection of bearish OB at [${obLow.toFixed(5)}–${obHigh.toFixed(5)}] — state of delivery changed`
      );
    }
  }

  // Breaker Block: failed OB flips. Detected by checking if the bar AFTER
  // the OB broke through it (close > obHigh for bullish OB, close < obLow
  // for bearish OB), then current bar retests the OB level.
  if (idMatches(strategy, "breaker")) {
    if (bars.length < 4) return null;
    const postBar = bars[bars.length - 2];
    // Bullish OB failed downward → retest acts as support → LONG
    if (obBar.close > obBar.open && postBar.close < obLow) {
      const sl = obLow - atr * 0.2;
      const tp = price + atr * 2.5;
      return makeSignal(
        ctx,
        "LONG",
        price,
        sl,
        tp,
        2.5,
        `Breaker block: bullish OB [${obLow.toFixed(5)}–${obHigh.toFixed(5)}] failed downward, retest from below acts as support`
      );
    }
    // Bearish OB failed upward → retest acts as resistance → SHORT
    if (obBar.close < obBar.open && postBar.close > obHigh) {
      const sl = obHigh + atr * 0.2;
      const tp = price - atr * 2.5;
      return makeSignal(
        ctx,
        "SHORT",
        price,
        sl,
        tp,
        2.5,
        `Breaker block: bearish OB [${obLow.toFixed(5)}–${obHigh.toFixed(5)}] failed upward, retest from above acts as resistance`
      );
    }
  }

  return null;
}

// ── Branch 6: Fair Value Gap ───────────────────────────────────────────────
// ── FIX #7 from Python: bar[-3] high vs bar[-1] low ─────────────────────
function checkFairValueGap(ctx: ScanContext): IctSignal | null {
  const { bars, latest, atr } = ctx;
  if (bars.length < 4) return null;
  const price = latest.close;

  // Bullish FVG: bar[-3].high < bar[-1].low → gap exists
  const fvgTop = bars[bars.length - 3].high;
  const fvgBottom = bars[bars.length - 1].low;
  if (fvgTop < fvgBottom && fvgBottom <= price && price <= fvgTop) {
    const sl = fvgBottom - atr * 0.3;
    const tp = price + atr * 2.0;
    return makeSignal(
      ctx,
      "LONG",
      price,
      sl,
      tp,
      2.0,
      `Price in bullish Fair Value Gap zone [${fvgBottom.toFixed(5)}–${fvgTop.toFixed(5)}]`
    );
  }

  // Bearish FVG: bar[-3].low > bar[-1].high → inverted gap exists
  const fvgTop2 = bars[bars.length - 3].low;
  const fvgBottom2 = bars[bars.length - 1].high;
  if (fvgTop2 > fvgBottom2 && fvgBottom2 <= price && price <= fvgTop2) {
    const sl = fvgTop2 + atr * 0.3;
    const tp = price - atr * 2.0;
    return makeSignal(
      ctx,
      "SHORT",
      price,
      sl,
      tp,
      2.0,
      `Price in bearish Fair Value Gap zone [${fvgBottom2.toFixed(5)}–${fvgTop2.toFixed(5)}]`
    );
  }
  return null;
}

// ── Branch 7: Asian Range Sweep + FVG / Asia High-Low Sweep ────────────────
//
// Identifies bars in the Asian session (00:00-06:00 UTC) and the
// subsequent sweep at London or NY open. Falls back to the generic
// liquidity-sweep primitive on the Asian high/low.
function checkAsiaRangeSweep(ctx: ScanContext): IctSignal | null {
  const { bars, latest, atr, strategy } = ctx;
  if (bars.length < 12) return null;

  // Identify Asian-session bars (UTC hour 0-5 inclusive)
  const asianBars: IctEnrichedBar[] = [];
  for (const b of bars) {
    const h = new Date((Number(b.timestamp) || 0) * 1000).getUTCHours();
    if (h >= 0 && h < 6) asianBars.push(b);
  }
  if (asianBars.length < 3) return null;

  const asianHigh = Math.max(...asianBars.map((b) => b.high));
  const asianLow = Math.min(...asianBars.map((b) => b.low));

  // Bullish sweep: latest low wicks below asianLow, close back above
  if (latest.low < asianLow && latest.close > asianLow) {
    const sl = latest.low - atr * 0.2;
    const tp = latest.close + atr * 3;
    return makeSignal(
      ctx,
      "LONG",
      latest.close,
      sl,
      tp,
      3.0,
      `Asian range swept: low broke ${asianLow.toFixed(5)} then closed back inside (${idMatches(strategy, "asian") || idMatches(strategy, "asia") ? "Asian Sweep" : "Asian Range Sweep + FVG"})`
    );
  }
  // Bearish sweep: latest high wicks above asianHigh, close back below
  if (latest.high > asianHigh && latest.close < asianHigh) {
    const sl = latest.high + atr * 0.2;
    const tp = latest.close - atr * 3;
    return makeSignal(
      ctx,
      "SHORT",
      latest.close,
      sl,
      tp,
      3.0,
      `Asian range swept: high broke ${asianHigh.toFixed(5)} then closed back inside (${idMatches(strategy, "asian") || idMatches(strategy, "asia") ? "Asian Sweep" : "Asian Range Sweep + FVG"})`
    );
  }
  return null;
}

// ── Branch 8: Silver Bullet (time-windowed FVG) ──────────────────────────
//
// ICT Silver Bullet window: 14:00-15:00 UTC (10:00-11:00 ET). We re-use
// the FVG detection but only emit if the latest bar falls inside the
// window AND the price is in the lower half (long) or upper half (short)
// of the daily range.
function checkSilverBullet(ctx: ScanContext): IctSignal | null {
  const { latest } = ctx;
  const hour = new Date((Number(latest.timestamp) || 0) * 1000).getUTCHours();
  const inWindow = hour >= 14 && hour < 15;
  if (!inWindow) return null;
  const fvgSig = checkFairValueGap(ctx);
  if (!fvgSig) return null;
  // Direction bias: LONG only if price in lower half of range
  if (fvgSig.direction === "LONG" && (latest.pdPosition ?? 0) >= 0.5) return null;
  if (fvgSig.direction === "SHORT" && (latest.pdPosition ?? 0) <= 0.5) return null;
  return {
    ...fvgSig,
    reason: `Silver Bullet (14-15 UTC) — ${fvgSig.reason}`,
  };
}

// ── Branch 9: Power of 3 — NY Open (AMD pattern) ──────────────────────────
//
// Simplified detection: NY open bar (13-14 UTC) sweeps Asian high or low
// (Manipulation), then next bar closes back inside the Asian range →
// distribution in the opposite direction.
function checkPowerOf3(ctx: ScanContext): IctSignal | null {
  const { bars, latest, atr } = ctx;
  if (bars.length < 12) return null;

  // Identify Asian-session bars (UTC hour 0-5 inclusive)
  const asianBars: IctEnrichedBar[] = [];
  for (const b of bars) {
    const h = new Date((Number(b.timestamp) || 0) * 1000).getUTCHours();
    if (h >= 0 && h < 6) asianBars.push(b);
  }
  if (asianBars.length < 3) return null;
  const asianHigh = Math.max(...asianBars.map((b) => b.high));
  const asianLow = Math.min(...asianBars.map((b) => b.low));

  // Current bar (NY open) closes back inside the Asian range after sweeping
  if (latest.close > asianLow && latest.close < asianHigh) {
    // Did the previous bar sweep the Asian low (bullish manipulation)?
    const prevBar = bars[bars.length - 2];
    if (prevBar.low < asianLow) {
      const sl = prevBar.low - atr * 0.2;
      const tp = asianHigh;
      const rr = Math.abs(latest.close - sl) / Math.abs(tp - latest.close || 1e-9);
      return makeSignal(
        ctx,
        "LONG",
        latest.close,
        sl,
        tp,
        rr,
        `Power of 3 — NY open swept Asian low ${asianLow.toFixed(5)} then closed back inside range (Distribution long)`
      );
    }
    if (prevBar.high > asianHigh) {
      const sl = prevBar.high + atr * 0.2;
      const tp = asianLow;
      const rr = Math.abs(sl - latest.close) / Math.abs(latest.close - tp || 1e-9);
      return makeSignal(
        ctx,
        "SHORT",
        latest.close,
        sl,
        tp,
        rr,
        `Power of 3 — NY open swept Asian high ${asianHigh.toFixed(5)} then closed back inside range (Distribution short)`
      );
    }
  }
  return null;
}

// ── Branch 10: London Open Breakout ───────────────────────────────────────
//
// Asian range is broken at London open (07:00 UTC) with a sustained close
// beyond the level — continuation setup.
function checkLondonOpenBreakout(ctx: ScanContext): IctSignal | null {
  const { bars, latest, atr } = ctx;
  if (bars.length < 12) return null;

  const asianBars: IctEnrichedBar[] = [];
  for (const b of bars) {
    const h = new Date((Number(b.timestamp) || 0) * 1000).getUTCHours();
    if (h >= 0 && h < 6) asianBars.push(b);
  }
  if (asianBars.length < 3) return null;
  const asianHigh = Math.max(...asianBars.map((b) => b.high));
  const asianLow = Math.min(...asianBars.map((b) => b.low));

  // London open (07-08 UTC) closes above Asian high → LONG
  const hour = new Date((Number(latest.timestamp) || 0) * 1000).getUTCHours();
  if (hour < 7 || hour >= 9) return null;

  if (latest.close > asianHigh) {
    const sl = (asianHigh + asianLow) / 2;
    const tp = latest.close + (asianHigh - asianLow);
    const rr = Math.abs(latest.close - sl) / Math.abs(tp - latest.close || 1e-9);
    return makeSignal(
      ctx,
      "LONG",
      latest.close,
      sl,
      tp,
      rr,
      `London Open broke Asian high ${asianHigh.toFixed(5)} — continuation long with projection target`
    );
  }
  if (latest.close < asianLow) {
    const sl = (asianHigh + asianLow) / 2;
    const tp = latest.close - (asianHigh - asianLow);
    const rr = Math.abs(sl - latest.close) / Math.abs(latest.close - tp || 1e-9);
    return makeSignal(
      ctx,
      "SHORT",
      latest.close,
      sl,
      tp,
      rr,
      `London Open broke Asian low ${asianLow.toFixed(5)} — continuation short with projection target`
    );
  }
  return null;
}

// ── Branch 11: Judas Swing Reversal ───────────────────────────────────────
//
// At London (7-8 UTC) or NY (13-14 UTC) open: a 15m bar spikes opposite
// the EMA50 trend direction, then closes back in the trend direction.
function checkJudasSwing(ctx: ScanContext): IctSignal | null {
  const { bars, latest, atr } = ctx;
  if (bars.length < 5) return null;

  const hour = new Date((Number(latest.timestamp) || 0) * 1000).getUTCHours();
  const inLondonOpen = hour >= 7 && hour < 9;
  const inNyOpen = hour >= 13 && hour < 15;
  if (!inLondonOpen && !inNyOpen) return null;

  // Trend bias from EMA50: close > ema50 = bullish bias
  const bullishBias = latest.close > latest.ema50;
  const bearishBias = latest.close < latest.ema50;

  // Bullish Judas: bar wicks BELOW the prior bar's low then closes
  // bullish back inside — reversal in the bias direction.
  const prevBar = bars[bars.length - 2];
  if (bullishBias && latest.low < prevBar.low && latest.close > latest.open) {
    const sl = latest.low - atr * 0.2;
    const tp = latest.close + atr * 3;
    return makeSignal(
      ctx,
      "LONG",
      latest.close,
      sl,
      tp,
      3.0,
      `Judas Swing at session open: spike below prior low then bullish close — reversal in bullish bias direction`
    );
  }
  if (bearishBias && latest.high > prevBar.high && latest.close < latest.open) {
    const sl = latest.high + atr * 0.2;
    const tp = latest.close - atr * 3;
    return makeSignal(
      ctx,
      "SHORT",
      latest.close,
      sl,
      tp,
      3.0,
      `Judas Swing at session open: spike above prior high then bearish close — reversal in bearish bias direction`
    );
  }
  return null;
}

// ── Branch 12: Turtle Soup (fake breakout of 20-bar swing) ────────────────
function checkTurtleSoup(ctx: ScanContext): IctSignal | null {
  const { bars, latest, atr } = ctx;
  if (bars.length < 22) return null;
  // Look back over the prior 20 bars (excluding current bar) for the swing
  const lookback = bars.slice(-21, -1);
  const swingHigh = Math.max(...lookback.map((b) => b.high));
  const swingLow = Math.min(...lookback.map((b) => b.low));

  // Bullish turtle soup: low breaks below swingLow, close back above
  if (latest.low < swingLow && latest.close > swingLow) {
    const sl = latest.low - atr * 0.2;
    const tp = latest.close + atr * 2.5;
    return makeSignal(
      ctx,
      "LONG",
      latest.close,
      sl,
      tp,
      2.5,
      `Turtle Soup: fake breakdown below ${swingLow.toFixed(5)} — close reclaimed swing low`
    );
  }
  // Bearish turtle soup: high breaks above swingHigh, close back below
  if (latest.high > swingHigh && latest.close < swingHigh) {
    const sl = latest.high + atr * 0.2;
    const tp = latest.close - atr * 2.5;
    return makeSignal(
      ctx,
      "SHORT",
      latest.close,
      sl,
      tp,
      2.5,
      `Turtle Soup: fake breakout above ${swingHigh.toFixed(5)} — close reclaimed swing high`
    );
  }
  return null;
}

// ── Branch 13: OTE — Fib 62-79% retracement ───────────────────────────────
//
// Identifies the prior impulse leg (lookback 20 bars) and checks if the
// current close is inside the 62%-79% retracement zone.
function checkOptimalTradeEntry(ctx: ScanContext): IctSignal | null {
  const { bars, latest, atr } = ctx;
  if (bars.length < 22) return null;
  const lookback = bars.slice(-21, -1);
  const swingHigh = Math.max(...lookback.map((b) => b.high));
  const swingLow = Math.min(...lookback.map((b) => b.low));
  const range = swingHigh - swingLow;
  if (range <= 0) return null;

  // Long OTE: pullback into 62-79% of the up-leg (swingLow→swingHigh)
  const oteLongLow = swingHigh - range * 0.79;
  const oteLongHigh = swingHigh - range * 0.62;
  if (latest.close >= oteLongLow && latest.close <= oteLongHigh) {
    const sl = swingLow - atr * 0.2;
    const tp = swingHigh;
    const rr = Math.abs(latest.close - sl) / Math.abs(tp - latest.close || 1e-9);
    return makeSignal(
      ctx,
      "LONG",
      latest.close,
      sl,
      tp,
      rr,
      `OTE: pullback into 62-79% Fib zone [${oteLongLow.toFixed(5)}–${oteLongHigh.toFixed(5)}] of up-leg — bullish bias`
    );
  }
  // Short OTE: pullback into 62-79% of the down-leg (swingHigh→swingLow)
  const oteShortLow = swingLow + range * 0.62;
  const oteShortHigh = swingLow + range * 0.79;
  if (latest.close >= oteShortLow && latest.close <= oteShortHigh) {
    const sl = swingHigh + atr * 0.2;
    const tp = swingLow;
    const rr = Math.abs(sl - latest.close) / Math.abs(latest.close - tp || 1e-9);
    return makeSignal(
      ctx,
      "SHORT",
      latest.close,
      sl,
      tp,
      rr,
      `OTE: pullback into 62-79% Fib zone [${oteShortLow.toFixed(5)}–${oteShortHigh.toFixed(5)}] of down-leg — bearish bias`
    );
  }
  return null;
}

// ─── Strategy dispatch — mirrors Python's if/elif name chain ──────────────
//
// The Python `_check_strategy_signal()` dispatches on substrings of the
// strategy name (e.g. `'premium' in name or 'discount' in name`). We
// mirror that exact dispatch order: Premium/Discount Fade → PDH → PDL →
// Liquidity Sweep → Order Block → Fair Value Gap. Strategies that don't
// match any of the 6 base branches fall through to specialized handlers.

function dispatchSignal(ctx: ScanContext): IctSignal | null {
  const { strategy } = ctx;

  // ── Silver Bullet (time-gated) — checked first since it's time-windowed
  if (idMatches(strategy, "silver")) {
    return checkSilverBullet(ctx);
  }

  // ── Power of 3 — NY Open
  if (idMatches(strategy, "power-of-3")) {
    return checkPowerOf3(ctx);
  }

  // ── London Open Breakout
  if (idMatches(strategy, "london-open") || idMatches(strategy, "london") && idMatches(strategy, "breakout")) {
    return checkLondonOpenBreakout(ctx);
  }

  // ── Judas Swing
  if (idMatches(strategy, "judas")) {
    return checkJudasSwing(ctx);
  }

  // ── Turtle Soup
  if (idMatches(strategy, "turtle")) {
    return checkTurtleSoup(ctx);
  }

  // ── Optimal Trade Entry (OTE)
  if (idMatches(strategy, "optimal-trade") || idMatches(strategy, "ote")) {
    return checkOptimalTradeEntry(ctx);
  }

  // ── Python base branches — name-pattern dispatch in original order ────
  // Premium/Discount Fade
  if (nameMatches(strategy, "premium") || nameMatches(strategy, "discount") || idMatches(strategy, "premium-discount")) {
    return checkPremiumDiscountFade(ctx);
  }
  // PDH Rejection Short
  if (
    (nameMatches(strategy, "pdh") && (nameMatches(strategy, "rejection") || nameMatches(strategy, "short"))) ||
    idMatches(strategy, "pdh-rejection")
  ) {
    return checkPdhRejection(ctx);
  }
  // PDL Support Long
  if (
    (nameMatches(strategy, "pdl") && (nameMatches(strategy, "support") || nameMatches(strategy, "long"))) ||
    idMatches(strategy, "pdl-support")
  ) {
    return checkPdlSupport(ctx);
  }
  // Liquidity Sweep (incl. asian-range-sweep-fvg, asia-high-low-sweep)
  if (
    nameMatches(strategy, "liquidity") ||
    nameMatches(strategy, "sweep") ||
    idMatches(strategy, "sweep") ||
    idMatches(strategy, "asian-range") ||
    idMatches(strategy, "asia-high")
  ) {
    return checkLiquiditySweep(ctx);
  }
  // Order Block (incl. cisd-ob-rejection, breaker-block-reversal)
  if (
    (nameMatches(strategy, "order") && nameMatches(strategy, "block")) ||
    idMatches(strategy, "order-block") ||
    idMatches(strategy, "cisd") ||
    idMatches(strategy, "breaker")
  ) {
    return checkOrderBlock(ctx);
  }
  // Fair Value Gap (incl. asian-range-sweep-fvg if no sweep match above)
  if (
    (nameMatches(strategy, "fair") || nameMatches(strategy, "fvg") || nameMatches(strategy, "value")) &&
    nameMatches(strategy, "gap")
  ) {
    return checkFairValueGap(ctx);
  }

  // Default: try the generic FVG + sweep primitive as fallback
  return checkFairValueGap(ctx) ?? checkLiquiditySweep(ctx);
}

// ─── Per-instrument scan ──────────────────────────────────────────────────
//
// Mirrors `ICTSwarmAgent.scan_market(symbol)` — fetches 5 days of bars on
// the configured timeframe, enriches, then iterates active strategies and
// calls `dispatchSignal()` on each. Returns the list of signals produced.

export interface ScanInstrumentOptions {
  strategies: IctStrategy[];
  timeframe: string;
  killzone: IctKillzone;
  period?: string;
  minConfidence?: number;
}

export async function scanInstrument(
  symbol: string,
  opts: ScanInstrumentOptions
): Promise<IctSignal[]> {
  const { strategies, timeframe, killzone, period = "5d", minConfidence = 0 } = opts;

  // Fetch + enrich bars (mirrors `fetch_data` + `base_strategy.prepare_data`)
  const bars = await fetchIctBarsMulti([symbol], { period, interval: timeframe });
  const rawBars = bars[symbol] || [];
  if (rawBars.length < 5) {
    console.warn(`  [ICT-SCAN] ${symbol} — insufficient bars (${rawBars.length})`);
    return [];
  }
  const enriched = enrichBars(rawBars);
  const latest = enriched[enriched.length - 1];
  const atr = latest.atr || 0;
  const pdh = latest.pdh || Math.max(...rawBars.map((b) => b.high));
  const pdl = latest.pdl || Math.min(...rawBars.map((b) => b.low));

  const signals: IctSignal[] = [];
  for (const strategy of strategies) {
    // Skip strategies not approved for this instrument
    if (strategy.instruments.length > 0 && !strategy.instruments.includes(symbol)) {
      continue;
    }

    const ctx: ScanContext = {
      strategy,
      bars: enriched,
      latest,
      pdh,
      pdl,
      atr,
      symbol,
      killzone,
      timeframe,
    };

    const signal = dispatchSignal(ctx);
    if (signal && (signal.confidence ?? 0) >= minConfidence) {
      signals.push(signal);
    }
  }

  return signals;
}

// ─── Full scan — mirrors `ICTSwarmAgent.scan_all_markets()` ──────────────
//
// Iterates all configured instruments, runs `scanInstrument` on each,
// aggregates per-symbol signals into a single `IctScanResult`.

export async function runIctScan(config: IctScanConfig = {}): Promise<IctScanResult> {
  const timeframe = config.timeframe ?? "15m";
  const minConfidence = config.minConfidence ?? 0;
  const killzone = currentKillzone();

  // Resolve strategies to scan
  const allStrategies = filterStrategies(config.strategies);
  const strategiesToScan = allStrategies.filter((s) => s.status !== "archived");

  // Resolve instruments — default to all
  const instruments = config.instruments && config.instruments.length > 0
    ? config.instruments
    : ICT_ALL_INSTRUMENTS;

  console.log(
    `[ICT-SCAN] start — ${instruments.length} instruments × ${strategiesToScan.length} strategies on ${timeframe} (${killzone} killzone)`
  );

  // Run scans sequentially to be polite to Yahoo (avoid rate limits).
  const signalsBySymbol: Record<string, IctSignal[]> = {};
  let totalSignals = 0;
  let symbolsScanned = 0;

  for (let i = 0; i < instruments.length; i++) {
    const symbol = instruments[i];
    try {
      const signals = await scanInstrument(symbol, {
        strategies: strategiesToScan,
        timeframe,
        killzone,
        minConfidence,
      });
      signalsBySymbol[symbol] = signals;
      totalSignals += signals.length;
      symbolsScanned++;
    } catch (e: unknown) {
      console.warn(`  [ICT-SCAN] ${symbol} error: ${(e instanceof Error ? e.message : String(e))}`);
      signalsBySymbol[symbol] = [];
      symbolsScanned++;
    }
  }

  const allSignals = Object.values(signalsBySymbol).flat();

  const signalsBySymbolCount: Record<string, number> = {};
  for (const [sym, sigs] of Object.entries(signalsBySymbol)) {
    signalsBySymbolCount[sym] = sigs.length;
  }

  const result: IctScanResult = {
    id: "", // filled by Prisma on save
    timestamp: new Date().toISOString(),
    timeframe,
    symbolsScanned,
    strategiesChecked: strategiesToScan.length,
    totalSignals,
    signals: allSignals,
    config,
    killzone,
    signalsBySymbol: signalsBySymbolCount,
    source: allSignals.length > 0 ? "live" : "sample",
  };

  console.log(
    `[ICT-SCAN] complete — ${totalSignals} signals across ${symbolsScanned} instruments (source=${result.source})`
  );

  return result;
}

// ─── Convenience: scan a single instrument + strategy ──────────────────────

export async function scanSingleStrategy(
  symbol: string,
  strategyId: string,
  timeframe = "15m"
): Promise<IctSignal | null> {
  const strategy = getStrategyById(strategyId);
  if (!strategy) return null;
  const killzone = currentKillzone();
  const signals = await scanInstrument(symbol, {
    strategies: [strategy],
    timeframe,
    killzone,
  });
  return signals[0] ?? null;
}

// ─── Sample fallback data — mirrors Python's last_scan_summary shape ────
//
// Returned when no real Yahoo data is available (sandboxed env) so the UI
// can still render a meaningful preview. Uses deterministic per-strategy
// mock prices for the configured instruments.

export function buildSampleScanResult(
  config: IctScanConfig = {}
): IctScanResult {
  const timeframe = config.timeframe ?? "15m";
  const killzone = currentKillzone();
  const allStrategies = filterStrategies(config.strategies);
  const activeStrategies = allStrategies.filter((s) => s.status !== "archived");
  const instruments = config.instruments && config.instruments.length > 0
    ? config.instruments
    : ICT_ALL_INSTRUMENTS.slice(0, 6); // smaller sample set

  // Deterministic mock prices per instrument (so the UI is stable across reloads)
  const basePrices: Record<string, number> = {
    "EURUSD=X": 1.085,
    "USDJPY=X": 156.4,
    "GBPUSD=X": 1.272,
    "BTC-USD": 64500,
    "ETH-USD": 3450,
    "GC=F": 2415,
    "ES=F": 5520,
    "NQ=F": 19850,
    "SI=F": 31.45,
    "USDCAD=X": 1.362,
    "USDCHF=X": 0.892,
    "AUDUSD=X": 0.664,
    "NZDUSD=X": 0.612,
    "YM=F": 39800,
  };

  // Build 2 sample signals — one bullish sweep, one premium fade
  const sampleSignals: IctSignal[] = [];
  if (instruments.length >= 2 && activeStrategies.length >= 2) {
    const sym1 = instruments[0];
    const strat1 = activeStrategies[0];
    const price1 = basePrices[sym1] ?? 100;
    const atr1 = price1 * 0.005;
    sampleSignals.push({
      timestamp: new Date().toISOString(),
      symbol: sym1,
      strategy: strat1.name,
      strategyId: strat1.id,
      direction: "LONG",
      entry: price1,
      sl: price1 - atr1 * 0.5,
      tp: price1 + atr1 * 2,
      rr: strat1.rMultiple,
      confidence: strat1.confidence + 0.1,
      reason: `Sample signal — ${strat1.name} setup detected on ${timeframe}.`,
      timeframe,
      killzone,
    });

    const sym2 = instruments[Math.min(1, instruments.length - 1)];
    const strat2 = activeStrategies[Math.min(2, activeStrategies.length - 1)];
    const price2 = basePrices[sym2] ?? 100;
    const atr2 = price2 * 0.005;
    sampleSignals.push({
      timestamp: new Date().toISOString(),
      symbol: sym2,
      strategy: strat2.name,
      strategyId: strat2.id,
      direction: "SHORT",
      entry: price2,
      sl: price2 + atr2 * 0.5,
      tp: price2 - atr2 * 2,
      rr: strat2.rMultiple,
      confidence: strat2.confidence,
      reason: `Sample signal — ${strat2.name} setup detected on ${timeframe}.`,
      timeframe,
      killzone,
    });
  }

  const signalsBySymbol: Record<string, number> = {};
  for (const s of sampleSignals) {
    const symKey = s.symbol ?? "";
    signalsBySymbol[symKey] = (signalsBySymbol[symKey] ?? 0) + 1;
  }

  return {
    id: "",
    timestamp: new Date().toISOString(),
    timeframe,
    symbolsScanned: instruments.length,
    strategiesChecked: activeStrategies.length,
    totalSignals: sampleSignals.length,
    signals: sampleSignals,
    config,
    killzone,
    signalsBySymbol,
    source: "sample",
  };
}

// Re-export the strategy list + types for callers that want one-stop import.
export { ICT_ALL_INSTRUMENTS } from "./strategies";
export type { IctBar, IctEnrichedBar } from "@/types/ict-scanner";
