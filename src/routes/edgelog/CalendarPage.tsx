"use client";

import { useState, useEffect } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, X } from "lucide-react";
import { PageHeader } from "@/components/edgelog/period-selector";
import { fmtMoney, fmtPct } from "@/lib/analytics";
import { TradeChartThumbs } from "@/components/edgelog/trade-charts";

interface CalendarDay {
 date: string;
 pnl: number;
 trades: number;
 wins: number;
 losses: number;
}

interface WeeklySummary {
 weekStart: string;
 pnl: number;
 trades: number;
 winRate: number;
}

interface CalendarData {
 year: number;
 month: number;
 days: CalendarDay[];
 weeklySummaries: WeeklySummary[];
 monthSummary: {
  pnl: number;
  trades: number;
  greenDays: number;
  redDays: number;
  totalDays: number;
 };
}

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June",
 "July", "August", "September", "October", "November", "December"];
const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function CalendarPage() {
 const today = new Date();
 const [year, setYear] = useState(today.getFullYear());
 const [month, setMonth] = useState(today.getMonth());
 const [data, setData] = useState<CalendarData | null>(null);
 const [loading, setLoading] = useState(true);
 const [selectedDay, setSelectedDay] = useState<CalendarDay | null>(null);

 useEffect(() => {
  (async () => {
   setLoading(true);
   try {
    const r = await fetch(`/api/edgelog/calendar?year=${year}&month=${month}`);
    const j = await r.json();
    setData(j);
   } finally {
    setLoading(false);
   }
  })();
 }, [year, month]);

 const goPrev = () => {
  if (month === 0) { setMonth(11); setYear(y => y - 1); }
  else setMonth(m => m - 1);
 };
 const goNext = () => {
  if (month === 11) { setMonth(0); setYear(y => y + 1); }
  else setMonth(m => m + 1);
 };
 const goToday = () => {
  setYear(today.getFullYear());
  setMonth(today.getMonth());
 };

 // Build calendar grid
 const firstDay = new Date(year, month, 1);
 const startWeekday = firstDay.getDay();
 const daysInMonth = new Date(year, month + 1, 0).getDate();
 const dayMap = new Map<string, CalendarDay>();
 data?.days.forEach(d => dayMap.set(d.date, d));

 const cells: (CalendarDay | null)[] = [];
 // Empty cells before day 1
 for (let i = 0; i < startWeekday; i++) cells.push(null);
 for (let d = 1; d <= daysInMonth; d++) {
  const dateStr = `${year}-${(month + 1).toString().padStart(2, "0")}-${d.toString().padStart(2, "0")}`;
  cells.push(dayMap.get(dateStr) ?? { date: dateStr, pnl: 0, trades: 0, wins: 0, losses: 0 });
 }
 // Pad to multiple of 7
 while (cells.length % 7 !== 0) cells.push(null);

 return (
  <div className="p-5 md:p-8 max-w-[1600px] mx-auto">
   <PageHeader
    title="Calendar"
    subtitle={`${MONTH_NAMES[month]} ${year}`}
    icon={<CalendarDays className="w-5 h-5" />}
    right={
     <div className="flex items-center gap-2">
      <button onClick={goPrev} className="p-2 bg-[var(--bg-3)] border border-[var(--rule)] hover:bg-[var(--bg-4)]">
       <ChevronLeft className="w-4 h-4" />
      </button>
      <button onClick={goToday} className="px-3 py-1.5 bg-[var(--bg-3)] border border-[var(--rule)] hover:bg-[var(--bg-4)] text-[12px] font-medium">
       Today
      </button>
      <button onClick={goNext} className="p-2 bg-[var(--bg-3)] border border-[var(--rule)] hover:bg-[var(--bg-4)]">
       <ChevronRight className="w-4 h-4" />
      </button>
     </div>
    }
   />

   {/* Month summary */}
   {data && (
    <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-6">
     <MonthStat label="Month P&L" value={fmtMoney(data.monthSummary.pnl, true)} tone={data.monthSummary.pnl >= 0 ? "profit" : "loss"} />
     <MonthStat label="Total Trades" value={String(data.monthSummary.trades)} tone="neutral" />
     <MonthStat label="Green Days" value={String(data.monthSummary.greenDays)} tone="profit" />
     <MonthStat label="Red Days" value={String(data.monthSummary.redDays)} tone="loss" />
     <MonthStat label="Active Days" value={String(data.monthSummary.totalDays)} tone="neutral" />
    </div>
   )}

   <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
    {/* Calendar grid */}
    <div className="lg:col-span-2 edgelog-card p-5">
     {loading ? (
      <div className="skeleton h-[500px]"></div>
     ) : (
      <>
       {/* Weekday headers */}
       <div className="grid grid-cols-7 gap-1.5 mb-2">
        {WEEKDAY_LABELS.map(d => (
         <div key={d} className="text-center label-mono py-2">{d}</div>
        ))}
       </div>

       {/* Days */}
       <div className="grid grid-cols-7 gap-1.5">
        {cells.map((cell, i) => {
         if (!cell) return <div key={i} className="aspect-square "></div>;
         const dayNum = new Date(cell.date).getDate();
         const isToday = cell.date === today.toISOString().slice(0, 10);
         const intensity = Math.min(1, Math.abs(cell.pnl) / 400);
         const hasTrades = cell.trades > 0;
         return (
          <button
           key={i}
           onClick={() => hasTrades && setSelectedDay(cell)}
           className={`aspect-square p-1.5 flex flex-col items-center justify-start border transition-all ${
            hasTrades ? "cursor-pointer hover:scale-[1.03] hover:z-10" : "cursor-default"
           } ${isToday ? "border-[var(--green)]" : "border-transparent"}`}
           style={{
            background: hasTrades
             ? cell.pnl > 0
              ? `color-mix(in srgb, var(--green) ${10 + intensity * 50}%, var(--bg-0))`
              : cell.pnl < 0
              ? `color-mix(in srgb, var(--red) ${10 + intensity * 50}%, var(--bg-0))`
              : "var(--bg-3)"
             : "var(--bg-2)",
           }}
          >
           <span className={`text-[11px] font-serif font-medium ${hasTrades ? "text-[var(--text-1)]" : "text-[var(--text-4)]"}`}>
            {dayNum}
           </span>
           {hasTrades && (
            <>
             <span className={`text-[10px] font-serif font-bold mt-0.5 ${cell.pnl > 0 ? "text-[var(--green)]" : cell.pnl < 0 ? "text-[var(--red)]" : "text-[var(--text-3)]"}`}>
              {cell.pnl > 0 ? "+" : cell.pnl < 0 ? "-" : ""}${Math.abs(cell.pnl ?? 0).toFixed(0)}
             </span>
             {/* BATCH-EDGELOG-UX: W/L count badge — wins and losses come from
                 the calendar API (computeCalendar already returns them). */}
             <div className="mt-auto flex flex-col items-center gap-0.5">
              <span className="text-[9px] font-serif text-[var(--text-3)]">
               {cell.trades}T
              </span>
              {(cell.wins > 0 || cell.losses > 0) && (
               <span className="text-[9px] font-serif leading-none">
                <span className="text-profit">{cell.wins}W</span>
                <span className="text-[var(--text-4)]">/</span>
                <span className="text-loss">{cell.losses}L</span>
               </span>
              )}
             </div>
            </>
           )}
          </button>
         );
        })}
       </div>
      </>
     )}
    </div>

    {/* Weekly summaries sidebar */}
    <div className="edgelog-card p-5">
     <h3 className="text-[15px] font-semibold mb-1" style={{ fontFamily: "var(--font-newsreader)" }}>
      Weekly Summaries
     </h3>
     <p className="text-[11px] text-[var(--text-3)] mb-4">Last 6 months</p>
     <div className="space-y-2 max-h-[500px] overflow-y-auto pr-1">
      {data?.weeklySummaries.slice().reverse().map(w => {
       const isWin = w.pnl >= 0;
       const date = new Date(w.weekStart);
       return (
        <div key={w.weekStart} className="p-3 bg-[var(--bg-3)] border border-[var(--rule)]">
         <div className="flex items-center justify-between mb-1">
          <span className="text-[11px] font-serif text-[var(--text-2)]">
           {date.toLocaleDateString("en-US", { month: "short", day: "2-digit" })}
          </span>
          <span className={`text-[13px] font-serif font-semibold ${isWin ? "text-profit" : "text-loss"}`}>
           {fmtMoney(w.pnl, true)}
          </span>
         </div>
         <div className="flex items-center gap-3 text-[10px] font-serif text-[var(--text-3)]">
          <span>{w.trades} trades</span>
          <span>·</span>
          <span>{fmtPct(w.winRate, 0)} win</span>
         </div>
        </div>
       );
      })}
     </div>
    </div>
   </div>

   {/* Day slide-over */}
   {selectedDay && (
    <DayDrawer day={selectedDay} onClose={() => setSelectedDay(null)} />
   )}
  </div>
 );
}

function MonthStat({ label, value, tone }: { label: string; value: string; tone: "profit" | "loss" | "neutral" }) {
 const color = {
  profit: "var(--green)",
  loss: "var(--red)",
  neutral: "var(--text-2)",
 }[tone];
 return (
  <div className="edgelog-card p-4">
   <div className="label-mono mb-1.5">{label}</div>
   <div className="text-[20px] font-bold font-serif" style={{ color }}>
    {value}
   </div>
  </div>
 );
}

function DayDrawer({ day, onClose }: { day: CalendarDay; onClose: () => void }) {
 const [trades, setTrades] = useState<any[]>([]);
 const [loading, setLoading] = useState(true);

 useEffect(() => {
  (async () => {
   setLoading(true);
   try {
    // Fetch trades for this day
    const startDate = new Date(day.date);
    const endDate = new Date(day.date);
    endDate.setDate(endDate.getDate() + 1);
    const r = await fetch(`/api/edgelog/trades?limit=100&status=closed`);
    const j = await r.json();
    const dayTrades = j.trades.filter((t: any) => {
     const d = new Date(t.closeTime ?? t.openTime);
     return d.toISOString().slice(0, 10) === day.date;
    });
    setTrades(dayTrades);
   } finally {
    setLoading(false);
   }
  })();
   }, [day.date]);

  // Save an outside chart link (TradingView or a broker snapshot) on one
  // trade. The trades list already carries `images` from the API, so the
  // pictures show without a second request.
  const setLink = async (t: any) => {
   const url = window.prompt(
    `Chart link for ${t.symbol} #${t.ticket} (leave empty to clear)`,
    t.chartUrl ?? ""
   );
   if (url === null) return;
   const value = url.trim() || null;
   const r = await fetch(`/api/edgelog/trades/${t.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chartUrl: value }),
   });
   if (r.ok) {
    setTrades(prev => prev.map(x => (x.id === t.id ? { ...x, chartUrl: value } : x)));
   }
  };

 return (
  <div className="fixed inset-0 z-50 flex justify-end">
   <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
   <div className="relative w-full max-w-md bg-[var(--bg-1)] border-l border-[var(--rule)] slide-in-right overflow-y-auto">
    <div className="sticky top-0 bg-[var(--bg-1)] border-b border-[var(--rule)] p-5 z-10">
     <div className="flex items-start justify-between">
      <div>
       <h3 className="text-[18px] font-bold" style={{ fontFamily: "var(--font-newsreader)" }}>
        {new Date(day.date).toLocaleDateString("en-US", {
         weekday: "long", month: "long", day: "numeric", year: "numeric",
        })}
       </h3>
       <div className="flex items-center gap-3 mt-2 text-[12px] font-serif">
        <span className={day.pnl >= 0 ? "text-profit" : "text-loss"}>
         {fmtMoney(day.pnl, true)}
        </span>
        <span className="text-[var(--text-3)]">·</span>
        <span className="text-[var(--text-2)]">{day.trades} trades</span>
        <span className="text-[var(--text-3)]">·</span>
        <span className="text-profit">{day.wins}W</span>
        <span className="text-loss">{day.losses}L</span>
       </div>
      </div>
      <button onClick={onClose} className="p-2 hover:bg-[var(--bg-3)]">
       <X className="w-4 h-4" />
      </button>
     </div>
    </div>

    <div className="p-5 space-y-2">
     {loading ? (
      <div className="text-center py-8 text-[var(--text-3)] text-[12px]">Loading trades...</div>
     ) : trades.length === 0 ? (
      <div className="text-center py-8 text-[var(--text-3)] text-[12px]">No trades for this day</div>
     ) : (
      trades.map(t => {
       const isWin = (t.netProfit ?? 0) > 0;
       const isBuy = t.direction === "buy";
       return (
        <div key={t.id} className="p-3 bg-[var(--bg-3)] border border-[var(--rule)]">
         <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
           <span className="font-serif font-semibold text-[13px]">{t.symbol}</span>
           <span className={`pill ${isBuy ? "bg-[var(--green-soft)] text-[var(--green)]" : "bg-[var(--purple-soft)] text-[var(--purple)]"}`}>
            {isBuy ? "LONG" : "SHORT"}
           </span>
          </div>
          <span className={`text-[13px] font-serif font-semibold ${isWin ? "text-profit" : "text-loss"}`}>
           {fmtMoney(t.netProfit ?? 0, true)}
          </span>
         </div>
         <div className="flex items-center gap-3 text-[10px] font-serif text-[var(--text-3)] mt-1.5">
          <span>{new Date(t.openTime).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false })}</span>
          <span>·</span>
          <span>{(t.lots ?? 0).toFixed(2)} lots</span>
          <span>·</span>
          <span>{t.session}</span>
          {t.playbook?.name && (
           <>
            <span>·</span>
            <span className="text-[var(--text-2)]">{t.playbook.name}</span>
           </>
          )}
         </div>
         {t.notes && (
          <p className="text-[11px] text-[var(--text-2)] mt-2 italic line-clamp-2">"{t.notes}"</p>
         )}
         {/* Chart pictures and the outside chart link for this trade. */}
         <div className="flex items-center justify-between gap-2 mt-2 pt-2 border-t border-[var(--border-soft)]">
          {t.images?.length ? (
           <TradeChartThumbs images={t.images} size={46} />
          ) : (
           <span className="text-[10px] font-serif text-[var(--text-4)]">No chart yet</span>
          )}
          <div className="flex items-center gap-2">
           {t.chartUrl && (
            <a
             href={t.chartUrl}
             target="_blank"
             rel="noreferrer"
             onClick={e => e.stopPropagation()}
             className="text-[10px] font-serif underline text-[var(--text-2)] hover:text-[var(--green)]"
            >
             chart link
            </a>
           )}
           <button
            onClick={() => setLink(t)}
            className="text-[10px] font-serif text-[var(--text-3)] hover:text-[var(--green)]"
           >
            {t.chartUrl ? "edit link" : "+ link"}
           </button>
          </div>
         </div>
        </div>
       );
      })
     )}
    </div>
   </div>
  </div>
 );
}

export default CalendarPage;
