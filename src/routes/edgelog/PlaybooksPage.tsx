"use client";

import { useState, useEffect } from "react";
import {
 BookOpen, Plus, X, Save, Trash2, Award, TrendingUp,
} from "lucide-react";
import {
 AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, ReferenceLine,
} from "recharts";
import { PageHeader } from "@/components/edgelog/period-selector";
import { fmtMoney, fmtPct, fmtMoneyShort } from "@/lib/analytics";
import type { LiveStats } from "@/lib/edgelog/playbook-live-stats";
import { useToast } from "@/hooks/use-toast";
import sheetStats from "@/data/strategy-stats.json";

interface Playbook {
 id: string;
 name: string;
 description: string | null;
 rules: string | null;
 category: string | null;
 color: string;
 /** True when the Telegram bot files unnamed trades here. */
 isDefault?: boolean;
 /** Key of the tested sheet on this playbook. Null or missing = no sheet. */
 sheetKey?: string | null;
 createdAt: string;
 stats: any;
 equityCurve: any[];
 tradeCount: number;
 /** Numbers for the trades taken now, not the backtest. */
 live?: LiveStats;
}

export function PlaybooksPage({ onNavigate = () => {} }: { onNavigate?: (p: any) => void }) {
 const [playbooks, setPlaybooks] = useState<Playbook[]>([]);
 const [loading, setLoading] = useState(true);
 const [showCreate, setShowCreate] = useState(false);
 const [selected, setSelected] = useState<Playbook | null>(null);
 const { toast } = useToast();

 const load = async () => {
  setLoading(true);
  try {
   const r = await fetch("/api/edgelog/playbooks");
   const j = await r.json();
   if (!r.ok || !Array.isArray(j)) throw new Error(j?.error || `HTTP ${r.status}`);
   setPlaybooks(j);
  } catch (e) {
   setPlaybooks([]);
   toast({ title: "Could not load playbooks", description: e instanceof Error ? e.message : "Server error", variant: "destructive" });
  } finally {
   setLoading(false);
  }
 };

 useEffect(() => { load(); }, []);

 const handleCreate = async (data: any) => {
  try {
   const r = await fetch("/api/edgelog/playbooks", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
   });
     if (r.ok) {
    toast({ title: "Playbook created", duration: 2000 });
    setShowCreate(false);
    load();
   } else {
    const j = await r.json().catch(() => ({}));
    toast({ title: "Playbook not created", description: j?.error || `HTTP ${r.status}`, variant: "destructive" });
   }
  } catch (e) {
   toast({ title: "Error", description: e instanceof Error ? e.message : "Network error", variant: "destructive" });
  }
 };

 // Make this playbook the one the Telegram bot uses by default.
 const handleMakeDefault = async (id: string) => {
  try {
   const r = await fetch("/api/edgelog/playbooks", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, isDefault: true }),
   });
   if (!r.ok) throw new Error(`HTTP ${r.status}`);
   setSelected((s) => (s && s.id === id ? { ...s, isDefault: true } : s));
   toast({ title: "Default playbook set", description: "Unnamed bot trades now go here.", duration: 2500 });
   load();
  } catch {
   toast({ title: "Could not set the default", variant: "destructive" });
  }
 };

 // Attach or remove the tested 687-chart sheet on this playbook.
 // The choice is saved on the row, so it sticks after a reload.
 const handleSetSheet = async (id: string, sheetKey: string | null) => {
  try {
   const r = await fetch("/api/edgelog/playbooks", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, sheetKey }),
   });
   if (!r.ok) throw new Error(`HTTP ${r.status}`);
   setSelected((s) => (s && s.id === id ? { ...s, sheetKey } : s));
   toast({
    title: sheetKey ? "Tested sheet attached" : "Tested sheet removed",
    description: sheetKey ? "The sheet stays on this playbook." : "It will not come back on the next load.",
    duration: 2500,
   });
   load();
  } catch {
   toast({ title: "Could not change the sheet", variant: "destructive" });
  }
 };

 const handleDelete = async (id: string) => {
  if (!confirm("Delete this playbook? Trades tagged to it will keep their setup field.")) return;
  try {
   const r = await fetch(`/api/edgelog/playbooks?id=${id}`, { method: "DELETE" });
   if (!r.ok) {
    const j = await r.json().catch(() => ({}));
    throw new Error(j?.error || `HTTP ${r.status}`);
   }
   toast({ title: "Deleted", duration: 2000 });
   setSelected((s) => (s && s.id === id ? null : s));
   load();
  } catch (e) {
   toast({ title: "Playbook not deleted", description: e instanceof Error ? e.message : "Server error", variant: "destructive" });
  }
 };

 return (
  <div className="p-5 md:p-8 max-w-[1600px] mx-auto">
   <PageHeader
    title="Playbooks"
    subtitle={`${playbooks.length} strategies · trade-specific analytics`}
    icon={<BookOpen className="w-5 h-5" />}
    right={
     <button
      onClick={() => setShowCreate(true)}
      className="px-3 py-1.5 bg-[var(--green)] text-[var(--bg-0)] font-semibold text-[12px] hover:opacity-90 flex items-center gap-1.5"
     >
      <Plus className="w-3.5 h-3.5" /> New Playbook
     </button>
    }
   />

   {loading ? (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
     {[1, 2, 3].map(i => <div key={i} className="skeleton h-64"></div>)}
    </div>
   ) : playbooks.length === 0 ? (
    <div className="edgelog-card p-12 text-center">
     <BookOpen className="w-12 h-12 mx-auto mb-4 text-[var(--text-4)]" />
     <h3 className="text-[16px] font-semibold mb-2">No playbooks yet</h3>
     <p className="text-[12px] text-[var(--text-3)] mb-4">Define your trading strategies and track their performance.</p>
     <button
      onClick={() => setShowCreate(true)}
      className="px-4 py-2 bg-[var(--green)] text-[var(--bg-0)] font-semibold text-[12px] hover:opacity-90 inline-flex items-center gap-1.5"
     >
      <Plus className="w-4 h-4" /> Create First Playbook
     </button>
    </div>
   ) : (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
     {playbooks.map(p => (
      <PlaybookCard
       key={p.id}
       playbook={p}
       onClick={() => setSelected(p)}
       onDelete={() => handleDelete(p.id)}
      />
     ))}
    </div>
   )}

   {showCreate && (
    <CreatePlaybookModal onClose={() => setShowCreate(false)} onCreate={handleCreate} />
   )}

   {selected && (
    <PlaybookDetail
     playbook={selected}
     onClose={() => setSelected(null)}
     onNavigate={onNavigate}
     onMakeDefault={handleMakeDefault}
     onSetSheet={handleSetSheet}
     showSheet={Boolean(selected.sheetKey)}
    />
   )}
  </div>
 );
}

function PlaybookCard({ playbook, onClick, onDelete }: { playbook: Playbook; onClick: () => void; onDelete: () => void }) {
 const s = playbook.stats;
 const isWin = s.netPnl >= 0;
 const equityData = playbook.equityCurve.map((e, i) => ({ ...e, equity: e.equity }));
 const sheet = playbook.sheetKey ? sheetStats.headline : null;

 return (
  <div
   onClick={onClick}
   className="edgelog-card p-5 cursor-pointer hover:border-[var(--green)] transition-colors group"
   style={{ borderTop: `3px solid ${playbook.color}` }}
  >
   <div className="flex items-start justify-between mb-3">
    <div>
     <div className="flex items-center gap-2 mb-1">
      {playbook.category && (
       <span className="pill" style={{ background: `color-mix(in srgb, ${playbook.color} 14%, transparent)`, color: playbook.color }}>
        {playbook.category}
       </span>
      )}
             {playbook.isDefault && (
       <span className="pill bg-[var(--gold-soft)] text-[var(--gold)]">DEFAULT</span>
      )}
      {sheet && (
       <span className="pill bg-[var(--bg-3)] border border-[var(--rule)] text-[var(--text-3)]" title="Tested sheet: backtest average">
        BACKTEST +{sheet.expectancyR.toFixed(2)}R
       </span>
      )}
     </div>
     <h3 className="text-[16px] font-bold" style={{ fontFamily: "var(--font-newsreader)" }}>
      {playbook.name}
     </h3>
    </div>
    <button
     onClick={(e) => { e.stopPropagation(); onDelete(); }}
     className="p-1.5 hover:bg-[var(--bg-3)] text-[var(--text-4)] hover:text-[var(--red)] opacity-0 group-hover:opacity-100 transition-opacity"
    >
     <Trash2 className="w-3.5 h-3.5" />
    </button>
   </div>

   <p className="text-[11px] text-[var(--text-3)] line-clamp-2 mb-4 min-h-[28px]">
    {playbook.description || "No description"}
   </p>

   {/* Stats grid */}
   <div className="grid grid-cols-2 gap-3 mb-4">
    <div>
     <div className="label-mono mb-1">Net P&L</div>
     <div className={`text-[18px] font-serif font-bold ${isWin ? "text-profit" : "text-loss"}`}>
      {fmtMoney(s.netPnl, true)}
     </div>
    </div>
    <div>
     <div className="label-mono mb-1">Win Rate</div>
     <div className="text-[18px] font-serif font-bold" style={{
      color: s.winRate >= 50 ? "var(--green)" : s.winRate >= 40 ? "var(--gold)" : "var(--red)",
     }}>
      {fmtPct(s.winRate, 0)}
     </div>
    </div>
    <div>
     <div className="label-mono mb-1">Profit Factor</div>
     <div className="text-[14px] font-serif font-semibold">
      {(s.profitFactor ?? 0).toFixed(2)}
     </div>
    </div>
    <div>
     <div className="label-mono mb-1">Avg R</div>
     <div className={`text-[14px] font-serif font-semibold ${s.totalTrades > 0 ? ((s.avgRMultiple ?? 0) >= 0 ? "text-profit" : "text-loss") : "text-[var(--text-4)]"}`}>
      {s.totalTrades > 0 ? `${(s.avgRMultiple ?? 0) >= 0 ? "+" : ""}${(s.avgRMultiple ?? 0).toFixed(2)}R` : "—"}
     </div>
    </div>
   </div>

   {/* Mini equity curve */}
   {equityData.length > 1 && (
    <div className="h-[60px] -mx-2">
     <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={equityData} margin={{ top: 5, right: 5, bottom: 0, left: 5 }}>
       <defs>
        <linearGradient id={`pb-${playbook.id}`} x1="0" y1="0" x2="0" y2="1">
         <stop offset="0%" stopColor={playbook.color} stopOpacity={0.4} />
         <stop offset="100%" stopColor={playbook.color} stopOpacity={0} />
        </linearGradient>
       </defs>
       <Area
        type="monotone"
        dataKey="equity"
        stroke={playbook.color}
        strokeWidth={1.5}
        fill={`url(#pb-${playbook.id})`}
       />
      </AreaChart>
     </ResponsiveContainer>
    </div>
   )}

   <div className="flex items-center justify-between pt-3 mt-3 border-t border-[var(--rule)]">
    <span className="text-[11px] font-serif text-[var(--text-3)]">
     {playbook.tradeCount} trades
     {playbook.live && playbook.live.scoredTrades > 0 && (
      <>
       {" · "}
       <span className={playbook.live.totalR >= 0 ? "text-profit" : "text-loss"}>
        {playbook.live.totalR >= 0 ? "+" : ""}{playbook.live.totalR.toFixed(2)}R
       </span>
      </>
     )}
    </span>
    <span className="text-[11px] text-[var(--green)] flex items-center gap-1 group-hover:gap-1.5 transition-all">
     View Details →
    </span>
   </div>

   {sheet && (
    <p className="mt-2 text-[10px] font-serif text-[var(--text-3)]">
     Tested sheet: {sheet.winRatePct}% win · +{sheet.expectancyR.toFixed(2)}R avg · {sheet.charts} charts — open for the sheet numbers.
    </p>
   )}
  </div>
 );
}

function CreatePlaybookModal({ onClose, onCreate }: { onClose: () => void; onCreate: (d: any) => void }) {
 const [name, setName] = useState("");
 const [description, setDescription] = useState("");
 const [category, setCategory] = useState("ICT");
 const [rules, setRules] = useState("");
 const [color, setColor] = useState("var(--green)");

 const COLORS = ["var(--green)", "var(--purple)", "var(--red)", "var(--gold)", "var(--blue)"];

 return (
  <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
   <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
   <div className="relative w-full max-w-lg bg-[var(--bg-2)] border border-[var(--rule)] p-6">
    <div className="flex items-center justify-between mb-4">
     <h3 className="text-[18px] font-bold" style={{ fontFamily: "var(--font-newsreader)" }}>
      New Playbook
     </h3>
     <button onClick={onClose} className="p-2 hover:bg-[var(--bg-3)]">
      <X className="w-4 h-4" />
     </button>
    </div>

    <div className="space-y-4">
     <div>
      <label className="label-mono block mb-2">Name *</label>
      <input
       value={name}
       onChange={(e) => setName(e.target.value)}
       placeholder="e.g. OTE Resonance, Silver Bullet"
       className="w-full bg-[var(--bg-3)] border border-[var(--rule)] px-3 py-2 text-[13px] focus:outline-none focus:ring-1 focus:ring-[var(--green)]"
      />
     </div>

     <div className="grid grid-cols-2 gap-3">
      <div>
       <label className="label-mono block mb-2">Category</label>
       <select
        value={category}
        onChange={(e) => setCategory(e.target.value)}
        className="w-full bg-[var(--bg-3)] border border-[var(--rule)] px-3 py-2 text-[12px]"
       >
        <option value="ICT">ICT</option>
        <option value="SMC">SMC</option>
        <option value="Breakout">Breakout</option>
        <option value="Reversal">Reversal</option>
        <option value="Trend">Trend Following</option>
        <option value="Trend Continuation">Trend Continuation</option>
        <option value="Scalp">Scalp</option>
        <option value="Swing">Swing</option>
        <option value="Other">Other</option>
       </select>
      </div>
      <div>
       <label className="label-mono block mb-2">Color</label>
       <div className="flex items-center gap-2 pt-1.5">
        {COLORS.map(c => (
         <button
          key={c}
          onClick={() => setColor(c)}
          className={`w-6 h-6 rounded-full ${color === c ? "ring-2 ring-offset-2 ring-offset-[var(--bg-2)]" : ""}`}
          style={{ background: c, boxShadow: color === c ? `0 0 0 2px ${c}` : "none" }}
         />
        ))}
       </div>
      </div>
     </div>

     <div>
      <label className="label-mono block mb-2">Description</label>
      <textarea
       value={description}
       onChange={(e) => setDescription(e.target.value)}
       rows={2}
       placeholder="What is this strategy? When does it apply?"
       className="w-full bg-[var(--bg-3)] border border-[var(--rule)] px-3 py-2 text-[12px] focus:outline-none focus:ring-1 focus:ring-[var(--green)] resize-none"
      />
     </div>

     <div>
      <label className="label-mono block mb-2">Rules / Checklist</label>
      <textarea
       value={rules}
       onChange={(e) => setRules(e.target.value)}
       rows={5}
       placeholder={"1. Identify HTF bias\n2. Wait for killzone open\n3. Mark OTE 62-79% retracement\n4. Confirm with displacement\n5. Enter on LTF confirmation\n6. Stop beyond sweep\n7. Target opposing liquidity"}
       className="w-full bg-[var(--bg-3)] border border-[var(--rule)] px-3 py-2 text-[12px] font-serif focus:outline-none focus:ring-1 focus:ring-[var(--green)] resize-none"
      />
     </div>

     <button
      onClick={() => name.trim() && onCreate({ name, description, rules, category, color })}
      disabled={!name.trim()}
      className="w-full py-2.5 bg-[var(--green)] text-[var(--bg-0)] font-semibold text-[13px] hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2"
     >
      <Save className="w-4 h-4" /> Create Playbook
     </button>
    </div>
   </div>
  </div>
 );
}

function PlaybookDetail({ playbook, onClose, onNavigate = () => {}, onMakeDefault, onSetSheet, showSheet = false }: {
 playbook: Playbook;
 onClose: () => void;
 onNavigate?: (p: any) => void;
 onMakeDefault?: (id: string) => void;
 /** Attach or remove the tested sheet on this playbook. */
 onSetSheet?: (id: string, sheetKey: string | null) => void;
 /** Show the tested 687-chart sheet numbers next to the live ones. */
 showSheet?: boolean;
}) {
 const s = playbook.stats;
 const live = playbook.live;
 const equityData = playbook.equityCurve.map(e => ({ ...e, equity: e.equity }));
 const rules = playbook.rules?.split("\n").filter(r => r.trim()) ?? [];

 return (
  <div className="fixed inset-0 z-50 flex justify-end">
   <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
   <div className="relative w-full max-w-2xl bg-[var(--bg-1)] border-l border-[var(--rule)] slide-in-right overflow-y-auto">
    {/* Header */}
    <div className="sticky top-0 bg-[var(--bg-1)] border-b border-[var(--rule)] p-6 z-10" style={{ borderTop: `4px solid ${playbook.color}` }}>
     <div className="flex items-start justify-between">
      <div>
       <div className="flex items-center gap-2 mb-2">
        {playbook.category && (
         <span className="pill" style={{ background: `color-mix(in srgb, ${playbook.color} 14%, transparent)`, color: playbook.color }}>
          {playbook.category}
         </span>
        )}
        {s.netPnl > 0 && (
         <span className="pill bg-[var(--gold-soft)] text-[var(--gold)] flex items-center gap-1">
          <Award className="w-2.5 h-2.5" /> Profitable
         </span>
        )}
        {playbook.isDefault ? (
         <span className="pill bg-[var(--gold-soft)] text-[var(--gold)]">DEFAULT FOR TELEGRAM</span>
        ) : (
         <button
          onClick={() => onMakeDefault?.(playbook.id)}
          className="pill bg-[var(--bg-3)] border border-[var(--rule)] hover:border-[var(--gold)] hover:text-[var(--gold)] text-[var(--text-3)]"
         >
          Make default
         </button>
        )}
       </div>
       <h2 className="text-[24px] font-bold" style={{ fontFamily: "var(--font-newsreader)" }}>
        {playbook.name}
       </h2>
       {playbook.description && (
        <p className="text-[12px] text-[var(--text-3)] mt-1 max-w-md">{playbook.description}</p>
       )}
      </div>
      <button onClick={onClose} className="p-2 hover:bg-[var(--bg-3)]">
       <X className="w-4 h-4" />
      </button>
     </div>
    </div>

    <div className="p-6 space-y-6">
     {/* Stats grid */}
     <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
      <DetailStat label="Net P&L" value={fmtMoney(s.netPnl, true)} tone={s.netPnl >= 0 ? "profit" : "loss"} />
      <DetailStat label="Win Rate" value={fmtPct(s.winRate)} tone={s.winRate >= 50 ? "profit" : "loss"} />
      <DetailStat label="Profit Factor" value={(s.profitFactor ?? 0).toFixed(2)} tone={(s.profitFactor ?? 0) >= 1.5 ? "profit" : "loss"} />
      <DetailStat label="Expectancy" value={fmtMoney(s.expectancy, true)} tone={s.expectancy >= 0 ? "profit" : "loss"} />
      <DetailStat label="Total Trades" value={String(s.totalTrades)} tone="neutral" />
      <DetailStat label="Avg Win" value={fmtMoney(s.avgWin)} tone="profit" />
      <DetailStat label="Avg Loss" value={fmtMoney(s.avgLoss)} tone="loss" />
      <DetailStat label="Avg R" value={s.totalTrades > 0 ? `${(s.avgRMultiple ?? 0) >= 0 ? "+" : ""}${(s.avgRMultiple ?? 0).toFixed(2)}R` : "—"} tone={s.totalTrades > 0 ? ((s.avgRMultiple ?? 0) >= 0 ? "profit" : "loss") : "neutral"} />
     </div>

     {/* ── Tested baseline: the 687-chart sheet, the plan on paper ── */}
     {showSheet ? <SheetBaseline /> : (
      <div className="edgelog-card p-4 flex items-center justify-between gap-3">
       <p className="text-[11px] font-serif text-[var(--text-3)]">
        No tested sheet on this playbook.
       </p>
       <button
        onClick={() => onSetSheet?.(playbook.id, "strategy-687")}
        className="pill bg-[var(--bg-3)] border border-[var(--rule)] hover:border-[var(--green)] hover:text-[var(--green)] text-[var(--text-3)] flex-shrink-0"
       >
        Attach tested sheet
       </button>
      </div>
     )}
     {showSheet && live && live.scoredTrades > 0 && <LiveVsSheet live={live} />}
     {showSheet && (
      <div className="flex justify-end -mt-3">
       <button
        onClick={() => onSetSheet?.(playbook.id, null)}
        className="text-[10px] font-serif text-[var(--text-4)] hover:text-[var(--red)] underline underline-offset-2"
       >
        Remove tested sheet
       </button>
      </div>
     )}

     {/* ── Live trades: the strategy as it is running now ── */}
     <div className="edgelog-card p-5">
      <div className="flex items-baseline justify-between mb-3">
       <h3 className="text-[14px] font-semibold" style={{ fontFamily: "var(--font-newsreader)" }}>
        Live trades
       </h3>
       {live && live.lastTrade && (
        <span className="text-[10px] font-serif text-[var(--text-3)]">
         last close {new Date(live.lastTrade).toLocaleDateString("en-US", { month: "short", day: "2-digit" })}
        </span>
       )}
      </div>

      {!live || live.scoredTrades === 0 ? (
       <p className="text-[11px] font-serif text-[var(--text-3)]">
        No closed trades with an R multiple on this playbook yet.
        {live && live.trades > 0 ? ` ${live.trades} closed trades need a stop loss to score.` : ""}
       </p>
      ) : (
       <div className="space-y-4">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
         <MiniStat label="Total R" value={`${live.totalR >= 0 ? "+" : ""}${live.totalR.toFixed(2)}R`} good={live.totalR >= 0} />
         <MiniStat label="Avg R" value={`${live.avgR >= 0 ? "+" : ""}${live.avgR.toFixed(2)}R`} good={live.avgR >= 0} />
         <MiniStat label="Win rate" value={`${live.winRatePct}%`} good={live.winRatePct >= 50} />
         <MiniStat label="Max loss streak" value={String(live.maxLossStreak)} good={live.maxLossStreak < 4} />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
         <GroupTable title="By session" rows={live.bySession} />
         <GroupTable title="By symbol" rows={live.bySymbol} />
        </div>

        <div className="flex flex-wrap gap-x-6 gap-y-1 text-[11px] font-serif text-[var(--text-3)]">
         <span>{live.trades} closed · {live.wins}W / {live.losses}L</span>
         <span>Long {live.long.trades} · {live.long.totalR >= 0 ? "+" : ""}{live.long.totalR.toFixed(2)}R</span>
         <span>Short {live.short.trades} · {live.short.totalR >= 0 ? "+" : ""}{live.short.totalR.toFixed(2)}R</span>
         {live.avgWinR != null && <span>Avg win {live.avgWinR >= 0 ? "+" : ""}{live.avgWinR.toFixed(2)}R</span>}
         {live.avgLossR != null && <span>Avg loss {live.avgLossR.toFixed(2)}R</span>}
        </div>
       </div>
      )}
     </div>

     {/* Equity curve */}
     {equityData.length > 1 && (
      <div className="edgelog-card p-4">
       <h3 className="text-[13px] font-semibold mb-3" style={{ fontFamily: "var(--font-newsreader)" }}>
        Equity Curve
       </h3>
       <div className="h-[200px]">
        <ResponsiveContainer width="100%" height="100%">
         <AreaChart data={equityData} margin={{ top: 5, right: 5, bottom: 0, left: 0 }}>
          <defs>
           <linearGradient id={`pb-detail-${playbook.id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={playbook.color} stopOpacity={0.4} />
            <stop offset="100%" stopColor={playbook.color} stopOpacity={0} />
           </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 6" stroke="var(--rule)" vertical={false} />
          <XAxis
           dataKey="date"
           tick={{ fontSize: 9, fill: "var(--text-3)", fontFamily: 'var(--font-geist-mono)' }}
           tickLine={false} axisLine={false}
           minTickGap={50}
          />
          <YAxis
           tick={{ fontSize: 9, fill: "var(--text-3)", fontFamily: 'var(--font-geist-mono)' }}
           tickLine={false} axisLine={false}
           tickFormatter={(v) => fmtMoneyShort(v)}
           width={45}
          />
          <Tooltip
           contentStyle={{
            background: "var(--bg-3)", border: "1px solid var(--rule)", borderRadius: 0,
            fontSize: 11, fontFamily: 'var(--font-geist-mono)',
           }}
           formatter={(v: number) => [fmtMoney(v, true), "Equity"]}
          />
          <ReferenceLine y={0} stroke="var(--text-4)" />
          <Area
           type="monotone"
           dataKey="equity"
           stroke={playbook.color}
           strokeWidth={2}
           fill={`url(#pb-detail-${playbook.id})`}
          />
         </AreaChart>
        </ResponsiveContainer>
       </div>
      </div>
     )}

     {/* Rules */}
     {rules.length > 0 && (
      <div className="edgelog-card p-5">
       <h3 className="text-[14px] font-semibold mb-3" style={{ fontFamily: "var(--font-newsreader)" }}>
        Strategy Rules
       </h3>
       <div className="space-y-2">
        {rules.map((rule, i) => (
         <div key={i} className="flex items-start gap-3">
          <span
           className="w-5 h-5 flex items-center justify-center text-[10px] font-serif font-bold flex-shrink-0 mt-0.5"
           style={{ background: `color-mix(in srgb, ${playbook.color} 14%, transparent)`, color: playbook.color }}
          >
           {i + 1}
          </span>
          <span className="text-[12px] text-[var(--text-2)]">{rule.replace(/^\d+\.\s*/, "")}</span>
         </div>
        ))}
       </div>
      </div>
     )}

     <button
      onClick={() => {
       // UX (BATCH-EDGELOG-UX): pre-filter the trade log to this playbook.
       // We push `?playbookId=...` into the URL so TradeLogPage can read it
       // on initial mount and apply it as a filter. The URL is then cleared
       // by TradeLogPage after consumption.
       try {
        const url = new URL(window.location.href);
        url.searchParams.set("playbookId", playbook.id);
        window.history.pushState({}, "", url.toString());
       } catch {
        /* pushState may throw in rare cross-origin cases — non-fatal */
       }
       onNavigate("trade-log");
       onClose();
      }}
      className="w-full py-2.5 bg-[var(--bg-3)] border border-[var(--rule)] hover:bg-[var(--bg-4)] font-medium text-[12px] flex items-center justify-center gap-2"
     >
      <TrendingUp className="w-4 h-4" /> View Trades for this Strategy
     </button>
    </div>
   </div>
  </div>
 );
}

/**
 * The backtested numbers from the 687-chart workbook. These do not change
 * with the journal: they say what the plan scored on paper. The Live trades
 * block below says what you are doing now.
 */
/**
 * Live results next to the tested sheet. The gap is live minus sheet, so a
 * minus number is the cost of execution: hesitation, early closes, news.
 */
function LiveVsSheet({ live }: { live: LiveStats }) {
 const h = sheetStats.headline;
 const winGap = live.winRatePct - h.winRatePct;
 const rGap = live.avgR - h.expectancyR;
 const tone = (n: number) => (n >= 0 ? "text-profit" : "text-loss");
 const sgn = (n: number, dp = 2) => `${n >= 0 ? "+" : ""}${n.toFixed(dp)}`;

 return (
  <div className="edgelog-card p-5">
   <h3 className="text-[14px] font-semibold mb-1" style={{ fontFamily: "var(--font-newsreader)" }}>
    Live vs sheet
   </h3>
   <p className="text-[11px] font-serif text-[var(--text-3)] mb-3">
    Gap = live minus the sheet. A minus gap is the cost of execution, not bad luck.
   </p>
   <table className="w-full text-[12px] font-serif">
    <thead>
     <tr className="text-[var(--text-3)] border-b border-[var(--rule)]">
      <th className="text-left py-1.5 font-normal">Metric</th>
      <th className="text-right py-1.5 font-normal">Sheet</th>
      <th className="text-right py-1.5 font-normal">Live</th>
      <th className="text-right py-1.5 font-normal">Gap</th>
     </tr>
    </thead>
    <tbody>
     <tr className="border-b border-[var(--rule)]">
      <td className="py-1.5">Win rate</td>
      <td className="text-right">{h.winRatePct}%</td>
      <td className="text-right">{live.winRatePct}%</td>
      <td className={`text-right ${tone(winGap)}`}>{sgn(winGap, 0)} pts</td>
     </tr>
     <tr>
      <td className="py-1.5">Avg R</td>
      <td className="text-right">{sgn(h.expectancyR)}R</td>
      <td className="text-right">{sgn(live.avgR)}R</td>
      <td className={`text-right ${tone(rGap)}`}>{sgn(rGap)}R</td>
     </tr>
    </tbody>
   </table>
   <p className="text-[10px] font-serif text-[var(--text-4)] mt-2">
    {live.scoredTrades} scored live trades. Under 30, the gap is still noise.
   </p>
  </div>
 );
}

function SheetBaseline() {
 const h = sheetStats.headline;
 const t = sheetStats.timing;
 const s = sheetStats.segments;

 return (
  <div className="edgelog-card p-5">
   <div className="flex items-baseline justify-between mb-1">
    <h3 className="text-[14px] font-semibold" style={{ fontFamily: "var(--font-newsreader)" }}>
     Tested baseline — the 687-chart sheet
    </h3>
    <span className="text-[10px] font-serif text-[var(--text-3)]">
     {h.charts} charts · {h.scoredCharts} scored · as of {sheetStats.asOf}
    </span>
   </div>
   <p className="text-[11px] font-serif text-[var(--text-3)] mb-3">
    What the plan scored on paper. It does not move with your journal.
    The Live trades block below is what you do now.
   </p>

   <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
    <MiniStat label="Win rate" value={`${h.winRatePct}%`} good={h.winRatePct >= 50} />
    <MiniStat label="Expectancy" value={`+${h.expectancyR.toFixed(2)}R`} good />
    <MiniStat label="Total R" value={`+${h.totalR.toFixed(1)}R`} good />
    <MiniStat label="Worst loss streak" value={String(h.maxLossStreak)} good={h.maxLossStreak < 4} />
   </div>

   <div className="overflow-x-auto">
    <table className="w-full text-[11px] font-serif">
     <thead>
      <tr className="text-[var(--text-3)] border-b border-[var(--rule)]">
       <th className="text-left py-1.5 font-normal">Pair</th>
       <th className="text-right py-1.5 font-normal">Charts</th>
       <th className="text-right py-1.5 font-normal">Win %</th>
       <th className="text-right py-1.5 font-normal">Net R</th>
       <th className="text-right py-1.5 font-normal">Avg R</th>
       <th className="text-left py-1.5 font-normal pl-3">Note</th>
      </tr>
     </thead>
     <tbody>
      {sheetStats.instruments.map(row => (
       <tr key={row.pair} className="border-b border-[var(--rule)]/50">
        <td className="py-1.5 font-semibold">{row.pair}</td>
        <td className="text-right py-1.5">{row.charts}</td>
        <td className="text-right py-1.5">{row.winRatePct}%</td>
        <td className={`text-right py-1.5 ${row.netR >= 0 ? "text-[var(--green)]" : "text-[var(--red)]"}`}>
         {row.netR >= 0 ? "+" : ""}{row.netR.toFixed(1)}R
        </td>
        <td className="text-right py-1.5">{row.avgR.toFixed(2)}R</td>
        <td className="py-1.5 pl-3 text-[var(--text-3)]">{"note" in row ? row.note : row.code}</td>
       </tr>
      ))}
     </tbody>
    </table>
   </div>

   <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-[11px] font-serif text-[var(--text-3)]">
    <span>Short setup {s.shortSetupWinRatePct}%</span>
    <span>Asia session {s.asiaSessionWinRatePct}%</span>
    <span>4h entry +{s.fourHourEntryAvgR.toFixed(2)}R</span>
    <span>Winner had {s.winnerRoomMfeR.toFixed(2)}R room</span>
    <span>Best day {t.bestWeekday} +{t.bestWeekdayAvgR.toFixed(2)}R</span>
    <span>Median winner held {t.winnerHoldDaysMedian} days</span>
   </div>

   <div className="mt-2 flex flex-wrap gap-2">
    {t.targetsR.map(x => (
     <span key={x.r} className="pill bg-[var(--bg-3)] border border-[var(--rule)] text-[var(--text-3)]">
      {x.r}R hit {x.sharePct}%
     </span>
    ))}
   </div>

   <p className="mt-3 text-[10px] font-serif text-[var(--text-3)] leading-relaxed">
    Honest limits: the charts showed future candles, so 2.5R and 3R are
    ceilings, not promises. Forecast with {h.winRatePct}%, not the 85.5% chart read.
    Source: {sheetStats.source}.
   </p>
  </div>
 );
}

function MiniStat({ label, value, good }: { label: string; value: string; good: boolean }) {
 return (
  <div className="bg-[var(--bg-3)] border border-[var(--rule)] p-3">
   <div className="label-mono mb-1">{label}</div>
   <div className={`text-[16px] font-serif font-bold ${good ? "text-profit" : "text-loss"}`}>{value}</div>
  </div>
 );
}

function GroupTable({ title, rows }: { title: string; rows: { key: string; trades: number; winRatePct: number; totalR: number }[] }) {
 if (rows.length === 0) return null;
 return (
  <div>
   <div className="label-mono mb-1.5">{title}</div>
   <table className="w-full text-[11px] font-serif">
    <thead>
     <tr className="text-[var(--text-4)] border-b border-[var(--border-soft)]">
      <th className="text-left py-1 font-normal"></th>
      <th className="text-right py-1 font-normal">Trades</th>
      <th className="text-right py-1 font-normal">Win</th>
      <th className="text-right py-1 font-normal">Total R</th>
     </tr>
    </thead>
    <tbody>
     {rows.map((r) => (
      <tr key={r.key} className="border-b border-[var(--border-soft)] last:border-0">
       <td className="py-1 text-[var(--text-2)]">{r.key}</td>
       <td className="py-1 text-right">{r.trades}</td>
       <td className="py-1 text-right">{r.winRatePct}%</td>
       <td className={`py-1 text-right ${r.totalR >= 0 ? "text-profit" : "text-loss"}`}>
        {r.totalR >= 0 ? "+" : ""}{r.totalR.toFixed(2)}R
       </td>
      </tr>
     ))}
    </tbody>
   </table>
  </div>
 );
}

function DetailStat({ label, value, tone }: { label: string; value: string; tone: "profit" | "loss" | "neutral" }) {
 const color = {
  profit: "var(--green)",
  loss: "var(--red)",
  neutral: "var(--text-2)",
 }[tone];
 return (
  <div className="edgelog-card p-3.5">
   <div className="label-mono mb-1">{label}</div>
   <div className="text-[16px] font-serif font-bold" style={{ color }}>{value}</div>
  </div>
 );
}

export default PlaybooksPage;
