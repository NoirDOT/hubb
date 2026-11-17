// ============================================================
// QuantForge – Synthetic OHLCV Data Generator
// Generates realistic market data with seeded PRNG,
// GARCH(1,1)-like volatility clustering, and day-of-week effects
// 🆕 NOW SUPPORTS MULTIPLE TIMEFRAMES (1m, 5m, 15m, 30m, 1h, 4h, 1d, 1w)
// ============================================================

import type { OHLCVBar, Timeframe } from '@/lib/backtest/types';
import { getTimeframeConfig, TIMEFRAME_PRESETS } from '@/lib/backtest/types';
import { getSymbolEntry } from '@/lib/backtest/symbol-db';

// ─── coerceSymbol: type guard so objects never reach the engine ────────
// The portfolio-backtest route was passing { symbol, weight } objects to
// runBacktest, which flowed into getSymbolData → cache key became
// "[object Object]". This helper extracts the string or fails loud.
export function coerceSymbol(symbol: unknown): string {
  if (typeof symbol === 'string') {
    const trimmed = symbol.trim()
    if (!trimmed) {
      throw new TypeError('coerceSymbol: empty symbol string')
    }
    return trimmed
  }
  if (symbol && typeof symbol === 'object') {
    const obj = symbol as Record<string, unknown>
    // Try common field names in priority order.
    for (const key of ['symbol', 'ticker', 'name']) {
      const v = obj[key]
      if (typeof v === 'string' && v.trim()) {
        console.warn(
          `[coerceSymbol] received an object — extracted .${key}="${v}". ` +
          `Caller should pass the string directly. Object shape: ${JSON.stringify(Object.keys(obj))}`,
        )
        return v.trim()
      }
    }
    throw new TypeError(
      `coerceSymbol: object has no extractable string field ` +
      `(tried symbol/ticker/name). Got: ${JSON.stringify(symbol).slice(0, 200)}`,
    )
  }
  throw new TypeError(
    `coerceSymbol: expected string or {symbol}, got ${typeof symbol}: ${JSON.stringify(symbol).slice(0, 200)}`,
  )
}


// ── Seeded PRNG: Mulberry32 ──

/** Mulberry32 — fast 32-bit seeded PRNG with good distribution */
function mulberry32(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ── Box-Muller Transform ──

/** Generates a standard normal variate using the Box-Muller transform */
function boxMuller(rng: () => number): number {
  const u1 = Math.max(rng(), 1e-10); // avoid log(0)
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

// ── Date/Time Helpers ──

/** Format date as YYYY-MM-DD HH:MM for intraday timeframes */
function formatDateTime(d: Date, timeframe: Timeframe): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  
  if (timeframe === '1d' || timeframe === '1w') {
    return `${y}-${m}-${day}`;
  }
  
  const h = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day} ${h}:${min}`;
}

/** Check if date is a trading day (weekday) */
function isTradingDay(date: Date): boolean {
  const day = date.getDay();
  return day !== 0 && day !== 6; // Not Sunday or Saturday
}

/** Check if time is within market hours (9:30 AM - 4:00 PM ET) */
function isMarketHours(date: Date): boolean {
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const timeMinutes = hours * 60 + minutes;
  // Market hours: 9:30 - 16:00 (570 - 960 minutes)
  return timeMinutes >= 570 && timeMinutes <= 960;
}

/** Advance to next bar based on timeframe */
function advanceToNextBar(currentDate: Date, timeframe: Timeframe): Date | null {
  const next = new Date(currentDate);
  
  switch (timeframe) {
    case '1m':
      next.setMinutes(next.getMinutes() + 1);
      break;
    case '5m':
      next.setMinutes(next.getMinutes() + 5);
      break;
    case '15m':
      next.setMinutes(next.getMinutes() + 15);
      break;
    case '30m':
      next.setMinutes(next.getMinutes() + 30);
      break;
    case '1h':
      next.setHours(next.getHours() + 1);
      break;
    case '4h':
      next.setHours(next.getHours() + 4);
      break;
    case '1d':
      next.setDate(next.getDate() + 1);
      break;
    case '1w':
      next.setDate(next.getDate() + 7);
      break;
  }
  
  return next;
}

/** Find next valid trading bar time */
function findNextTradingTime(currentDate: Date, timeframe: Timeframe): Date {
  let candidate = new Date(currentDate);
  const maxIterations = 1000; // Safety limit
  let iterations = 0;
  
  while (iterations < maxIterations) {
    candidate = advanceToNextBar(candidate, timeframe)!;
    
    if (!candidate) break;
    
    if (timeframe === '1d' || timeframe === '1w') {
      // Daily/weekly: just skip weekends
      if (isTradingDay(candidate)) {
        return candidate;
      }
    } else if (timeframe === '4h') {
      // 4-hour: trading days during market hours roughly
      if (isTradingDay(candidate)) {
        const h = candidate.getHours();
        if (h >= 9 && h <= 16) return candidate;
      }
    } else {
      // Intraday: must be trading day AND market hours
      if (isTradingDay(candidate) && isMarketHours(candidate)) {
        return candidate;
      }
    }
    
    iterations++;
  }
  
  // Fallback: just return advanced date
  return candidate;
}

// ── Day-of-Week Volume Effect (for daily+) ──

const DOW_VOLUME_MULTIPLIER: Record<number, number> = {
  1: 0.88, // Monday
  2: 1.06, // Tuesday
  3: 1.10, // Wednesday
  4: 1.08, // Thursday
  5: 0.88, // Friday,
};

/** Intraday volume pattern (U-shaped curve) */
function getIntradayVolumeMultiplier(hours: number, minutes: number): number {
  const totalMinutes = hours * 60 + minutes;
  // Market open: 570 (9:30), close: 960 (16:00)
  // Peak at open and close, lull at lunch
  const openDist = Math.abs(totalMinutes - 570) / 390; // Normalized distance from open
  const closeDist = Math.abs(totalMinutes - 960) / 390; // Normalized distance from close
  const lunchDist = Math.abs(totalMinutes - 780) / 390; // Lunch (~12:30-1:00)
  
  // U-shape: high at open/close, low at lunch
  const baseVolume = 1.5 * Math.exp(-3 * openDist) + 1.8 * Math.exp(-3 * closeDist) + 0.3;
  return Math.max(0.3, baseVolume);
}

// ── Symbol Presets ──

export const SYMBOL_PRESETS: Record<
  string,
  { startPrice: number; annualReturn: number; annualVolatility: number; description: string }
> = {
  SPY: {
    startPrice: 380,
    annualReturn: 0.10,
    annualVolatility: 0.16,
    description: 'S&P 500 ETF — broad US large-cap equity',
  },
  QQQ: {
    startPrice: 260,
    annualReturn: 0.14,
    annualVolatility: 0.22,
    description: 'Nasdaq-100 ETF — tech-heavy growth equity',
  },
  AAPL: {
    startPrice: 130,
    annualReturn: 0.16,
    annualVolatility: 0.28,
    description: 'Apple Inc. — large-cap tech stock',
  },
  MSFT: {
    startPrice: 250,
    annualReturn: 0.15,
    annualVolatility: 0.24,
    description: 'Microsoft Corp. — large-cap tech stock',
  },
  GOOGL: {
    startPrice: 95,
    annualReturn: 0.13,
    annualVolatility: 0.26,
    description: 'Alphabet Inc. — large-cap tech stock',
  },
  AMZN: {
    startPrice: 100,
    annualReturn: 0.14,
    annualVolatility: 0.30,
    description: 'Amazon.com Inc. — large-cap tech/consumer',
  },
  TSLA: {
    startPrice: 110,
    annualReturn: 0.30,
    annualVolatility: 0.58,
    description: 'Tesla Inc. — high-growth / high-volatility stock',
  },
  NVDA: {
    startPrice: 150,
    annualReturn: 0.35,
    annualVolatility: 0.45,
    description: 'NVIDIA Corp. — high-growth semiconductor',
  },
  META: {
    startPrice: 180,
    annualReturn: 0.18,
    annualVolatility: 0.35,
    description: 'Meta Platforms — social media / metaverse',
  },
  BTC: {
    startPrice: 16500,
    annualReturn: 0.40,
    annualVolatility: 0.72,
    description: 'Bitcoin — high-volatility cryptocurrency',
  },
};

// ── Main Generator with Timeframe Support 🆕 ────────────────────

export interface GenerateOHLCVOptions {
  symbol: string;
  bars: number;
  startPrice?: number;
  annualReturn?: number;
  annualVolatility?: number;
  seed?: number;
  /** 🆕 Timeframe for data generation */
  timeframe?: Timeframe;
}

/**
 * Generates synthetic OHLCV bars with realistic market micro-structure:
 *  - Seeded PRNG (mulberry32) for full reproducibility
 *  - Box-Muller transform for Gaussian returns
 *  - GARCH(1,1)-like volatility clustering
 *  - Realistic intrabar high/low wicks
 *  - Weekend skipping (trading days only)
 *  - Day-of-week volume effect
 *  - 🆕 Multiple timeframe support (1m to 1w)
 */
export function generateOHLCV(options: GenerateOHLCVOptions): OHLCVBar[] {
  const {
    symbol,
    bars,
    startPrice = 100,
    annualReturn = 0.08,
    annualVolatility = 0.20,
    seed = 42,
    timeframe = '1d', // Default to daily
  } = options;

  const tfConfig = getTimeframeConfig(timeframe);
  const rng = mulberry32(seed);
  const ohlcvBars: OHLCVBar[] = [];

  // Adjust parameters for timeframe
  // Higher timeframes have lower per-bar volatility but same annual volatility
  const barsPerYear = tfConfig.tradingDaysPerYear;
  const perBarDrift = annualReturn / barsPerYear;
  const perBarVolBase = annualVolatility / Math.sqrt(barsPerYear);

  // GARCH(1,1) parameters
  const omega = perBarVolBase * perBarVolBase * 0.05;
  const alpha = 0.10;
  const beta = 0.85;
  let conditionalVar = perBarVolBase * perBarVolBase;

  let price = startPrice;
  let prevClose = startPrice;

  // Base volume scales with timeframe
  const baseVolume = symbol === 'BTC' 
    ? 20_000_000 / tfConfig.barsPerDay 
    : 5_000_000 / tfConfig.barsPerDay;
  const volumeVolatility = baseVolume * 0.4;

  // Start date
  let currentDate = new Date(2023, 0, 3); // Jan 3, 2023 (Tuesday)
  
  // For daily+, ensure we start on a trading day
  if (timeframe === '1d' || timeframe === '1w') {
    while (!isTradingDay(currentDate)) {
      currentDate.setDate(currentDate.getDate() + 1);
    }
  } else {
    // For intraday, set to market open
    currentDate.setHours(9, 30, 0, 0);
  }

  console.log(`[Data] Generating ${bars} bars for ${symbol} (${timeframe}), seed=${seed}`);

  for (let i = 0; i < bars; i++) {
    const prevEpsilon = i > 0 ? (ohlcvBars[i - 1].close - ohlcvBars[i - 1].open) / ohlcvBars[i - 1].open : 0;
    conditionalVar =
      omega + alpha * prevEpsilon * prevEpsilon + beta * conditionalVar;
    conditionalVar = Math.max(conditionalVar, perBarVolBase * perBarVolBase * 0.25);

    const perBarVol = Math.sqrt(conditionalVar);
    const z = boxMuller(rng);
    const perBarReturn = perBarDrift + perBarVol * z;

    const open = prevClose;
    const close = open * (1 + perBarReturn);

    const rangeScale = perBarVol * open;
    const intrabarNoise1 = Math.abs(boxMuller(rng));
    const intrabarNoise2 = Math.abs(boxMuller(rng));

    const bodyHigh = Math.max(open, close);
    const bodyLow = Math.min(open, close);

    const highWick = rangeScale * intrabarNoise1 * 0.6;
    const lowWick = rangeScale * intrabarNoise2 * 0.6;

    const high = bodyHigh + highWick;
    const low = Math.max(bodyLow - lowWick, Math.min(open, close) * 0.5);

    // Volume calculation varies by timeframe
    let volume: number;
    
    if (timeframe === '1d' || timeframe === '1w') {
      // Daily/weekly: use day-of-week effect
      const dow = currentDate.getDay();
      const dowMultiplier = DOW_VOLUME_MULTIPLIER[dow] ?? 1.0;
      const absReturnPct = Math.abs(perBarReturn);
      const volumeSpike = 1 + absReturnPct * 15;
      const volNoise = Math.exp(boxMuller(rng) * 0.3);

      volume = Math.round(
        Math.max(1, baseVolume * dowMultiplier * volumeSpike * volNoise + volumeVolatility * rng())
      );
    } else {
      // Intraday: use intraday U-shaped pattern
      const hours = currentDate.getHours();
      const minutes = currentDate.getMinutes();
      const intradayMult = getIntradayVolumeMultiplier(hours, minutes);
      const absReturnPct = Math.abs(perBarReturn);
      const volumeSpike = 1 + absReturnPct * 10;
      const volNoise = Math.exp(boxMuller(rng) * 0.2);

      volume = Math.round(
        Math.max(1, baseVolume * intradayMult * volumeSpike * volNoise + volumeVolatility * rng() * 0.5)
      );
    }

    const bar: OHLCVBar = {
      date: formatDateTime(currentDate, timeframe),
      open: parseFloat(open.toFixed(4)),
      high: parseFloat(high.toFixed(4)),
      low: parseFloat(low.toFixed(4)),
      close: parseFloat(close.toFixed(4)),
      volume,
    };

    ohlcvBars.push(bar);

    prevClose = close;
    currentDate = findNextTradingTime(currentDate, timeframe);
  }

  console.log(`[Data] Generated ${ohlcvBars.length} bars successfully`);
  return ohlcvBars;
}

// ── Cached Data Access ──

const dataCache = new Map<string, OHLCVBar[]>();

/**
 * Retrieves OHLCV data for a symbol, caching the result.
 * Falls back to generic parameters if the symbol is not in SYMBOL_PRESETS.
 * 🆕 Now supports timeframe parameter
 * 
 * ✅ FIXED: Changed `days` → `bars` parameter name throughout
 */
export function getSymbolData(rawSymbol: any, bars: number = 600, timeframe: string = '1d'): OHLCVBar[] {
  const symbol = coerceSymbol(rawSymbol);
  // ✅ FIX #1: Use `bars` not `days` in cache key
  const cacheKey = `${symbol}:${bars}:${timeframe}`;

  console.log(`[getSymbolData] Cache key: ${cacheKey}`);

  const cached = dataCache.get(cacheKey);
  if (cached) {
    console.log(`[getSymbolData] Cache HIT for ${cacheKey}, returning ${cached.length} bars`);
    return cached;
  }

  // Derive a deterministic seed from the symbol name AND timeframe
  let symbolHash = 0;
  const hashInput = `${symbol}:${timeframe}`;
  for (let i = 0; i < hashInput.length; i++) {
    symbolHash = ((symbolHash << 5) - symbolHash + hashInput.charCodeAt(i)) | 0;
  }
  const seed = Math.abs(symbolHash) || 1;

  const preset = SYMBOL_PRESETS[symbol];

  // 🆕 Fall back to the symbol database (covers forex/indices/commodities/crypto
  // not in the legacy SYMBOL_PRESETS table) so every searchable symbol gets
  // realistic synthetic params instead of the generic 100/0.08/0.20 defaults.
  const dbEntry = preset ? null : getSymbolEntry(symbol);

  // Get timeframe config
  const tfConfig = getTimeframeConfig(timeframe as Timeframe);
  
  // ✅ FIX #2: Use `bars` not `days` for calculation
  // For daily/weekly, bars is already the count we want
  // For intraday, we may need more bars to cover same calendar period
  const actualBars = bars;

  console.log(`[getSymbolData] Cache MISS. Generating ${actualBars} bars for ${symbol} (${timeframe})`);

  const generatedBars = generateOHLCV({
    symbol,
    bars: actualBars,
    startPrice: preset?.startPrice ?? dbEntry?.startPrice ?? 100,
    annualReturn: preset?.annualReturn ?? dbEntry?.annualReturn ?? 0.08,
    annualVolatility: preset?.annualVolatility ?? dbEntry?.annualVolatility ?? 0.20,
    seed,
    timeframe: timeframe as Timeframe,
  });

  dataCache.set(cacheKey, generatedBars);
  
  // ✅ FIX #3: Moved console.log BEFORE return statement
  console.log(`[getSymbolData] Cached and returning ${generatedBars.length} bars for ${symbol} (${timeframe})`);
  
  return generatedBars;
}

/** Clear the data cache (useful for testing) */
export function clearDataCache(): void {
  dataCache.clear();
  console.log('[Data] Cache cleared');
}