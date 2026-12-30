"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import type { BestPair, LiquidityForce, MacroData } from "@/types/quant-macro";
import { cn } from "@/lib/utils";
import backtest from "@/data/state_flow_backtest.json";
import signalStudy from "@/data/signal_study_results.json";
import newsStudy from "@/data/news_study_results_first_release.json";
import repricing from "@/data/repricing_study_results.json";
import { MacroFreshnessBadge } from "@/components/quantmacro/macro-freshness-badge";

const confidenceBorder: Record<string, string> = {
  High: "border-emerald-500/60 text-emerald-700 dark:text-emerald-400",
  Medium: "border-amber-500/60 text-amber-600 dark:text-amber-400",
  Low: "border-border text-muted-foreground",
};

const MAX_BAR = 60;

const stateBorder: Record<string, string> = {
  Continuation: "border-emerald-500/60 text-emerald-700 dark:text-emerald-400",
  Ranging: "border-border text-muted-foreground",
  "Reversal Risk": "border-red-500/60 text-red-700 dark:text-red-400",
};

const actionBorder: Record<string, string> = {
  Trade: "border-emerald-500/60 text-emerald-700 dark:text-emerald-400",
  "Half size": "border-amber-500/60 text-amber-600 dark:text-amber-400",
  Wait: "border-border text-muted-foreground",
};

function parsePair(pair: string): {
  direction: string;
  pairCode: string;
  base: string;
  quote: string;
} {
  // "Long AUD/JPY" → direction "Long", pairCode "AUD/JPY", base "AUD", quote "JPY"
  const m = pair.match(/^(Long|Short)\s+(.+)$/);
  if (!m) return { direction: "", pairCode: pair, base: "", quote: "" };
  const direction = m[1];
  const pairCode = m[2];
  const [base, quote] = pairCode.split("/");
  return { direction, pairCode, base, quote };
}

function scoreColor(v: number): string {
  if (v > 0) return "text-positive";
  if (v < 0) return "text-negative";
  return "text-foreground";
}

interface BacktestRow {
  trades: number;
  win_rate: number;
  avg_r: number;
  profit_factor: number;
  p_value: number;
}

interface BacktestMode {
  trades: number;
  avg_r: number;
  win_rate: number;
  profit_factor: number;
  significance: { p_value: number };
  window: { start: string; end: string };
  variants: Record<string, BacktestRow>;
}

const BT = backtest as unknown as Record<string, BacktestMode>;

interface SignalHorizon {
  horizon_days: number;
  observations: number;
  all_net_pct: number;
  rank_ic: number;
  rank_ic_p: number;
  spread_pct: number;
  spread_p: number;
}

interface NewsBucketRow {
  label: string;
  n: number;
  mean_1d_pct: number;
  hit_1d: number;
  p_1d: number;
}

interface NewsEventRow {
  event: string;
  events: number;
  buckets: NewsBucketRow[];
}

const SIGNAL = (signalStudy as unknown as { horizons: SignalHorizon[] }).horizons ?? [];
const NEWS = (newsStudy as unknown as { events: NewsEventRow[] }).events ?? [];

interface RepricingRow {
  series: string;
  events: number;
  first_day: { mean_pct: number; p: number };
  next_day: { mean_pct: number; p: number };
  next_week: { mean_pct: number; p: number };
  big_spike: { n: number; follow_through_rate: number };
}

const REPRICING = (repricing as unknown as { studies: RepricingRow[] }).studies ?? [];
const REPRICING_WINDOW = (repricing as unknown as { window: { start: string; end: string } }).window;

/** Every filter variant from both entry modes, flattened for the proof table. */
function proofRows(): Array<BacktestRow & { label: string }> {
  const out: Array<BacktestRow & { label: string }> = [];
  for (const mode of ["market", "pullback"]) {
    const m = BT[mode];
    if (!m?.variants) continue;
    for (const [k, v] of Object.entries(m.variants)) {
      if (k === "all") continue;
      out.push({ ...v, label: `${mode === "market" ? "Market" : "Pullback"} · ${k}` });
    }
  }
  return out;
}

/** Source failures the engine reported for this run. */
function BROKEN_SOURCES(data: MacroData): string[] {
  const warnings = (data as { data_quality?: { warnings?: string[] } }).data_quality
    ?.warnings;
  return (warnings ?? []).filter((w) => w.startsWith("Data break: "));
}

function fmtPrice(v: number | undefined, pairCode: string): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return v.toFixed(pairCode.endsWith("/JPY") ? 3 : 5);
}

/**
 * Background money. Reads the Fed balance sheet and the US credit spread, both
 * from free FRED data. This is a backdrop, not a trade signal.
 */
function LiquidityCard({ force }: { force?: LiquidityForce }) {
  if (!force) return null;

  const tone =
    force.label === "Adding"
      ? "border-emerald-500/60 text-emerald-700 dark:text-emerald-400"
      : force.label === "Draining"
        ? "border-red-500/60 text-red-700 dark:text-red-400"
        : "border-border text-muted-foreground";

  const barPct = Math.min(50, Math.abs(force.score) * 50);

  return (
    <div className="border border-border bg-card px-4 py-3 mb-5">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
          Liquidity backdrop
        </span>
        <span className={cn("text-[10px] uppercase tracking-wider px-1.5 py-0.5 border", tone)}>
          {force.label === "Adding"
            ? "Money added"
            : force.label === "Draining"
              ? "Money drained"
              : "Flat"}{" "}
          · {force.score > 0 ? "+" : ""}
          {force.score.toFixed(2)}
        </span>
        <span className="text-[10px] text-muted-foreground">as of {force.as_of}</span>
      </div>

      <div className="relative h-1.5 bg-border my-3">
        <div className="absolute left-1/2 top-[-2px] h-[10px] w-px bg-foreground/40" />
        <div
          className={cn(
            "absolute top-0 h-1.5",
            force.score >= 0 ? "bg-emerald-500" : "bg-red-500",
          )}
          style={{
            width: `${barPct}%`,
            left: force.score >= 0 ? "50%" : `${50 - barPct}%`,
          }}
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 text-[11px]">
        {force.legs.map((l) => (
          <div key={l.series} className="flex flex-col">
            <span className="text-foreground">
              {l.name}{" "}
              <span className="text-muted-foreground">
                {l.pushes === "more" ? "· adds" : l.pushes === "less" ? "· drains" : "· flat"}
              </span>
            </span>
            <span className="text-[10px] text-muted-foreground">
              {l.series} · {l.change > 0 ? "+" : ""}
              {l.change} {l.unit} · {l.note}
            </span>
          </div>
        ))}
      </div>

      <p className="text-[10px] text-muted-foreground leading-relaxed mt-2">
        Free FRED data: the Fed balance sheet (weekly) and the US high-yield
        spread (daily). Money added in the background helps most trades. Money
        drained makes a long risk trade harder. This reading has no test behind
        it yet — use it as context, not as a reason to enter.
      </p>
    </div>
  );
}

export function BestPairsPage() {
  const [data, setData] = useState<MacroData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [dataSource, setDataSource] = useState<"live" | "snapshot" | "sample">(
    "sample",
  );
  const [logState, setLogState] = useState<Record<string, "busy" | "done" | "error">>({});

  /** Send one ticket to the trade journal (EdgeLog). */
  // One stable key per ticket row, so two rows with the same pair do not
  // share state and cannot log twice or block each other.
  function tradeKey(p: BestPair): string {
    const t = p.ticket;
    return `${p.pair ?? ""}|${t?.entry ?? ""}|${t?.stop ?? ""}|${t?.target ?? ""}`;
  }

  async function logTrade(p: BestPair) {
    const t = p.ticket;
    if (!t) return;
    const m = (p.pair ?? "").match(/^(Long|Short)\s+(.+)$/);
    if (!m) return;
    const [base, quote] = m[2].split("/");
    const key = tradeKey(p);
    // Block a second save while one is in flight or after it succeeded.
    if (logState[key] === "busy" || logState[key] === "done") return;
    setLogState((s) => ({ ...s, [key]: "busy" }));
    try {
      const res = await fetch("/api/edgelog/trades", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol: `${base}${quote}`,
          direction: m[1] === "Long" ? "buy" : "sell",
          lots: t.action === "Half size" ? t.lots / 2 : t.lots,
          entry: t.entry,
          sl: t.stop,
          tp: t.target,
          status: "open",
          openTime: new Date().toISOString(),
          setup: "Quant Macro",
          tradeType: "live",
          tags: ["quant-macro"],
          notes: `${m[1]} ${m[2]} \u00b7 score diff ${(p.score_diff ?? 0).toFixed(1)} \u00b7 ${t.state} / ${t.action} \u00b7 flows ${t.flow_score > 0 ? "+" : ""}${t.flow_score} (${t.flow_label}) \u00b7 ${t.state_reason}`,
        }),
      });
      setLogState((s) => ({ ...s, [key]: res.ok ? "done" : "error" }));
    } catch {
      setLogState((s) => ({ ...s, [key]: "error" }));
    }
  }

  async function loadData() {
    setLoading(true);
    setError(false);
    try {
      const res = await fetch("/api/quant-macro/macro-data", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      setData(json as MacroData);
      setDataSource(
        json._source === "live"
          ? "live"
          : json._source === "snapshot"
            ? "snapshot"
            : "sample",
      );
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, []);

  if (loading) {
    return (
      <div className="p-6 max-w-5xl">
        <div className="mb-6">
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
            Quant Macro
          </p>
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">
            Best Pair Setups
          </h1>
        </div>
        <div className="flex items-center justify-center gap-2 border border-border bg-card py-12">
          <Loader2 size={16} className="animate-spin text-muted-foreground" />
          <span className="text-sm text-muted-foreground">Loading...</span>
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="p-6 max-w-5xl">
        <div className="mb-6">
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
            Quant Macro
          </p>
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">
            Best Pair Setups
          </h1>
        </div>
        <div className="border border-destructive/40 bg-destructive/5 p-4 text-center">
          <p className="text-sm text-foreground mb-2">
            Failed to load data — try refreshing
          </p>
          <button
            onClick={loadData}
            className="text-xs border border-border px-3 py-1.5 text-muted-foreground hover:text-foreground hover:border-foreground transition-colors"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  const pairs = data.best_pairs ?? [];
  const counts = { Trade: 0, "Half size": 0, Wait: 0, blocked: 0 };
  for (const p of pairs) {
    if (!p.ticket) continue;
    counts[p.ticket.action] += 1;
    if ((p.ticket.event_warnings ?? []).length > 0) counts.blocked += 1;
  }

  return (
    <div className="p-6 max-w-5xl">
      <div className="mb-6">
        <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">
          Quant Macro
        </p>
        <div className="flex items-start justify-between gap-3">
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">
            Best Pair Setups
          </h1>
          <MacroFreshnessBadge source={dataSource} at={(data as any)?._generatedAt || (data as any)?.timestamp} />
        </div>
      </div>

      <p className="text-sm text-muted-foreground mb-4">
        Top FX setups ranked by composite score differential. Regime-aware
        filtering applied.
      </p>
      <p className="text-xs text-muted-foreground mb-4 max-w-3xl">
        How it works: each currency gets a 4-pillar macro score (monetary, inflation,
        growth, sentiment = COT + momentum). The gap between two currencies sets the
        rank. A wider gap is not a higher chance of profit: it ignores price action,
        timing and news. The proof table below shows no filter passes a p &lt; 0.05
        test, so treat these setups as a watchlist, not a signal.
      </p>

      <details className="border border-border bg-card mb-5">
        <summary className="px-4 py-3 text-[10px] uppercase tracking-wider text-muted-foreground cursor-pointer select-none">
          Proof · how the rule did on 3 years of history
        </summary>
        <div className="px-4 pb-4 flex flex-col gap-3">
          <table className="w-full text-[11px]">
            <thead>
              <tr className="text-left text-[10px] uppercase tracking-wider text-muted-foreground">
                <th className="py-1 font-normal">Filter</th>
                <th className="py-1 font-normal text-right">Trades</th>
                <th className="py-1 font-normal text-right">Win</th>
                <th className="py-1 font-normal text-right">Avg R</th>
                <th className="py-1 font-normal text-right">PF</th>
                <th className="py-1 font-normal text-right">p</th>
              </tr>
            </thead>
            <tbody className="font-tabular">
              {proofRows().map((r) => (
                <tr key={r.label} className="border-t border-border/60">
                  <td className="py-1 text-muted-foreground">{r.label}</td>
                  <td className="py-1 text-right">{r.trades}</td>
                  <td className="py-1 text-right">
                    {(r.win_rate * 100).toFixed(0)}%
                  </td>
                  <td
                    className={cn(
                      "py-1 text-right",
                      Math.abs(r.avg_r) < 0.005
                        ? "text-muted-foreground"
                        : r.avg_r > 0
                          ? "text-emerald-700 dark:text-emerald-400"
                          : "text-red-700 dark:text-red-400",
                    )}
                  >
                    {Math.abs(r.avg_r) < 0.005
                      ? "0.00"
                      : `${r.avg_r > 0 ? "+" : ""}${r.avg_r.toFixed(2)}`}
                  </td>
                  <td className="py-1 text-right">{r.profit_factor.toFixed(2)}</td>
                  <td className="py-1 text-right text-muted-foreground">
                    {r.p_value.toFixed(2)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-[10px] text-muted-foreground leading-relaxed">
            One position at a time. Costs charged. A p value under 0.05 means
            the result is unlikely to be luck. No filter here reaches that
            level, so no filter is proven. Treat these trades as a guide, not a
            guarantee. The test runs every 5 trading days, so a state takes 3
            runs (about 15 days) to confirm — slower than the daily live engine.
          </p>

          {/* Test 2: does a wider score gap pick a better move? */}
          <p className="text-[10px] uppercase tracking-wider text-muted-foreground pt-2">
            Test 2 · does a wider score gap pick a better move?
          </p>
          <table className="w-full text-[11px]">
            <thead>
              <tr className="text-left text-[10px] uppercase tracking-wider text-muted-foreground">
                <th className="py-1 px-1 font-normal">Hold</th>
                <th className="py-1 px-1 font-normal text-right">Rows</th>
                <th className="py-1 px-1 font-normal text-right">Net</th>
                <th className="py-1 px-1 font-normal text-right">Rank IC</th>
                <th className="py-1 px-1 font-normal text-right">p</th>
                <th className="py-1 px-1 font-normal text-right">Wide − thin</th>
                <th className="py-1 px-1 font-normal text-right">p</th>
              </tr>
            </thead>
            <tbody className="font-tabular">
              {SIGNAL.map((h) => (
                <tr key={h.horizon_days} className="border-t border-border/60 whitespace-nowrap">
                  <td className="py-1 px-1 text-muted-foreground">{h.horizon_days}d</td>
                  <td className="py-1 px-1 text-right">{h.observations.toLocaleString()}</td>
                  <td className="py-1 px-1 text-right">{h.all_net_pct.toFixed(3)}%</td>
                  <td className="py-1 px-1 text-right">{h.rank_ic.toFixed(3)}</td>
                  <td className="py-1 px-1 text-right text-muted-foreground">
                    {h.rank_ic_p.toFixed(2)}
                  </td>
                  <td className="py-1 px-1 text-right">{h.spread_pct.toFixed(3)}%</td>
                  <td className="py-1 px-1 text-right text-muted-foreground">
                    {h.spread_p.toFixed(2)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-[10px] text-muted-foreground leading-relaxed">
            Every pair on every day, 15 years, cost included. A rank
            correlation near zero means the gap does not sort winners from
            losers. The last two columns compare the widest gaps with the
            thinnest ones.
          </p>
          <p className="text-[10px] text-muted-foreground leading-relaxed">
            A monthly test of the classic factors (momentum, carry, COT,
            value) on the same 15 years found no working factor either: every
            one lost money, from −0.20 to −0.54 Sharpe, with p between 0.06 and
            0.48. The file is in the repo as factor_edge_results.json.
          </p>

          {/* Test 3: does a release move the dollar the way the playbook says? */}
          <p className="text-[10px] uppercase tracking-wider text-muted-foreground pt-2">
            Test 3 · does a release move the dollar the way the playbook says?
          </p>
          <table className="w-full text-[11px]">
            <thead>
              <tr className="text-left text-[10px] uppercase tracking-wider text-muted-foreground">
                <th className="py-1 px-1 font-normal">Release</th>
                <th className="py-1 px-1 font-normal">Surprise</th>
                <th className="py-1 px-1 font-normal text-right">n</th>
                <th className="py-1 px-1 font-normal text-right">$ 1d</th>
                <th className="py-1 px-1 font-normal text-right">Hit</th>
                <th className="py-1 px-1 font-normal text-right">p</th>
              </tr>
            </thead>
            <tbody className="font-tabular">
              {NEWS.map((e) =>
                e.buckets.map((b, bi) => (
                  <tr key={e.event + b.label} className="border-t border-border/60 whitespace-nowrap">
                    <td className="py-1 px-1 text-muted-foreground">
                      {bi === 0 ? e.event : ""}
                    </td>
                    <td className="py-1 px-1 text-muted-foreground">
                      {b.label.replace(/: z.*$/, "")}
                    </td>
                    <td className="py-1 px-1 text-right">{b.n}</td>
                    <td className="py-1 px-1 text-right">
                      {b.mean_1d_pct > 0 ? "+" : ""}
                      {b.mean_1d_pct.toFixed(2)}%
                    </td>
                    <td className="py-1 px-1 text-right">{(b.hit_1d * 100).toFixed(0)}%</td>
                    <td className="py-1 px-1 text-right text-muted-foreground">
                      {b.p_1d.toFixed(2)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          <p className="text-[10px] text-muted-foreground leading-relaxed">
            Two US inflation results agree: a hot CPI lifts the dollar by 0.24%
            the same day (29 events, p=0.03), and the PCE surprise tracks the
            dollar move across all 204 events (correlation 0.19, p=0.007). Both
            point the same way: hotter US inflation, stronger dollar. The euro
            area and payrolls showed nothing. Five events were tested, so one
            false positive is expected by chance — two agreeing results are a
            hint, not proof. Free consensus forecasts do not exist, so the
            surprise here is the change from the last reading, not a beat of
            expectations.
          </p>
          <p className="text-[10px] text-muted-foreground leading-relaxed">
            The older feature tests were re-run with the fixed p-value. Their
            edge flag is not stable: 4 edges in one run, 41 in a later run. The top rows are
            all "Seasonality", with a Sharpe near 2.5 but a 45% win rate and
            0.4% a year. Those numbers cannot all be true — the Sharpe is
            inflated by the many days when that rule holds no position. Do not
            trade on that flag until it is fixed.
          </p>

          {/* Test 4: MRKT claim — trade the repricing, not the first spike */}
          <p className="text-[10px] uppercase tracking-wider text-muted-foreground pt-2">
            Test 4 · is the day after a release the trade, not the spike day?
          </p>
          <table className="w-full text-[11px]">
            <thead>
              <tr className="text-left text-[10px] uppercase tracking-wider text-muted-foreground">
                <th className="py-1 px-1 font-normal">Release → market</th>
                <th className="py-1 px-1 font-normal text-right">n</th>
                <th className="py-1 px-1 font-normal text-right">Day 0</th>
                <th className="py-1 px-1 font-normal text-right">Next day</th>
                <th className="py-1 px-1 font-normal text-right">Next week</th>
                <th className="py-1 px-1 font-normal text-right">Follows</th>
              </tr>
            </thead>
            <tbody className="font-tabular">
              {REPRICING.map((r) => (
                <tr key={r.series} className="border-t border-border/60 whitespace-nowrap">
                  <td className="py-1 px-1 text-muted-foreground">{r.series}</td>
                  <td className="py-1 px-1 text-right">{r.events}</td>
                  <td className="py-1 px-1 text-right">
                    {r.first_day.mean_pct > 0 ? "+" : ""}
                    {r.first_day.mean_pct.toFixed(2)}%
                  </td>
                  <td className="py-1 px-1 text-right">
                    {r.next_day.mean_pct > 0 ? "+" : ""}
                    {r.next_day.mean_pct.toFixed(2)}%
                    <span className="text-muted-foreground"> · {r.next_day.p.toFixed(2)}</span>
                  </td>
                  <td className="py-1 px-1 text-right">
                    {r.next_week.mean_pct > 0 ? "+" : ""}
                    {r.next_week.mean_pct.toFixed(2)}%
                    <span className="text-muted-foreground"> · {r.next_week.p.toFixed(2)}</span>
                  </td>
                  <td className="py-1 px-1 text-right">
                    {(r.big_spike.follow_through_rate * 100).toFixed(0)}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-[10px] text-muted-foreground leading-relaxed">
            The idea: the first spike is noise, the move in the days after is
            the trade. The test took every US CPI and PCE release from{" "}
            {REPRICING_WINDOW.start} to {REPRICING_WINDOW.end} and measured the
            dollar and EURUSD. Only one result is strong: after CPI, the next
            week averages +0.14% on the broad dollar (p=0.01), and day 0 links
            weakly to day 1 (correlation 0.16, p=0.03). PCE shows nothing.
            "Follows" is how often day 1 kept the day-0 direction after a big
            spike: near 50%, the same as a coin. Verdict: a weak hint, not a
            rule. Do not trade this alone.
          </p>
        </div>
      </details>

      {BROKEN_SOURCES(data).length > 0 && (
        <div className="border border-amber-500/40 bg-amber-500/5 px-4 py-2 mb-5">
          <p className="text-[10px] uppercase tracking-wider text-amber-600 dark:text-amber-400 mb-1">
            Data breaks in this run
          </p>
          <ul className="text-[10px] text-muted-foreground leading-relaxed list-disc pl-4">
            {BROKEN_SOURCES(data).map((w) => (
              <li key={w}>{w.replace(/^Data break: /, "")}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="border border-border bg-card px-4 py-3 mb-5 flex flex-wrap gap-x-6 gap-y-1 text-xs">
        <span>
          <span className="font-tabular font-medium text-emerald-700 dark:text-emerald-400">
            {counts.Trade}
          </span>{" "}
          <span className="text-muted-foreground">to trade</span>
        </span>
        <span>
          <span className="font-tabular font-medium text-amber-600 dark:text-amber-400">
            {counts["Half size"]}
          </span>{" "}
          <span className="text-muted-foreground">at half size</span>
        </span>
        <span>
          <span className="font-tabular font-medium text-foreground">
            {counts.Wait}
          </span>{" "}
          <span className="text-muted-foreground">to wait on</span>
        </span>
        {counts.blocked > 0 && (
          <span>
            <span className="font-tabular font-medium text-amber-600 dark:text-amber-400">
              {counts.blocked}
            </span>{" "}
            <span className="text-muted-foreground">blocked by news</span>
          </span>
        )}
      </div>

      <LiquidityCard force={data.liquidity} />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {pairs.map((p, idx) => {
          const { direction, pairCode, base, quote } = parsePair(p.pair ?? "");
          const isLong = direction === "Long";
          const barWidth = Math.min(
            100,
            (Math.abs(p.score_diff ?? 0) / MAX_BAR) * 100,
          );
          return (
            <div
              key={(p.pair ?? "") + idx}
              className="border border-border bg-card p-5 flex flex-col gap-3"
            >
              {/* Pair name */}
              <div className="flex items-baseline gap-2 flex-wrap">
                <span
                  className={cn(
                    "text-xs uppercase tracking-wider font-medium",
                    isLong
                      ? "text-emerald-700 dark:text-emerald-400"
                      : "text-red-700 dark:text-red-400",
                  )}
                >
                  {direction}
                </span>
                <span className="font-serif text-xl font-bold text-foreground">
                  {pairCode}
                </span>
                <span className="ml-auto text-[10px] text-muted-foreground font-tabular">
                  #{idx + 1}
                </span>
              </div>

              {/* Score differential */}
              <div className="flex items-baseline gap-2">
                <span className="font-tabular text-3xl font-bold text-foreground">
                  {(p.score_diff ?? 0).toFixed(1)}
                </span>
                <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
                  score diff
                </span>
              </div>

              {/* Confidence */}
              <div>
                <span
                  className={cn(
                    "inline-block text-[10px] uppercase tracking-wider px-1.5 py-0.5 border bg-background",
                    confidenceBorder[p.confidence as string],
                  )}
                >
                  {p.confidence} confidence
                </span>
              </div>

              {/* State, action, flows */}
              {p.ticket && (
                <div className="flex flex-col gap-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span
                      className={cn(
                        "text-[10px] uppercase tracking-wider px-1.5 py-0.5 border",
                        stateBorder[p.ticket.state] ?? "border-border text-muted-foreground",
                      )}
                    >
                      {p.ticket.state}
                    </span>
                    <span
                      className={cn(
                        "text-[10px] uppercase tracking-wider px-1.5 py-0.5 border",
                        actionBorder[p.ticket.action] ?? "border-border text-muted-foreground",
                      )}
                    >
                      {p.ticket.action}
                    </span>
                    <span className="text-[10px] font-tabular text-muted-foreground">
                      flows {p.ticket.flow_score > 0 ? "+" : ""}
                      {p.ticket.flow_score} · {p.ticket.flow_label}
                    </span>
                  </div>
                  <p className="text-[10px] text-muted-foreground leading-relaxed">
                    {p.ticket.state_reason}
                  </p>
                  {p.ticket.event_warnings?.map((w, wi) => (
                    <p
                      key={wi}
                      className="text-[10px] text-amber-600 dark:text-amber-400 leading-relaxed"
                    >
                      {w}
                    </p>
                  ))}
                </div>
              )}

              {/* Trade ticket */}
              {p.ticket ? (
                <div className="border-t border-border pt-3 flex flex-col gap-2">
                  <div className="flex items-baseline justify-between">
                    <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
                      Ticket · market order
                    </span>
                    <span className="text-[10px] font-tabular text-muted-foreground">
                      valid to {p.ticket.expires}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                        Entry
                      </p>
                      <p className="font-tabular text-sm font-medium text-foreground">
                        {fmtPrice(p.ticket.entry, pairCode)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                        Stop
                      </p>
                      <p className="font-tabular text-sm font-medium text-red-700 dark:text-red-400">
                        {fmtPrice(p.ticket.stop, pairCode)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                        Target
                      </p>
                      <p className="font-tabular text-sm font-medium text-emerald-700 dark:text-emerald-400">
                        {fmtPrice(p.ticket.target, pairCode)}
                      </p>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                        Size
                      </p>
                      <p className="font-tabular text-xs text-foreground">
                        {p.ticket.lots >= 0.01
                          ? `${p.ticket.lots.toFixed(2)} lots`
                          : `${p.ticket.units} units`}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                        Risk
                      </p>
                      <p className="font-tabular text-xs text-foreground">
                        ${p.ticket.risk_usd.toFixed(0)} / {p.ticket.risk_pct}%
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                        R:R
                      </p>
                      <p className="font-tabular text-xs text-foreground">
                        {p.ticket.risk_reward.toFixed(1)} · {p.ticket.stop_pips.toFixed(0)}p stop
                      </p>
                    </div>
                  </div>
                  {p.ticket.drivers.length > 0 && (
                    <ul className="text-[10px] text-muted-foreground leading-relaxed list-disc pl-3">
                      {p.ticket.drivers.slice(0, 3).map((d, di) => (
                        <li key={di}>{d}</li>
                      ))}
                    </ul>
                  )}

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => logTrade(p)}
                      disabled={
                        logState[tradeKey(p)] === "busy" ||
                        logState[tradeKey(p)] === "done"
                      }
                      className={cn(
                        "text-[10px] uppercase tracking-wider border px-2 py-1 transition-colors",
                        logState[tradeKey(p)] === "done"
                          ? "border-emerald-500/40 text-emerald-700 dark:text-emerald-400"
                          : logState[tradeKey(p)] === "error"
                            ? "border-red-500/40 text-red-700 dark:text-red-400"
                            : "border-border text-muted-foreground hover:text-foreground hover:border-foreground",
                      )}
                    >
                      {logState[tradeKey(p)] === "busy"
                        ? "Saving..."
                        : logState[tradeKey(p)] === "done"
                          ? "In journal"
                          : logState[tradeKey(p)] === "error"
                            ? "Not saved \u00b7 retry"
                            : "Log this trade"}
                    </button>
                    {logState[tradeKey(p)] === "error" && (
                      <span className="text-[10px] text-muted-foreground">
                        Sign in as admin to save.
                      </span>
                    )}
                  </div>

                  {/* Linked markets as sized bars. Biggest push first. */}
                  {(p.ticket.flow_legs ?? []).length > 0 && (
                    <details className="border-t border-border pt-2">
                      <summary className="text-[10px] uppercase tracking-wider text-muted-foreground cursor-pointer select-none">
                        What pushes it · 5-day move
                      </summary>
                      <div className="flex flex-col gap-1 mt-2">
                        {[...(p.ticket.flow_legs ?? [])]
                          .sort(
                            (a, b) =>
                              Math.abs(b.change_5d_pct) -
                              Math.abs(a.change_5d_pct),
                          )
                          .map((l) => (
                            <div key={l.ticker} className="flex items-center gap-2">
                              <span className="w-20 text-[10px] text-muted-foreground truncate">
                                {l.name}
                              </span>
                              <span className="flex-1 h-2 bg-muted/40">
                                <span
                                  className={cn(
                                    "block h-2",
                                    l.pushes === "with"
                                      ? "bg-emerald-500/70"
                                      : l.pushes === "against"
                                        ? "bg-red-500/70"
                                        : "bg-muted-foreground/40",
                                  )}
                                  style={{
                                    width: `${Math.min(100, (Math.abs(l.change_5d_pct) / 1.5) * 100)}%`,
                                  }}
                                />
                              </span>
                              <span className="w-14 text-right text-[10px] font-tabular text-muted-foreground">
                                {l.change_5d_pct > 0 ? "+" : ""}
                                {l.change_5d_pct}%
                              </span>
                            </div>
                          ))}
                      </div>
                    </details>
                  )}
                </div>
              ) : (
                <p className="text-[10px] text-amber-600 dark:text-amber-400 border-t border-border pt-3">
                  No ticket — no usable price history for this pair.
                </p>
              )}

              {/* Base / Quote scores */}
              <div className="grid grid-cols-2 gap-2 border-t border-border pt-3">
                <div className="min-w-0">
                  <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                    Base · {base}
                  </p>
                  <p
                    className={cn(
                      "font-tabular text-sm font-medium",
                      scoreColor(p.base_score ?? 0),
                    )}
                  >
                    {(p.base_score ?? 0) > 0 ? "+" : ""}
                    {(p.base_score ?? 0).toFixed(1)}
                  </p>
                </div>
                <div className="min-w-0">
                  <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                    Quote · {quote}
                  </p>
                  <p
                    className={cn(
                      "font-tabular text-sm font-medium",
                      scoreColor(p.quote_score ?? 0),
                    )}
                  >
                    {(p.quote_score ?? 0) > 0 ? "+" : ""}
                    {(p.quote_score ?? 0).toFixed(1)}
                  </p>
                </div>
              </div>

              {/* Score bar */}
              <div className="flex flex-col gap-1">
                <div className="h-1.5 w-full bg-muted relative overflow-hidden">
                  <div
                    className={cn(
                      "h-full",
                      isLong ? "bg-emerald-500" : "bg-red-500",
                    )}
                    style={{ width: `${barWidth}%` }}
                  />
                </div>
                <div className="flex justify-between text-[9px] text-muted-foreground/60 font-tabular">
                  <span>0</span>
                  <span>{MAX_BAR}</span>
                </div>
              </div>

              {/* Note */}
              <p className="text-xs text-muted-foreground italic leading-relaxed">
                {p.note}
              </p>
            </div>
          );
        })}
      </div>

      <p className="mt-4 text-[10px] text-muted-foreground/80">
        {pairs.length} setups surfaced · ranked by score differential · bar
        scaled to max {MAX_BAR}. Data timestamp: {data.timestamp ?? ""}
      </p>
    </div>
  );
}

export default BestPairsPage;
