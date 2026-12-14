// ─── Futures volume profile (free Yahoo intraday bars) ───────────────────────
//
// The daily-close auction proxy in auction-acceptance.ts has no volume leg
// because spot FX bars carry no reliable volume. CME FX futures DO — and
// Yahoo serves their intraday bars (1h, ~2y history; 5m ~60d) through the
// same free chart endpoint this repo already uses, front contract only.
//
// buildVolumeProfile turns intraday bars into POC / VAH / VAL (30 bins,
// 70% value area) from typical-price volume distribution. Prices are in
// FUTURES units and are never compared directly with spot closes (basis
// differs); instead the futures' own acceptance — last bar beyond its
// VAH/VAL — is translated into a spot-pair direction bias, inverting for
// USDJPY/USDCAD/USDCHF where the futures contract is quoted the other way.

export interface ProfileCandle {
  close: number;
  high?: number;
  low?: number;
  volume?: number;
  timestamp?: number;
}

export interface VolumeProfile {
  poc: number;
  vah: number;
  val: number;
  bins: number;
  bars: number;
  totalVolume: number;
  valueAreaPct: number;
}

export function buildVolumeProfile(
  candles: ProfileCandle[],
  binsCount = 30,
  valueAreaPct = 70,
): VolumeProfile | null {
  const usable = candles.filter(
    (c) => Number.isFinite(c.close) && c.close > 0 && Number.isFinite(c.volume) && (c.volume as number) > 0,
  );
  if (usable.length < 20) return null;

  const typical = usable.map((c) => {
    const h = c.high != null && Number.isFinite(c.high) ? c.high : c.close;
    const l = c.low != null && Number.isFinite(c.low) ? c.low : c.close;
    return (h + l + c.close) / 3;
  });
  const min = Math.min(...typical);
  const max = Math.max(...typical);
  const totalVolume = usable.reduce((s, c) => s + (c.volume as number), 0);
  if (!(totalVolume > 0)) return null;
  if (!(max > min)) {
    return { poc: min, vah: min, val: min, bins: 1, bars: usable.length, totalVolume, valueAreaPct };
  }

  const width = (max - min) / binsCount;
  const bins = new Array<number>(binsCount).fill(0);
  usable.forEach((c, i) => {
    const idx = Math.min(binsCount - 1, Math.max(0, Math.floor((typical[i]! - min) / width)));
    bins[idx] += c.volume as number;
  });

  let pocIdx = 0;
  for (let i = 1; i < binsCount; i++) if (bins[i]! > bins[pocIdx]!) pocIdx = i;

  let lo = pocIdx;
  let hi = pocIdx;
  let included = bins[pocIdx]!;
  const target = (valueAreaPct / 100) * totalVolume;
  while (included < target && (lo > 0 || hi < binsCount - 1)) {
    const downVol = lo > 0 ? bins[lo - 1]! : -1;
    const upVol = hi < binsCount - 1 ? bins[hi + 1]! : -1;
    if (upVol >= downVol) {
      hi++;
      included += bins[hi]!;
    } else {
      lo--;
      included += bins[lo]!;
    }
  }

  const center = (i: number) => min + (i + 0.5) * width;
  return {
    poc: center(pocIdx),
    vah: min + (hi + 1) * width,
    val: min + lo * width,
    bins: binsCount,
    bars: usable.length,
    totalVolume,
    valueAreaPct,
  };
}

/** CME futures ticker for a spot pair, with quote-direction inversion. */
export function futuresTickerForPair(
  base: string,
  quote: string,
): { ticker: string; invert: boolean } | null {
  const spot = `${base}/${quote}`;
  const map: Record<string, { ticker: string; invert: boolean }> = {
    "EUR/USD": { ticker: "6E=F", invert: false },
    "GBP/USD": { ticker: "6B=F", invert: false },
    "AUD/USD": { ticker: "6A=F", invert: false },
    "NZD/USD": { ticker: "6N=F", invert: false },
    "USD/JPY": { ticker: "6J=F", invert: true },
    "USD/CAD": { ticker: "6C=F", invert: true },
    "USD/CHF": { ticker: "6S=F", invert: true },
  };
  return map[spot] ?? null;
}

export interface FuturesProfileRead {
  ticker: string;
  profile: VolumeProfile;
  /** Futures' own acceptance vs its value area. */
  acceptance: "above value" | "below value" | "inside value";
  /** Translated to the spot pair's trade direction. */
  direction_bias: "with" | "against" | "neutral";
  reason: string;
}

/**
 * Read a futures profile for a spot-pair direction. `invert` flips the
 * futures→spot translation (USDJPY etc). The futures' own last close is
 * compared with ITS VAH/VAL — price units never mix with spot.
 */
export function futuresProfileRead(
  candles: ProfileCandle[],
  direction: "Long" | "Short",
  invert: boolean,
  ticker: string,
): FuturesProfileRead | null {
  const profile = buildVolumeProfile(candles);
  if (!profile) return null;
  const withVol = candles.filter((c) => Number.isFinite(c.volume) && (c.volume as number) > 0);
  const last = withVol[withVol.length - 1];
  if (!last) return null;

  const acceptance: FuturesProfileRead["acceptance"] =
    last.close > profile.vah ? "above value" : last.close < profile.val ? "below value" : "inside value";

  // Futures bullish (above value) means: spot long with; spot short against
  // (flipped when the contract is inverted vs the spot pair).
  let futuresBullish: boolean | null = null;
  if (acceptance === "above value") futuresBullish = true;
  else if (acceptance === "below value") futuresBullish = false;
  if (futuresBullish == null) {
    return {
      ticker,
      profile,
      acceptance,
      direction_bias: "neutral",
      reason: `futures ${acceptance} (POC ${profile.poc.toFixed(5)}, VAH ${profile.vah.toFixed(5)}, VAL ${profile.val.toFixed(5)}) — no profile verdict`,
    };
  }
  const spotBullish = invert ? !futuresBullish : futuresBullish;
  const withTrade = direction === "Long" ? spotBullish : !spotBullish;
  return {
    ticker,
    profile,
    acceptance,
    direction_bias: withTrade ? "with" : "against",
    reason: `futures ${acceptance} (POC ${profile.poc.toFixed(5)}, VAH ${profile.vah.toFixed(5)}, VAL ${profile.val.toFixed(5)}) — profile ${withTrade ? "backs" : "fights"} the spot direction`,
  };
}
