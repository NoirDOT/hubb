"use client";

import { useEffect, useState } from "react";
import { BarChart3, Flame, TrendingUp } from "lucide-react";
import { PageHeader } from "@/components/edgelog/period-selector";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell,
  ScatterChart, Scatter, ZAxis, ReferenceDot,
} from "recharts";
import { fmtMoney, fmtR } from "@/lib/analytics";

interface Trade {
  id: string; symbol: string; direction: string; netProfit: number | null;
  rMultiple: number | null; status: string; session: string | null; openTime: string;
}

const SESSIONS = ["London", "New York", "Asia", "Sydney"];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"];

export function AdvancedAnalyticsPage() {
  const [confluence, setConfluence] = useState<any[]>([]);
  const [trades, setTrades] = useState<Trade[]>([]);
  const [events, setEvents] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      fetch("/api/edgelog/confluence-analytics").then(r => r.json()).catch(() => ({ data: [] })),
      fetch("/api/edgelog/trades?limit=500&status=closed").then(r => r.json()).catch(() => ({ trades: [] })),
      fetch("/api/edgelog/demons").then(r => r.json()).catch(() => ({ demons: [] })),
    ]).then(([conf, tr, dm]) => {
      setConfluence(conf.data || []);
      setTrades(tr.trades || []);
      setEvents((dm.demons || []).filter((d: any) => d.count > 0).map((d: any) => ({
        time: d.lastSeen, type: "demon", label: d.name, color: "#ef4444",
      })));
      setLoading(false);
    });
  }, []);

  if (loading) return <div className="p-8 text-center text-[var(--text-3)]">Loading…</div>;

  // ── Heatmap data: sessions × days ──
  const heatmap: { session: string; day: string; winRate: number; totalR: number; count: number }[] = [];
  for (const session of SESSIONS) {
    for (const day of DAYS) {
      const dayTrades = trades.filter(t => {
        if (t.session !== session) return false;
        const d = new Date(t.openTime).getUTCDay();
        return (d === 1 && day === "Mon") || (d === 2 && day === "Tue") || (d === 3 && day === "Wed") ||
               (d === 4 && day === "Thu") || (d === 5 && day === "Fri");
      });
      const wins = dayTrades.filter(t => (t.netProfit ?? 0) > 0).length;
      const totalR = dayTrades.reduce((s, t) => s + (t.rMultiple ?? 0), 0);
      heatmap.push({
        session, day,
        winRate: dayTrades.length ? Math.round((wins / dayTrades.length) * 100) : 0,
        totalR: Math.round(totalR * 100) / 100,
        count: dayTrades.length,
      });
    }
  }

  // ── Equity curve with event annotations ──
  // Compute cumulative equity using reduce (no mutable let in render)
  const equityData = [...trades].reverse().reduce<{ equity: number; data: any[] }>(
    (acc, t) => {
      acc.equity += t.netProfit ?? 0;
      acc.data.push({
        trade: t.symbol,
        equity: Math.round(acc.equity),
        time: t.openTime,
        r: t.rMultiple,
      });
      return acc;
    },
    { equity: 10000, data: [] }
  ).data;

  return (
    <div className="p-5 md:p-8 max-w-[1400px] mx-auto">
      <PageHeader
        title="Advanced Analytics"
        subtitle="Confluence scoring · Session heatmap · Annotated equity curve"
        icon={<BarChart3 className="w-5 h-5" />}
      />

      {/* ── #1 Confluence scoring ── */}
      <div className="edgelog-card p-4 mb-4">
        <h3 className="text-sm font-semibold text-[var(--text-1)] mb-1 flex items-center gap-2">
          <TrendingUp className="w-4 h-4 text-[var(--green)]" />
          Confluence Score vs Win Rate
        </h3>
        <p className="text-[11px] text-[var(--text-3)] mb-3">
          How many of the 5 JeaFx criteria were met. Higher score = higher win rate = your edge is real.
        </p>
        {confluence.length === 0 ? (
          <p className="text-[11px] text-[var(--text-3)] italic py-4 text-center">
            No confluence-scored trades yet. Log trades with the confluence checkboxes to see this chart.
          </p>
        ) : (
          <ResponsiveContainer width="100%" height={250}>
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
        {confluence.length > 0 && (
          <div className="grid grid-cols-6 gap-1 mt-2 text-[10px] font-mono">
            {confluence.map(c => (
              <div key={c.score} className="text-center p-1 bg-[var(--bg-3)]">
                <div className="text-[var(--text-3)]">{c.score}/5</div>
                <div className="text-[var(--text-1)]">{c.winRate}%</div>
                <div className={c.totalR >= 0 ? "text-[var(--green)]" : "text-[var(--red)]"}>{fmtR(c.totalR)}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ── #4 Session × Day heatmap ── */}
      <div className="edgelog-card p-4 mb-4">
        <h3 className="text-sm font-semibold text-[var(--text-1)] mb-1">Session × Day of Week Heatmap</h3>
        <p className="text-[11px] text-[var(--text-3)] mb-3">
          Your win rate in each session/day slot. Stop trading your losing slots.
        </p>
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
                    if (!cell || cell.count === 0) {
                      return <td key={day} className="p-2 text-center text-[var(--text-4)]">—</td>;
                    }
                    const bg = cell.winRate >= 60 ? "rgba(16,185,129,0.2)" : cell.winRate >= 40 ? "rgba(245,158,11,0.2)" : "rgba(239,68,68,0.2)";
                    return (
                      <td key={day} className="p-2 text-center" style={{ background: bg }}>
                        <div className="text-[var(--text-1)] font-bold">{cell.winRate}%</div>
                        <div className={cell.totalR >= 0 ? "text-[var(--green)] text-[9px]" : "text-[var(--red)] text-[9px]"}>
                          {cell.totalR > 0 ? "+" : ""}{cell.totalR}R
                        </div>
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

      {/* ── #6 Annotated equity curve ── */}
      <div className="edgelog-card p-4 mb-4">
        <h3 className="text-sm font-semibold text-[var(--text-1)] mb-1 flex items-center gap-2">
          <Flame className="w-4 h-4 text-[var(--gold)]" />
          Equity Curve with Event Annotations
        </h3>
        <p className="text-[11px] text-[var(--text-3)] mb-3">
          Red dots = demon bumps. See how your drawdowns cluster after behavior spikes.
        </p>
        {equityData.length === 0 ? (
          <p className="text-[11px] text-[var(--text-3)] italic py-4 text-center">No closed trades yet.</p>
        ) : (
          <ResponsiveContainer width="100%" height={300}>
            <ScatterChart margin={{ top: 10, right: 10, bottom: 0, left: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--rule)" />
              <XAxis dataKey="time" tickFormatter={t => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" })} tick={{ fontSize: 10, fill: "var(--text-3)" }} />
              <YAxis tick={{ fontSize: 10, fill: "var(--text-3)" }} domain={["auto", "auto"]} />
              <ZAxis range={[20, 20]} />
              <Tooltip contentStyle={{ background: "var(--bg-2)", border: "1px solid var(--rule)", fontSize: 12 }} />
              <Scatter data={equityData} dataKey="equity" fill="var(--green)" line={{ stroke: "var(--green)" }} />
            </ScatterChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
}

export default AdvancedAnalyticsPage;
