"use client";

import { useState, useEffect, useMemo } from "react";
import {
 BarChart3, TrendingUp, Clock, Calendar, Brain, Target, Zap,
} from "lucide-react";
import {
 BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid,
 Cell, PieChart, Pie, AreaChart, Area, ReferenceLine,
} from "recharts";
import { PageHeader, PeriodSelector } from "@/components/edgelog/period-selector";
import { PepyLineChart, type PepySeries } from "@/components/edgelog/pepy-line-chart";
import { fmtMoney, fmtPct, fmtMoneyShort } from "@/lib/analytics";

interface AnalyticsData {
 kpis: any;
 equityCurve: any[];
 bySymbol: any[];
 bySession: any[];
 byEmotion: any[];
 bySetup: any[];
 byHour: any[];
 byDayOfWeek: any[];
 distribution: any[];
 rMultipleDistribution: any[];
 directionStats: any;
 riskMetrics: any;
 tagMatrix: any[];
 totalTrades: number;
}

export function AnalyticsPage() {
 const [days, setDays] = useState(30);
 const [data, setData] = useState<AnalyticsData | null>(null);
 const [loading, setLoading] = useState(true);

 useEffect(() => {
  (async () => {
   setLoading(true);
   try {
    const r = await fetch(`/api/edgelog/analytics?days=${days}`);
    const j = await r.json();
    setData(j);
   } finally {
    setLoading(false);
   }
  })();
 }, [days]);

 if (loading || !data) {
  return (
   <div className="p-8 max-w-[1600px] mx-auto">
    <div className="skeleton h-32 mb-6"></div>
    <div className="skeleton h-[400px] mb-6"></div>
    <div className="grid grid-cols-2 gap-4">
     <div className="skeleton h-[300px]"></div>
     <div className="skeleton h-[300px]"></div>
    </div>
   </div>
  );
 }

 return (
  <div className="p-5 md:p-8 max-w-[1600px] mx-auto">
   <PageHeader
    title="Analytics"
    subtitle={`${data.totalTrades} trades · last ${days === 0 ? "all time" : `${days} days`}`}
    icon={<BarChart3 className="w-5 h-5" />}
    right={<PeriodSelector value={days} onChange={setDays} />}
   />

   {/* Risk metrics */}
   <div className="edgelog-card p-5 mb-6">
    <div className="flex items-center gap-2 mb-4">
     <Zap className="w-4 h-4 text-[var(--gold)]" />
     <h3 className="text-[15px] font-semibold" style={{ fontFamily: "var(--font-newsreader)" }}>
      Risk Metrics
     </h3>
    </div>
    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
     <RiskCard
      label="Risk of Ruin"
      value={`${(data?.riskMetrics?.riskOfRuin ?? 0).toFixed(2)}%`}
      subtext="20-unit bankroll"
      tone={(data?.riskMetrics?.riskOfRuin ?? 0) < 1 ? "profit" : (data?.riskMetrics?.riskOfRuin ?? 0) < 5 ? "attention" : "loss"}
     />
     <RiskCard
      label="Kelly Criterion"
      value={`${(data?.riskMetrics?.kelly ?? 0).toFixed(1)}%`}
      subtext="Optimal position size"
      tone={(data?.riskMetrics?.kelly ?? 0) > 0 ? "profit" : "loss"}
     />
     <RiskCard
      label="Sharpe Ratio"
      value={(data?.riskMetrics?.sharpe ?? 0).toFixed(2)}
      subtext="Risk-adjusted return"
      tone={(data?.riskMetrics?.sharpe ?? 0) > 1 ? "profit" : (data?.riskMetrics?.sharpe ?? 0) > 0 ? "attention" : "loss"}
     />
     <RiskCard
      label="Sortino Ratio"
      value={(data?.riskMetrics?.sortino ?? 0).toFixed(2)}
      subtext="Downside-adjusted"
      tone={(data?.riskMetrics?.sortino ?? 0) > 1 ? "profit" : (data?.riskMetrics?.sortino ?? 0) > 0 ? "attention" : "loss"}
     />
    </div>
   </div>

   {/* pepy.tech-style trend chart — Cumulative P&L by Top Symbols */}
   <div className="mb-6">
    <PepyBySymbolChart equityCurve={data.equityCurve} bySymbol={data.bySymbol} days={days} setDays={setDays} />
   </div>

   {/* P&L Distribution + R-multiple Distribution (side by side on lg) */}
   <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-6">
    {/* P&L Distribution */}
    <div className="edgelog-card p-5">
     <div className="flex items-center gap-2 mb-4">
      <BarChart3 className="w-4 h-4 text-[var(--green)]" />
      <h3 className="text-[15px] font-semibold" style={{ fontFamily: "var(--font-newsreader)" }}>
       P&L Distribution
      </h3>
     </div>
     <div className="h-[280px]">
      <ResponsiveContainer width="100%" height="100%">
       <BarChart data={data.distribution} margin={{ top: 10, right: 10, bottom: 0, left: 0 }}>
        <CartesianGrid strokeDasharray="3 6" stroke="var(--rule)" vertical={false} />
        <XAxis
         dataKey="range"
         tick={{ fontSize: 9, fill: "var(--text-3)", fontFamily: 'var(--font-geist-mono)' }}
         tickLine={false}
         axisLine={false}
         angle={-30}
         textAnchor="end"
         height={50}
        />
        <YAxis
         tick={{ fontSize: 10, fill: "var(--text-3)", fontFamily: 'var(--font-geist-mono)' }}
         tickLine={false}
         axisLine={false}
         width={40}
        />
        <Tooltip
         contentStyle={{
          background: "var(--bg-3)", border: "1px solid var(--rule)", borderRadius: 0,
          fontSize: 11, fontFamily: 'var(--font-geist-mono)',
         }}
         labelStyle={{ color: "var(--text-2)" }}
         itemStyle={{ color: "var(--text-1)" }}
         formatter={(v: number) => [`${v} trades`, "Count"]}
        />
        <Bar dataKey="count" radius={[0, 0, 0, 0]}>
         {data.distribution.map((d, i) => (
          <Cell key={i} fill={d.hi <= 0 ? "var(--red)" : d.lo >= 0 ? "var(--green)" : "var(--gold)"} />
         ))}
        </Bar>
       </BarChart>
      </ResponsiveContainer>
     </div>
    </div>

    {/* R-multiple Distribution (BATCH-EDGELOG-UX) */}
    <div className="edgelog-card p-5">
     <div className="flex items-center gap-2 mb-4">
      <Target className="w-4 h-4 text-[var(--purple)]" />
      <h3 className="text-[15px] font-semibold" style={{ fontFamily: "var(--font-newsreader)" }}>
       R-Multiple Distribution
      </h3>
      <span className="text-[10px] text-[var(--text-3)] font-serif ml-auto">
       {data.rMultipleDistribution.reduce((s: number, b: any) => s + (b.count || 0), 0)} rated trades
      </span>
     </div>
     <div className="h-[280px]">
      <ResponsiveContainer width="100%" height="100%">
       <BarChart data={data.rMultipleDistribution} margin={{ top: 10, right: 10, bottom: 0, left: 0 }}>
        <CartesianGrid strokeDasharray="3 6" stroke="var(--rule)" vertical={false} />
        <XAxis
         dataKey="range"
         tick={{ fontSize: 10, fill: "var(--text-3)", fontFamily: 'var(--font-geist-mono)' }}
         tickLine={false}
         axisLine={false}
         angle={-20}
         textAnchor="end"
         height={50}
        />
        <YAxis
         tick={{ fontSize: 10, fill: "var(--text-3)", fontFamily: 'var(--font-geist-mono)' }}
         tickLine={false}
         axisLine={false}
         width={40}
         allowDecimals={false}
        />
        <Tooltip
         contentStyle={{
          background: "var(--bg-3)", border: "1px solid var(--rule)", borderRadius: 0,
          fontSize: 11, fontFamily: 'var(--font-geist-mono)',
         }}
         labelStyle={{ color: "var(--text-2)" }}
         itemStyle={{ color: "var(--text-1)" }}
         formatter={(v: number) => [`${v} trades`, "Count"]}
        />
        {/* Zero reference line — R=0 is breakeven */}
        {/* Buckets are categorical (range strings) so a ReferenceLine won't
            land on R=0 cleanly; skip it. The colored bars already encode
            red (negative R) vs green (positive R). */}
        <Bar dataKey="count" radius={[0, 0, 0, 0]}>
         {data.rMultipleDistribution.map((d: any, i: number) => (
          <Cell key={i} fill={d.hi <= 0 ? "var(--red)" : d.lo >= 0 ? "var(--green)" : "var(--gold)"} />
         ))}
        </Bar>
       </BarChart>
      </ResponsiveContainer>
     </div>
    </div>
   </div>

   {/* By symbol */}
   <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-6">
    <div className="edgelog-card p-5">
     <div className="flex items-center gap-2 mb-4">
      <TrendingUp className="w-4 h-4 text-[var(--green)]" />
      <h3 className="text-[15px] font-semibold" style={{ fontFamily: "var(--font-newsreader)" }}>
       P&L by Symbol
      </h3>
     </div>
     <div className="h-[280px]">
      <ResponsiveContainer width="100%" height="100%">
       <BarChart data={data.bySymbol.slice(0, 8)} layout="vertical" margin={{ left: 20, right: 20 }}>
        <CartesianGrid strokeDasharray="3 6" stroke="var(--rule)" horizontal={false} />
        <XAxis
         type="number"
         tick={{ fontSize: 10, fill: "var(--text-3)", fontFamily: 'var(--font-geist-mono)' }}
         tickLine={false} axisLine={false}
         tickFormatter={(v) => `$${(v / 1000).toFixed(1)}k`}
        />
        <YAxis
         type="category"
         dataKey="key"
         tick={{ fontSize: 10, fill: "var(--text-2)", fontFamily: 'var(--font-geist-mono)' }}
         tickLine={false} axisLine={false}
         width={70}
        />
        <Tooltip
         contentStyle={{
          background: "var(--bg-3)", border: "1px solid var(--rule)", borderRadius: 0,
          fontSize: 11, fontFamily: 'var(--font-geist-mono)',
         }}
         formatter={(v: number) => [fmtMoney(v, true), "P&L"]}
        />
        <ReferenceLine x={0} stroke="var(--text-4)" />
        <Bar dataKey="pnl" radius={[0, 0, 0, 0]}>
         {data.bySymbol.slice(0, 8).map((d, i) => (
          <Cell key={i} fill={d.pnl >= 0 ? "var(--green)" : "var(--red)"} />
         ))}
        </Bar>
       </BarChart>
      </ResponsiveContainer>
     </div>
    </div>

    {/* By Session */}
    <div className="edgelog-card p-5">
     <div className="flex items-center gap-2 mb-4">
      <Clock className="w-4 h-4 text-[var(--blue)]" />
      <h3 className="text-[15px] font-semibold" style={{ fontFamily: "var(--font-newsreader)" }}>
       P&L by Session
      </h3>
     </div>
     <div className="space-y-3 mt-6">
      {data.bySession.filter(s => s.key).map(s => {
       const isWin = s.pnl >= 0;
       const maxPnl = Math.max(...data.bySession.map(x => Math.abs(x.pnl)), 1);
       return (
        <div key={s.key} className="space-y-1.5">
         <div className="flex items-center justify-between text-[12px]">
          <span className="font-medium">{s.key}</span>
          <div className="flex items-center gap-3 font-serif">
           <span className="text-[11px] text-[var(--text-3)]">{s.trades} trades</span>
           <span className="text-[11px] text-[var(--text-2)]">{fmtPct(s.winRate, 0)} win</span>
           <span className={`font-semibold ${isWin ? "text-profit" : "text-loss"}`}>{fmtMoney(s.pnl, true)}</span>
          </div>
         </div>
         <div className="h-2 bg-[var(--bg-3)] rounded-full overflow-hidden flex">
          {isWin ? (
           <div className="h-full bg-[var(--green)] rounded-full" style={{ width: `${(Math.abs(s.pnl) / maxPnl) * 100}%` }}></div>
          ) : (
           <div className="h-full bg-[var(--red)] rounded-full" style={{ width: `${(Math.abs(s.pnl) / maxPnl) * 100}%` }}></div>
          )}
         </div>
        </div>
       );
      })}
     </div>
    </div>
   </div>

   {/* By Hour & Day of Week */}
   <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-6">
    <div className="edgelog-card p-5">
     <div className="flex items-center gap-2 mb-4">
      <Clock className="w-4 h-4 text-[var(--gold)]" />
      <h3 className="text-[15px] font-semibold" style={{ fontFamily: "var(--font-newsreader)" }}>
       P&L by Hour of Day (UTC)
      </h3>
     </div>
     <div className="h-[240px]">
      <ResponsiveContainer width="100%" height="100%">
       <BarChart data={data.byHour} margin={{ top: 10, right: 10, bottom: 0, left: 0 }}>
        <CartesianGrid strokeDasharray="3 6" stroke="var(--rule)" vertical={false} />
        <XAxis
         dataKey="key"
         tick={{ fontSize: 9, fill: "var(--text-3)", fontFamily: 'var(--font-geist-mono)' }}
         tickLine={false} axisLine={false}
         interval={1}
        />
        <YAxis
         tick={{ fontSize: 10, fill: "var(--text-3)", fontFamily: 'var(--font-geist-mono)' }}
         tickLine={false} axisLine={false}
         width={45}
         tickFormatter={(v) => `$${(v / 1000).toFixed(0)}k`}
        />
        <Tooltip
         contentStyle={{
          background: "var(--bg-3)", border: "1px solid var(--rule)", borderRadius: 0,
          fontSize: 11, fontFamily: 'var(--font-geist-mono)',
         }}
         formatter={(v: number) => [fmtMoney(v, true), "P&L"]}
        />
        <ReferenceLine y={0} stroke="var(--text-4)" />
        <Bar dataKey="pnl" radius={[0, 0, 0, 0]}>
         {data.byHour.map((d, i) => (
          <Cell key={i} fill={d.pnl >= 0 ? "var(--green)" : "var(--red)"} />
         ))}
        </Bar>
       </BarChart>
      </ResponsiveContainer>
     </div>
    </div>

    <div className="edgelog-card p-5">
     <div className="flex items-center gap-2 mb-4">
      <Calendar className="w-4 h-4 text-[var(--purple)]" />
      <h3 className="text-[15px] font-semibold" style={{ fontFamily: "var(--font-newsreader)" }}>
       P&L by Day of Week
      </h3>
     </div>
     <div className="h-[240px]">
      <ResponsiveContainer width="100%" height="100%">
       <BarChart data={data.byDayOfWeek} margin={{ top: 10, right: 10, bottom: 0, left: 0 }}>
        <CartesianGrid strokeDasharray="3 6" stroke="var(--rule)" vertical={false} />
        <XAxis
         dataKey="key"
         tick={{ fontSize: 11, fill: "var(--text-2)", fontFamily: 'var(--font-geist-mono)' }}
         tickLine={false} axisLine={false}
        />
        <YAxis
         tick={{ fontSize: 10, fill: "var(--text-3)", fontFamily: 'var(--font-geist-mono)' }}
         tickLine={false} axisLine={false}
         width={45}
         tickFormatter={(v) => `$${(v / 1000).toFixed(0)}k`}
        />
        <Tooltip
         contentStyle={{
          background: "var(--bg-3)", border: "1px solid var(--rule)", borderRadius: 0,
          fontSize: 11, fontFamily: 'var(--font-geist-mono)',
         }}
         formatter={(v: number) => [fmtMoney(v, true), "P&L"]}
        />
        <ReferenceLine y={0} stroke="var(--text-4)" />
        <Bar dataKey="pnl" radius={[0, 0, 0, 0]}>
         {data.byDayOfWeek.map((d, i) => (
          <Cell key={i} fill={d.pnl >= 0 ? "var(--purple)" : "var(--red)"} />
         ))}
        </Bar>
       </BarChart>
      </ResponsiveContainer>
     </div>
    </div>
   </div>

   {/* Psychology: by Emotion & Setup */}
   <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-6">
    <div className="edgelog-card p-5">
     <div className="flex items-center gap-2 mb-4">
      <Brain className="w-4 h-4 text-[var(--gold)]" />
      <h3 className="text-[15px] font-semibold" style={{ fontFamily: "var(--font-newsreader)" }}>
       Psychology — Performance by Emotion
      </h3>
     </div>
     <div className="space-y-3">
      {data.byEmotion.filter(s => s.key).map(s => {
       const isWin = s.pnl >= 0;
       const isBadEmotion = ["Tilt", "Revenge", "FOMO", "Anxious"].includes(s.key);
       const maxPnl = Math.max(...data.byEmotion.map(x => Math.abs(x.pnl)), 1);
       return (
        <div key={s.key} className="space-y-1.5">
         <div className="flex items-center justify-between text-[12px]">
          <span className="font-medium flex items-center gap-2">
           {isBadEmotion && <span className="w-1.5 h-1.5 rounded-full bg-[var(--red)]"></span>}
           {s.key}
          </span>
          <div className="flex items-center gap-3 font-serif">
           <span className="text-[11px] text-[var(--text-3)]">{s.trades}</span>
           <span className="text-[11px] text-[var(--text-2)]">{fmtPct(s.winRate, 0)}</span>
           <span className={`font-semibold w-20 text-right ${isWin ? "text-profit" : "text-loss"}`}>{fmtMoney(s.pnl, true)}</span>
          </div>
         </div>
         <div className="h-2 bg-[var(--bg-3)] rounded-full overflow-hidden">
          <div
           className="h-full rounded-full"
           style={{
            width: `${(Math.abs(s.pnl) / maxPnl) * 100}%`,
            background: isWin ? "var(--green)" : "var(--red)",
           }}
          />
         </div>
        </div>
       );
      })}
     </div>
    </div>

    <div className="edgelog-card p-5">
     <div className="flex items-center gap-2 mb-4">
      <Target className="w-4 h-4 text-[var(--green)]" />
      <h3 className="text-[15px] font-semibold" style={{ fontFamily: "var(--font-newsreader)" }}>
       Strategy Performance
      </h3>
     </div>
     <div className="space-y-2.5 max-h-[320px] overflow-y-auto pr-2">
      {data.bySetup.filter(s => s.key).map(s => {
       const isWin = s.pnl >= 0;
       return (
        <div key={s.key} className="p-3 bg-[var(--bg-3)] border border-[var(--rule)]">
         <div className="flex items-center justify-between mb-1">
          <span className="text-[12px] font-semibold">{s.key}</span>
          <span className={`text-[12px] font-serif font-semibold ${isWin ? "text-profit" : "text-loss"}`}>
           {fmtMoney(s.pnl, true)}
          </span>
         </div>
         <div className="flex items-center gap-3 text-[10px] font-serif text-[var(--text-3)]">
          <span>{s.trades} trades</span>
          <span>·</span>
          <span>{fmtPct(s.winRate, 0)} win</span>
          <span>·</span>
          <span className={(s.avgR ?? 0) >= 0 ? "text-profit" : "text-loss"}>{(s.avgR ?? 0) >= 0 ? "+" : ""}{(s.avgR ?? 0).toFixed(2)}R avg</span>
         </div>
        </div>
       );
      })}
     </div>
    </div>
   </div>

   {/* Tag matrix */}
   {data.tagMatrix.length > 0 && (
    <div className="edgelog-card p-5">
     <div className="flex items-center gap-2 mb-4">
      <Brain className="w-4 h-4 text-[var(--purple)]" />
      <h3 className="text-[15px] font-semibold" style={{ fontFamily: "var(--font-newsreader)" }}>
       Tag Performance Matrix
      </h3>
     </div>
     <div className="overflow-x-auto">
      <table className="w-full text-[12px]">
       <thead>
        <tr className="border-b border-[var(--rule)]">
         <th className="text-left py-2 px-3 label-mono">Tag</th>
         <th className="text-right py-2 px-3 label-mono">Trades</th>
         <th className="text-right py-2 px-3 label-mono">Win Rate</th>
         <th className="text-right py-2 px-3 label-mono">Avg R</th>
         <th className="text-right py-2 px-3 label-mono">P&L</th>
        </tr>
       </thead>
       <tbody>
        {data.tagMatrix.map(t => {
         const isWin = t.pnl >= 0;
         return (
          <tr key={t.tag} className="border-b border-[var(--border-soft)]">
           <td className="py-2.5 px-3">
            <span className="pill bg-[var(--blue-soft)] text-[var(--blue)]">{t.tag}</span>
           </td>
           <td className="py-2.5 px-3 text-right font-serif">{t.trades}</td>
           <td className="py-2.5 px-3 text-right font-serif">{fmtPct(t.winRate, 0)}</td>
           <td className={`py-2.5 px-3 text-right font-serif ${t.avgR >= 0 ? "text-profit" : "text-loss"}`}>
            {(t.avgR ?? 0) >= 0 ? "+" : ""}{(t.avgR ?? 0).toFixed(2)}
           </td>
           <td className={`py-2.5 px-3 text-right font-serif font-semibold ${isWin ? "text-profit" : "text-loss"}`}>
            {fmtMoney(t.pnl, true)}
           </td>
          </tr>
         );
        })}
       </tbody>
      </table>
     </div>
    </div>
   )}
  </div>
 );
}

function RiskCard({
 label, value, subtext, tone,
}: {
 label: string;
 value: string;
 subtext: string;
 tone: "profit" | "loss" | "attention";
}) {
 const color = {
  profit: "var(--green)",
  loss: "var(--red)",
  attention: "var(--gold)",
 }[tone];
 return (
  <div className="text-center p-4 bg-[var(--bg-3)] border border-[var(--rule)]">
   <div className="label-mono mb-2">{label}</div>
   <div className="text-[24px] font-bold font-serif" style={{ color }}>
    {value}
   </div>
   <div className="text-[10px] text-[var(--text-3)] font-serif mt-1">{subtext}</div>
  </div>
 );
}

/**
 * pepy.tech-inspired multi-series line chart for Analytics.
 * Shows Equity + Peak + Drawdown over time with toggleable series chips
 * and time-range tabs (7D / 14D / 30D / 90D / 6M / All).
 */
function PepyBySymbolChart({
 equityCurve,
 bySymbol,
 days,
 setDays,
}: {
 equityCurve: any[];
 bySymbol: any[];
 days: number;
 setDays: (d: number) => void;
}) {
 const series: PepySeries[] = useMemo(() => {
  const pts = equityCurve.map((e) => ({ t: new Date(e.date).getTime(), equity: e.equity, peak: e.peak }));
  return [
   {
    id: "equity",
    label: "Equity",
    color: "var(--green)",
    points: pts.map(p => ({ t: p.t, v: p.equity })),
   },
   {
    id: "peak",
    label: "Peak",
    color: "var(--purple)",
    points: pts.map(p => ({ t: p.t, v: p.peak })),
   },
   {
    id: "drawdown",
    label: "Drawdown",
    color: "var(--red)",
    points: pts.map(p => ({ t: p.t, v: p.equity - p.peak })),
   },
  ];
 }, [equityCurve]);

 return (
  <PepyLineChart
   series={series}
   height={340}
   yFormat={(v) => fmtMoneyShort(v)}
   xFormat={(t) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "2-digit" })}
   hoverDecimals={2}
   title="Performance Trends"
   subtitle="Equity · Peak · Drawdown — toggle chips to isolate"
   tabs={[
    { id: "7", label: "7D" },
    { id: "14", label: "14D" },
    { id: "30", label: "30D" },
    { id: "90", label: "90D" },
    { id: "180", label: "6M" },
    { id: "0", label: "All" },
   ]}
   activeTab={String(days)}
   onTabChange={(id) => setDays(parseInt(id))}
  />
 );
}


export default AnalyticsPage;
