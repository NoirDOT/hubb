// ─── Curve regimes + nominal attribution (primer Variables section) ──────────
//
// Every curve combination (3m2y, 3m10y, 2s5s, 2s10s, 5s10s, 10s30s) classified
// into bull/bear steepening/flattening from the 20-trading-day change in the
// long yield (bull = yields falling) and the change in slope (steepening =
// slope rising). Nominal 10Y attribution: nominal ≈ real (DFII10) +
// breakeven (T10YIE), both free daily FRED series. Restraint gauge: Fed funds
// minus CPI YoY against the GDPNow growth nowcast. Descriptive only.

import { fetchFredSeries } from "./fred";
import { inflationPace } from "./rates-regime";
import { getGrowthNowcast } from "./nowcast-growth";

export type CurveRegimeLabel =
  | "bull steepening"
  | "bear steepening"
  | "bull flattening"
  | "bear flattening"
  | "flat / unclear";

/** Pure quadrant classifier: longYieldChgBp over the window, slopeChgBp. */
export function classifyCurveRegime(longYieldChgBp: number | null, slopeChgBp: number | null): CurveRegimeLabel {
  if (longYieldChgBp == null || slopeChgBp == null) return "flat / unclear";
  if (Math.abs(slopeChgBp) < 1) return "flat / unclear";
  const steepening = slopeChgBp > 0;
  const bull = longYieldChgBp < 0;
  if (bull && steepening) return "bull steepening";
  if (!bull && steepening) return "bear steepening";
  if (bull && !steepening) return "bull flattening";
  return "bear flattening";
}

export interface CurveRegimeRow {
  pair: string;
  slopeBp: number | null;
  slopeChg20dBp: number | null;
  longChg20dBp: number | null;
  regime: CurveRegimeLabel;
}

interface Pt {
  date: string;
  value: number;
}

function byDate(series: Pt[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const p of series) if (Number.isFinite(p.value)) m.set(p.date, p.value);
  return m;
}

/** Pure: regime row for one tenor pair from aligned daily series. */
export function curveRegimeRow(
  pair: string,
  shortSeries: Pt[],
  longSeries: Pt[],
  lookback = 20,
): CurveRegimeRow {
  const s = byDate(shortSeries);
  const l = byDate(longSeries);
  const common = [...l.keys()].filter((d) => s.has(d)).sort();
  const r2 = (x: number) => Math.round(x * 100) / 100;
  if (common.length < lookback + 1) {
    return { pair, slopeBp: null, slopeChg20dBp: null, longChg20dBp: null, regime: "flat / unclear" };
  }
  const last = common[common.length - 1];
  const past = common[common.length - 1 - lookback];
  const slopeNow = (l.get(last)! - s.get(last)!) * 100;
  const slopePast = (l.get(past)! - s.get(past)!) * 100;
  const longChg = (l.get(last)! - l.get(past)!) * 100;
  const slopeChg = slopeNow - slopePast;
  return {
    pair,
    slopeBp: r2(slopeNow),
    slopeChg20dBp: r2(slopeChg),
    longChg20dBp: r2(longChg),
    regime: classifyCurveRegime(longChg, slopeChg),
  };
}

export interface CurveRegimesRead {
  curves: CurveRegimeRow[];
  attribution10y: {
    nominalPct: number | null;
    realPct: number | null;
    breakevenPct: number | null;
    residualPct: number | null;
    asof: string | null;
  };
  breakevens: { y5: number | null; y10: number | null; fwd5y5y: number | null };
  restraint: {
    fedFundsPct: number | null;
    cpiYoyPct: number | null;
    realRestraintPp: number | null;
    gdpNowPct: number | null;
  };
}

const TENOR_SERIES: Record<string, string> = {
  "3M": "DGS3MO",
  "2Y": "DGS2",
  "5Y": "DGS5",
  "10Y": "DGS10",
  "30Y": "DGS30",
};

const CURVE_PAIRS: Array<[string, string]> = [
  ["3M", "2Y"],
  ["3M", "10Y"],
  ["2Y", "5Y"],
  ["2Y", "10Y"],
  ["5Y", "10Y"],
  ["10Y", "30Y"],
];

function latestVal(series: Pt[]): number | null {
  const last = series[series.length - 1];
  return last && Number.isFinite(last.value) ? last.value : null;
}

export async function getCurveRegimes(): Promise<CurveRegimesRead> {
  const codes = [...Object.values(TENOR_SERIES), "DFII10", "T10YIE", "T5YIE", "T5YIFR", "DFF", "CPIAUCSL"];
  const fetched = await Promise.all(codes.map((c) => fetchFredSeries(c).catch(() => [] as Pt[])));
  const byCode = new Map(codes.map((c, i) => [c, (fetched[i] ?? []) as Pt[]]));
  const tenor = (t: string) => byCode.get(TENOR_SERIES[t]) ?? [];

  const curves = CURVE_PAIRS.map(([a, b]) => curveRegimeRow(`${a}-${b}`, tenor(a), tenor(b)));

  const nominal = latestVal(tenor("10Y"));
  const real = latestVal(byCode.get("DFII10") ?? []);
  const breakeven = latestVal(byCode.get("T10YIE") ?? []);
  const residual =
    nominal != null && real != null && breakeven != null
      ? Math.round((nominal - real - breakeven) * 100) / 100
      : null;

  const pace = inflationPace(byCode.get("CPIAUCSL") ?? []);
  const fedFunds = latestVal(byCode.get("DFF") ?? []);
  const nowcast = await getGrowthNowcast().catch(() => null);

  return {
    curves,
    attribution10y: {
      nominalPct: nominal,
      realPct: real,
      breakevenPct: breakeven,
      residualPct: residual,
      asof: (byCode.get("DGS10") ?? []).at(-1)?.date ?? null,
    },
    breakevens: {
      y5: latestVal(byCode.get("T5YIE") ?? []),
      y10: breakeven,
      fwd5y5y: latestVal(byCode.get("T5YIFR") ?? []),
    },
    restraint: {
      fedFundsPct: fedFunds,
      cpiYoyPct: pace.yoyPct,
      realRestraintPp:
        fedFunds != null && pace.yoyPct != null ? Math.round((fedFunds - pace.yoyPct) * 100) / 100 : null,
      gdpNowPct: nowcast?.value ?? null,
    },
  };
}
