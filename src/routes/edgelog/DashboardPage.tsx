"use client";

import { useState, useEffect, useRef } from "react";
import {
  DollarSign, Target, Activity, Gauge, TrendingUp, TrendingDown,
  Flame, Zap, Award, ArrowUpRight, Play,
} from "lucide-react";
import {
  PieChart, Pie, Cell, RadarChart, Radar, PolarGrid,
  PolarAngleAxis, PolarRadiusAxis, ResponsiveContainer,
} from "recharts";
import { KpiCard } from "@/components/edgelog/kpi-card";
import { PeriodSelector, PageHeader } from "@/components/edgelog/period-selector";
import { fmtMoney, fmtPct, fmtMoneyShort } from "@/lib/analytics";
import { WeeklyReview } from "@/routes/edgelog/WeeklyReview";
import { ProcessWidgets } from "@/components/edgelog/process-widgets";

/* Local type — mirrors the Trading Journal's PageId union (kept verbatim so the
   original onNavigate logic remains intact when this page is hosted by the
   EdgeLog dispatcher without a parent navigation handler). */
type PageId = "dashboard" | "trades" | "replay" | "analytics" | "calendar" | "playbooks" | "notes" | "import" | "coach";

/* ── types ──────────────────────────────────────────────────── */

interface EquityPoint {
  date: string;
  index: number;
  equity: number;
  peak: number;
  drawdown: number;
  pnl: number;
}

/* A closed trade row from /api/edgelog/trades — only the fields the
   EquityCurveChart's trade-annotation tooltip needs. */
interface ClosedTrade {
  id?: string;
  symbol?: string;
  direction?: string; // "buy" | "sell"
  netProfit?: number | null;
  rMultiple?: number | null;
  closeTime?: string | null;
  openTime?: string | null;
  status?: string;
}

interface AnalyticsData {
  kpis: any;
  equityCurve: EquityPoint[];
  sparkline: number[];
  pctChange: number;
  directionStats: any;
  riskMetrics: any;
  bySymbol: any[];
  bySession: any[];
  byEmotion: any[];
  bySetup: any[];
  byHour: any[];
  byDayOfWeek: any[];
  totalTrades: number;
}

/* ── Period tabs config ─────────────────────────────────────── */

const PERIOD_TABS = [
  { id: "7",   label: "7D" },
  { id: "14",  label: "14D" },
  { id: "30",  label: "30D" },
  { id: "90",  label: "90D" },
  { id: "180", label: "6M" },
  { id: "0",   label: "All" },
];

/* ── Equity Curve Chart ─────────────────────────────────────── */

function EquityCurveChart({
  data,
  days,
  onDaysChange,
  closedTrades,
}: {
  data: EquityPoint[];
  days: number;
  onDaysChange: (d: number) => void;
  closedTrades?: ClosedTrade[];
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [dims, setDims] = useState({ w: 700, h: 320 });
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [series, setSeries] = useState<"equity" | "peak" | "drawdown">("equity");

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const { width } = entries[0].contentRect;
      setDims({ w: Math.floor(width), h: 320 });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  if (!data || data.length === 0) {
    return (
      <div className="edgelog-card p-5">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-[15px] font-semibold" style={{ fontFamily: "var(--font-newsreader)" }}>
              Equity Curve
            </h3>
            <p className="text-[11px] text-[var(--text-3)] mt-0.5">
              Cumulative P&L over time
            </p>
          </div>
          <div className="flex gap-1">
            {PERIOD_TABS.map(tab => (
              <button
                key={tab.id}
                onClick={() => onDaysChange(parseInt(tab.id))}
                className={`px-3 py-1 text-[10px] font-serif uppercase tracking-wider transition ${
                  String(days) === tab.id
                    ? "bg-[var(--green)] text-white"
                    : "bg-[var(--bg-3)] text-[var(--text-3)] hover:bg-[var(--bg-4)]"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center justify-center h-[260px] text-[var(--text-3)] text-[12px]">
          No closed trades yet — import trades to see your equity curve
        </div>
      </div>
    );
  }

  const PAD = { top: 20, right: 65, bottom: 30, left: 10 };
  const w = dims.w - PAD.left - PAD.right;
  const h = dims.h - PAD.top - PAD.bottom;

  const getValues = (): number[] => {
    if (series === "drawdown") return data.map(d => -d.drawdown);
    if (series === "peak") return data.map(d => d.peak);
    return data.map(d => d.equity);
  };

  const values = getValues();
  const vMin = Math.min(...values, 0);
  const vMax = Math.max(...values);
  const vRange = vMax - vMin || 1;
  const vPad = vRange * 0.08;
  const yMin = vMin - vPad;
  const yMax = vMax + vPad;
  const yRange = yMax - yMin;

  const xScale = (i: number) => PAD.left + (i / (data.length - 1)) * w;
  const yScale = (v: number) => PAD.top + h * (1 - (v - yMin) / yRange);

  const linePoints = data.map((d, i) => `${xScale(i)},${yScale(values[i])}`).join(" ");
  const areaPoints =
    `${xScale(0)},${yScale(0)} ` +
    data.map((d, i) => `${xScale(i)},${yScale(values[i])}`).join(" ") +
    ` ${xScale(data.length - 1)},${yScale(0)}`;

  const gridLines = 5;
  const yTicks = Array.from({ length: gridLines + 1 }, (_, i) => {
    const frac = i / gridLines;
    const val = yMax - frac * yRange;
    return { val, y: yScale(val) };
  });

  const xLabelCount = Math.min(7, data.length);
  const xStep = Math.max(1, Math.floor(data.length / xLabelCount));

  const fmtVal = (v: number) => {
    if (Math.abs(v) >= 10000) return `$${(v / 1000).toFixed(1)}k`;
    if (Math.abs(v) >= 1000) return `$${(v / 1000).toFixed(2)}k`;
    return `$${v.toFixed(0)}`;
  };

  const seriesColor =
    series === "drawdown" ? "var(--red)" : series === "peak" ? "var(--purple)" : "var(--green)";

  return (
    <div className="edgelog-card p-5">
      <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
        <div>
          <h3 className="text-[15px] font-semibold" style={{ fontFamily: "var(--font-newsreader)" }}>
            Equity Curve
          </h3>
          <p className="text-[11px] text-[var(--text-3)] mt-0.5">
            Cumulative P&L · Peak · Drawdown — click chips to toggle
          </p>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          {/* Series toggles */}
          <div className="flex gap-1">
            {(["equity", "peak", "drawdown"] as const).map(s => (
              <button
                key={s}
                onClick={() => setSeries(s)}
                className={`px-3 py-1 text-[10px] font-serif uppercase tracking-wider transition ${
                  series === s
                    ? "bg-[var(--green)] text-white"
                    : "bg-[var(--bg-3)] text-[var(--text-3)] hover:bg-[var(--bg-4)]"
                }`}
              >
                {s}
              </button>
            ))}
          </div>
          {/* Period tabs */}
          <div className="w-px h-5 bg-[var(--rule)]" />
          <div className="flex gap-1">
            {PERIOD_TABS.map(tab => (
              <button
                key={tab.id}
                onClick={() => onDaysChange(parseInt(tab.id))}
                className={`px-3 py-1 text-[10px] font-serif uppercase tracking-wider transition ${
                  String(days) === tab.id
                    ? "bg-[var(--green)] text-white"
                    : "bg-[var(--bg-3)] text-[var(--text-3)] hover:bg-[var(--bg-4)]"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div ref={containerRef}>
        <svg
          width={dims.w}
          height={dims.h}
          viewBox={`0 0 ${dims.w} ${dims.h}`}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const x = e.clientX - rect.left;
            const idx = Math.round(((x - PAD.left) / w) * (data.length - 1));
            setHoverIdx(idx >= 0 && idx < data.length ? idx : null);
          }}
          onMouseLeave={() => setHoverIdx(null)}
          className="cursor-crosshair"
        >
          {/* Grid */}
          {yTicks.map((tick, i) => (
            <g key={i}>
              <line
                x1={PAD.left} y1={tick.y} x2={PAD.left + w} y2={tick.y}
                stroke="var(--rule)" strokeWidth={0.5} strokeDasharray="3,3"
              />
              <text x={PAD.left + w + 6} y={tick.y + 3} fill="var(--text-3)" fontSize={9} fontFamily="monospace">
                {fmtVal(tick.val)}
              </text>
            </g>
          ))}

          {/* Zero line */}
          {yMin < 0 && yMax > 0 && (
            <line x1={PAD.left} y1={yScale(0)} x2={PAD.left + w} y2={yScale(0)}
              stroke="var(--text-3)" strokeWidth={0.8} />
          )}

          {/* Area */}
          <polygon points={areaPoints} fill={seriesColor} opacity={0.07} />

          {/* Line */}
          <polyline fill="none" stroke={seriesColor} strokeWidth={2} points={linePoints} strokeLinejoin="round" />

          {/* Sparse dots */}
          {data.filter((_, i) => i % Math.max(1, Math.floor(data.length / 20)) === 0).map((d, sparseI) => {
            const realIdx = sparseI * Math.max(1, Math.floor(data.length / 20));
            if (realIdx >= data.length) return null;
            return (
              <circle key={realIdx} cx={xScale(realIdx)} cy={yScale(values[realIdx])}
                r={2.5} fill={seriesColor} opacity={0.5} />
            );
          })}

          {/* Hover */}
          {hoverIdx !== null && (
            <g>
              <line x1={xScale(hoverIdx)} y1={PAD.top} x2={xScale(hoverIdx)} y2={PAD.top + h}
                stroke="var(--text-3)" strokeWidth={0.5} strokeDasharray="3,3" />
              <circle cx={xScale(hoverIdx)} cy={yScale(values[hoverIdx])}
                r={5} fill={seriesColor} stroke="var(--bg-0)" strokeWidth={2} />

              {(() => {
                // ── IMPROVE-2 (Task 3): trade annotation on the equity curve ──
                // Match the hovered equity point's date to the nearest closed
                // trade's exit date (within ±2 days window). When a match is
                // found, render a second line under the equity value:
                //   "EUR/USD LONG +2.3R +$340"
                const hoveredDate = data[hoverIdx]?.date ?? "";
                const hoveredTs = Date.parse(hoveredDate);

                const matchedTrade = (closedTrades ?? []).reduce<{
                  trade: ClosedTrade | null;
                  bestDist: number;
                } | null>((acc, t) => {
                  const exitIso = t.closeTime ?? t.openTime;
                  if (!exitIso) return acc;
                  const exitTs = Date.parse(exitIso);
                  if (isNaN(exitTs)) return acc;
                  const dist = Math.abs(exitTs - hoveredTs);
                  // Only consider trades within ±2 days (172800000 ms).
                  if (dist > 2 * 24 * 60 * 60 * 1000) return acc;
                  if (!acc || dist < acc.bestDist) {
                    return { trade: t, bestDist: dist };
                  }
                  return acc;
                }, null)?.trade ?? null;

                const equityLabel = `${fmtVal(values[hoverIdx])} · ${data[hoverIdx].date.slice(5)}`;
                const tradeLabel = matchedTrade
                  ? `${matchedTrade.symbol ?? "—"} ${(matchedTrade.direction ?? "").toUpperCase() === "BUY" ? "LONG" : (matchedTrade.direction ?? "").toUpperCase() === "SELL" ? "SHORT" : (matchedTrade.direction ?? "—").toUpperCase()}${matchedTrade.rMultiple != null ? ` ${(matchedTrade.rMultiple ?? 0) >= 0 ? "+" : ""}${(matchedTrade.rMultiple ?? 0).toFixed(1)}R` : ""}${matchedTrade.netProfit != null ? ` ${(matchedTrade.netProfit ?? 0) >= 0 ? "+" : "−"}$${Math.abs(matchedTrade.netProfit ?? 0).toFixed(0)}` : ""}`
                  : null;

                const boxW = tradeLabel ? 170 : 120;
                const boxH = tradeLabel ? 38 : 24;
                const boxX = Math.max(
                  PAD.left,
                  Math.min(xScale(hoverIdx) - boxW / 2, PAD.left + w - boxW)
                );
                const boxY = Math.max(PAD.top, yScale(values[hoverIdx]) - boxH - 6);

                return (
                  <>
                    <rect
                      x={boxX}
                      y={boxY}
                      width={boxW}
                      height={boxH}
                      fill="var(--bg-2)"
                      stroke="var(--rule)"
                    />
                    <text
                      x={boxX + boxW / 2}
                      y={boxY + 14}
                      textAnchor="middle"
                      fill="var(--text-1)"
                      fontSize={10}
                      fontFamily="monospace"
                      fontWeight="bold"
                    >
                      {equityLabel}
                    </text>
                    {tradeLabel && (
                      <text
                        x={boxX + boxW / 2}
                        y={boxY + 28}
                        textAnchor="middle"
                        fill={(matchedTrade?.netProfit ?? 0) >= 0 ? "var(--green)" : "var(--red)"}
                        fontSize={9.5}
                        fontFamily="monospace"
                      >
                        {tradeLabel}
                      </text>
                    )}
                  </>
                );
              })()}
            </g>
          )}

          {/* X labels */}
          {Array.from({ length: xLabelCount }, (_, i) => {
            const idx = Math.min(i * xStep, data.length - 1);
            return (
              <text key={i} x={xScale(idx)} y={dims.h - 5}
                textAnchor="middle" fill="var(--text-3)" fontSize={8} fontFamily="monospace">
                {data[idx].date.slice(5)}
              </text>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

/* ── Main Dashboard ─────────────────────────────────────────── */

export function DashboardPage({
  onNavigate = () => {},
  onReplayTrade,
}: {
  onNavigate?: (p: PageId) => void;
  onReplayTrade?: (tradeId?: string) => void;
}) {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [recentTrades, setRecentTrades] = useState<any[]>([]);

  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        const r = await fetch(`/api/edgelog/analytics?days=${days}`);
        const j = await r.json();
        setData(j);
      } catch (e) {
        console.error(e);
      } finally {
        setLoading(false);
      }
    })();
  }, [days]);

  useEffect(() => {
    (async () => {
      try {
        // IMPROVE-2 (Task 3): bumped from limit=6 → limit=60 so the EquityCurveChart
        // tooltip can match the hovered date to the nearest closed trade's exit
        // date across the full period (the chart typically shows 30-180 days).
        const r = await fetch(`/api/edgelog/trades?limit=60&status=closed`);
        const j = await r.json();
        setRecentTrades(j.trades || []);
      } catch (e) {
        console.error(e);
      }
    })();
  }, []);

  if (loading || !data) {
    return <DashboardSkeleton />;
  }

  const { kpis, equityCurve, sparkline, pctChange, directionStats, bySymbol, bySetup, bySession } = data;

  const radarData = [
    { dimension: "Win Rate", value: Math.min(100, kpis.winRate * 1.5) },
    { dimension: "Profit Fctr", value: Math.min(100, kpis.profitFactor * 30) },
    { dimension: "Discipline", value: Math.min(100, Math.max(0, 100 - (kpis.streakLoss * 12))) },
    { dimension: "Edge", value: Math.min(100, Math.max(0, kpis.avgRMultiple * 35 + 50)) },
    { dimension: "Drawdown", value: Math.min(100, Math.max(0, 100 - (kpis.maxDrawdown / 20))) },
  ];

  const last14 = (equityCurve || []).slice(-14).map((e) => ({
    ...e,
    day: new Date(e.date).getDate(),
  }));

  const topSetups = bySetup.slice(0, 5);
  const sessionData = bySession.filter((s: any) => s.key);

  const longPct = directionStats.longCount + directionStats.shortCount > 0
    ? (directionStats.longCount / (directionStats.longCount + directionStats.shortCount)) * 100
    : 50;
  const shortPct = 100 - longPct;

  return (
    <div className="p-5 md:p-8 max-w-[1600px] mx-auto">
      <PageHeader
        title="Dashboard"
        subtitle={`${kpis.totalTrades} trades · last ${days === 0 ? "all time" : `${days} days`}`}
        right={<PeriodSelector value={days} onChange={setDays} />}
      />

      {/* Hero KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4 mb-4">
        <KpiCard
          label="Net P&L" value={fmtMoney(kpis.netPnl, true)}
          subValue={`${kpis.totalTrades} closed trades`} trend={pctChange}
          sparkline={sparkline} tone={kpis.netPnl >= 0 ? "profit" : "loss"}
          icon={<DollarSign className="w-4 h-4" />}
        />
        <KpiCard
          label="Win Rate" value={fmtPct(kpis.winRate)}
          subValue={`${kpis.greenDays} green / ${kpis.redDays} red days`}
          tone={kpis.winRate >= 50 ? "profit" : "loss"}
          icon={<Target className="w-4 h-4" />}
        />
        <KpiCard
          label="Profit Factor" value={(kpis.profitFactor ?? 0).toFixed(2)}
          subValue={`Avg W ${fmtMoney(kpis.avgWin)} · Avg L ${fmtMoney(kpis.avgLoss)}`}
          tone={(kpis.profitFactor ?? 0) >= 1.5 ? "profit" : (kpis.profitFactor ?? 0) >= 1 ? "attention" : "loss"}
          icon={<Activity className="w-4 h-4" />}
        />
        <KpiCard
          label="Expectancy" value={fmtMoney(kpis.expectancy, true)}
          subValue={`Avg ${(kpis.avgRMultiple ?? 0) > 0 ? "+" : ""}${(kpis.avgRMultiple ?? 0).toFixed(2)}R per trade`}
          tone={kpis.expectancy >= 0 ? "profit" : "loss"}
          icon={<Gauge className="w-4 h-4" />}
        />
      </div>

      {/* Secondary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4 mb-6">
        <SecondaryKpi
          label="Current Streak"
          value={kpis.currentStreak === 0 ? "—" : `${Math.abs(kpis.currentStreak)} ${kpis.currentStreak > 0 ? "W" : "L"}`}
          tone={kpis.currentStreak > 0 ? "profit" : kpis.currentStreak < 0 ? "loss" : "neutral"}
          icon={<Flame className="w-4 h-4" />}
          subtext={`Best ${kpis.streakWin}W · Worst ${kpis.streakLoss}L`}
        />
        <SecondaryKpi
          label="Max Drawdown" value={fmtMoney(kpis.maxDrawdown)} tone="loss"
          icon={<TrendingDown className="w-4 h-4" />}
          subtext={`Largest loss: ${fmtMoney(kpis.largestLoss)}`}
        />
        <SecondaryKpi
          label="Largest Win" value={fmtMoney(kpis.largestWin)} tone="profit"
          icon={<TrendingUp className="w-4 h-4" />}
          subtext={`Best day: ${fmtMoney(kpis.bestDay)}`}
        />
        <SecondaryKpi
          label="Avg R Multiple"
          value={`${(kpis.avgRMultiple ?? 0) > 0 ? "+" : ""}${(kpis.avgRMultiple ?? 0).toFixed(2)}R`}
          tone={(kpis.avgRMultiple ?? 0) >= 0 ? "profit" : "loss"}
          icon={<Zap className="w-4 h-4" />}
          subtext={`Sharpe ${(data?.riskMetrics?.sharpe ?? 0).toFixed(2)} · Sortino ${(data?.riskMetrics?.sortino ?? 0).toFixed(2)}`}
        />
      </div>

      {/* Equity Curve with period tabs */}
      <div className="mb-6">
        <EquityCurveChart
          data={equityCurve || []}
          days={days}
          onDaysChange={setDays}
          closedTrades={recentTrades as ClosedTrade[]}
        />
      </div>

      {/* Two-column split */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-6">
        {/* Left: Radar + Sessions */}
        <div className="edgelog-card p-5">
          <h3 className="text-[15px] font-semibold mb-1" style={{ fontFamily: "var(--font-newsreader)" }}>
            Performance Radar
          </h3>
          <p className="text-[11px] text-[var(--text-3)] mb-3">5-dimension edge assessment</p>
          <div className="grid grid-cols-2 gap-4">
            <div className="h-[220px]">
              <ResponsiveContainer width="100%" height="100%">
                <RadarChart data={radarData}>
                  <PolarGrid stroke="var(--rule)" />
                  <PolarAngleAxis dataKey="dimension" tick={{ fontSize: 9, fill: "var(--text-2)" }} />
                  <PolarRadiusAxis domain={[0, 100]} tick={false} stroke="var(--rule)" />
                  <Radar dataKey="value" stroke="var(--green)" strokeWidth={2} fill="var(--green)" fillOpacity={0.25} />
                </RadarChart>
              </ResponsiveContainer>
            </div>
            <div className="space-y-3">
              {radarData.map((r) => (
                <div key={r.dimension}>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[11px] text-[var(--text-2)] font-medium">{r.dimension}</span>
                    <span className="text-[12px] font-serif font-semibold" style={{
                      color: r.value >= 60 ? "var(--green)" : r.value >= 40 ? "var(--gold)" : "var(--red)",
                    }}>
                      {(r.value ?? 0).toFixed(0)}
                    </span>
                  </div>
                  <div className="h-1.5 bg-[var(--bg-3)] rounded-full overflow-hidden">
                    <div className="h-full rounded-full transition-all duration-700" style={{
                      width: `${r.value}%`,
                      background: r.value >= 60 ? "var(--green)" : r.value >= 40 ? "var(--gold)" : "var(--red)",
                    }} />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="mt-5 pt-4 border-t border-[var(--rule)]">
            <div className="label-mono mb-3">Session Performance</div>
            <div className="space-y-2.5">
              {sessionData.map((s: any) => {
                const maxTrades = Math.max(...sessionData.map((x: any) => x.trades), 1);
                const isWin = s.pnl >= 0;
                return (
                  <div key={s.key} className="flex items-center gap-3">
                    <span className="text-[12px] font-medium w-20 text-[var(--text-2)]">{s.key}</span>
                    <div className="flex-1 h-6 bg-[var(--bg-3)] overflow-hidden relative">
                      <div className="h-full flex items-center justify-end px-2 transition-all duration-700" style={{
                        width: `${(s.trades / maxTrades) * 100}%`,
                        background: isWin ? "var(--green-soft)" : "var(--red-soft)",
                        borderRight: `2px solid ${isWin ? "var(--green)" : "var(--red)"}`,
                      }}>
                        <span className="text-[10px] font-serif text-[var(--text-2)]">{s.trades}</span>
                      </div>
                    </div>
                    <span className={`text-[12px] font-serif font-semibold w-16 text-right ${isWin ? "text-profit" : "text-loss"}`}>
                      {fmtMoney(s.pnl, true)}
                    </span>
                    <span className="text-[11px] font-serif text-[var(--text-3)] w-12 text-right">
                      {fmtPct(s.winRate, 0)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right: Calendar + direction */}
        <div className="edgelog-card p-5">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="text-[15px] font-semibold" style={{ fontFamily: "var(--font-newsreader)" }}>Recent Activity</h3>
              <p className="text-[11px] text-[var(--text-3)] mt-0.5">Last 14 trading days</p>
            </div>
            <button onClick={() => onNavigate("calendar")}
              className="text-[11px] text-[var(--green)] hover:underline font-medium flex items-center gap-1">
              View Calendar <ArrowUpRight className="w-3 h-3" />
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1.5 mb-5">
            {Array.from({ length: 14 }).map((_, i) => {
              const item = last14[i];
              if (!item) return <div key={i} className="aspect-square bg-[var(--bg-3)] opacity-40" />;
              const pnl = item.pnl;
              const intensity = Math.min(1, Math.abs(pnl) / 300);
              return (
                <div key={i} className="aspect-square flex flex-col items-center justify-center text-[9px] font-serif cursor-pointer transition-transform hover:scale-105"
                  style={{
                    background: pnl > 0
                      ? `color-mix(in srgb, var(--green) ${15 + intensity * 60}%, var(--bg-0))`
                      : pnl < 0
                      ? `color-mix(in srgb, var(--red) ${15 + intensity * 60}%, var(--bg-0))`
                      : "var(--bg-3)",
                    color: pnl !== 0 ? "var(--bg-0)" : "var(--text-3)",
                  }}
                  title={`${item.date}: ${fmtMoney(pnl, true)}`}
                >
                  <span className="font-bold">{new Date(item.date).getDate()}</span>
                </div>
              );
            })}
          </div>

          <div className="pt-4 border-t border-[var(--rule)]">
            <div className="label-mono mb-3">Long vs Short</div>
            <div className="flex items-center gap-5">
              <div className="relative w-[130px] h-[130px]">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={[
                        { name: "Long", value: longPct, color: "var(--green)" },
                        { name: "Short", value: shortPct, color: "var(--purple)" },
                      ]}
                      cx="50%" cy="50%" innerRadius={45} outerRadius={62}
                      paddingAngle={3} dataKey="value" startAngle={90} endAngle={-270}
                    >
                      {[0, 1].map(i => (
                        <Cell key={i} fill={i === 0 ? "var(--green)" : "var(--purple)"} />
                      ))}
                    </Pie>
                  </PieChart>
                </ResponsiveContainer>
                <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                  <span className="text-[20px] font-bold font-serif" style={{ fontFamily: "var(--font-newsreader)" }}>
                    {directionStats.longCount + directionStats.shortCount}
                  </span>
                  <span className="label-mono text-[9px]">Trades</span>
                </div>
              </div>
              <div className="flex-1 space-y-3">
                <div>
                  <div className="flex items-center gap-2 mb-1">
                    <span className="w-2 h-2 bg-[var(--green)]"></span>
                    <span className="text-[12px] font-medium">Long</span>
                    <span className="text-[11px] text-[var(--text-3)] font-serif ml-auto">
                      {(longPct ?? 0).toFixed(0)}% · {directionStats.longCount}
                    </span>
                  </div>
                  <div className="text-[14px] font-serif font-semibold text-profit">
                    {fmtMoney(directionStats.longPnl, true)}
                  </div>
                  <div className="text-[10px] text-[var(--text-3)] font-serif">
                    {fmtPct(directionStats.longWinRate, 0)} win rate
                  </div>
                </div>
                <div>
                  <div className="flex items-center gap-2 mb-1">
                    <span className="w-2 h-2 bg-[var(--purple)]"></span>
                    <span className="text-[12px] font-medium">Short</span>
                    <span className="text-[11px] text-[var(--text-3)] font-serif ml-auto">
                      {(shortPct ?? 0).toFixed(0)}% · {directionStats.shortCount}
                    </span>
                  </div>
                  <div className={`text-[14px] font-serif font-semibold ${directionStats.shortPnl >= 0 ? "text-profit" : "text-loss"}`}>
                    {fmtMoney(directionStats.shortPnl, true)}
                  </div>
                  <div className="text-[10px] text-[var(--text-3)] font-serif">
                    {fmtPct(directionStats.shortWinRate, 0)} win rate
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom row */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
        <div className="edgelog-card p-5 lg:col-span-3">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-[15px] font-semibold" style={{ fontFamily: "var(--font-newsreader)" }}>Top Instruments</h3>
            <button onClick={() => onNavigate("analytics")}
              className="text-[11px] text-[var(--green)] hover:underline font-medium flex items-center gap-1">
              All Analytics <ArrowUpRight className="w-3 h-3" />
            </button>
          </div>
          <div className="space-y-2">
            {bySymbol.slice(0, 6).map((s: any, i: number) => {
              const isWin = s.pnl >= 0;
              return (
                <div key={s.key} className="flex items-center gap-3 py-2 border-b border-[var(--border-soft)] last:border-0">
                  <span className="text-[11px] font-serif text-[var(--text-3)] w-4">{(i + 1).toString().padStart(2, "0")}</span>
                  <span className="text-[13px] font-semibold font-serif w-20">{s.key}</span>
                  <div className="flex-1 h-1.5 bg-[var(--bg-3)] rounded-full overflow-hidden">
                    <div className="h-full rounded-full" style={{
                      width: `${s.winRate}%`,
                      background: isWin ? "var(--green)" : "var(--red)",
                    }} />
                  </div>
                  <span className="text-[11px] font-serif text-[var(--text-3)] w-16 text-right">{s.trades} trades</span>
                  <span className="text-[11px] font-serif text-[var(--text-2)] w-12 text-right">{fmtPct(s.winRate, 0)}</span>
                  <span className={`text-[12px] font-serif font-semibold w-20 text-right ${isWin ? "text-profit" : "text-loss"}`}>
                    {fmtMoney(s.pnl, true)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="edgelog-card p-5 lg:col-span-2">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-[15px] font-semibold" style={{ fontFamily: "var(--font-newsreader)" }}>Top Strategy</h3>
            <button onClick={() => onNavigate("playbooks")}
              className="text-[11px] text-[var(--green)] hover:underline font-medium flex items-center gap-1">
              All <ArrowUpRight className="w-3 h-3" />
            </button>
          </div>
          {topSetups.length > 0 ? (
            <div className="space-y-3">
              {topSetups.slice(0, 3).map((s: any, i: number) => {
                const isWin = s.pnl >= 0;
                return (
                  <div key={s.key} className="p-3 bg-[var(--bg-3)] border border-[var(--rule)]">
                    <div className="flex items-center justify-between mb-1">
                      <div className="flex items-center gap-2">
                        {i === 0 && <Award className="w-3.5 h-3.5 text-[var(--gold)]" />}
                        <span className="text-[12px] font-semibold">{s.key}</span>
                      </div>
                      <span className={`text-[11px] font-serif font-semibold ${isWin ? "text-profit" : "text-loss"}`}>
                        {fmtMoney(s.pnl, true)}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 text-[10px] font-serif text-[var(--text-3)]">
                      <span>{s.trades} trades</span><span>·</span>
                      <span>{fmtPct(s.winRate, 0)} win</span><span>·</span>
                      <span>{(s.avgR ?? 0) >= 0 ? "+" : ""}{(s.avgR ?? 0).toFixed(2)}R avg</span>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="text-center py-8 text-[12px] text-[var(--text-3)]">No tagged strategies yet</div>
          )}
        </div>
      </div>

      {/* Recent Trades */}
      {recentTrades.length > 0 && (
        <div className="edgelog-card p-5 mt-4">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="text-[15px] font-semibold" style={{ fontFamily: "var(--font-newsreader)" }}>Recent Trades</h3>
              <p className="text-[11px] text-[var(--text-3)] mt-0.5">Click any trade to relive the price action candle-by-candle</p>
            </div>
            <button onClick={() => onReplayTrade?.()}
              className="edgelog-card px-3 py-1.5 text-[11px] flex items-center gap-1.5 hover:border-[var(--rule)] transition">
              Open Replay <ArrowUpRight className="w-3 h-3" />
            </button>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2">
            {recentTrades.map((t: any) => {
              const isWin = (t.netProfit ?? 0) >= 0;
              return (
                <button key={t.id} onClick={() => onReplayTrade?.(t.id)}
                  className="text-left p-3 bg-[var(--bg-3)] border border-[var(--rule)] hover:border-[var(--purple)] transition group">
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[12px] font-serif font-semibold">{t.symbol}</span>
                    <span className={`pill ${t.direction === "buy" ? "bg-[var(--green-soft)] text-profit" : "bg-[var(--red-soft)] text-loss"}`}>
                      {t.direction === "buy" ? "L" : "S"}
                    </span>
                  </div>
                  <div className={`text-[13px] font-serif font-bold ${isWin ? "text-profit" : "text-loss"}`}>
                    {isWin ? "+" : ""}${(t.netProfit ?? 0).toFixed(2)}
                  </div>
                  <div className="text-[9px] font-serif text-[var(--text-3)] mt-1 flex items-center gap-1">
                    <Play className="w-2.5 h-2.5" fill="currentColor" /> Replay
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* IMPROVE-2 (Task 6): Weekly Review — collapsible section with top
          winners/losers, most-traded instrument, best session, win-rate delta,
          and an AI-generated weekly summary. */}
      <ProcessWidgets />
      <WeeklyReview />
    </div>
  );
}

/* ── Sub-components ─────────────────────────────────────────── */

function SecondaryKpi({ label, value, subtext, tone, icon }: {
  label: string; value: string; subtext?: string;
  tone: "neutral" | "profit" | "loss" | "attention" | "info" | "purple"; icon: React.ReactNode;
}) {
  const color = {
    profit: "var(--green)", loss: "var(--red)", attention: "var(--gold)",
    info: "var(--blue)", purple: "var(--purple)", neutral: "var(--text-2)",
  }[tone];

  return (
    <div className="edgelog-card p-3.5">
      <div className="flex items-center gap-2 mb-2">
        <div className="w-6 h-6 flex items-center justify-center" style={{ background: `${color}22`, color }}>
          {icon}
        </div>
        <span className="label-mono">{label}</span>
      </div>
      <div className="text-[20px] font-bold font-serif" style={{ color }}>{value}</div>
      {subtext && <div className="text-[10px] text-[var(--text-3)] font-serif mt-1 truncate">{subtext}</div>}
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div className="p-5 md:p-8 max-w-[1600px] mx-auto">
      <div className="flex items-center justify-between mb-6">
        <div><div className="skeleton h-7 w-48 mb-2"></div><div className="skeleton h-3 w-32"></div></div>
        <div className="skeleton h-9 w-64"></div>
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-4">
        {[1, 2, 3, 4].map(i => <div key={i} className="skeleton h-32"></div>)}
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        {[1, 2, 3, 4].map(i => <div key={i} className="skeleton h-24"></div>)}
      </div>
      <div className="skeleton h-[350px] mb-6"></div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-6">
        <div className="skeleton h-[400px]"></div>
        <div className="skeleton h-[400px]"></div>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
        <div className="skeleton h-[280px] lg:col-span-3"></div>
        <div className="skeleton h-[280px] lg:col-span-2"></div>
      </div>
    </div>
  );
}
export default DashboardPage;
