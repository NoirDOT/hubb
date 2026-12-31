"use client";

// ─── FX Models page ──────────────────────────────────────────────────────────
//
// Four free-data FX models in one view:
//   1. Fair value (BEER)          — 28 G8 crosses
//   2. FX vs rates mispricing     — 28 G8 crosses, 2Y differential (or proxy)
//   3. Policy expectations        — SOFR proxy, BoE SONIA OIS, 2Y-minus-policy
//   4. Inflation breakevens       — US TIPS 5Y/10Y/5y5y, UK RPI 5Y/10Y/5y5y
//
// Every table says what is missing instead of filling it in.

import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";

interface FairValueRow {
  pair: string;
  base: string;
  quote: string;
  spot: number | null;
  spotDate: string | null;
  fair: number | null;
  gapPct: number | null;
  z: number | null;
  r2: number | null;
  months: number;
  betaInflation: number | null;
  betaYield: number | null;
  cpiRatio: number | null;
  y10DiffPp: number | null;
  note: string | null;
}

interface RatesMispricingRow {
  pair: string;
  base: string;
  quote: string;
  spot: number | null;
  spotDate: string | null;
  implied: number | null;
  gapPct: number | null;
  z: number | null;
  r2: number | null;
  months: number;
  diff2yPp: number | null;
  beta: number | null;
  note: string | null;
}

interface PolicyPathRow {
  ccy: string;
  bank: string;
  y2Pct: number | null;
  y2Date: string | null;
  y2Source: string | null;
  y2Proxy: boolean;
  policyPct: number | null;
  policyDate: string | null;
  policySource: string | null;
  gap2yBp: number | null;
  path3mBp: number | null;
  path6mBp: number | null;
  path12mBp: number | null;
  pathSource: string;
  note: string | null;
}

interface InflationRow {
  ccy: string;
  fiveYear: number | null;
  tenYear: number | null;
  fiveYearFiveYear: number | null;
  asof: string | null;
  source: string;
  note: string;
}

interface FxModelsPayload {
  asof: string;
  fairValue: { asof: string; rows: FairValueRow[]; notes: string[] };
  ratesMispricing: { asof: string; rows: RatesMispricingRow[]; notes: string[] };
  policyPaths: { asof: string; rows: PolicyPathRow[]; notes: string[]; sources: string[] } | null;
  inflation: { asof: string; rows: InflationRow[]; notes: string[]; sources: string[] } | null;
  error?: string;
}

function fmt(v: number | null | undefined, digits = 2, signed = false): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const s = v.toFixed(digits);
  return signed && v > 0 ? `+${s}` : s;
}

function zClass(v: number | null): string {
  if (v == null) return "";
  return Math.abs(v) >= 2 ? "text-amber-500" : "";
}

function sortByAbsGap<T extends { gapPct: number | null }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    const av = a.gapPct == null ? -1 : Math.abs(a.gapPct);
    const bv = b.gapPct == null ? -1 : Math.abs(b.gapPct);
    return bv - av;
  });
}

export function FxModelsPage() {
  const [data, setData] = useState<FxModelsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/quant-macro/fx-models", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as FxModelsPayload;
      if (json.error) throw new Error(json.error);
      setData(json);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not load FX models");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading && !data) {
    return (
      <div className="flex h-[40vh] items-center justify-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading FX models…
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="rounded-lg border p-4 text-sm">
        <p className="font-medium">FX models could not load.</p>
        <p className="mt-1 text-muted-foreground">{error}</p>
        <button
          type="button"
          onClick={() => void load()}
          className="mt-3 inline-flex items-center gap-1 rounded border px-2 py-1 text-xs"
        >
          <RefreshCw className="h-3 w-3" /> Try again
        </button>
      </div>
    );
  }
  if (!data) return null;

  const fairRows = sortByAbsGap(data.fairValue.rows);
  const rateRows = sortByAbsGap(data.ratesMispricing.rows);
  const fairReady = fairRows.filter((r) => r.fair != null).length;
  const rateReady = rateRows.filter((r) => r.implied != null).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">FX Models</h2>
          <p className="mt-1 max-w-3xl text-xs text-muted-foreground">
            Fair value (BEER), FX vs rates mispricing, policy expectations and inflation breakevens, all
            from free data. These are statistical reference points, not trade signals: every row shows its
            fit (R², months) and marks missing data with a dash.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-1 rounded border px-2 py-1 text-xs disabled:opacity-50"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} /> Refresh
        </button>
      </div>

      {/* 1. Fair value (BEER) */}
      <section className="rounded-lg border p-4">
        <h3 className="text-sm font-semibold">Fair value (BEER)</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          {fairReady} of {data.fairValue.rows.length} crosses have enough common months to fit.
          Positive gap = spot trades above the fitted fair value.
        </p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-muted-foreground">
              <tr>
                <th className="py-1 pr-3">Pair</th>
                <th className="py-1 pr-3">Spot</th>
                <th className="py-1 pr-3">Fair value</th>
                <th className="py-1 pr-3">Gap %</th>
                <th className="py-1 pr-3">z</th>
                <th className="py-1 pr-3">R²</th>
                <th className="py-1 pr-3">Months</th>
                <th className="py-1">Note</th>
              </tr>
            </thead>
            <tbody>
              {fairRows.map((r) => (
                <tr key={r.pair} className="border-t align-top">
                  <td className="py-1.5 pr-3 font-medium">{r.pair}</td>
                  <td className="py-1.5 pr-3 tabular-nums">{fmt(r.spot, r.spot && r.spot > 20 ? 2 : 4)}</td>
                  <td className="py-1.5 pr-3 tabular-nums">{fmt(r.fair, r.fair && r.fair > 20 ? 2 : 4)}</td>
                  <td className="py-1.5 pr-3 tabular-nums">{fmt(r.gapPct, 2, true)}</td>
                  <td className={`py-1.5 pr-3 tabular-nums ${zClass(r.z)}`}>{fmt(r.z, 2, true)}</td>
                  <td className="py-1.5 pr-3 tabular-nums">{fmt(r.r2, 2)}</td>
                  <td className="py-1.5 pr-3 tabular-nums">{r.months || "—"}</td>
                  <td className="py-1.5 text-muted-foreground">{r.note ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ul className="mt-3 list-disc space-y-1 pl-4 text-[11px] text-muted-foreground">
          {data.fairValue.notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      </section>

      {/* 2. FX vs rates mispricing */}
      <section className="rounded-lg border p-4">
        <h3 className="text-sm font-semibold">FX vs rates mispricing (2Y differential)</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          {rateReady} of {data.ratesMispricing.rows.length} crosses fitted. 2Y differential = base minus
          quote; rates-implied spot comes from the regression. Positive gap = spot above the
          rates-implied level.
        </p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-muted-foreground">
              <tr>
                <th className="py-1 pr-3">Pair</th>
                <th className="py-1 pr-3">Spot</th>
                <th className="py-1 pr-3">2Y diff (pp)</th>
                <th className="py-1 pr-3">Rates-implied</th>
                <th className="py-1 pr-3">Gap %</th>
                <th className="py-1 pr-3">z</th>
                <th className="py-1 pr-3">R²</th>
                <th className="py-1 pr-3">Months</th>
                <th className="py-1">Note</th>
              </tr>
            </thead>
            <tbody>
              {rateRows.map((r) => (
                <tr key={r.pair} className="border-t align-top">
                  <td className="py-1.5 pr-3 font-medium">{r.pair}</td>
                  <td className="py-1.5 pr-3 tabular-nums">{fmt(r.spot, r.spot && r.spot > 20 ? 2 : 4)}</td>
                  <td className="py-1.5 pr-3 tabular-nums">{fmt(r.diff2yPp, 2, true)}</td>
                  <td className="py-1.5 pr-3 tabular-nums">
                    {fmt(r.implied, r.implied && r.implied > 20 ? 2 : 4)}
                  </td>
                  <td className="py-1.5 pr-3 tabular-nums">{fmt(r.gapPct, 2, true)}</td>
                  <td className={`py-1.5 pr-3 tabular-nums ${zClass(r.z)}`}>{fmt(r.z, 2, true)}</td>
                  <td className="py-1.5 pr-3 tabular-nums">{fmt(r.r2, 2)}</td>
                  <td className="py-1.5 pr-3 tabular-nums">{r.months || "—"}</td>
                  <td className="py-1.5 text-muted-foreground">{r.note ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ul className="mt-3 list-disc space-y-1 pl-4 text-[11px] text-muted-foreground">
          {data.ratesMispricing.notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      </section>

      {/* 3. Policy expectations */}
      <section className="rounded-lg border p-4">
        <h3 className="text-sm font-semibold">Policy expectations</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Market-implied policy path where a free curve exists (USD SOFR futures proxy, GBP SONIA OIS).
          For other currencies the 2Y yield minus the policy rate is a proxy for the expected average
          policy change over 2 years, not an OIS curve.
        </p>
        {!data.policyPaths || data.policyPaths.rows.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">Policy data unavailable right now.</p>
        ) : (
          <>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-muted-foreground">
                  <tr>
                    <th className="py-1 pr-3">Ccy</th>
                    <th className="py-1 pr-3">Bank</th>
                    <th className="py-1 pr-3">2Y (or proxy) %</th>
                    <th className="py-1 pr-3">Policy %</th>
                    <th className="py-1 pr-3">Policy date / source</th>
                    <th className="py-1 pr-3">2Y − policy (bp)</th>
                    <th className="py-1 pr-3">3m path (bp)</th>
                    <th className="py-1 pr-3">6m (bp)</th>
                    <th className="py-1 pr-3">12m (bp)</th>
                    <th className="py-1">Source</th>
                  </tr>
                </thead>
                <tbody>
                  {data.policyPaths.rows.map((r) => (
                    <tr key={r.ccy} className="border-t align-top">
                      <td className="py-1.5 pr-3 font-medium">{r.ccy}</td>
                      <td className="py-1.5 pr-3">{r.bank}</td>
                      <td className="py-1.5 pr-3 tabular-nums">
                        {fmt(r.y2Pct, 2)}
                        {r.y2Proxy ? (
                          <span className="ml-1 text-[10px] text-amber-500">3M proxy</span>
                        ) : null}
                      </td>
                      <td className="py-1.5 pr-3 tabular-nums">{fmt(r.policyPct, 2)}</td>
                      <td className="py-1.5 pr-3 text-muted-foreground">
                        <div className="tabular-nums">{r.policyDate ?? "—"}</div>
                        {r.policySource ? <div className="text-[10px]">{r.policySource}</div> : null}
                      </td>
                      <td className="py-1.5 pr-3 tabular-nums">{fmt(r.gap2yBp, 0, true)}</td>
                      <td className="py-1.5 pr-3 tabular-nums">{fmt(r.path3mBp, 0, true)}</td>
                      <td className="py-1.5 pr-3 tabular-nums">{fmt(r.path6mBp, 0, true)}</td>
                      <td className="py-1.5 pr-3 tabular-nums">{fmt(r.path12mBp, 0, true)}</td>
                      <td className="py-1.5 text-muted-foreground">
                        {r.pathSource}
                        {r.note ? ` ${r.note}` : ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="mt-3 list-disc space-y-1 pl-4 text-[11px] text-muted-foreground">
              {data.policyPaths.notes.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          </>
        )}
      </section>

      {/* 4. Inflation breakevens and forwards */}
      <section className="rounded-lg border p-4">
        <h3 className="text-sm font-semibold">Inflation breakevens &amp; forwards</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          US TIPS breakevens and the 5y5y forward, plus the UK RPI breakeven from the BoE nominal minus
          real curve. Other currencies have no free daily market feed and stay empty.
        </p>
        {!data.inflation || data.inflation.rows.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">Inflation data unavailable right now.</p>
        ) : (
          <>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-muted-foreground">
                  <tr>
                    <th className="py-1 pr-3">Ccy</th>
                    <th className="py-1 pr-3">5Y %</th>
                    <th className="py-1 pr-3">10Y %</th>
                    <th className="py-1 pr-3">5y5y %</th>
                    <th className="py-1 pr-3">As of</th>
                    <th className="py-1">Source / note</th>
                  </tr>
                </thead>
                <tbody>
                  {data.inflation.rows.map((r) => (
                    <tr key={r.ccy} className="border-t align-top">
                      <td className="py-1.5 pr-3 font-medium">{r.ccy}</td>
                      <td className="py-1.5 pr-3 tabular-nums">{fmt(r.fiveYear, 2)}</td>
                      <td className="py-1.5 pr-3 tabular-nums">{fmt(r.tenYear, 2)}</td>
                      <td className="py-1.5 pr-3 tabular-nums">{fmt(r.fiveYearFiveYear, 2)}</td>
                      <td className="py-1.5 pr-3">{r.asof ?? "—"}</td>
                      <td className="py-1.5 text-muted-foreground">
                        {r.source}
                        {r.note ? ` ${r.note}` : ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="mt-3 list-disc space-y-1 pl-4 text-[11px] text-muted-foreground">
              {data.inflation.notes.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}
