/**
 * Trade Playback Engine — Realistic Candle Generation
 * ----------------------------------------------------
 * Generates candle-by-candle replay data that looks like real price action:
 *   - Open ≈ Previous Close (continuity)
 *   - Trending segments with momentum candles
 *   - Pullbacks and continuations
 *   - Realistic wick-to-body ratios
 *   - Volatility clustering (quiet → explosive → quiet)
 *   - Level reactions (wicks at key prices)
 */

import type { Trade, Playbook } from "@prisma/client";

export type TradeWithRelations = Trade & {
  tags: { tag: string }[];
  playbook?: Playbook | null;
};

export interface Candle {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  phase: "pre" | "entry" | "trade" | "post";
  index: number;
}

export interface PlaybackEvent {
  index: number;
  t: number;
  type: "entry" | "mae" | "mfe" | "exit" | "sl-hit" | "tp-hit" | "breakeven" | "halfway";
  label: string;
  price: number;
  pnl?: number;
  rMultiple?: number;
  description: string;
}

export interface PlaybackData {
  trade: TradeWithRelations;
  candles: Candle[];
  events: PlaybackEvent[];
  _meta?: {
    source: "real" | "synthetic";
  };
  meta: {
    timeframe: string;
    timeframeSeconds: number;
    preCount: number;
    tradeCount: number;
    postCount: number;
    entryIndex: number;
    exitIndex: number;
    maeIndex: number;
    mfeIndex: number;
    pipSize: number;
    pipValuePerLot: number;
    volatility: number;
    entryPrice: number;
    exitPrice: number;
    /** Broker-logged fills. entryPrice/exitPrice are the chart-line prices,
     *  which equal the logged fills when they're on the same scale. */
    loggedEntryPrice?: number;
    loggedExitPrice?: number | null;
    fillAnchored?: boolean;
    slPrice: number | null;
    tpPrice: number | null;
    direction: "buy" | "sell";
    lots: number;
    contractSize: number;
    pnlPerPriceUnit: number;
  };
}

// ─── Timeframe map ──────────────────────────────────────────────

const TF_MAP: Record<string, { label: string; seconds: number }> = {
  M1:  { label: "1m",  seconds: 60 },
  M5:  { label: "5m",  seconds: 300 },
  M15: { label: "15m", seconds: 900 },
  M30: { label: "30m", seconds: 1800 },
  H1:  { label: "1h",  seconds: 3600 },
  // Yahoo has no 4h interval: H4 requests are served as daily bars, so
  // they are labelled 1d (86400s), never "4h". Kept for API compatibility.
  H4:  { label: "1d",  seconds: 86400 },
  D1:  { label: "1d",  seconds: 86400 },
};

/** Days Yahoo Finance retains bars per timeframe. Older trades have no
 *  real bars at that timeframe and fall back to simulated candles. */
export const TF_RETENTION_DAYS: Record<string, number> = {
  M1: 7,
  M5: 60,
  M15: 60,
  M30: 60,
  H1: 730,
  H4: 3650, // served as daily bars
  D1: 3650,
  W1: 3650,
};

/** True when Yahoo still holds real bars for a trade opened at openTime. */
export function isRealTimeframeAvailable(
  timeframe: string,
  openTime: Date | string,
  nowMs: number = Date.now(),
): boolean {
  const days = TF_RETENTION_DAYS[timeframe.toUpperCase()];
  if (days == null) return true;
  const openMs = new Date(openTime).getTime();
  if (Number.isNaN(openMs)) return true;
  return openMs >= nowMs - days * 24 * 60 * 60 * 1000;
}

// ─── Deterministic PRNG ─────────────────────────────────────────

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(ticket: number, openTime: Date): number {
  const t = new Date(openTime).getTime();
  return (ticket * 2654435761 + Math.floor(t / 1000)) >>> 0;
}

// ─── Symbol metadata ────────────────────────────────────────────

interface SymbolMeta {
  pipSize: number;
  pipValuePerLot: number;
  volatility: number;
  contractSize: number;
}

const SYMBOL_META: Record<string, SymbolMeta> = {
  EURUSD:  { pipSize: 0.0001, pipValuePerLot: 10,  volatility: 0.00045, contractSize: 100000 },
  GBPUSD:  { pipSize: 0.0001, pipValuePerLot: 10,  volatility: 0.00055, contractSize: 100000 },
  AUDUSD:  { pipSize: 0.0001, pipValuePerLot: 10,  volatility: 0.00040, contractSize: 100000 },
  NZDUSD:  { pipSize: 0.0001, pipValuePerLot: 10,  volatility: 0.00040, contractSize: 100000 },
  USDJPY:  { pipSize: 0.01,   pipValuePerLot: 9.1, volatility: 0.045,   contractSize: 100000 },
  EURJPY:  { pipSize: 0.01,   pipValuePerLot: 9.1, volatility: 0.050,   contractSize: 100000 },
  GBPJPY:  { pipSize: 0.01,   pipValuePerLot: 9.1, volatility: 0.060,   contractSize: 100000 },
  USDCHF:  { pipSize: 0.0001, pipValuePerLot: 10,  volatility: 0.00035, contractSize: 100000 },
  AUDCHF:  { pipSize: 0.0001, pipValuePerLot: 10,  volatility: 0.00035, contractSize: 100000 },
  EURGBP:  { pipSize: 0.0001, pipValuePerLot: 10,  volatility: 0.00030, contractSize: 100000 },
  GBPAUD:  { pipSize: 0.0001, pipValuePerLot: 10,  volatility: 0.00055, contractSize: 100000 },
  GBPCAD:  { pipSize: 0.0001, pipValuePerLot: 10,  volatility: 0.00050, contractSize: 100000 },
  AUDCAD:  { pipSize: 0.0001, pipValuePerLot: 10,  volatility: 0.00035, contractSize: 100000 },
  USDCAD:  { pipSize: 0.0001, pipValuePerLot: 10,  volatility: 0.00035, contractSize: 100000 },
  XAUUSD:  { pipSize: 0.01,   pipValuePerLot: 1,   volatility: 1.85,    contractSize: 100 },
  XAGUSD:  { pipSize: 0.001,  pipValuePerLot: 5,   volatility: 0.15,    contractSize: 5000 },
  US30:    { pipSize: 1,       pipValuePerLot: 1,   volatility: 38,      contractSize: 1 },
  NAS100:  { pipSize: 1,       pipValuePerLot: 1,   volatility: 28,      contractSize: 1 },
  US500:   { pipSize: 0.1,     pipValuePerLot: 5,   volatility: 4.5,     contractSize: 10 },
  SPX500:  { pipSize: 0.1,     pipValuePerLot: 5,   volatility: 4.5,     contractSize: 10 },
  BTCUSD:  { pipSize: 1,       pipValuePerLot: 1,   volatility: 220,     contractSize: 1 },
  ETHUSD:  { pipSize: 1,       pipValuePerLot: 1,   volatility: 15,      contractSize: 1 },
  SOLUSD:  { pipSize: 0.01,    pipValuePerLot: 1,   volatility: 1.5,     contractSize: 1 },
};

function symbolMeta(symbol: string): SymbolMeta {
  const up = symbol.toUpperCase();
  if (SYMBOL_META[up]) return SYMBOL_META[up];
  const base = up.replace(/RAW$|\.RAW$|M$|\.M$/i, "");
  if (SYMBOL_META[base]) return SYMBOL_META[base];
  if (up.includes("JPY"))  return { pipSize: 0.01,   pipValuePerLot: 9.1, volatility: 0.05,  contractSize: 100000 };
  if (up.includes("XAU") || up.includes("GOLD")) return { pipSize: 0.01, pipValuePerLot: 1, volatility: 1.85, contractSize: 100 };
  if (up.includes("XAG") || up.includes("SILVER")) return { pipSize: 0.001, pipValuePerLot: 5, volatility: 0.15, contractSize: 5000 };
  if (up.includes("BTC") || up.includes("ETH") || up.includes("SOL")) return { pipSize: 1, pipValuePerLot: 1, volatility: 100, contractSize: 1 };
  if (up.includes("US30") || up.includes("NAS100") || up.includes("US500") || up.includes("SPX")) return { pipSize: 1, pipValuePerLot: 1, volatility: 25, contractSize: 1 };
  if (up.includes("CAD") || up.includes("CHF")) return { pipSize: 0.0001, pipValuePerLot: 10, volatility: 0.0004, contractSize: 100000 };
  return { pipSize: 0.0001, pipValuePerLot: 10, volatility: 0.0005, contractSize: 100000 };
}

// ─── Timeframe auto-select ──────────────────────────────────────

function chooseTimeframe(durationMinutes: number): { label: string; seconds: number } {
  if (durationMinutes <= 90)   return { label: "1m",  seconds: 60 };
  if (durationMinutes <= 240)  return { label: "5m",  seconds: 300 };
  if (durationMinutes <= 720)  return { label: "15m", seconds: 900 };
  if (durationMinutes <= 1440) return { label: "1h",  seconds: 3600 };
  if (durationMinutes <= 4320) return { label: "1d",  seconds: 86400 };
  return { label: "1d", seconds: 86400 };
}

// ─── Realistic single-candle generator ──────────────────────────

interface CandleSpec {
  open: number;
  bias: number;
  vol: number;
  decisiveness: number;
  rng: () => number;
}

function makeCandle(spec: CandleSpec): { o: number; h: number; l: number; c: number } {
  const { open: o, bias, vol, decisiveness, rng } = spec;

  const bodySize = vol * (0.15 + decisiveness * 0.85) * (0.5 + rng() * 0.5);

  const goAgainst = rng() < 0.18;
  const effectiveBias = goAgainst ? -bias : bias;

  const c = o + effectiveBias * bodySize;

  const wickFactor = 1 - decisiveness * 0.4;
  const lowerWick = vol * wickFactor * (0.1 + rng() * 0.6);
  const upperWick = vol * wickFactor * (0.1 + rng() * 0.6);

  const isPin = rng() < 0.12;
  const pinSide = rng() < 0.5 ? "lower" : "upper";

  const maxOC = Math.max(o, c);
  const minOC = Math.min(o, c);

  const h = maxOC + (isPin && pinSide === "upper" ? upperWick * 2.5 : upperWick);
  const l = minOC - (isPin && pinSide === "lower" ? lowerWick * 2.5 : lowerWick);

  return { o, h, l, c };
}

// ─── Main generator ─────────────────────────────────────────────

export function generatePlayback(
  trade: TradeWithRelations,
  timeframe?: string,
): PlaybackData {
  const meta = symbolMeta(trade.symbol);
  const direction: "buy" | "sell" = trade.direction === "buy" ? "buy" : "sell";
  const sign = direction === "buy" ? 1 : -1;

  const openTs = new Date(trade.openTime).getTime();
  const closeTs = trade.closeTime ? new Date(trade.closeTime).getTime() : openTs + 3600_000;
  const durationMinutes = Math.max(1, (closeTs - openTs) / 60_000);

  // ── Timeframe ──
  let tf: { label: string; seconds: number };
  if (timeframe && TF_MAP[timeframe]) {
    tf = TF_MAP[timeframe];
  } else if (timeframe) {
    const up = timeframe.toUpperCase();
    tf = TF_MAP[up] || chooseTimeframe(durationMinutes);
  } else {
    tf = chooseTimeframe(durationMinutes);
  }

  const candleMs = tf.seconds * 1000;

  // ── Volatility scaling for chosen TF ──
  const autoTf = chooseTimeframe(durationMinutes);
  const volScale = Math.sqrt(tf.seconds / autoTf.seconds);
  const vol = meta.volatility * volScale;

  // ── Phase sizes ──
  const preCount = 40;
  const postCount = 15;
  let tradeCount = Math.max(8, Math.min(200, Math.round(durationMinutes * 60_000 / candleMs)));
  if (tradeCount < 10) tradeCount = 10;

  const totalCandles = preCount + tradeCount + postCount;
  const entryIndex = preCount;
  const exitIndex = preCount + tradeCount - 1;

  // PRNG
  const rng = mulberry32(hashSeed(trade.ticket, trade.openTime));

  // ── Price setup ──
  const entryPrice = trade.openPrice;
  let exitPrice = trade.closePrice ?? entryPrice;
  const recordedPnl = trade.netProfit ?? 0;

  // Plausibility check
  const expectedMove = (exitPrice - entryPrice) * meta.contractSize * (trade.lots || 0) * sign;
  const tolerance = Math.max(50, Math.abs(recordedPnl) * 0.5);
  if (Math.abs(expectedMove - recordedPnl) > tolerance && meta.contractSize * (trade.lots || 0) > 0) {
    const movePerPrice = meta.contractSize * (trade.lots || 0);
    const priceMove = recordedPnl / movePerPrice;
    exitPrice = entryPrice + priceMove * sign;
  }

  // ── Determine MAE/MFE prices ──
  const isWin = recordedPnl >= 0;
  const pnlAbs = Math.abs(recordedPnl) || vol * meta.contractSize * (trade.lots || 0) * 5;

  let mfePnl: number, maePnl: number;
  if (isWin) {
    mfePnl = pnlAbs * (1.3 + rng() * 0.7);
    maePnl = -pnlAbs * (0.1 + rng() * 0.4);
  } else {
    maePnl = -pnlAbs * (1.2 + rng() * 0.6);
    mfePnl = pnlAbs * (0.1 + rng() * 0.5);
  }

  const movePerPrice = meta.contractSize * (trade.lots || 0);
  const mfePrice = movePerPrice > 0 ? entryPrice + (mfePnl / movePerPrice) * sign : entryPrice + sign * vol * 5;
  const maePrice = movePerPrice > 0 ? entryPrice + (maePnl / movePerPrice) * sign : entryPrice - sign * vol * 3;

  const maeRel = Math.max(1, Math.floor(tradeCount * 0.25));
  const mfeRel = Math.max(maeRel + 2, Math.floor(tradeCount * 0.65));
  const maeIndex = entryIndex + maeRel;
  const mfeIndex = entryIndex + mfeRel;

  // ══════════════════════════════════════════════════════════════
  //  CANDLE GENERATION
  // ══════════════════════════════════════════════════════════════

  const candles: Candle[] = [];

  function pushCandle(
    t: number, o: number, h: number, l: number, c: number,
    phase: Candle["phase"], idx: number, volume?: number,
  ) {
    candles.push({
      t, o: +o.toFixed(6), h: +h.toFixed(6), l: +l.toFixed(6), c: +c.toFixed(6),
      v: volume || Math.floor(400 + rng() * 800), phase, index: idx,
    });
  }

  // ★ DECLARED AT OUTER SCOPE — accessible by all phases
  const preTrendDir = direction === "sell" ? 1 : -1;
  const preDistance = vol * preCount * 0.2;
  let lastClose = entryPrice - preTrendDir * preDistance;

  // ────────────────────────────────────────────────────────────
  //  PHASE 1: PRE-CONTEXT
  // ────────────────────────────────────────────────────────────

  for (let i = 0; i < preCount; i++) {
    const t = openTs - (preCount - i) * candleMs;
    const progress = i / preCount;

    let bias: number, decisiveness: number, curVol: number;

    if (progress < 0.6) {
      bias = preTrendDir * (0.5 + rng() * 0.3);
      decisiveness = 0.4 + rng() * 0.4;
      curVol = vol * (0.8 + rng() * 0.4);
    } else if (progress < 0.85) {
      bias = preTrendDir * (0.2 + rng() * 0.2);
      decisiveness = 0.2 + rng() * 0.3;
      curVol = vol * (0.6 + rng() * 0.3);
    } else {
      bias = preTrendDir * (0.4 + rng() * 0.4);
      decisiveness = 0.3 + rng() * 0.4;
      curVol = vol * (0.8 + rng() * 0.3);
    }

    const distToEntry = entryPrice - lastClose;
    const driftToEntry = distToEntry * 0.06;

    const spec: CandleSpec = {
      open: lastClose + driftToEntry,
      bias,
      vol: curVol,
      decisiveness,
      rng,
    };
    const bar = makeCandle(spec);

    bar.h = Math.max(bar.h, Math.max(bar.o, bar.c));
    bar.l = Math.min(bar.l, Math.min(bar.o, bar.c));

    pushCandle(t, bar.o, bar.h, bar.l, bar.c, "pre", i);
    lastClose = bar.c;
  }

  // Force last pre-candle to close near entry
  {
    const lastPre = candles[preCount - 1];
    const gapToEntry = entryPrice - lastPre.c;
    lastPre.c = entryPrice;
    lastPre.o = lastPre.o + gapToEntry * 0.3;
    lastPre.h = Math.max(lastPre.h, Math.max(lastPre.o, lastPre.c)) + Math.abs(gapToEntry) * 0.1;
    lastPre.l = Math.min(lastPre.l, Math.min(lastPre.o, lastPre.c)) - Math.abs(gapToEntry) * 0.1;
    lastClose = entryPrice;
  }

  // ────────────────────────────────────────────────────────────
  //  PHASE 2: ENTRY BAR
  // ────────────────────────────────────────────────────────────

  {
    const t = openTs;
    const o = lastClose;
    const bar = makeCandle({
      open: o,
      bias: -sign as number,
      vol: vol * (0.8 + rng() * 0.4),
      decisiveness: 0.3 + rng() * 0.3,
      rng,
    });

    bar.c = entryPrice;
    bar.h = Math.max(bar.h, Math.max(bar.o, bar.c));
    bar.l = Math.min(bar.l, Math.min(bar.o, bar.c));

    pushCandle(t, bar.o, bar.h, bar.l, bar.c, "entry", entryIndex, 1500 + Math.floor(rng() * 1000));
    lastClose = entryPrice;
  }

  // ────────────────────────────────────────────────────────────
  //  PHASE 3: TRADE PHASE
  // ────────────────────────────────────────────────────────────

  {
    const segA_end = Math.max(1, Math.floor(tradeCount * 0.15));
    const segB_end = maeRel;
    const segC_end = mfeRel;

    for (let rel = 1; rel < tradeCount; rel++) {
      const absIdx = entryIndex + rel;
      const t = openTs + rel * candleMs;
      const o = lastClose;

      let bias: number, decisiveness: number, curVol: number, drift: number;

      if (rel <= segA_end) {
        // Segment A: Initial momentum
        bias = sign * (0.4 + rng() * 0.4);
        decisiveness = 0.4 + rng() * 0.3;
        curVol = vol * (0.9 + rng() * 0.3);
        const target = entryPrice + sign * vol * 3;
        drift = (target - o) * 0.08;
      } else if (rel <= segB_end) {
        // Segment B: Pullback toward MAE
        const progressB = (rel - segA_end) / Math.max(1, segB_end - segA_end);

        if (progressB < 0.7) {
          bias = -sign * (0.3 + rng() * 0.3);
          decisiveness = 0.3 + rng() * 0.3;
          curVol = vol * (0.8 + rng() * 0.3);
          drift = (maePrice - o) * 0.1;
        } else {
          bias = sign * (0.1 + rng() * 0.2);
          decisiveness = 0.2 + rng() * 0.2;
          curVol = vol * (0.6 + rng() * 0.3);
          drift = (maePrice - o) * 0.04;
        }
      } else if (rel <= segC_end) {
        // Segment C: Strong push to MFE
        const progressC = (rel - segB_end) / Math.max(1, segC_end - segB_end);

        if (progressC < 0.3) {
          bias = sign * (0.3 + rng() * 0.3);
          decisiveness = 0.3 + rng() * 0.3;
          curVol = vol * (0.9 + rng() * 0.3);
          drift = (mfePrice - o) * 0.08;
        } else if (progressC < 0.8) {
          bias = sign * (0.5 + rng() * 0.4);
          decisiveness = 0.5 + rng() * 0.4;
          curVol = vol * (1.0 + rng() * 0.5);
          drift = (mfePrice - o) * 0.1;

          if (rng() < 0.2) {
            curVol *= 1.5;
            decisiveness = 0.7 + rng() * 0.3;
          }
        } else {
          bias = sign * (0.2 + rng() * 0.3);
          decisiveness = 0.3 + rng() * 0.3;
          curVol = vol * (0.7 + rng() * 0.3);
          drift = (mfePrice - o) * 0.06;
        }
      } else if (rel < tradeCount - 1) {
        // Segment D: Drift toward exit
        const progressD = (rel - segC_end) / Math.max(1, (tradeCount - 1) - segC_end);
        bias = sign * (0.1 + rng() * 0.3);
        decisiveness = 0.2 + rng() * 0.3;
        curVol = vol * (0.6 + rng() * 0.4);

        if (progressD > 0.3 && progressD < 0.6 && rng() < 0.4) {
          bias = -sign * 0.2;
        }

        drift = (exitPrice - o) * 0.08;
      } else {
        // Final bar: close at exit price
        const bar = makeCandle({
          open: o,
          bias: sign * 0.5,
          vol: vol * 0.8,
          decisiveness: 0.5,
          rng,
        });
        bar.c = exitPrice;
        bar.h = Math.max(bar.h, Math.max(bar.o, bar.c));
        bar.l = Math.min(bar.l, Math.min(bar.o, bar.c));

        pushCandle(t, bar.o, bar.h, bar.l, bar.c, "trade", absIdx, 1200 + Math.floor(rng() * 1200));
        lastClose = exitPrice;
        continue;
      }

      const spec: CandleSpec = {
        open: o + drift,
        bias,
        vol: curVol,
        decisiveness,
        rng,
      };
      const bar = makeCandle(spec);
      bar.h = Math.max(bar.h, Math.max(bar.o, bar.c));
      bar.l = Math.min(bar.l, Math.min(bar.o, bar.c));

      pushCandle(t, bar.o, bar.h, bar.l, bar.c, "trade", absIdx, 800 + Math.floor(rng() * 1000));
      lastClose = bar.c;
    }

    // Force exit bar to close exactly at exitPrice
    const exitBar = candles[exitIndex];
    if (exitBar) {
      exitBar.c = exitPrice;
      exitBar.h = Math.max(exitBar.o, exitBar.c) + vol * 0.3;
      exitBar.l = Math.min(exitBar.o, exitBar.c) - vol * 0.3;
    }
  }

  // ────────────────────────────────────────────────────────────
  //  PHASE 4: POST-CONTEXT
  // ────────────────────────────────────────────────────────────

  for (let i = exitIndex + 1; i < totalCandles; i++) {
    const t = openTs + (i - entryIndex) * candleMs;
    const o = lastClose;

    const progress = (i - exitIndex) / postCount;
    const continuationBias = sign * (1 - progress) * 0.2;
    const meanRevert = (exitPrice - o) * 0.03;

    const spec: CandleSpec = {
      open: o + meanRevert,
      bias: continuationBias + (rng() - 0.5) * 0.3,
      vol: vol * (0.6 + rng() * 0.3),
      decisiveness: 0.2 + rng() * 0.2,
      rng,
    };
    const bar = makeCandle(spec);
    bar.h = Math.max(bar.h, Math.max(bar.o, bar.c));
    bar.l = Math.min(bar.l, Math.min(bar.o, bar.c));

    pushCandle(t, bar.o, bar.h, bar.l, bar.c, "post", i, 500 + Math.floor(rng() * 600));
    lastClose = bar.c;
  }

  // ══════════════════════════════════════════════════════════════
  //  EVENTS
  // ══════════════════════════════════════════════════════════════

  const pnlPerPriceUnit = direction === "buy"
    ? meta.contractSize * (trade.lots || 0)
    : -meta.contractSize * (trade.lots || 0);

  function unrealizedPnl(price: number): number {
    return (price - entryPrice) * pnlPerPriceUnit;
  }

  function rMult(price: number): number | undefined {
    const slDist = trade.sl ? Math.abs(trade.sl - entryPrice) : null;
    if (!slDist || slDist === 0) return undefined;
    return (price - entryPrice) * sign / slDist;
  }

  const events: PlaybackEvent[] = [];

  events.push({
    index: entryIndex, t: candles[entryIndex].t,
    type: "entry", label: "Entry", price: entryPrice,
    pnl: 0, rMultiple: 0,
    description: `${direction.toUpperCase()} ${trade.lots} lots @ ${entryPrice}`,
  });

  events.push({
    index: maeIndex, t: candles[maeIndex].t,
    type: "mae", label: "MAE", price: maePrice,
    pnl: +unrealizedPnl(maePrice).toFixed(2), rMultiple: rMult(maePrice),
    description: `Max Adverse Excursion: $${Math.abs(unrealizedPnl(maePrice)).toFixed(2)} adverse`,
  });

  events.push({
    index: mfeIndex, t: candles[mfeIndex].t,
    type: "mfe", label: "MFE", price: mfePrice,
    pnl: +unrealizedPnl(mfePrice).toFixed(2), rMultiple: rMult(mfePrice),
    description: `Max Favorable Excursion: $${unrealizedPnl(mfePrice).toFixed(2)} favorable`,
  });

  const halfwayIndex = Math.floor((entryIndex + exitIndex) / 2);
  if (halfwayIndex !== maeIndex && halfwayIndex !== mfeIndex) {
    events.push({
      index: halfwayIndex, t: candles[halfwayIndex].t,
      type: "halfway", label: "Mid", price: candles[halfwayIndex].c,
      pnl: +unrealizedPnl(candles[halfwayIndex].c).toFixed(2),
      rMultiple: rMult(candles[halfwayIndex].c),
      description: `Halfway through the trade`,
    });
  }

  if ((direction === "buy" && exitPrice >= entryPrice) ||
      (direction === "sell" && exitPrice <= entryPrice)) {
    for (let i = entryIndex + 1; i <= exitIndex; i++) {
      const cd = candles[i];
      if ((direction === "buy" && cd.c >= entryPrice) ||
          (direction === "sell" && cd.c <= entryPrice)) {
        events.push({
          index: i, t: cd.t,
          type: "breakeven", label: "BE", price: entryPrice,
          pnl: 0, rMultiple: 0,
          description: `Price crossed entry — trade moved to breakeven`,
        });
        break;
      }
    }
  }

  events.push({
    index: exitIndex, t: candles[exitIndex].t,
    type: "exit", label: "Exit", price: exitPrice,
    pnl: trade.netProfit ?? +unrealizedPnl(exitPrice).toFixed(2),
    rMultiple: trade.rMultiple ?? rMult(exitPrice),
    description: `Closed @ ${exitPrice} · P&L ${(trade.netProfit ?? 0) >= 0 ? "+" : ""}$${(trade.netProfit ?? 0).toFixed(2)}`,
  });

  events.sort((a, b) => a.index - b.index);

  return {
    trade,
    candles,
    events,
    meta: {
      timeframe: tf.label,
      timeframeSeconds: tf.seconds,
      preCount,
      tradeCount,
      postCount,
      entryIndex,
      exitIndex,
      maeIndex,
      mfeIndex,
      pipSize: meta.pipSize,
      pipValuePerLot: meta.pipValuePerLot,
      volatility: vol,
      entryPrice,
      exitPrice,
      slPrice: trade.sl ?? null,
      tpPrice: trade.tp ?? null,
      direction,
      lots: trade.lots,
      contractSize: meta.contractSize,
      pnlPerPriceUnit,
    },
  };
}

// ─── UI Formatting helpers ───────────────────────────────────────

export function fmtPrice(price: number, pipSize: number): string {
  const decimals = pipSize >= 1 ? 2 : pipSize >= 0.01 ? 3 : 5;
  return price.toFixed(decimals);
}

export function fmtTime(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleString(undefined, {
    month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit",
  });
}

export function fmtClock(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleTimeString(undefined, {
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
}

// ─── Real Market Data Integration ────────────────────────────────

export interface MarketDataPoint {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

/**
 * Fetches real market data from Yahoo Finance via our API
 */
export async function fetchMarketData(
  symbol: string,
  interval: string = "1h",
  period: string = "1mo"
): Promise<MarketDataPoint[]> {
  try {
    const params = new URLSearchParams({
      symbol,
      interval,
      period,
    });
    
    const response = await fetch(`/api/market-data?${params}`);
    
    if (!response.ok) {
      throw new Error(`Failed to fetch market data: ${response.statusText}`);
    }
    
    const result = await response.json();
    
    if (!result.success || !result.data) {
      throw new Error(result.error || "No data returned");
    }
    
    return result.data as MarketDataPoint[];
  } catch (error) {
    console.error("[fetchMarketData] Error:", error);
    throw error;
  }
}

/**
 * Generates playback data from real market data
 * Maps the trade's price action onto actual historical candles
 */
export function generatePlaybackFromRealData(
  trade: TradeWithRelations,
  marketData: MarketDataPoint[],
  timeframe?: string,
): PlaybackData | null {
  if (!marketData.length) return null;

  const meta = symbolMeta(trade.symbol);
  const direction: "buy" | "sell" = trade.direction === "buy" ? "buy" : "sell";
  const sign = direction === "buy" ? 1 : -1;

  // Find the best matching candle for entry/exit prices
  const entryPrice = trade.openPrice;
  let exitPrice = trade.closePrice ?? entryPrice;

  // Find the index closest to entry price
  let entryIdx = 0;
  let minEntryDist = Infinity;
  
  for (let i = 0; i < marketData.length; i++) {
    const dist = Math.abs(marketData[i].open - entryPrice);
    if (dist < minEntryDist) {
      minEntryDist = dist;
      entryIdx = i;
    }
  }

  // Determine how many candles to use before and after entry
  const preCount = Math.min(40, entryIdx);
  const postCount = Math.min(15, marketData.length - entryIdx - 1);
  
  // Calculate exit index based on trade duration
  const openTs = new Date(trade.openTime).getTime();
  const closeTs = trade.closeTime ? new Date(trade.closeTime).getTime() : openTs + 3600_000;
  const durationMinutes = Math.max(1, (closeTs - openTs) / 60_000);

  // Estimate interval in ms from data
  let avgInterval = 3600000; // Default to 1 hour
  if (marketData.length > 1) {
    const intervals: number[] = [];
    for (let i = 1; i < Math.min(marketData.length, 10); i++) {
      intervals.push(marketData[i].timestamp - marketData[i-1].timestamp);
    }
    avgInterval = intervals.reduce((a, b) => a + b, 0) / intervals.length;
  }
  
  const estimatedTradeCandles = Math.max(5, Math.round(durationMinutes * 60000 / avgInterval));
  const exitIdx = Math.min(entryIdx + estimatedTradeCandles, marketData.length - 1);

  // Build candles array with phases
  const candles: Candle[] = [];

  for (let i = 0; i < marketData.length; i++) {
    const bar = marketData[i];
    let phase: Candle["phase"];
    
    if (i < entryIdx) {
      phase = "pre";
    } else if (i === entryIdx) {
      phase = "entry";
    } else if (i <= exitIdx) {
      phase = "trade";
    } else {
      phase = "post";
    }

    candles.push({
      t: bar.timestamp,
      o: bar.open,
      h: bar.high,
      l: bar.low,
      c: bar.close,
      v: bar.volume,
      phase,
      index: i,
    });
  }

  // Adjust entry candle to match exact entry price
  if (candles[entryIdx]) {
    candles[entryIdx].o = entryPrice;
    // Keep realistic wicks but ensure they include entry price
    candles[entryIdx].h = Math.max(candles[entryIdx].h, entryPrice);
    candles[entryIdx].l = Math.min(candles[entryIdx].l, entryPrice);
  }

  // Adjust exit candle to match exact exit price
  if (candles[exitIdx]) {
    candles[exitIdx].c = exitPrice;
    candles[exitIdx].h = Math.max(candles[exitIdx].h, exitPrice);
    candles[exitIdx].l = Math.min(candles[exitIdx].l, exitPrice);
  }

  // Find MAE/MFE indices
  let maeIdx = entryIdx;
  let mfeIdx = entryIdx;
  let maePrice = entryPrice;
  let mfePrice = entryPrice;

  for (let i = entryIdx; i <= exitIdx; i++) {
    const c = candles[i];
    if (direction === "buy") {
      if (c.l < maePrice) { maePrice = c.l; maeIdx = i; }
      if (c.h > mfePrice) { mfePrice = c.h; mfeIdx = i; }
    } else {
      if (c.h > maePrice) { maePrice = c.h; maeIdx = i; }
      if (c.l < mfePrice) { mfePrice = c.l; mfeIdx = i; }
    }
  }

  // Determine timeframe label
  const tfMap: Record<number, string> = {
    60: "1m",
    300: "5m",
    900: "15m",
    1800: "30m",
    3600: "1h",
    14400: "1d", // no 4h bars exist; daily bars are what gets served
    86400: "1d",
  };
  const tfLabel = tfMap[Math.round(avgInterval / 1000) * 1000] || `${Math.round(avgInterval / 60000)}m`;

  // Calculate P&L per unit
  const pnlPerPriceUnit = direction === "buy"
    ? meta.contractSize * (trade.lots || 0)
    : -meta.contractSize * (trade.lots || 0);

  // Generate events
  const events: PlaybackEvent[] = [];

  events.push({
    index: entryIdx,
    t: candles[entryIdx]?.t || Date.now(),
    type: "entry",
    label: "Entry",
    price: entryPrice,
    pnl: 0,
    rMultiple: 0,
    description: `${direction.toUpperCase()} ${trade.lots} lots @ ${entryPrice}`,
  });

  events.push({
    index: maeIdx,
    t: candles[maeIdx]?.t || Date.now(),
    type: "mae",
    label: "MAE",
    price: maePrice,
    pnl: +(maePrice - entryPrice) * pnlPerPriceUnit,
    rMultiple: trade.sl ? ((maePrice - entryPrice) * sign) / Math.abs(trade.sl - entryPrice) : undefined,
    description: `Max Adverse Excursion`,
  });

  events.push({
    index: mfeIdx,
    t: candles[mfeIdx]?.t || Date.now(),
    type: "mfe",
    label: "MFE",
    price: mfePrice,
    pnl: +(mfePrice - entryPrice) * pnlPerPriceUnit,
    rMultiple: trade.sl ? ((mfePrice - entryPrice) * sign) / Math.abs(trade.sl - entryPrice) : undefined,
    description: `Max Favorable Excursion`,
  });

  events.push({
    index: exitIdx,
    t: candles[exitIdx]?.t || Date.now(),
    type: "exit",
    label: "Exit",
    price: exitPrice,
    pnl: trade.netProfit ?? +(exitPrice - entryPrice) * pnlPerPriceUnit,
    rMultiple: trade.rMultiple ?? undefined,
    description: `Closed @ ${exitPrice}`,
  });

  events.sort((a, b) => a.index - b.index);

  return {
    trade,
    candles,
    events,
    meta: {
      timeframe: tfLabel,
      timeframeSeconds: Math.round(avgInterval / 1000),
      preCount,
      tradeCount: exitIdx - entryIdx + 1,
      postCount,
      entryIndex: entryIdx,
      exitIndex: exitIdx,
      maeIndex: maeIdx,
      mfeIndex: mfeIdx,
      pipSize: meta.pipSize,
      pipValuePerLot: meta.pipValuePerLot,
      volatility: meta.volatility,
      entryPrice,
      exitPrice,
      slPrice: trade.sl ?? null,
      tpPrice: trade.tp ?? null,
      direction,
      lots: trade.lots,
      contractSize: meta.contractSize,
      pnlPerPriceUnit,
    },
    _meta: { source: "real" as const },
  };
}