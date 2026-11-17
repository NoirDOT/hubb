"use client";
import { useQuery } from "@tanstack/react-query";
import type { MacroData } from "@/types/quant-macro";
import { useMemo } from "react";

interface CalEv { time?: string; date?: string; currency?: string; event?: string; impact?: string; forecast?: string | number | null; previous?: string | number | null; actual?: string | number | null; }
function isHi(e: CalEv): boolean { const i = (e.impact||"").toLowerCase(); return i.includes("high")||i.includes("critical")||i==="3"||i==="red"; }
function fmtT(e: CalEv): string { if (e.time) return e.time; if (e.date) { const d = new Date(e.date); if (!isNaN(d.getTime())) return `${d.getUTCMonth()+1}/${d.getUTCDate()} ${d.getUTCHours().toString().padStart(2,"0")}:${d.getUTCMinutes().toString().padStart(2,"0")}`; return e.date; } return "—"; }
function fmtV(v: string|number|null|undefined): string { if (v==null||v==="") return "—"; if (typeof v==="number") return v.toFixed(2); return String(v); }

export function ExpectationsSidebar() {
  const { data: m } = useQuery({ queryKey: ["hub","macro-data"], queryFn: async () => { const r = await fetch("/api/quant-macro/macro-data"); if (!r.ok) return null; return (await r.json()) as MacroData; }, staleTime: 60_000 });
  const evs = useMemo(() => { const c = (m?.calendar ?? []) as CalEv[]; return c.filter(isHi).sort((a,b) => (a.time||a.date||"").localeCompare(b.time||b.date||"")).slice(0,5); }, [m?.calendar]);
  const has = evs.length > 0;
  return (
    <div className="rounded-lg border border-[var(--rule)] bg-[var(--paper)] p-3.5">
      <div className="flex justify-between items-baseline mb-2 gap-2"><span className="pepy-label">Expectations</span><span className="pepy-label" style={{opacity:0.6}}>{has?`${evs.length} HIGH-IMPACT`:"NO EVENTS"}</span></div>
      {has ? (<div className="space-y-2">{evs.map((e,i) => (<div key={i} className="border-t border-[var(--soft)] pt-2 first:border-0 first:pt-0"><div className="flex items-baseline justify-between gap-2 mb-1"><span className="pepy-label" style={{textTransform:"none",letterSpacing:"0.04em",fontSize:10,color:"var(--copper)"}}>{fmtT(e)}</span><span className="pepy-label" style={{fontSize:10,color:"var(--ink)"}}>{e.currency||"—"}</span></div><div className="text-[12px] font-serif text-[var(--ink)] leading-tight mb-1.5">{e.event||"Unnamed event"}</div><div className="grid grid-cols-3 gap-1 text-[10px]"><div><span className="pepy-label" style={{fontSize:9,opacity:0.6}}>F</span><span className="font-mono tabular-nums ml-1" style={{color:"var(--ink)"}}>{fmtV(e.forecast)}</span></div><div><span className="pepy-label" style={{fontSize:9,opacity:0.6}}>P</span><span className="font-mono tabular-nums ml-1" style={{color:"var(--ink-2)"}}>{fmtV(e.previous)}</span></div><div><span className="pepy-label" style={{fontSize:9,opacity:0.6}}>A</span><span className="font-mono tabular-nums ml-1" style={{color:e.actual!=null&&e.actual!==""?"var(--stem)":"var(--ink-2)"}}>{fmtV(e.actual)}</span></div></div></div>))}<p className="text-[10px] text-[var(--ink-2)] font-serif mt-2 pt-2 border-t border-[var(--soft)]">F = forecast · P = previous · A = actual.</p></div>) : (<p className="text-[11px] text-[var(--ink-2)] leading-relaxed font-serif">No high-impact events loaded. Run the macro pipeline to fetch this week&apos;s calendar.</p>)}
    </div>
  );
}
export default ExpectationsSidebar;
