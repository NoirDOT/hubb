// ─── Relationship monitor (CognitionMacro's "2027 relationships", measured) ──
//
// His going-into-2027 list is almost entirely series HUBB already stores or
// can fetch free: gold vs US real yields, JPY vs US−JP rate spreads, EUR vs
// OAT−Bund spreads, CAD vs crude, equities vs HY credit spreads, GBP vs
// long-end gilts, AUD vs Chinese growth. This module turns each relationship
// into a measurable state:
//
//   z(asset, 3Y window) vs dir × z(driver, 3Y window)
//   stretched  = both legs |z| ≥ 1 and they point opposite to the historical
//                direction — the map says they should not, price says they do
//   aligned    = both legs |z| ≥ 1 and they agree with the map's direction
//   quiet      = at least one leg inside |z| < 1
//
// The direction itself stays handwritten (dir below) — that is the moat: the
// monitor measures deviation from the implications map, it does not invent
// correlations. Mixed frequencies are fine: each leg is z-scored on its own
// history (daily / monthly / quarterly), never cross-aligned.

import { fetchFredSeries } from "./fred";
import { fetchYahooCandles } from "./yahoo-fetch";
import { percentileOfLatest, type PercentileStat, type Pt } from "./spread-percentiles";

export interface RelationshipDef {
  id: string;
  name: string;
  assetLabel: string;
  driverLabel: string;
  /** Handwritten direction from the implications map: +1 move together, −1 inverse. */
  dir: 1 | -1;
  asset: { source: "fred" | "yahoo"; id: string };
  driver: { source: "fred" | "yahoo"; id: string };
  driverTransform?: "us_jp_10y_spread" | "oat_bund_spread";
  /** Frequency of the DRIVER leg — sets its minObs gate. Asset legs are daily. */
  driverFreq: "daily" | "monthly" | "quarterly";
  note: string;
}

export const RELATIONSHIPS: RelationshipDef[] = [
  {
    id: "gold_vs_us_real10",
    name: "Gold vs US 10Y real yield",
    assetLabel: "Gold (GC=F, USD/oz)",
    driverLabel: "US 10Y TIPS real yield (DFII10)",
    dir: -1,
    asset: { source: "yahoo", id: "GC=F" },
    driver: { source: "fred", id: "DFII10" },
    driverFreq: "daily",
    note: "Real yields up = no-carry headwind for gold. The 2026 driver, per the harvested posts.",
  },
  {
    id: "usdjpy_vs_us_jp_10y",
    name: "USDJPY vs US−JP 10Y spread",
    assetLabel: "USDJPY (DEXJPUS)",
    driverLabel: "US 10Y − JP 10Y (DGS10 − IRLTLT01JPM156N, monthly JP leg)",
    dir: 1,
    asset: { source: "fred", id: "DEXJPUS" },
    driver: { source: "fred", id: "us_jp_10y_spread" },
    driverTransform: "us_jp_10y_spread",
    driverFreq: "monthly",
    note: "Rate-spread channel: wider US−JP gap supports USDJPY. 2Y would be tighter; no free JP 2Y (documented gap).",
  },
  {
    id: "eur_vs_oat_bund",
    name: "EURUSD vs OAT−Bund 10Y spread",
    assetLabel: "EURUSD (DEXUSEU)",
    driverLabel: "France 10Y − Germany 10Y (IRLTLT01FRM156N − IRLTLT01DEM156N, monthly)",
    dir: -1,
    asset: { source: "fred", id: "DEXUSEU" },
    driver: { source: "fred", id: "oat_bund_spread" },
    driverTransform: "oat_bund_spread",
    driverFreq: "monthly",
    note: "Sovereign-risk channel: a wider OAT−Bund spread weighs on the euro.",
  },
  {
    id: "usdcad_vs_crude",
    name: "USDCAD vs WTI crude",
    assetLabel: "USDCAD (DEXCAUS)",
    driverLabel: "WTI spot (DCOILWTICO)",
    dir: -1,
    asset: { source: "fred", id: "DEXCAUS" },
    driver: { source: "fred", id: "DCOILWTICO" },
    driverFreq: "daily",
    note: "Terms-of-trade channel: higher crude supports CAD (lowers USDCAD).",
  },
  {
    id: "spx_vs_hy_oas",
    name: "S&P 500 vs HY credit spread",
    assetLabel: "S&P 500 (FRED SP500)",
    driverLabel: "ICE BofA US HY OAS (BAMLH0A0HYM2)",
    dir: -1,
    asset: { source: "fred", id: "SP500" },
    driver: { source: "fred", id: "BAMLH0A0HYM2" },
    driverFreq: "daily",
    note: "Credit channel: widening HY spreads are a classic equity headwind.",
  },
  {
    id: "gbp_vs_uk_gilt10",
    name: "GBPUSD vs UK 10Y gilt yield",
    assetLabel: "GBPUSD (DEXUSUK)",
    driverLabel: "UK 10Y (IRLTLT01GBM156N, monthly)",
    dir: 1,
    asset: { source: "fred", id: "DEXUSUK" },
    driver: { source: "fred", id: "IRLTLT01GBM156N" },
    driverFreq: "monthly",
    note: "Carry/flow channel from the harvested posts: higher long-end gilts attract sterling flows.",
  },
  {
    id: "aud_vs_china_growth",
    name: "AUDUSD vs China GDP growth",
    assetLabel: "AUDUSD (DEXUSAL)",
    driverLabel: "China real GDP y/y (CHNGDPNQDSMEI, quarterly)",
    dir: 1,
    asset: { source: "fred", id: "DEXUSAL" },
    driver: { source: "fred", id: "CHNGDPNQDSMEI" },
    driverFreq: "quarterly",
    note: "China-cycle proxy: AUD is the G8's China beta. Quarterly driver — slow but honest.",
  },
];

export type RelationshipState = "stretched" | "aligned" | "quiet" | "insufficient";

export interface RelationshipLegStat {
  level: number | null;
  asof: string | null;
  z: number | null;
  pct: number | null;
  n: number | null;
}

export interface RelationshipRow {
  id: string;
  name: string;
  assetLabel: string;
  driverLabel: string;
  dir: 1 | -1;
  asset: RelationshipLegStat;
  driver: RelationshipLegStat;
  /** z(asset) − dir × z(driver). Large positive = asset rich vs the map. */
  divergence: number | null;
  state: RelationshipState;
  note: string;
}

function driverFreqOpts(freq: RelationshipDef["driverFreq"]): { windowDays: number; minObs: number } {
  switch (freq) {
    case "daily":
      return { windowDays: 1095, minObs: 250 };
    case "monthly":
      return { windowDays: 1095, minObs: 24 };
    case "quarterly":
      return { windowDays: 1825, minObs: 8 };
  }
}

const ASSET_OPTS = { windowDays: 1095, minObs: 250 };

/** Pure: classify the relationship state from the two z-scores. */
export function classifyRelationship(
  zAsset: number | null,
  zDriver: number | null,
  dir: 1 | -1
): RelationshipState {
  if (zAsset == null || zDriver == null) return "insufficient";
  const a = Math.abs(zAsset);
  const d = Math.abs(zDriver);
  if (a < 1 || d < 1) return "quiet";
  const sameDirection = Math.sign(zAsset) === Math.sign(dir * zDriver);
  return sameDirection ? "aligned" : "stretched";
}

/** Pure: one row from pre-fetched histories. */
export function buildRelationshipRow(
  def: RelationshipDef,
  assetHist: Pt[],
  driverHist: Pt[]
): RelationshipRow {
  const opts = driverFreqOpts(def.driverFreq);
  const aStat = percentileOfLatest(assetHist, ASSET_OPTS);
  const dStat = percentileOfLatest(driverHist, opts);
  const leg = (s: PercentileStat | null): RelationshipLegStat => ({
    level: s?.latest ?? null,
    asof: s?.asof ?? null,
    z: s?.z ?? null,
    pct: s?.pct ?? null,
    n: s?.n ?? null,
  });
  const zA = aStat?.z ?? null;
  const zD = dStat?.z ?? null;
  return {
    id: def.id,
    name: def.name,
    assetLabel: def.assetLabel,
    driverLabel: def.driverLabel,
    dir: def.dir,
    asset: leg(aStat),
    driver: leg(dStat),
    divergence: zA != null && zD != null ? Math.round((zA - def.dir * zD) * 100) / 100 : null,
    state: classifyRelationship(zA, zD, def.dir),
    note: def.note,
  };
}

async function yahooClosesToPts(symbol: string, years = 3): Promise<Pt[]> {
  const to = new Date();
  const from = new Date(to.getTime() - years * 365 * 86400000);
  const candles = await fetchYahooCandles(symbol, { period1: from, period2: to, interval: "1d" });
  return candles
    .filter((c) => Number.isFinite(c.close))
    .map((c) => ({ date: new Date(c.timestamp * 1000).toISOString().slice(0, 10), value: c.close }));
}

async function driverSeries(def: RelationshipDef): Promise<Pt[]> {
  switch (def.driverTransform) {
    case "us_jp_10y_spread": {
      const [us, jp] = await Promise.all([
        fetchFredSeries("DGS10").catch(() => [] as Pt[]),
        fetchFredSeries("IRLTLT01JPM156N").catch(() => [] as Pt[]),
      ]);
      const jpM = new Map(jp.map((p: Pt) => [p.date.slice(0, 7), p.value]));
      return (us as Pt[]).filter((p) => Number.isFinite(p.value)).map((p) => ({
        date: p.date,
        value: p.value - (jpM.get(p.date.slice(0, 7)) ?? NaN),
      }));
    }
    case "oat_bund_spread": {
      const [fr, de] = await Promise.all([
        fetchFredSeries("IRLTLT01FRM156N").catch(() => [] as Pt[]),
        fetchFredSeries("IRLTLT01DEM156N").catch(() => [] as Pt[]),
      ]);
      const deM = new Map(de.map((p: Pt) => [p.date.slice(0, 7), p.value]));
      return (fr as Pt[]).filter((p) => Number.isFinite(p.value)).map((p) => ({
        date: p.date,
        value: p.value - (deM.get(p.date.slice(0, 7)) ?? NaN),
      }));
    }
    default:
      return (await fetchFredSeries(def.driver.id).catch(() => [])) as Pt[];
  }
}

/** Gather every relationship; failed sources degrade to "insufficient". */
export async function getRelationshipMonitor(): Promise<RelationshipRow[]> {
  const rows: RelationshipRow[] = [];
  for (const def of RELATIONSHIPS) {
    try {
      const [assetHist, driverHist] = await Promise.all([
        def.asset.source === "fred"
          ? (fetchFredSeries(def.asset.id).catch(() => []) as Promise<Pt[]>)
          : yahooClosesToPts(def.asset.id),
        driverSeries(def),
      ]);
      rows.push(buildRelationshipRow(def, assetHist, driverHist));
    } catch {
      rows.push({
        id: def.id,
        name: def.name,
        assetLabel: def.assetLabel,
        driverLabel: def.driverLabel,
        dir: def.dir,
        asset: { level: null, asof: null, z: null, pct: null, n: null },
        driver: { level: null, asof: null, z: null, pct: null, n: null },
        divergence: null,
        state: "insufficient",
        note: def.note + " (source unavailable this run)",
      });
    }
  }
  return rows;
}
