"use client";

import { useEffect, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";

type Pt = { date: string; strat: number; bench: number };
type Data = { points: Pt[]; stats: { totalReturnStrat: number; totalReturnBench: number; maxDrawdownStrat: number; periods: number }; generatedAt: string };

export function SectorBacktestPage() {
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true); setError(null);
    try {
      const res = await fetch("/api/quant-macro/sector-backtest", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setData(await res.json());
    } catch (e) { setError(e instanceof Error ? e.message : "Failed"); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []);

  if (loading) return <div className="p-6 max-w-5xl"><div className="mb-6"><p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">Quant Macro</p><h1 className="font-serif text-2xl md:text-3xl text-foreground">Sector Rotation Backtest</h1></div><div className="flex items-center justify-center gap-2 border border-border bg-card py-12"><Loader2 size={16} className="animate-spin text-muted-foreground" /><span className="text-sm text-muted-foreground">Running backtest…</span></div></div>;
  if (error || !data) return <div className="p-6 max-w-5xl"><div className="mb-6"><p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">Quant Macro</p><h1 className="font-serif text-2xl md:text-3xl text-foreground">Sector Rotation Backtest</h1></div><div className="border border-destructive/40 bg-destructive/5 p-4 text-center"><p className="text-sm mb-2">{error}</p><button onClick={load} className="text-xs border border-border px-3 py-1.5">Retry</button></div></div>;

  const fmt = (v: number) => `${v >= 0 ? "+" : ""}${(v * 100).toFixed(2)}%`;

  return (
    <div className="p-6 max-w-5xl">
      <div className="mb-6 flex items-start justify-between gap-3">
        <div>
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">Quant Macro</p>
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">Sector Rotation Backtest</h1>
          <p className="text-xs text-muted-foreground mt-1">Monthly top-3 sectors by 3M return, equal weight, 1-month hold, vs S&P 500 buy-and-hold. Free Yahoo prices.</p>
        </div>
        <button onClick={load} className="text-xs border border-border px-3 py-1.5 text-muted-foreground hover:text-foreground hover:border-foreground transition-colors flex items-center gap-1.5"><RefreshCw size={12} /> Rerun</button>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        <div className="border border-border bg-card p-3">
          <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1">Strategy return</p>
          <p className={`text-xl font-tabular ${data.stats.totalReturnStrat >= 0 ? "text-positive" : "text-negative"}`}>{fmt(data.stats.totalReturnStrat)}</p>
        </div>
        <div className="border border-border bg-card p-3">
          <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1">Benchmark return</p>
          <p className={`text-xl font-tabular ${data.stats.totalReturnBench >= 0 ? "text-positive" : "text-negative"}`}>{fmt(data.stats.totalReturnBench)}</p>
        </div>
        <div className="border border-border bg-card p-3">
          <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1">Max drawdown</p>
          <p className="text-xl font-tabular text-negative">{fmt(data.stats.maxDrawdownStrat)}</p>
        </div>
        <div className="border border-border bg-card p-3">
          <p className="text-[10px] uppercase tracking-widest text-muted-foreground mb-1">Periods</p>
          <p className="text-xl font-tabular text-foreground">{data.stats.periods}</p>
        </div>
      </div>

      <div className="border border-border bg-card overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="bg-muted/30 border-b border-border">
              <th className="px-3 py-2 text-left text-[10px] uppercase tracking-widest text-muted-foreground">Date</th>
              <th className="px-3 py-2 text-right text-[10px] uppercase tracking-widest text-muted-foreground">Strategy</th>
              <th className="px-3 py-2 text-right text-[10px] uppercase tracking-widest text-muted-foreground">Benchmark</th>
            </tr>
          </thead>
          <tbody>
            {data.points.map((p) => (
              <tr key={p.date} className="border-b border-border last:border-b-0">
                <td className="px-3 py-2 font-tabular">{p.date}</td>
                <td className={`px-3 py-2 text-right font-tabular ${p.strat >= 1 ? "text-positive" : "text-negative"}`}>{fmt(p.strat - 1)}</td>
                <td className={`px-3 py-2 text-right font-tabular ${p.bench >= 1 ? "text-positive" : "text-negative"}`}>{fmt(p.bench - 1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default SectorBacktestPage;
