// ─── Relative-value dashboard data ────────────────────────────────────────────
//
// One row per tracked/major pair combining the slow FX forces already stored:
//   - 2Y nominal differential (needs per-currency 2Y series; only US is stored
//     daily in QmRatePath, so non-US legs use the latest FRED 2Y where the
//     pipeline already fetches yields, else null — never invented)
//   - Real policy-rate differential: policy rate − CPI YoY per currency
//     (FRED via the existing fetchFredSeries cache), the honest ex-post real
//     proxy available on free data
//   - Relative surprise momentum (-1..+1, decayed) from ./surprise-index
//   - COT percentile/z where the snapshot exposes it
//   - Financial conditions: VIX level + HY OAS (snapshot regime fields)
//
// Pure builders take fetched series as input so they are unit-testable; the
// DB/FRED gatherer labels every value with its source and as-of date.

import { CURRENCIES, FRED_SERIES, MAJOR_PAIRS } from "./constants";
import { fetchFredSeries } from "./fred";
import { getOfficialFundamentals } from "./official-fundamentals";
import { getPolicyRates } from "./policy-rates";
import { getSurpriseMomentumIndex, type CurrencySurpriseIndex } from "./surprise-index";
import { getPriceBars } from "./price-bars";
import { FX_PAIRS } from "./fx-universe";

/** Pure: carry-to-vol = annualised yield differential / annualised realised vol. */
export function carryToVol(diffPp: number | null, annVolPct: number | null): number | null {
  if (diffPp == null || annVolPct == null || !(annVolPct > 0) || !Number.isFinite(diffPp)) return null;
  return Math.round((diffPp / annVolPct) * 100) / 100;
}

/** Pure: annualised realised vol (%) from daily closes. */
export function realizedVolPct(closes: number[]): number | null {
  const rets: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    if (closes[i - 1] > 0 && Number.isFinite(closes[i])) rets.push((closes[i] / closes[i - 1] - 1) * 100);
  }
  if (rets.length < 20) return null;
  const m = rets.reduce((s, x) => s + x, 0) / rets.length;
  const sd = Math.sqrt(rets.reduce((s, x) => s + (x - m) ** 2, 0) / (rets.length - 1));
  return Math.round(sd * Math.sqrt(252) * 100) / 100;
}

export interface RelativeValueRow {
  pair: string;
  base: string;
  quote: string;
  /** Nominal 2Y differential (base − quote) in pp, or null when either leg missing. */
  nominal2yDiff: number | null;
  /** Ex-post real policy differential (base − quote) in pp. */
  realDiff: number | null;
  /** Relative surprise momentum difference (base − quote), each in [-1,1]. */
  surpriseSpread: number | null;
  /** Carry-to-vol: nominal 2Y diff / annualised realised vol (signed). */
  carryToVol: number | null;
  realizedVolPct: number | null;
  /** Range note: +, -, or — (direction only, no invented percentile). */
  lean: "base" | "quote" | "mixed";
  notes: string[];
}

export interface RelativeValueReport {
  asof: string;
  rows: RelativeValueRow[];
  conditions: {
    vix: number | null;
    hyOas: number | null;
  };
  sources: string[];
}

function latestValue(series: Array<{ date: string; value: number }>): { value: number; date: string } | null {
  if (!series.length) return null;
  const last = series[series.length - 1]!;
  return Number.isFinite(last.value) ? { value: last.value, date: last.date } : null;
}

export interface RelativeValueInputs {
  /** Per-currency latest policy rate (%), CPI YoY (%), and 2Y yield (%) where available. */
  perCurrency: Record<
    string,
    { policyRate: number | null; cpiYoy: number | null; yield2y: number | null; asof: string }
  >;
  surprise: CurrencySurpriseIndex[];
  vix: number | null;
  hyOas: number | null;
  /** Annualised realised vol (%) per pair code, from stored daily bars. */
  volByPair?: Record<string, number | null>;
}

/** Pure builder. Differentials are base − quote; nulls propagate honestly. */
export function buildRelativeValue(inputs: RelativeValueInputs): RelativeValueReport {
  const surpriseBy = new Map(inputs.surprise.map((s) => [s.currency.toUpperCase(), s.index]));
  const rows: RelativeValueRow[] = [];
  const sources = new Set<string>([
    "Official policy rates (central banks/BIS/FRED) + CPI (OECD/Eurostat/FRED), cached",
    "stored surprise index (30d decay)",
  ]);

  for (const [base, quote] of MAJOR_PAIRS) {
    const b = inputs.perCurrency[base];
    const q = inputs.perCurrency[quote];
    const nominal2yDiff =
      b?.yield2y != null && q?.yield2y != null ? Math.round((b.yield2y - q.yield2y) * 1000) / 1000 : null;
    const bReal = b?.policyRate != null && b?.cpiYoy != null ? b.policyRate - b.cpiYoy : null;
    const qReal = q?.policyRate != null && q?.cpiYoy != null ? q.policyRate - q.cpiYoy : null;
    const realDiff = bReal != null && qReal != null ? Math.round((bReal - qReal) * 1000) / 1000 : null;
    const sb = surpriseBy.get(base) ?? null;
    const sq = surpriseBy.get(quote) ?? null;
    const surpriseSpread = sb != null && sq != null ? Math.round((sb - sq) * 1000) / 1000 : null;

    let lean: RelativeValueRow["lean"] = "mixed";
    const signs = [nominal2yDiff, realDiff, surpriseSpread]
      .filter((v): v is number => v != null && v !== 0)
      .map((v) => Math.sign(v));
    if (signs.length > 0 && signs.every((s) => s === signs[0])) lean = signs[0]! > 0 ? "base" : "quote";

    const notes: string[] = [];
    if (nominal2yDiff == null) notes.push("2Y leg unavailable on free stored data");
    if (realDiff == null) notes.push("real-rate leg unavailable");
    if (surpriseSpread == null) notes.push("surprise leg unavailable");

    const vol = inputs.volByPair?.[`${base}${quote}`] ?? null;
    rows.push({
      pair: `${base}${quote}`,
      base,
      quote,
      nominal2yDiff,
      realDiff,
      surpriseSpread,
      carryToVol: carryToVol(nominal2yDiff, vol),
      realizedVolPct: vol,
      lean,
      notes,
    });
  }

  return {
    asof: new Date().toISOString().slice(0, 10),
    rows,
    conditions: { vix: inputs.vix, hyOas: inputs.hyOas },
    sources: [...sources],
  };
}

/**
 * Gather inputs from the existing FRED pipeline (cached 24h) + stored
 * surprise index + snapshot regime fields. Never throws.
 */
export async function getRelativeValueReport(opts?: {
  vix?: number | null;
  hyOas?: number | null;
}): Promise<RelativeValueReport> {
  const perCurrency: RelativeValueInputs["perCurrency"] = {};
  const [policyRates, official] = await Promise.all([
    getPolicyRates().catch(() => null),
    getOfficialFundamentals().catch(() => null),
  ]);
  for (const ccy of CURRENCIES) {
    const ids = FRED_SERIES[ccy] ?? {};
    const pol = policyRates?.rates?.[ccy];
    let cpiSeries: Array<{ date: string; value: number }> = [];
    const offCpi = official?.byCcy?.[ccy]?.cpi?.points;
    if (offCpi && offCpi.length) cpiSeries = offCpi;
    else if (ids.cpi) cpiSeries = await fetchFredSeries(ids.cpi).catch(() => []);
    const y2Series = ids.yield2y ? await fetchFredSeries(ids.yield2y).catch(() => []) : [];
    const rate =
      pol && pol.value != null && pol.date
        ? { value: pol.value, date: pol.date }
        : latestValue((pol?.history ?? []) as Array<{ date: string; value: number }>);
    const cpi = latestValue(cpiSeries);
    const y2 = latestValue(y2Series as any);
    // CPI series are index levels; YoY needs a value ~1y before the latest date.
    let cpiYoy: number | null = null;
    if (cpiSeries.length > 2 && cpi) {
      const target = Date.parse(cpi.date) - 365 * 86400000;
      const back = cpiSeries.reduce<number | null>((best, o) => {
        const t = Date.parse(o.date);
        return Number.isFinite(t) && t <= target && Number.isFinite(o.value) ? o.value : best;
      }, null);
      if (back != null && back > 0) cpiYoy = Math.round(((cpi.value / back - 1) * 100) * 1000) / 1000;
    }
    perCurrency[ccy] = {
      policyRate: rate?.value ?? null,
      cpiYoy,
      yield2y: y2?.value ?? null,
      asof: cpi?.date ?? rate?.date ?? "unavailable",
    };
  }

  const surprise = await getSurpriseMomentumIndex().catch(() => [] as CurrencySurpriseIndex[]);

  const symbolByPair = new Map(FX_PAIRS.map((p) => [p.pair, p.symbol]));
  const volByPair: Record<string, number | null> = {};
  const volFrom = new Date(Date.now() - 120 * 86400000);
  await Promise.all(
    MAJOR_PAIRS.map(async ([base, quote]) => {
      const code = `${base}${quote}`;
      const symbol = symbolByPair.get(code);
      if (!symbol) return;
      const bars = await getPriceBars(symbol, "1d", volFrom, new Date(), 120).catch(() => []);
      const closes = [...bars].sort((a, b) => a.tsUtc - b.tsUtc).map((b) => b.close);
      volByPair[code] = realizedVolPct(closes);
    }),
  );

  return buildRelativeValue({
    perCurrency,
    surprise,
    vix: opts?.vix ?? null,
    hyOas: opts?.hyOas ?? null,
    volByPair,
  });
}
