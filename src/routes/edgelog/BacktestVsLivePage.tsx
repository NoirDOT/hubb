"use client";

import { useEffect, useState } from "react";
import { GitCompare, TrendingUp, TrendingDown, AlertTriangle } from "lucide-react";
import { PageHeader } from "@/components/edgelog/period-selector";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell,
} from "recharts";
import { fmtMoney, fmtR } from "@/lib/analytics";

interface Trade {
  id: string; symbol: string; direction: string; netProfit: number | null;
  rMultiple: number | null; status: string; setup: string | null; notes: string | null;
  lots?: number;
}

interface Stats {
  count: number; wins: number; losses: number; winRate: number;
  totalR: number; avgR: number; profitFactor: number; avgWin: number; avgLoss: number;
}

function computeStats(trades: Trade[]): Stats {
  const closed = trades.filter(t => t.status === "closed");
  const wins = closed.filter(t => (t.netProfit ?? 0) > 0);
  const losses = closed.filter(t => (t.netProfit ?? 0) < 0);
  const totalR = closed.reduce((s, t) => s + (t.rMultiple ?? 0), 0);
  const grossWin = wins.reduce((s, t) => s + (t.netProfit ?? 0), 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + (t.netProfit ?? 0), 0));
  return {
    count: closed.length,
    wins: wins.length,
    losses: losses.length,
    winRate: closed.length ? Math.round((wins.length / closed.length) * 100) : 0,
    totalR: Math.round(totalR * 100) / 100,
    avgR: closed.length ? Math.round((totalR / closed.length) * 100) / 100 : 0,
    profitFactor: grossLoss > 0 ? Math.round((grossWin / grossLoss) * 100) / 100 : grossWin > 0 ? 99 : 0,
    avgWin: wins.length ? Math.round(grossWin / wins.length) : 0,
    avgLoss: losses.length ? Math.round(grossLoss / losses.length) : 0,
  };
}

export function BacktestVsLivePage() {
  const [trades, setTrades] = useState<Trade[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/edgelog/trades?limit=500&status=closed")
      .then(r => r.json())
      .then(d => setTrades(d.trades || []))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="p-8 text-center text-[var(--text-3)]">Loading…</div>;

  // Split: backtest trades have setup="London / ..." (from Excel import, R-based, no lots)
  // Live trades have lots > 0 or real prices
  const backtest = trades.filter(t => (t.lots ?? 0) === 0 || (t.setup && t.setup.includes("Silver Bullet")));
  const live = trades.filter(t => (t.lots ?? 0) > 0 && !(t.setup && t.setup.includes("Silver Bullet")));
  // If no clear split, use the notes field (backtest imports have "Chart:" in notes)
  const backtestFinal = backtest.length > 0 ? backtest : trades.filter(t => t.notes?.includes("Chart:"));
  const liveFinal = backtest.length > 0 ? live : trades.filter(t => !t.notes?.includes("Chart:"));

  const btStats = computeStats(backtestFinal);
  const liveStats = computeStats(liveFinal);

  // Comparison chart data
  const chartData = [
    { metric: "Win Rate %", backtest: btStats.winRate, live: liveStats.winRate },
    { metric: "Avg R", backtest: btStats.avgR, live: liveStats.avgR },
    { metric: "Profit Factor", backtest: btStats.profitFactor, live: liveStats.profitFactor },
    { metric: "Total R", backtest: btStats.totalR, live: liveStats.totalR },
  ];

  // Execution deficit (the gap between backtest and live)
  const winRateGap = liveStats.winRate - btStats.winRate;
  const avgRGap = liveStats.avgR - btStats.avgR;
  const pfGap = liveStats.profitFactor - btStats.profitFactor;

  return (
    <div className="p-5 md:p-8 max-w-[1200px] mx-auto">
      <PageHeader
        title="Backtest vs Live"
        subtitle="The gap between your backtesting and live trading is your execution deficit."
        icon={<GitCompare className="w-5 h-5" />}
      />

      {backtestFinal.length === 0 && liveFinal.length === 0 ? (
        <div className="edgelog-card p-8 text-center text-[var(--text-3)]">
          No trades yet. Import your backtesting journal via the Import page, then log live trades to see the comparison.
        </div>
      ) : (
        <>
          {/* Execution deficit banner */}
          <div className="edgelog-card p-4 mb-4 border-l-2 border-l-[var(--gold)]">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-[var(--gold)] mt-0.5" />
              <div>
                <h3 className="text-sm font-semibold text-[var(--text-1)] mb-1">Execution Deficit</h3>
                <p className="text-[11px] text-[var(--text-3)] leading-relaxed">
                  This is where real trading diverges from backtesting. A negative gap means you're underperforming your backtest — usually due to psychology, slippage, or hesitation.
                </p>
              </div>
            </div>
          </div>

          {/* Comparison chart */}
          <div className="edgelog-card p-4 mb-4">
            <h3 className="text-sm font-semibold text-[var(--text-1)] mb-3">Side-by-side</h3>
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={chartData} margin={{ top: 10, right: 10, bottom: 0, left: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--rule)" />
                <XAxis dataKey="metric" tick={{ fontSize: 11, fill: "var(--text-3)" }} />
                <YAxis tick={{ fontSize: 11, fill: "var(--text-3)" }} />
                <Tooltip contentStyle={{ background: "var(--bg-2)", border: "1px solid var(--rule)", fontSize: 12 }} />
                <Bar dataKey="backtest" name="Backtest" fill="var(--blue)" radius={[2, 2, 0, 0]} />
                <Bar dataKey="live" name="Live" fill="var(--green)" radius={[2, 2, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* Gap cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
            <GapCard label="Win Rate Gap" value={`${winRateGap > 0 ? "+" : ""}${winRateGap}%`} good={winRateGap >= 0}
              hint={winRateGap >= 0 ? "Live outperforms backtest" : "Live underperforms backtest"} />
            <GapCard label="Avg R Gap" value={`${avgRGap > 0 ? "+" : ""}${avgRGap.toFixed(2)}R`} good={avgRGap >= 0}
              hint={avgRGap >= 0 ? "Live edge is real" : "Live edge is weaker"} />
            <GapCard label="Profit Factor Gap" value={`${pfGap > 0 ? "+" : ""}${pfGap.toFixed(2)}`} good={pfGap >= 0}
              hint={pfGap >= 0 ? "Live risk-adjusted better" : "Live risk-adjusted worse"} />
          </div>

          {/* Detailed stats table */}
          <div className="edgelog-card p-4">
            <h3 className="text-sm font-semibold text-[var(--text-1)] mb-3">Detailed breakdown</h3>
            <div className="grid grid-cols-3 gap-4 text-[12px]">
              <div className="font-bold text-[var(--text-3)] uppercase tracking-wider text-[10px]">Metric</div>
              <div className="font-bold text-[var(--blue)] text-[10px] uppercase tracking-wider">Backtest ({btStats.count})</div>
              <div className="font-bold text-[var(--green)] text-[10px] uppercase tracking-wider">Live ({liveStats.count})</div>
              <StatRow label="Win Rate" bt={`${btStats.winRate}%`} live={`${liveStats.winRate}%`} />
              <StatRow label="Wins / Losses" bt={`${btStats.wins}/${btStats.losses}`} live={`${liveStats.wins}/${liveStats.losses}`} />
              <StatRow label="Total R" bt={fmtR(btStats.totalR)} live={fmtR(liveStats.totalR)} />
              <StatRow label="Avg R / trade" bt={fmtR(btStats.avgR)} live={fmtR(liveStats.avgR)} />
              <StatRow label="Profit Factor" bt={String(btStats.profitFactor)} live={String(liveStats.profitFactor)} />
              <StatRow label="Avg Win" bt={fmtMoney(btStats.avgWin)} live={fmtMoney(liveStats.avgWin)} />
              <StatRow label="Avg Loss" bt={fmtMoney(btStats.avgLoss)} live={fmtMoney(liveStats.avgLoss)} />
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function GapCard({ label, value, good, hint }: { label: string; value: string; good: boolean; hint: string }) {
  return (
    <div className="edgelog-card p-4">
      <p className="text-[10px] uppercase tracking-wider text-[var(--text-3)]">{label}</p>
      <p className={`text-[20px] font-bold font-serif mt-1 ${good ? "text-[var(--green)]" : "text-[var(--red)]"}`}>
        {value}
      </p>
      <p className="text-[10px] text-[var(--text-3)] mt-1">{hint}</p>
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

export default BacktestVsLivePage;
