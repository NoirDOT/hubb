"use client";

import { useEffect, useState } from "react";
import { BarChart3, TrendingUp, TrendingDown, Flame, GitCompare } from "lucide-react";
import { PageHeader } from "@/components/edgelog/period-selector";
import { ProcessWidgets } from "@/components/edgelog/process-widgets";
import { cn } from "@/lib/utils";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell,
} from "recharts";
import { fmtMoney, fmtR, fmtMoneyShort, fmtPct } from "@/lib/analytics";

interface Trade {
  id: string; symbol: string; direction: string; netProfit: number | null;
  rMultiple: number | null; status: string; session: string | null; openTime: string;
  setup: string | null; lots: number; notes: string | null; confluenceScore: number | null;
}

const SESSIONS = ["London", "New York", "Asia", "Sydney"];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"];

// Fetch every closed trade, all time. days=0 turns off the API's 30-day
// default; the loop walks all pages so the KPIs do not stop at 500 trades.
async function fetchAllClosedTrades(): Promise<Trade[]> {
  const limit = 500;
  const all: Trade[] = [];
  for (let page = 1; page <= 200; page++) {
    const r = await fetch(`/api/edgelog/trades?limit=${limit}&status=closed&days=0&page=${page}`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    const batch: Trade[] = Array.isArray(j.trades) ? j.trades : [];
    all.push(...batch);
    const pages = typeof j.pages === "number" ? j.pages : 1;
    if (page >= pages || batch.length === 0) break;
  }
  return all;
}

export function ConsolidatedAnalyticsPage() {
  const [trades, setTrades] = useState<Trade[]>([]);
  const [confluence, setConfluence] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const [allTrades, conf] = await Promise.all([
          fetchAllClosedTrades(),
          fetch("/api/edgelog/confluence-analytics")
            .then(r => (r.ok ? r.json() : { data: [] }))
            .catch(() => ({ data: [] })),
        ]);
        setTrades(allTrades);
        setConfluence(conf.data || []);
      } catch (e: unknown) {
        setLoadError(e instanceof Error ? e.message : "Failed to load trades");
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  if (loading) return <div className="p-8 text-center text-[var(--text-3)]">Loading…</div>;

  // ── KPIs ──
  const closed = trades.filter(t => t.status === "closed");
  const wins = closed.filter(t => (t.netProfit ?? 0) > 0);
  const losses = closed.filter(t => (t.netProfit ?? 0) < 0);
  const totalR = closed.reduce((s, t) => s + (t.rMultiple ?? 0), 0);
  const netPnl = closed.reduce((s, t) => s + (t.netProfit ?? 0), 0);
  const winRate = closed.length ? Math.round((wins.length / closed.length) * 100) : 0;
  const avgWin = wins.length ? wins.reduce((s, t) => s + (t.netProfit ?? 0), 0) / wins.length : 0;
  const avgLoss = losses.length ? Math.abs(losses.reduce((s, t) => s + (t.netProfit ?? 0), 0) / losses.length) : 0;
  // Profit factor = gross win / gross loss, the same rule the table below uses.
  const pf = computeStats(closed).profitFactor;
  const adhered = closed.filter(t => (t as any).executedAsWritten === true).length;
  const adherence = closed.length ? Math.round((adhered / closed.length) * 100) : 0;

  // ── Equity curve ──
  let runningEquity = 10000;
  const equityData = [...closed].reverse().reduce<{ equity: number; data: any[] }>(
    (acc, t) => {
      acc.equity += t.netProfit ?? 0;
      acc.data.push({ trade: t.symbol, equity: Math.round(acc.equity), time: t.openTime, r: t.rMultiple });
      return acc;
    },
    { equity: 10000, data: [] }
  ).data;

  // ── Session × Day heatmap ──
  const heatmap: { session: string; day: string; winRate: number; totalR: number; count: number }[] = [];
  for (const session of SESSIONS) {
    for (const day of DAYS) {
      const dayTrades = closed.filter(t => {
        if (t.session !== session) return false;
        const d = new Date(t.openTime).getUTCDay();
        return (d >= 1 && d <= 5 && DAYS[d - 1] === day);
      });
      const w = dayTrades.filter(t => (t.netProfit ?? 0) > 0).length;
      const tR = dayTrades.reduce((s, t) => s + (t.rMultiple ?? 0), 0);
      heatmap.push({ session, day, winRate: dayTrades.length ? Math.round((w / dayTrades.length) * 100) : 0, totalR: Math.round(tR * 100) / 100, count: dayTrades.length });
    }
  }

  // ── Backtest vs Live split ──
  const backtestTrades = closed.filter(t => (t.lots ?? 0) === 0 || (t.notes?.includes("Chart:")));
  const liveTrades = closed.filter(t => (t.lots ?? 0) > 0 && !t.notes?.includes("Chart:"));
  const btStats = computeStats(backtestTrades);
  const liveStats = computeStats(liveTrades);

  return (
    <div className="p-5 md:p-8 max-w-[1400px] mx-auto">
      <PageHeader
        title="Analytics"
        subtitle={`${closed.length} closed trades (all time) · ${winRate}% win rate · ${fmtR(totalR)} total R`}
        icon={<BarChart3 className="w-5 h-5" />}
      />

      {loadError && (
        <div className="mb-4 p-3 border border-[var(--red)] bg-[var(--red-soft)] text-[12px] text-[var(--red)]">
          Could not load all trades: {loadError}. The numbers below are incomplete.
        </div>
      )}

      {/* ── Process widgets (circuit breaker + stamp card + demons) ── */}
      <ProcessWidgets />

      {/* ── KPI strip ── */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4 mb-4">
        <KpiCard label="Net P&L" value={fmtMoney(netPnl, true)} tone={netPnl >= 0 ? "profit" : "loss"} />
        <KpiCard label="Total R" value={fmtR(totalR)} tone={totalR >= 0 ? "profit" : "loss"} />
        <KpiCard label="Win Rate" value={`${winRate}%`} subValue={`${wins.length}W / ${losses.length}L`} />
        <KpiCard label="Profit Factor" value={fmtPf(pf)} tone={pf === null || pf >= 1 ? "profit" : "loss"} />
        <KpiCard label="Avg Win" value={fmtMoney(avgWin)} tone="profit" />
        <KpiCard label="Avg Loss" value={fmtMoney(-avgLoss)} tone="loss" />
        <KpiCard label="Adherence" value={`${adherence}%`} subValue="executed as written" />
        <KpiCard label="Expectancy" value={fmtMoney(closed.length ? netPnl / closed.length : 0)} tone={(closed.length ? netPnl / closed.length : 0) >= 0 ? "profit" : "loss"} />
      </div>

      {/* ── Equity curve ── */}
      <div className="edgelog-card p-4 mb-4">
        <h3 className="text-sm font-semibold text-[var(--text-1)] mb-3">Equity Curve</h3>
        {equityData.length === 0 ? (
          <p className="text-[11px] text-[var(--text-3)] italic py-4 text-center">No closed trades yet.</p>
        ) : (
          <ResponsiveContainer width="100%" height={250}>
            <BarChart data={equityData} margin={{ top: 10, right: 10, bottom: 0, left: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--rule)" />
              <XAxis dataKey="time" tickFormatter={t => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" })} tick={{ fontSize: 10, fill: "var(--text-3)" }} />
              <YAxis tick={{ fontSize: 10, fill: "var(--text-3)" }} />
              <Tooltip contentStyle={{ background: "var(--bg-2)", border: "1px solid var(--rule)", fontSize: 12 }} />
              <Bar dataKey="equity" fill="var(--green)" radius={[2, 2, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>

      {/* ── Confluence scoring ── */}
      <div className="edgelog-card p-4 mb-4">
        <h3 className="text-sm font-semibold text-[var(--text-1)] mb-1 flex items-center gap-2">
          <TrendingUp className="w-4 h-4 text-[var(--green)]" /> Confluence Score vs Win Rate
        </h3>
        <p className="text-[11px] text-[var(--text-3)] mb-3">Higher score = higher win rate = your edge is real.</p>
        {confluence.length === 0 ? (
          <p className="text-[11px] text-[var(--text-3)] italic py-4 text-center">No confluence-scored trades yet. Log trades with the confluence checkboxes to see this chart.</p>
        ) : (
          <ResponsiveContainer width="100%" height={200}>
            <BarChart data={confluence} margin={{ top: 10, right: 10, bottom: 0, left: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--rule)" />
              <XAxis dataKey="score" tickFormatter={v => `${v}/5`} tick={{ fontSize: 11, fill: "var(--text-3)" }} />
              <YAxis tick={{ fontSize: 11, fill: "var(--text-3)" }} />
              <Tooltip contentStyle={{ background: "var(--bg-2)", border: "1px solid var(--rule)", fontSize: 12 }} />
              <Bar dataKey="winRate" name="Win Rate %" radius={[4, 4, 0, 0]}>
                {confluence.map((entry, i) => (
                  <Cell key={i} fill={entry.winRate >= 60 ? "var(--green)" : entry.winRate >= 40 ? "var(--gold)" : "var(--red)"} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>

      {/* ── Session × Day heatmap ── */}
      <div className="edgelog-card p-4 mb-4">
        <h3 className="text-sm font-semibold text-[var(--text-1)] mb-1">Session × Day of Week Heatmap</h3>
        <p className="text-[11px] text-[var(--text-3)] mb-3">Stop trading your losing slots.</p>
        <div className="overflow-x-auto">
          <table className="text-[11px] font-mono w-full">
            <thead>
              <tr>
                <th className="text-left p-2 text-[var(--text-3)] text-[10px] uppercase"></th>
                {DAYS.map(d => <th key={d} className="p-2 text-[var(--text-3)] text-[10px] uppercase">{d}</th>)}
              </tr>
            </thead>
            <tbody>
              {SESSIONS.map(session => (
                <tr key={session}>
                  <td className="p-2 text-[var(--text-2)] font-bold text-left">{session}</td>
                  {DAYS.map(day => {
                    const cell = heatmap.find(h => h.session === session && h.day === day);
                    if (!cell || cell.count === 0) return <td key={day} className="p-2 text-center text-[var(--text-4)]">—</td>;
                    const bg = cell.winRate >= 60 ? "rgba(16,185,129,0.2)" : cell.winRate >= 40 ? "rgba(245,158,11,0.2)" : "rgba(239,68,68,0.2)";
                    return (
                      <td key={day} className="p-2 text-center" style={{ background: bg }}>
                        <div className="text-[var(--text-1)] font-bold">{cell.winRate}%</div>
                        <div className={cell.totalR >= 0 ? "text-[var(--green)] text-[9px]" : "text-[var(--red)] text-[9px]"}>{cell.totalR > 0 ? "+" : ""}{cell.totalR}R</div>
                        <div className="text-[var(--text-4)] text-[9px]">{cell.count}t</div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* ── Backtest vs Live ── */}
      <div className="edgelog-card p-4">
        <h3 className="text-sm font-semibold text-[var(--text-1)] mb-1 flex items-center gap-2">
          <GitCompare className="w-4 h-4 text-[var(--blue)]" /> Backtest vs Live
        </h3>
        <p className="text-[11px] text-[var(--text-3)] mb-3">The gap is your execution deficit.</p>
        {backtestTrades.length === 0 && liveTrades.length === 0 ? (
          <p className="text-[11px] text-[var(--text-3)] italic py-4 text-center">
            Import your backtesting journal + log live trades to see the comparison.
          </p>
        ) : (
          <div className="grid grid-cols-3 gap-4 text-[12px]">
            <div className="font-bold text-[var(--text-3)] uppercase tracking-wider text-[10px]">Metric</div>
            <div className="font-bold text-[var(--blue)] text-[10px] uppercase tracking-wider">Backtest ({btStats.count})</div>
            <div className="font-bold text-[var(--green)] text-[10px] uppercase tracking-wider">Live ({liveStats.count})</div>
            <StatRow label="Win Rate" bt={`${btStats.winRate}%`} live={`${liveStats.winRate}%`} />
            <StatRow label="Total R" bt={fmtR(btStats.totalR)} live={fmtR(liveStats.totalR)} />
            <StatRow label="Avg R" bt={fmtR(btStats.avgR)} live={fmtR(liveStats.avgR)} />
            <StatRow label="Profit Factor" bt={fmtPf(btStats.profitFactor)} live={fmtPf(liveStats.profitFactor)} />
          </div>
        )}
      </div>
    </div>
  );
}

function computeStats(trades: Trade[]) {
  const wins = trades.filter(t => (t.netProfit ?? 0) > 0);
  const losses = trades.filter(t => (t.netProfit ?? 0) < 0);
  const totalR = trades.reduce((s, t) => s + (t.rMultiple ?? 0), 0);
  const grossWin = wins.reduce((s, t) => s + (t.netProfit ?? 0), 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + (t.netProfit ?? 0), 0));
  return {
    count: trades.length,
    winRate: trades.length ? Math.round((wins.length / trades.length) * 100) : 0,
    totalR: Math.round(totalR * 100) / 100,
    avgR: trades.length ? Math.round((totalR / trades.length) * 100) / 100 : 0,
    // null = wins but no losses, so the ratio is infinite.
    profitFactor: grossLoss > 0 ? Math.round((grossWin / grossLoss) * 100) / 100 : grossWin > 0 ? null : 0,
  };
}

function fmtPf(pf: number | null): string {
  if (pf === null) return "∞";
  return pf.toFixed(2);
}

function KpiCard({ label, value, subValue, tone }: { label: string; value: string; subValue?: string; tone?: "profit" | "loss" }) {
  return (
    <div className="edgelog-card p-3">
      <p className="text-[10px] uppercase tracking-wider text-[var(--text-3)]">{label}</p>
      <p className={cn("mt-1 text-[18px] font-bold font-serif",
        tone === "profit" && "text-[var(--green)]", tone === "loss" && "text-[var(--red)]")}>
        {value}
      </p>
      {subValue && <p className="text-[10px] text-[var(--text-3)]">{subValue}</p>}
    </div>
  );
}

function StatRow({ label, bt, live }: { label: string; bt: string; live: string }) {
  return (
    <>
      <div className="font-serif text-[var(--text-2)]">{label}</div>
      <div className="font-mono text-[var(--blue)]">{bt}</div>
      <div className="font-mono text-[var(--green)]">{live}</div>
    </>
  );
}

export default ConsolidatedAnalyticsPage;
