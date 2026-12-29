"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2, RefreshCw, Download, Bell } from "lucide-react";

type Row = {
  ticker: string;
  name: string;
  level: number | null;
  levelDate: string | null;
  returns: Record<string, number | null>;
  gaps: Record<string, number | null>;
  label: string;
};

type Data = {
  market: string;
  benchmark: string;
  benchmarkName: string;
  periods: string[];
  rows: Row[];
  groups: Record<string, string[]>;
  generatedAt: string;
};

const LABEL_COLOR: Record<string, string> = {
  Leading: "text-positive",
  Emerging: "text-chart-3",
  Cooling: "text-muted-foreground",
  Lagging: "text-negative",
};

function fmt(v: number | null, digits = 2) {
  if (v == null) return "—";
  return `${v >= 0 ? "+" : ""}${v.toFixed(digits)}`;
}

function gapClass(v: number | null) {
  if (v == null) return "text-muted-foreground";
  return v > 0 ? "text-positive" : v < 0 ? "text-negative" : "text-foreground";
}

const SNAP_KEY = "sector-rotation-snapshot";

interface Snapshot { market: string; at: string; labels: Record<string, string>; gaps3m: Record<string, number | null> }

export function SectorRotationPage() {
  const [market, setMarket] = useState<"us" | "in">("us");
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [alertMsg, setAlertMsg] = useState<string | null>(null);

  // Load last snapshot from localStorage
  useEffect(() => {
    try {
      const raw = localStorage.getItem(SNAP_KEY);
      if (raw) setSnapshot(JSON.parse(raw));
    } catch {}
  }, []);

  async function load(m = market) {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/quant-macro/sector-rotation?market=${m}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as Data;
      setData(json);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load(market);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [market]);

  // Compute changes vs snapshot
  const changes = useMemo(() => {
    if (!data || !snapshot || snapshot.market !== data.market) return [];
    const out: { ticker: string; from: string; to: string }[] = [];
    for (const r of data.rows) {
      const prev = snapshot.labels[r.ticker];
      if (prev && prev !== r.label) out.push({ ticker: r.ticker, from: prev, to: r.label });
    }
    return out;
  }, [data, snapshot]);

  useEffect(() => {
    if (changes.length > 0) {
      setAlertMsg(`Sector bucket changes: ${changes.map((c) => `${c.ticker} ${c.from}->${c.to}`).join(", ")}`);
    } else {
      setAlertMsg(null);
    }
  }, [changes]);

  function saveSnapshot() {
    if (!data) return;
    const snap: Snapshot = {
      market: data.market,
      at: data.generatedAt,
      labels: Object.fromEntries(data.rows.map((r) => [r.ticker, r.label])),
      gaps3m: Object.fromEntries(data.rows.map((r) => [r.ticker, r.gaps["3M"]])),
    };
    localStorage.setItem(SNAP_KEY, JSON.stringify(snap));
    setSnapshot(snap);
  }

  async function sendAlert() {
    if (!alertMsg) return;
    try {
      await fetch("/api/quant-macro/sector-rotation-alert", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: alertMsg }),
      });
    } catch {}
  }

  function exportCsv() {
    if (!data) return;
    const header = ["Ticker", "Name", ...data.periods, "Label"];
    const lines = [header.join(",")];
    for (const r of data.rows) {
      lines.push([r.ticker, r.name, ...data.periods.map((p) => r.gaps[p] ?? ""), r.label].join(","));
    }
    const blob = new Blob([lines.join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `sector-rotation-${data.market}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const top7 = useMemo(() => {
    if (!data) return [];
    return [...data.rows].sort((a, b) => (b.gaps["3M"] ?? -Infinity) - (a.gaps["3M"] ?? -Infinity)).slice(0, 7);
  }, [data]);

  if (loading) {
    return (
      <div className="p-6 max-w-6xl">
        <div className="mb-6">
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">Quant Macro</p>
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">Sector Rotation</h1>
        </div>
        <div className="flex items-center justify-center gap-2 border border-border bg-card py-12">
          <Loader2 size={16} className="animate-spin text-muted-foreground" />
          <span className="text-sm text-muted-foreground">Loading sector data…</span>
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="p-6 max-w-6xl">
        <div className="mb-6">
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">Quant Macro</p>
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">Sector Rotation</h1>
        </div>
        <div className="border border-destructive/40 bg-destructive/5 p-4 text-center">
          <p className="text-sm text-foreground mb-2">{error ?? "Failed to load data"}</p>
          <button onClick={() => load()} className="text-xs border border-border px-3 py-1.5 text-muted-foreground hover:text-foreground hover:border-foreground transition-colors">
            Retry
          </button>
        </div>
      </div>
    );
  }

  const periods = data.periods;

  return (
    <div className="p-6 max-w-6xl">
      <div className="mb-6 flex items-start justify-between gap-3">
        <div>
          <p className="text-xs text-muted-foreground uppercase tracking-widest mb-1">Quant Macro</p>
          <h1 className="font-serif text-2xl md:text-3xl text-foreground">Sector Rotation</h1>
          <p className="text-xs text-muted-foreground mt-1">
            {data.benchmarkName} sectors vs {data.benchmark}. Relative gap in percentage points. Labels from 3M and 1Y gaps.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => setMarket(market === "us" ? "in" : "us")} className="text-xs border border-border px-3 py-1.5 text-muted-foreground hover:text-foreground hover:border-foreground transition-colors">
            {market === "us" ? "Switch to India (NSE)" : "Switch to US"}
          </button>
          <button onClick={exportCsv} className="text-xs border border-border px-3 py-1.5 text-muted-foreground hover:text-foreground hover:border-foreground transition-colors flex items-center gap-1.5">
            <Download size={12} /> CSV
          </button>
          <button onClick={() => load()} className="text-xs border border-border px-3 py-1.5 text-muted-foreground hover:text-foreground hover:border-foreground transition-colors flex items-center gap-1.5">
            <RefreshCw size={12} /> Refresh
          </button>
        </div>
      </div>

      {alertMsg && (
        <div className="border border-amber-500/40 bg-amber-500/5 p-3 mb-4 flex items-center justify-between gap-3">
          <p className="text-xs text-foreground">{alertMsg}</p>
          <button onClick={sendAlert} className="text-xs border border-border px-2 py-1 text-muted-foreground hover:text-foreground flex items-center gap-1">
            <Bell size={12} /> Log alert
          </button>
        </div>
      )}

      <div className="flex items-center gap-2 mb-4">
        <button onClick={saveSnapshot} className="text-xs border border-border px-3 py-1.5 text-muted-foreground hover:text-foreground hover:border-foreground transition-colors">
          Save snapshot
        </button>
        {snapshot && (
          <span className="text-xs text-muted-foreground">
            Last snapshot: {new Date(snapshot.at).toLocaleString()} ({snapshot.market})
          </span>
        )}
      </div>

      {/* Rotation groups */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        {(["Leading", "Emerging", "Cooling", "Lagging"] as const).map((g) => (
          <div key={g} className="border border-border bg-card p-3">
            <div className="flex items-baseline justify-between mb-1">
              <span className={`text-sm font-semibold ${LABEL_COLOR[g]}`}>{g}</span>
              <span className="text-xs text-muted-foreground">{data.groups[g].length}</span>
            </div>
            <p className="text-[11px] text-muted-foreground leading-snug">
              {g === "Leading" && "Beat benchmark over 3M and 1Y"}
              {g === "Emerging" && "Beat benchmark over 3M only"}
              {g === "Cooling" && "Beat benchmark over 1Y only"}
              {g === "Lagging" && "Trailed in both periods"}
            </p>
            <p className="text-xs mt-2 font-tabular">
              {data.groups[g].join(", ") || "—"}
            </p>
          </div>
        ))}
      </div>

      {/* Relative performance bars (3M gap) */}
      <div className="border border-border bg-card p-4 mb-6">
        <h3 className="text-sm font-semibold mb-3">Relative performance · 3M gap vs {data.benchmark} (pp)</h3>
        <div className="space-y-1.5">
          {top7.map((r) => {
            const g = r.gaps["3M"];
            const maxAbs = Math.max(...data.rows.map((x) => Math.abs(x.gaps["3M"] ?? 0)), 1);
            const width = g != null ? (Math.abs(g) / maxAbs) * 50 : 0;
            return (
              <div key={r.ticker} className="flex items-center gap-2 text-xs">
                <span className="w-28 font-serif text-foreground truncate">{r.name}</span>
                <div className="flex-1 flex items-center">
                  <div className="w-1/2 flex justify-end">
                    {g != null && g < 0 && (
                      <div className="bg-negative/70 h-3" style={{ width: `${width}%` }} />
                    )}
                  </div>
                  <div className="w-px h-4 bg-border" />
                  <div className="w-1/2">
                    {g != null && g >= 0 && (
                      <div className="bg-positive/70 h-3" style={{ width: `${width}%` }} />
                    )}
                  </div>
                </div>
                <span className={`w-16 text-right font-tabular ${gapClass(g)}`}>{fmt(g)}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Full table */}
      <div className="border border-border bg-card overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="bg-muted/30 border-b border-border">
              <th className="px-3 py-2 text-left text-[10px] uppercase tracking-widest text-muted-foreground">Sector</th>
              <th className="px-3 py-2 text-right text-[10px] uppercase tracking-widest text-muted-foreground">Level</th>
              {periods.map((p) => (
                <th key={p} className="px-3 py-2 text-right text-[10px] uppercase tracking-widest text-muted-foreground">{p}</th>
              ))}
              <th className="px-3 py-2 text-left text-[10px] uppercase tracking-widest text-muted-foreground">Rotation</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((r) => (
              <tr key={r.ticker} className="border-b border-border last:border-b-0 hover:bg-muted/20">
                <td className="px-3 py-2.5">
                  <div className="font-serif text-sm text-foreground">{r.name}</div>
                  <div className="text-[10px] text-muted-foreground">{r.ticker}</div>
                </td>
                <td className="px-3 py-2.5 text-right font-tabular">{r.level != null ? r.level.toFixed(2) : "—"}</td>
                {periods.map((p) => (
                  <td key={p} className={`px-3 py-2.5 text-right font-tabular ${gapClass(r.gaps[p])}`}>
                    {fmt(r.gaps[p])}
                  </td>
                ))}
                <td className={`px-3 py-2.5 font-semibold ${LABEL_COLOR[r.label]}`}>{r.label}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-muted-foreground mt-3">
        Returns are price returns without dividends. Gaps are sector return minus {data.benchmark} return in percentage points.
        Labels: Leading beats both 3M and 1Y; Emerging beats 3M only; Cooling beats 1Y only; Lagging beats neither.
        Data: Yahoo Finance daily bars. Generated {new Date(data.generatedAt).toLocaleString()}.
      </p>
    </div>
  );
}

export default SectorRotationPage;
