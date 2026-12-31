// ─── Inflation breakevens and 5y5y forwards (free coverage) ──────────────────
//
// Coverage on free data:
//   USD  TIPS breakevens: 5Y (T5YIE), 10Y (T10YIE), 5y5y forward (T5YIFR) — FRED
//   GBP  RPI breakeven: BoE nominal gilt spot curve minus the BoE implied real
//        gilt spot curve (./uk-real) at 5Y and 10Y; 5y5y forward derived from
//        the two breakevens: ((1+be10)^10 / (1+be5)^5)^(1/5) − 1
//   EUR, JPY, AUD, CAD, NZD, CHF: no free daily market inflation-swap or
//        breakeven feed exists, so the row is shown empty with that note.
//
// Never throws; missing legs are null.

import { CURRENCIES } from "./constants";
import { fetchFredSeries } from "./fred";
import { getBoeNominalDaily } from "./boe-nominal";
import { getUkRealCurve } from "./uk-real";

export interface InflationRow {
  ccy: string;
  fiveYear: number | null;
  tenYear: number | null;
  fiveYearFiveYear: number | null;
  asof: string | null;
  source: string;
  note: string;
}

export interface InflationReport {
  asof: string;
  rows: InflationRow[];
  notes: string[];
  sources: string[];
}

/** Pure: 5y5y forward inflation (%) from 5Y and 10Y breakevens (%). */
export function forward5y5yFromBreakevens(
  be5Pct: number | null,
  be10Pct: number | null
): number | null {
  if (be5Pct == null || be10Pct == null) return null;
  const a = 1 + be5Pct / 100;
  const b = 1 + be10Pct / 100;
  if (!(a > 0) || !(b > 0)) return null;
  const fwd = Math.pow(Math.pow(b, 10) / Math.pow(a, 5), 1 / 5) - 1;
  return Math.round(fwd * 100 * 100) / 100;
}

function latest(series: Array<{ date: string; value: number }>): { date: string; value: number } | null {
  const pts = (Array.isArray(series) ? series : []).filter(
    (p) => p && Number.isFinite(p.value) && typeof p.date === "string"
  );
  if (!pts.length) return null;
  return pts[pts.length - 1]!;
}

function r2(v: number | null): number | null {
  return v == null ? null : Math.round(v * 100) / 100;
}

export async function getInflationExpectations(): Promise<InflationReport> {
  const [t5, t10, t5f, nom, ukReal] = await Promise.all([
    fetchFredSeries("T5YIE").catch(() => [] as Array<{ date: string; value: number }>),
    fetchFredSeries("T10YIE").catch(() => [] as Array<{ date: string; value: number }>),
    fetchFredSeries("T5YIFR").catch(() => [] as Array<{ date: string; value: number }>),
    getBoeNominalDaily().catch(() => null),
    getUkRealCurve().catch(() => null),
  ]);
  const us5 = latest(t5 as Array<{ date: string; value: number }>);
  const us10 = latest(t10 as Array<{ date: string; value: number }>);
  const us5f = latest(t5f as Array<{ date: string; value: number }>);

  const ukLatest = nom && nom.rows.length ? nom.rows[nom.rows.length - 1]! : null;
  const ukReal5 = ukReal?.realPct.y5 ?? null;
  const ukReal10 = ukReal?.realPct.y10 ?? null;
  const ukBe5 =
    ukLatest && ukLatest.y5 != null && ukReal5 != null ? ukLatest.y5 - ukReal5 : null;
  const ukBe10 =
    ukLatest && ukLatest.y10 != null && ukReal10 != null ? ukLatest.y10 - ukReal10 : null;
  const uk5f = forward5y5yFromBreakevens(ukBe5, ukBe10);

  const rows: InflationRow[] = [];
  for (const ccy of CURRENCIES) {
    if (ccy === "USD") {
      rows.push({
        ccy,
        fiveYear: r2(us5?.value ?? null),
        tenYear: r2(us10?.value ?? null),
        fiveYearFiveYear: r2(us5f?.value ?? null),
        asof: us10?.date ?? us5?.date ?? null,
        source: "FRED T5YIE / T10YIE / T5YIFR (TIPS breakevens and 5y5y forward, daily)",
        note: "Market-implied (TIPS) inflation compensation. 5y5y is FRED T5YIFR.",
      });
    } else if (ccy === "GBP") {
      rows.push({
        ccy,
        fiveYear: r2(ukBe5),
        tenYear: r2(ukBe10),
        fiveYearFiveYear: r2(uk5f),
        asof: nom?.asof ?? ukReal?.asof ?? null,
        source: "BoE nominal gilt spot curve minus BoE implied real gilt curve (RPI breakeven)",
        note: "RPI-linked, not CPI. 5y5y is derived from the 5Y and 10Y breakevens.",
      });
    } else {
      rows.push({
        ccy,
        fiveYear: null,
        tenYear: null,
        fiveYearFiveYear: null,
        asof: null,
        source: "Unavailable on free data",
        note: "No free daily market inflation-swap or breakeven feed for this currency.",
      });
    }
  }

  return {
    asof: new Date().toISOString().slice(0, 10),
    rows,
    notes: [
      "Coverage: USD TIPS breakevens (5Y, 10Y, 5y5y forward) and GBP RPI breakeven (5Y, 10Y, derived 5y5y).",
      "EUR, JPY, AUD, CAD, NZD and CHF have no free daily market inflation-swap or breakeven feed — shown empty, not estimated.",
      "Breakevens include risk and liquidity premia; they are not a pure inflation forecast.",
    ],
    sources: [
      "FRED T5YIE / T10YIE / T5YIFR (daily, 24h cache)",
      "Bank of England nominal gilt spot curve and implied real gilt curve (official, daily)",
    ],
  };
}
