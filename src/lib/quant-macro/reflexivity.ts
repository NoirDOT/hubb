// ─── Reflexivity check: are cross-market correlations flipping? ──────────────
//
// Primer concept, made measurable: in a reflexive regime, feedback strengthens
// (correlations rise/change sign) across linked markets. We measure rolling
// 20d vs 60d Pearson correlations of daily changes between stored series
// (S&P vs 10Y yield change, DXY vs VIX, oil vs DXY, gold vs 10Y). A sign flip
// with both windows meaningful (|r| ≥ 0.3) is flagged; |r20 − r60| is the
// instability measure. Descriptive only — stored Yahoo daily bars.

import { getPriceBars, type Bar } from "./price-bars";
import { alignDailySeries, pearson } from "./driver-attribution";

export interface ReflexivityRow {
  relationship: string;
  r20: number | null;
  r60: number | null;
  read: string;
}

/** Pure read of a 20d-vs-60d correlation pair. */
export function correlationShiftRead(r20: number | null, r60: number | null): string {
  if (r20 == null || r60 == null) return "not enough stored bars";
  if (Math.abs(r20) < 0.3 && Math.abs(r60) < 0.3) return "weak in both windows";
  if (Math.sign(r20) !== Math.sign(r60) && Math.abs(r20) >= 0.3 && Math.abs(r60) >= 0.3) {
    return "FLIPPED sign between 60d and 20d";
  }
  const shift = Math.abs(r20 - r60);
  if (shift >= 0.4) return "unstable — correlation shifted sharply";
  if (shift >= 0.2) return "shifting";
  return "stable";
}

interface RelDef {
  label: string;
  a: string;
  b: string;
  bIsYieldChange: boolean;
}

const RELATIONSHIPS: RelDef[] = [
  { label: "S&P 500 vs US 10Y yield change", a: "ES=F", b: "^TNX", bIsYieldChange: true },
  { label: "Dollar (DXY) vs VIX", a: "DX-Y.NYB", b: "^VIX", bIsYieldChange: false },
  { label: "Oil (WTI) vs Dollar (DXY)", a: "CL=F", b: "DX-Y.NYB", bIsYieldChange: false },
  { label: "Gold vs US 10Y yield change", a: "GC=F", b: "^TNX", bIsYieldChange: true },
];

function dailyChanges(bars: Bar[], isYield: boolean): Array<{ dateKey: string; value: number }> {
  const sorted = [...bars].sort((x, y) => x.tsUtc - y.tsUtc);
  const out: Array<{ dateKey: string; value: number }> = [];
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1].close;
    const cur = sorted[i].close;
    if (!(prev > 0) || !Number.isFinite(cur)) continue;
    out.push({
      dateKey: new Date(sorted[i].tsUtc).toISOString().slice(0, 10),
      value: isYield ? (cur - prev) * 100 : (cur / prev - 1) * 100,
    });
  }
  return out;
}

export async function getReflexivityReport(now: Date = new Date()): Promise<ReflexivityRow[]> {
  const from = new Date(now.getTime() - 120 * 86400000);
  const symbols = [...new Set(RELATIONSHIPS.flatMap((r) => [r.a, r.b]))];
  const barsBySymbol = new Map<string, Bar[]>();
  for (const s of symbols) {
    barsBySymbol.set(s, await getPriceBars(s, "1d", from, now, 200).catch(() => []));
  }
  return RELATIONSHIPS.map((rel) => {
    const a = dailyChanges(barsBySymbol.get(rel.a) ?? [], false);
    const b = dailyChanges(barsBySymbol.get(rel.b) ?? [], rel.bIsYieldChange);
    const aligned = alignDailySeries(a, b);
    const xs20 = aligned.slice(-20).map((p) => p[0]);
    const ys20 = aligned.slice(-20).map((p) => p[1]);
    const xs60 = aligned.slice(-60).map((p) => p[0]);
    const ys60 = aligned.slice(-60).map((p) => p[1]);
    const r20 = pearson(xs20, ys20);
    const r60 = pearson(xs60, ys60);
    return { relationship: rel.label, r20, r60, read: correlationShiftRead(r20, r60) };
  });
}
