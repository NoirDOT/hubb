"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { useMacroData } from "@/lib/quant-macro/use-macro-data";

type SecData = { groups: Record<string, string[]>; rows: { ticker: string; name: string; label: string; gaps: Record<string, number | null> }[]; generatedAt: string; benchmarkName: string };

export function DailyBriefPage() {
  const { data: macro, loading: macroLoading, refetch } = useMacroData();
  const [sec, setSec] = useState<SecData | null>(null);
  const [loading, setLoading] = useState(true);

  async function load() {
    setLoading(true);
    try {
      const res = await fetch("/api/quant-macro/sector-rotation?market=us", { cache: "no-store" });
      if (res.ok) setSec(await res.json());
    } catch {}
    setLoading(false);
  }

  useEffect(() => { load(); }, []);

  const regime = (macro as any)?.regime?.regime_label ?? "UNKNOWN";
  const vix = (macro as any)?.regime?.vix;
  const composite = (macro as any)?.composite ?? {};

  const topCcy = useMemo(() => {
    const entries = Object.entries(composite).map(([k, v]) => ({ k, v: Number(v) })).sort((a, b) => b.v - a.v);
    return { strongest: entries.slice(0, 3), weakest: entries.slice(-3).reverse() };
  }, [composite]);

  const leading = sec?.groups?.Leading ?? [];
  const lagging = sec?.groups?.Lagging ?? [];

  if (macroLoading || loading) {
    return (
      <div className="p-6 max-w-4xl">
        <div className="mb-6">
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">Quant Macro</p>
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">Daily Brief</h1>
        </div>
        <div className="flex items-center justify-center gap-2 border border-border bg-card py-12">
          <Loader2 size={16} className="animate-spin text-muted-foreground" />
          <span className="text-sm text-muted-foreground">Loading brief…</span>
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 max-w-4xl">
      <div className="mb-6 flex items-start justify-between gap-3">
        <div>
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">Quant Macro</p>
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">Daily Brief</h1>
          <p className="text-xs text-muted-foreground mt-1">One read across regime, currency strength, and sector rotation.</p>
        </div>
        <button onClick={() => { refetch(); load(); }} className="text-xs border border-border px-3 py-1.5 text-muted-foreground hover:text-foreground hover:border-foreground transition-colors flex items-center gap-1.5">
          <RefreshCw size={12} /> Refresh
        </button>
      </div>

      <div className="border border-border bg-card p-4 mb-4">
        <h3 className="text-sm font-semibold mb-2">Regime</h3>
        <p className="text-sm text-foreground">{regime}{vix != null ? ` · VIX ${Number(vix).toFixed(2)}` : ""}</p>
      </div>

      <div className="border border-border bg-card p-4 mb-4">
        <h3 className="text-sm font-semibold mb-2">Currency strength</h3>
        <p className="text-xs text-muted-foreground mb-1">Strongest: {topCcy.strongest.map((c) => c.k).join(", ") || "—"}</p>
        <p className="text-xs text-muted-foreground">Weakest: {topCcy.weakest.map((c) => c.k).join(", ") || "—"}</p>
      </div>

      <div className="border border-border bg-card p-4 mb-4">
        <h3 className="text-sm font-semibold mb-2">Sector rotation (US)</h3>
        <p className="text-xs text-muted-foreground mb-1">Leading: {leading.join(", ") || "—"}</p>
        <p className="text-xs text-muted-foreground mb-1">Emerging: {(sec?.groups?.Emerging ?? []).join(", ") || "—"}</p>
        <p className="text-xs text-muted-foreground mb-1">Cooling: {(sec?.groups?.Cooling ?? []).join(", ") || "—"}</p>
        <p className="text-xs text-muted-foreground">Lagging: {lagging.join(", ") || "—"}</p>
        <p className="text-xs text-muted-foreground mt-2 italic">
          Read: in a {regime} regime, leading sectors ({leading.join(", ") || "—"}) are the ones beating the benchmark over both 3M and 1Y.
        </p>
      </div>

      <p className="text-xs text-muted-foreground">
        Macro regime and currency data from the macro snapshot. Sector data from Yahoo Finance daily bars.
        {sec?.generatedAt ? ` Sectors generated ${new Date(sec.generatedAt).toLocaleString()}.` : ""}
      </p>
    </div>
  );
}

export default DailyBriefPage;
