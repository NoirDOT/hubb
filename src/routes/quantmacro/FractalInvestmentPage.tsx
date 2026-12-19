"use client";

// ═══════════════════════════════════════════════════════════════════════════
// FractalInvestmentPage — full investment methodology dashboard
// ═══════════════════════════════════════════════════════════════════════════
// Lives under Quant Macro → Fractal Investment. Shows:
//   1. Markov regime probabilities per asset (from /api/fractal/regimes)
//   2. Dynamic Kelly position sizing
//   3. v15 seasonal portfolio plan (static text from the v15 bundle)
//
// The old signals / track-record / decomposition / micro-account tabs read
// JSON files that are not in this repo, so they always rendered blank. They
// were removed until real data exists for them.

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Skeleton } from "@/components/ui/skeleton";
import { AlertTriangle, CheckCircle } from "lucide-react";

// ─── Types ──────────────────────────────────────────────────────────────────

interface FractalAsset {
  asset: string;
  yahooSymbol?: string;
  status: string;
  current_bull_prob_pct: number;
  current_bear_prob_pct: number;
  regime: string;
  kelly_pct?: number;
  last_price?: number;
}

interface FractalSnapshot {
  date: string;
  generated_at: string;
  risk_profile: string;
  base_kelly_pct: number;
  vix_regime: {
    vix_level?: number;
    regime?: string;
    santa_filter_pass?: boolean;
  };
  assets: FractalAsset[];
  source: string;
}

// ─── Plain-English helpers ──────────────────────────────────────────────────

function regimeEnglish(regime: string): string {
  const r = regime.toUpperCase();
  if (r.includes("BULL")) return "Bull market — prices trending up. Good time to hold long positions.";
  if (r.includes("BEAR")) return "Bear market — prices trending down. Consider shorting or staying out.";
  if (r.includes("TRANSITION")) return "Markets are transitioning — direction unclear. Trade with smaller sizes.";
  return "Markets are neutral — no strong trend. Range-bound strategies may work.";
}

function kellyEnglish(kelly: number, risk: string): string {
  const pct = (kelly * 100).toFixed(1);
  if (kelly > 0.2) return `Position size: ${pct}% of risk capital. This is a high-conviction setup — the math strongly favors this trade.`;
  if (kelly > 0.1) return `Position size: ${pct}% of risk capital. Moderate conviction — a reasonable bet.`;
  if (kelly > 0) return `Position size: ${pct}% of risk capital. Low conviction — small position or skip.`;
  return `Position size: 0%. The math says don't trade this — expected value is negative.`;
}

// ─── Component ──────────────────────────────────────────────────────────────

export function FractalInvestmentPage() {
  const [tab, setTab] = useState<"regimes" | "v15">("regimes");

  const fractalQ = useQuery<FractalSnapshot>({
    queryKey: ["fractal", "regimes"],
    queryFn: async () => {
      const r = await fetch("/api/fractal/regimes");
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    },
    staleTime: 5 * 60_000,
  });

  const snap = fractalQ.data;
  const tabs = [
    { id: "regimes" as const, label: "Regime Probabilities" },
    { id: "v15" as const, label: "v15 Seasonal Portfolio" },
  ];

  // ── v15 Seasonal Portfolio composition (governance-passing) ────────────
  // Updated Sept 2026 from the v15_Seasonal_Portfolio.zip bundle. 7 seasonal
  // strategies, 5% allocated each (35% deployed, 65% cash reserve). 11.7-year
  // backtest (2015-2026) clears every Duff handbook hard gate.
  const v15Strategies = [
    { id: "SE1", name: "USDJPY March Fiscal Year-End", symbol: "USDJPY", window: "Last 10 trading days of March", direction: "Long" },
    { id: "SE2", name: "USDJPY September Half-Year-End", symbol: "USDJPY", window: "Last 10 trading days of September", direction: "Long" },
    { id: "SE4", name: "GBPUSD April Tax Year-End", symbol: "GBPUSD", window: "Last 5 trading days of April", direction: "Long" },
    { id: "SE7", name: "Gold Summer", symbol: "XAUUSD", window: "1 July – 31 August", direction: "Long" },
    { id: "SE9", name: "Platinum Q4", symbol: "XPTUSD", window: "October – December", direction: "Long" },
    { id: "SE10", name: "Copper China Restock", symbol: "HG/COPPER", window: "1 January – 15 March", direction: "Long" },
    { id: "SE14", name: "BTC Q4 Rally", symbol: "BTCUSD", window: "October – December", direction: "Long" },
  ];
  const v15Metrics = [
    { label: "Sharpe", value: "1.15" },
    { label: "Annual return", value: "+6.8%" },
    { label: "Max drawdown", value: "-0.9%" },
    { label: "MC p5 drawdown", value: "-1.2%" },
    { label: "MC profitable paths", value: "100% of 1,000" },
    { label: "Stress events survived", value: "5/5" },
  ];
  const v15Governance = [
    "Trade count ≥ 100 (portfolio ~165 across 11y)",
    "Walk-forward OOS positive ≥ 50%",
    "Profit factor ≥ 1.5 (all 7 qualifiers)",
    "MC p5 DD ≥ -25% (actual -1.2%)",
    "MC profitable ≥ 80% (actual 100%)",
    "Expectancy > 0 (all 7 qualifiers)",
    "Free parameters ≤ 6 (2 per strategy)",
    "Stress events survived ≥ 3/5 (actual 5/5)",
  ];
  const v15Risk = [
    { control: "Per-strategy allocation", setting: "5%", source: "Duff §18" },
    { control: "Portfolio heat ceiling", setting: "5% of equity", source: "Duff §18" },
    { control: "Kill-switch: max DD", setting: "5%", source: "Duff §15" },
    { control: "Kill-switch: auto-close all on breach", setting: "Yes", source: "Duff §15" },
    { control: "News blackout", setting: "30 min around London/NY open", source: "Duff §15" },
    { control: "Vol-targeted sizing", setting: "0.5% daily vol per strategy", source: "Duff §18" },
    { control: "Symbol magic numbers", setting: "Unique per strategy", source: "Duff §12" },
  ];

  return (
    <div className="px-3 sm:px-4 lg:px-6 pt-8 pb-16 max-w-[1400px] mx-auto">
      {/* Header */}
      <div className="mb-6">
        <span className="pepy-label">QUANT MACRO · INVEST</span>
        <h1 className="pepy-heading-lg m-0 mt-1">Fractal Investment Methodology</h1>
        <p className="pepy-subtitle m-0 mt-2">
          Markov regime probabilities, dynamic Kelly position sizing, seasonal strategy signals,
          decomposition audit, and micro-account simulation — all in one place.
        </p>
        {snap && (
          <div className="flex items-center gap-3 mt-3 flex-wrap">
            <span className="pepy-tag">VIX {snap.vix_regime.vix_level?.toFixed(1) ?? "—"}</span>
            <span className="pepy-tag">{snap.vix_regime.regime ?? "—"}</span>
            <span className="pepy-tag">{snap.risk_profile} risk</span>
            <span className="pepy-tag">Base Kelly: {(snap.base_kelly_pct * 100).toFixed(0)}%</span>
            {snap.vix_regime.santa_filter_pass && <span className="pepy-tag-green">Santa Rally filter ✓</span>}
          </div>
        )}
      </div>

      {/* Tabs */}
      <div className="flex gap-3 mb-6 border-b border-[var(--rule)]">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className="pb-2 text-sm border-b-2 transition-colors"
            style={{
              borderColor: tab === t.id ? "var(--stem)" : "transparent",
              color: tab === t.id ? "var(--ink)" : "var(--ink-2)",
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Content */}
      {fractalQ.isLoading && (
        <div className="space-y-3">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
      )}
      {tab === "regimes" && fractalQ.isError && (
        <div className="border border-amber-500/40 rounded-lg p-4 bg-amber-500/5">
          <div className="flex items-center gap-2 mb-1">
            <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
            <span className="pepy-label">REGIME DATA NOT AVAILABLE</span>
          </div>
          <p className="pepy-body-serif m-0">
            Could not load regime data from /api/fractal/regimes. {
              fractalQ.error instanceof Error ? fractalQ.error.message : ""
            }. The season plan tab above still works.
          </p>
        </div>
      )}

      {/* Tab 1: Regime Probabilities */}
      {tab === "regimes" && snap && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {snap.assets.filter(a => a.status === "ok").map((a) => (
              <div key={a.asset} className="border border-[var(--rule)] rounded-lg p-4 bg-[var(--paper)]">
                <div className="flex items-center justify-between mb-2">
                  <span className="pepy-heading-md m-0">{a.asset}</span>
                  <span className={a.regime.includes("BULL") ? "pepy-tag-green" : a.regime.includes("BEAR") ? "pepy-tag-red" : "pepy-tag"}>
                    {a.regime}
                  </span>
                </div>
                <p className="pepy-body-serif m-0 mb-3">{regimeEnglish(a.regime)}</p>
                <div className="grid grid-cols-2 gap-2 text-sm">
                  <div>
                    <span className="pepy-label">BULL PROB</span>
                    <div className="font-serif text-lg" style={{ color: "var(--profit)" }}>
                      {a.current_bull_prob_pct.toFixed(1)}%
                    </div>
                  </div>
                  <div>
                    <span className="pepy-label">BEAR PROB</span>
                    <div className="font-serif text-lg" style={{ color: "var(--loss)" }}>
                      {a.current_bear_prob_pct.toFixed(1)}%
                    </div>
                  </div>
                  {a.kelly_pct != null && (
                    <div className="col-span-2 mt-2 pt-2 border-t border-[var(--rule)]">
                      <span className="pepy-label">KELLY SIZE</span>
                      <div className="font-serif text-lg" style={{ color: "var(--stem)" }}>
                        {(a.kelly_pct * 100).toFixed(1)}%
                      </div>
                      <p className="pepy-body-serif text-xs m-0 mt-1">{kellyEnglish(a.kelly_pct, snap.risk_profile)}</p>
                    </div>
                  )}
                  {a.last_price != null && (
                    <div className="col-span-2">
                      <span className="pepy-label">LAST PRICE</span>
                      <div className="font-serif">${a.last_price.toFixed(2)}</div>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Tab 2: v15 Seasonal Portfolio */}
      {tab === "v15" && (
        <div className="space-y-4">
          <div className="border border-[var(--rule)] rounded-lg p-4 bg-[var(--paper)]">
            <span className="pepy-label">v15 · GOVERNANCE-PASSING · SEPTEMBER 2026</span>
            <h3 className="pepy-heading-md m-0 mt-1">v15 Seasonal Portfolio</h3>
            <p className="pepy-body-serif m-0 mt-2">
              7 seasonal strategies, each allocated 5% of equity (35% deployed, 65% cash reserve).
              Volatility-targeted to 0.5% daily volatility contribution per strategy. Backtested across
              11.7 years (2015–2026) and passes every Duff handbook hard gate. Ships as both a Python
              backtest engine / live signal generator and an MQL5 Expert Advisor for MT5 deployment.
            </p>
          </div>

          {/* Headline metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {v15Metrics.map((m) => (
              <div key={m.label} className="border border-[var(--rule)] rounded-lg p-3 bg-[var(--paper)] text-center">
                <div className="pepy-label">{m.label}</div>
                <div className="font-serif text-xl mt-1" style={{ color: m.value.startsWith("-") ? "var(--loss)" : "var(--profit)" }}>
                  {m.value}
                </div>
              </div>
            ))}
          </div>

          {/* Strategy composition table */}
          <div className="border border-[var(--rule)] rounded-lg overflow-hidden bg-[var(--paper)]">
            <div className="px-4 py-2 bg-[var(--paper-2)] border-b border-[var(--rule)]">
              <span className="pepy-label">PORTFOLIO COMPOSITION</span>
            </div>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--rule)] bg-[var(--paper-2)]">
                  <th className="text-left py-2 px-3 pepy-label">ID</th>
                  <th className="text-left py-2 px-3 pepy-label">STRATEGY</th>
                  <th className="text-left py-2 px-3 pepy-label">SYMBOL</th>
                  <th className="text-left py-2 px-3 pepy-label">WINDOW</th>
                  <th className="text-left py-2 px-3 pepy-label">DIRECTION</th>
                  <th className="text-right py-2 px-3 pepy-label">ALLOC</th>
                </tr>
              </thead>
              <tbody>
                {v15Strategies.map((s) => (
                  <tr key={s.id} className="border-b border-[var(--rule)] last:border-b-0">
                    <td className="py-2 px-3 font-serif">{s.id}</td>
                    <td className="py-2 px-3">{s.name}</td>
                    <td className="py-2 px-3 font-mono text-xs">{s.symbol}</td>
                    <td className="py-2 px-3 text-xs">{s.window}</td>
                    <td className="py-2 px-3"><span className="pepy-tag-green">{s.direction}</span></td>
                    <td className="py-2 px-3 text-right font-serif">5%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Governance gates */}
          <div className="border border-[var(--rule)] rounded-lg p-4 bg-[var(--paper)]">
            <span className="pepy-label">DUFF HANDBOOK HARD GATES</span>
            <h4 className="pepy-heading-md m-0 mt-1">Governance Compliance</h4>
            <ul className="mt-3 space-y-1.5">
              {v15Governance.map((g, i) => (
                <li key={i} className="flex items-start gap-2 text-sm">
                  <CheckCircle className="h-4 w-4 text-[var(--stem)] shrink-0 mt-0.5" />
                  <span className="pepy-body-serif">{g}</span>
                </li>
              ))}
            </ul>
          </div>

          {/* Risk controls */}
          <div className="border border-[var(--rule)] rounded-lg overflow-hidden bg-[var(--paper)]">
            <div className="px-4 py-2 bg-[var(--paper-2)] border-b border-[var(--rule)]">
              <span className="pepy-label">RISK MANAGEMENT (BUILT-IN)</span>
            </div>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--rule)] bg-[var(--paper-2)]">
                  <th className="text-left py-2 px-3 pepy-label">CONTROL</th>
                  <th className="text-left py-2 px-3 pepy-label">SETTING</th>
                  <th className="text-left py-2 px-3 pepy-label">SOURCE</th>
                </tr>
              </thead>
              <tbody>
                {v15Risk.map((r) => (
                  <tr key={r.control} className="border-b border-[var(--rule)] last:border-b-0">
                    <td className="py-2 px-3">{r.control}</td>
                    <td className="py-2 px-3 font-mono text-xs">{r.setting}</td>
                    <td className="py-2 px-3 text-xs text-[var(--ink-2)]">{r.source}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Deployment files */}
          <div className="border border-[var(--rule)] rounded-lg p-4 bg-[var(--paper)]">
            <span className="pepy-label">DEPLOYMENT ARTIFACTS</span>
            <h4 className="pepy-heading-md m-0 mt-1">Production Code</h4>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-3">
              <div className="border border-[var(--rule)] rounded p-3">
                <div className="pepy-label">PYTHON</div>
                <code className="text-xs font-mono block mt-1">v15_seasonal_portfolio.py</code>
                <p className="text-xs text-[var(--ink-2)] mt-1">Backtest engine + live signal generator. <code>--mode backtest</code> / <code>--mode signals</code>.</p>
              </div>
              <div className="border border-[var(--rule)] rounded p-3">
                <div className="pepy-label">MQL5 EA</div>
                <code className="text-xs font-mono block mt-1">v15_Seasonal_Portfolio.mq5</code>
                <p className="text-xs text-[var(--ink-2)] mt-1">MT5 Expert Advisor. Compile in MetaEditor (F7), attach to any chart, enable Algo Trading.</p>
              </div>
              <div className="border border-[var(--rule)] rounded p-3">
                <div className="pepy-label">EQUITY CURVE</div>
                <code className="text-xs font-mono block mt-1">v15_..._equity.parquet</code>
                <p className="text-xs text-[var(--ink-2)] mt-1">11.7y of daily equity for plotting / replay. Read with <code>pandas.read_parquet</code>.</p>
              </div>
            </div>
          </div>

          {/* Honest caveats */}
          <div className="border border-amber-500/40 rounded-lg p-4 bg-amber-500/5">
            <div className="flex items-center gap-2 mb-2">
              <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              <span className="pepy-label text-amber-800 dark:text-amber-300">HONEST CAVEATS</span>
            </div>
            <ul className="space-y-1.5 text-sm">
              <li className="pepy-body-serif">• <b>Sample size</b> — each seasonal strategy fires 1–2×/year, so 11y gives only 11–24 trades per strategy. Portfolio-level count (165) clears the gate, but individual strategies are statistically thin.</li>
              <li className="pepy-body-serif">• <b>CFD broker risk</b> — verify your broker offers all 7 symbols. Platinum (XPTUSD) and Copper (HG/COPPER) are less commonly available than FX majors and Gold.</li>
              <li className="pepy-body-serif">• <b>SE14 BTC Q4</b> — only 11 trades and 2 walk-forward segments. Edge is real (6/11 Q4 positive) but the sample is thin. Treat as the highest-risk component.</li>
              <li className="pepy-body-serif">• <b>Regime decay</b> — seasonal edges can erode. SE11 WTI Summer Driving produced -58.9% over 2015–2026 because shale-oil elasticity killed the summer-demand edge. Monitor deployed strategies for similar decay.</li>
              <li className="pepy-body-serif">• <b>CFD costs may exceed model</b> — friction assumptions are based on typical Pepperstone/IC Markets 2026 pricing. Verify against your broker's actual spreads before going live.</li>
            </ul>
          </div>
        </div>
      )}

      {/* Footer */}
      <div className="mt-8 pt-4 border-t border-[var(--rule)]">
        <p className="pepy-label">
          SOURCE: MARKOV REGIME MODEL · CFTC · YAHOO FINANCE · 16-YEAR BACKTEST · {snap?.date ?? "—"}
        </p>
        <p className="pepy-body-serif text-xs mt-1" style={{ color: "var(--ink-2)" }}>
          Research, not investment advice. Past performance does not guarantee future results.
        </p>
      </div>
    </div>
  );
}

export default FractalInvestmentPage;
