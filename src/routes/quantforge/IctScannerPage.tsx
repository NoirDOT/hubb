"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertCircle,
  Clock,
  Crosshair,
  Loader2,
  RefreshCw,
  Target,
  Zap,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type {
  IctDirection,
  IctKillzone,
  IctScanResult,
  IctSignal,
  IctStrategy,
  IctStrategyStatus,
} from "@/types/ict-scanner";

// ─── Helpers ────────────────────────────────────────────────────────────

function fmtPrice(v: number): string {
  if (!Number.isFinite(v)) return "—";
  // 5 decimals for FX, 2 for crypto/indices/metals
  if (v < 10) return v.toFixed(5);
  if (v < 1000) return v.toFixed(3);
  return v.toFixed(2);
}

function fmtTimeAgo(iso: string): string {
  if (!iso) return "never";
  const ms = Date.now() - new Date(iso).getTime();
  if (ms < 60_000) return `${Math.max(1, Math.floor(ms / 1000))}s ago`;
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)}m ago`;
  if (ms < 86_400_000) return `${Math.floor(ms / 3_600_000)}h ago`;
  return `${Math.floor(ms / 86_400_000)}d ago`;
}

const STATUS_TINT: Record<string, string> = {
  active: "border-emerald-500/40 text-emerald-600 dark:text-emerald-400",
  testing: "border-amber-500/40 text-amber-600 dark:text-amber-400",
  archived: "border-muted-foreground/30 text-muted-foreground",
};

const KZ_LABEL: Record<string, string> = {
  london: "London",
  new_york: "New York",
  asian: "Asian",
  off_session: "Off-session",
};

const DIR_TINT: Record<IctDirection, string> = {
  LONG: "border-emerald-500/40 text-emerald-600 dark:text-emerald-400",
  SHORT: "border-destructive/40 text-destructive",
};

const TIMEFRAMES = ["15m", "30m", "1H", "4H", "1D"] as const;

// ─── Page ────────────────────────────────────────────────────────────────

export function IctScannerPage() {
  const [strategies, setStrategies] = useState<IctStrategy[]>([]);
  const [scan, setScan] = useState<IctScanResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [source, setSource] = useState<"live" | "sample">("sample");
  const [error, setError] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [autoRunTriggered, setAutoRunTriggered] = useState(false);

  // Filter state
  const [strategyFilter, setStrategyFilter] = useState<string>("all");
  const [instrumentFilter, setInstrumentFilter] = useState<string>("all");
  const [minConfidence, setMinConfidence] = useState<number>(0);

  // Initial load — fetch the latest scan + strategy catalog
  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/ict-scanner", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      setStrategies(json.strategies ?? []);
      setScan(json.scan ?? null);
      setSource(json.source ?? "sample");
      // If we got sample data, flag the "scanning in background" banner
      // so the user knows live signals are coming (~2 min).
      const gotSample = (json.source ?? "sample") === "sample";
      setAutoRunTriggered((prev) => prev || gotSample);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to load scan");
    } finally {
      setLoading(false);
    }
  }, []);

  // Run a fresh scan — POSTs to /api/ict-scanner with the current filter config
  const runScan = useCallback(async () => {
    setRunning(true);
    setError(null);
    try {
      const body: Record<string, unknown> = {};
      if (strategyFilter !== "all") body.strategies = [strategyFilter];
      if (instrumentFilter !== "all") body.instruments = [instrumentFilter];
      const res = await fetch("/api/ict-scanner", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      setStrategies(json.strategies ?? strategies);
      setScan(json.scan ?? null);
      setSource(json.source ?? "live");
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Scan failed");
    } finally {
      setRunning(false);
    }
  }, [strategyFilter, instrumentFilter, strategies]);

  // Initial mount
  useEffect(() => {
    loadData();
  }, [loadData]);

  // Auto-refresh poller — every 60s when toggle is on
  useEffect(() => {
    if (!autoRefresh) return;
    const interval = setInterval(() => {
      // Silent refresh — only update state, don't flip the loading flag
      fetch("/api/ict-scanner", { cache: "no-store" })
        .then((r) => r.json())
        .then((json) => {
          setStrategies(json.strategies ?? []);
          setScan(json.scan ?? null);
          setSource(json.source ?? "sample");
        })
        .catch(() => {
          /* swallow — silent poll */
        });
    }, 60_000);
    return () => clearInterval(interval);
  }, [autoRefresh]);

  // Background-scan poller: while autoRunTriggered is true and we're still
  // showing sample data, poll every 20s. Once the live scan completes
  // (source flips from "sample" to "live"), the banner disappears.
  useEffect(() => {
    if (!autoRunTriggered || source !== "sample") return;
    const interval = setInterval(() => {
      fetch("/api/ict-scanner", { cache: "no-store" })
        .then((r) => r.json())
        .then((json) => {
          setStrategies(json.strategies ?? []);
          setScan(json.scan ?? null);
          setSource(json.source ?? "sample");
          if ((json.source ?? "sample") !== "sample") {
            setAutoRunTriggered(false);
          }
        })
        .catch(() => {
          /* swallow - silent poll */
        });
    }, 20_000);
    return () => clearInterval(interval);
  }, [autoRunTriggered, source]);

  // Derived data
  const allInstruments = useMemo(() => {
    const s = new Set<string>();
    for (const strat of strategies) {
      for (const i of strat.instruments) s.add(i);
    }
    return Array.from(s).sort();
  }, [strategies]);

  const filteredSignals = useMemo(() => {
    if (!scan) return [];
    return scan.signals.filter((s) => {
      if (strategyFilter !== "all" && s.strategyId !== strategyFilter) return false;
      if (instrumentFilter !== "all" && s.symbol !== instrumentFilter) return false;
      if ((s.confidence ?? 0) < minConfidence) return false;
      return true;
    });
  }, [scan, strategyFilter, instrumentFilter, minConfidence]);

  const activeStratCount = strategies.filter((s) => s.status === "active").length;
  const testingStratCount = strategies.filter((s) => s.status === "testing").length;

  // ── Loading skeleton ─────────────────────────────────────────────────
  if (loading && !scan) {
    return (
      <div className="px-6 lg:px-10 pt-8 pb-16">
        <PageHeader source={source} />
        <div className="mt-6 flex items-center justify-center gap-2 border border-border bg-card py-12">
          <Loader2 size={16} className="animate-spin text-muted-foreground" />
          <span className="text-sm text-muted-foreground">Loading scanner...</span>
        </div>
      </div>
    );
  }

  // ── Scanning-in-background banner ────────────────────────────────────
  // When the API returned sample data + auto-run was triggered, the live
  // scan is firing in the background (~2 min). Show a banner so the user
  // knows the ETH-USD / BTC-USD signals they see are sample data.
  const showScanningBanner = autoRunTriggered && source === "sample" && !loading;

  return (
    <div className="px-6 lg:px-10 pt-8 pb-16">
      <PageHeader source={source} />

      {showScanningBanner && (
        <div className="mt-4 border border-amber-500/40 bg-amber-500/8 p-3 flex items-center gap-3">
          <AlertCircle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">
              Scanning in background - showing sample data
            </p>
            <p className="text-[11px] text-amber-700 dark:text-amber-300 mt-0.5">
              The first live ICT scan takes ~2 min. Auto-refreshing every 20s - the banner disappears once live signals arrive.
            </p>
          </div>
          <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-600 dark:text-amber-400 shrink-0" />
        </div>
      )}

      {/* ── Hero stats ── */}
      <div className="mt-6 grid grid-cols-2 sm:grid-cols-4 gap-x-8 gap-y-4">
        <StatTile
          icon={<Crosshair className="h-3 w-3" />}
          label="Strategies"
          value={strategies.length.toString()}
          caption={`${activeStratCount} active · ${testingStratCount} testing`}
        />
        <StatTile
          icon={<Zap className="h-3 w-3" />}
          label="Last scan"
          value={scan ? fmtTimeAgo(scan.timestamp) : "—"}
          caption={scan ? `${scan.symbolsScanned} instruments scanned` : "no scan yet"}
        />
        <StatTile
          icon={<Activity className="h-3 w-3" />}
          label="Signals"
          value={scan ? scan.totalSignals.toString() : "—"}
          caption={scan ? `Killzone: ${KZ_LABEL[scan.killzone]}` : "—"}
          valueClass={
            scan && scan.totalSignals > 0
              ? "text-emerald-600 dark:text-emerald-400"
              : undefined
          }
        />
        <StatTile
          icon={<Target className="h-3 w-3" />}
          label="Timeframe"
          value={scan?.timeframe ?? "—"}
          caption="ICT 1H / 15m default"
        />
      </div>

      {/* ── Action bar ── */}
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <button
          onClick={runScan}
          disabled={running}
          className={cn(
            "pepy-btn-primary",
            "inline-flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
          )}
        >
          {running ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <RefreshCw className="h-3.5 w-3.5" />
          )}
          {running ? "Scanning..." : "Run Scan"}
        </button>

        <label className="inline-flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none">
          <input
            type="checkbox"
            checked={autoRefresh}
            onChange={(e) => setAutoRefresh(e.target.checked)}
            className="h-3 w-3 accent-emerald-600"
          />
          Auto-refresh (60s)
        </label>

        <span className="text-[10px] uppercase tracking-wider text-muted-foreground font-serif">
          <Clock className="inline h-3 w-3 mr-1 -translate-y-0.5" />
          {scan ? new Date(scan.timestamp).toLocaleString() : "no scan"}
        </span>
      </div>

      {/* ── Error toast ── */}
      {error && (
        <div className="mt-4 border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}

      {/* ── Filter bar ── */}
      <section className="mt-8">
        <h2 className="pepy-heading-md">Strategy Catalog</h2>
        <p className="pepy-subtitle mt-1">
          {strategies.length} ICT/SMC strategies — research data shown is fixed
          (win rates, sample sizes, R multiples). Live signals come from{" "}
          {source === "live" ? "real Yahoo OHLCV" : "sample fallback data"}.
        </p>

        <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
          <FilterSelect
            label="Strategy"
            value={strategyFilter}
            onChange={setStrategyFilter}
            options={[
              { value: "all", label: "All strategies" },
              ...strategies.map((s) => ({
                value: s.id,
                label: s.name,
              })),
            ]}
          />
          <FilterSelect
            label="Instrument"
            value={instrumentFilter}
            onChange={setInstrumentFilter}
            options={[
              { value: "all", label: "All instruments" },
              ...allInstruments.map((i) => ({ value: i, label: i })),
            ]}
          />
          <div className="flex flex-col gap-1.5">
            <span className="pepy-label">
              Min confidence: {(minConfidence * 100).toFixed(0)}%
            </span>
            <input
              type="range"
              min={0}
              max={100}
              step={10}
              value={minConfidence * 100}
              onChange={(e) => setMinConfidence(Number(e.target.value) / 100)}
              className="w-full accent-emerald-600 mt-2"
            />
          </div>
        </div>
      </section>

      {/* ── Strategy grid ── */}
      <section className="mt-6">
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {strategies
            .filter(
              (s) =>
                strategyFilter === "all" || s.id === strategyFilter
            )
            .map((s) => (
              <StrategyCard key={s.id} strategy={s} />
            ))}
        </div>
      </section>

      {/* ── Results: signals ── */}
      <section className="mt-10">
        <div className="flex items-baseline justify-between gap-3 mb-4">
          <h2 className="pepy-heading-md">Current Signals</h2>
          <span className="pepy-label">
            {filteredSignals.length} of {scan?.signals.length ?? 0}
          </span>
        </div>

        {!scan || scan.signals.length === 0 ? (
          <div className="border border-border bg-card p-6 text-center">
            <p className="text-sm text-muted-foreground">
              No signals in the latest scan. Run a fresh scan or change filters.
            </p>
          </div>
        ) : filteredSignals.length === 0 ? (
          <div className="border border-border bg-card p-6 text-center">
            <p className="text-sm text-muted-foreground">
              No signals match the current filters. Loosen the strategy /
              instrument / confidence filter.
            </p>
          </div>
        ) : (
          <div className="border border-border bg-card max-h-[600px] overflow-y-auto">
            <div className="grid grid-cols-[1fr_1.2fr_0.6fr_0.8fr_0.8fr_0.8fr_0.6fr] min-w-[820px] bg-muted/30 border-b border-border sticky top-0 z-10">
              {["Instrument", "Strategy", "Dir", "Entry", "Stop Loss", "Take Profit", "Conf"].map(
                (h) => (
                  <div
                    key={h}
                    className="px-3 py-2 text-[10px] uppercase tracking-widest text-muted-foreground"
                  >
                    {h}
                  </div>
                )
              )}
            </div>
            {filteredSignals.map((sig, i) => (
              <SignalRow key={`${sig.strategyId}-${sig.symbol}-${i}`} sig={sig} />
            ))}
          </div>
        )}

        {/* ── Signals by instrument ── */}
        {scan && Object.keys(scan.signalsBySymbol).length > 0 && (
          <div className="mt-6">
            <h3 className="pepy-label mb-2">Signals by instrument</h3>
            <div className="flex flex-wrap gap-2">
              {Object.entries(scan.signalsBySymbol).map(([sym, count]) => (
                <span
                  key={sym}
                  className={cn(
                    "pepy-series-chip",
                    count === 0 && "off"
                  )}
                >
                  <span className="dot" />
                  {sym}: <span className="font-tabular">{count}</span>
                </span>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

// ─── Sub-components ────────────────────────────────────────────────────

function PageHeader({ source }: { source: "live" | "sample" }) {
  return (
    <div className="lg:max-w-[75%]">
      <p className="text-xs text-muted-foreground uppercase tracking-widest mb-2 font-serif">
        QuantForge
      </p>
      <h1 className="pepy-heading-lg m-0">ICT Scanner</h1>
      <p className="pepy-subtitle m-0 mt-3 max-w-[620px]">
        18-strategy ICT/SMC scanner — ported from the Python{" "}
        <code className="pepy-code">ict_agent.py</code>. Scans FX, crypto,
        metals, and indices for setups in the London / NY / Asian killzones.
      </p>
      <div className="mt-3">
        {source === "live" ? (
          <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-emerald-500/40 text-emerald-600 dark:text-emerald-400">
            Live Yahoo data
          </span>
        ) : (
          <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-amber-500/40 text-amber-600 dark:text-amber-400">
            Sample data — run a scan
          </span>
        )}
      </div>
    </div>
  );
}

function StatTile({
  icon,
  label,
  value,
  caption,
  valueClass,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  caption?: string;
  valueClass?: string;
}) {
  return (
    <div className="flex flex-col gap-1.5 min-w-0 border border-border bg-card p-4">
      <span className="pepy-label inline-flex items-center gap-1.5">
        {icon}
        {label}
      </span>
      <span className={cn("pepy-value truncate", valueClass)} title={value}>
        {value}
      </span>
      {caption && (
        <span className="text-[11px] text-muted-foreground">{caption}</span>
      )}
    </div>
  );
}

function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label className="pepy-label">{label}</label>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="border border-border bg-card px-3 py-2 text-sm text-foreground focus:outline-none focus:border-foreground"
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  );
}

function StrategyCard({ strategy }: { strategy: IctStrategy }) {
  const statusTint = STATUS_TINT[strategy.status];
  return (
    <article className="border border-border bg-card p-4 flex flex-col gap-3">
      {/* Header: name + status */}
      <div className="flex items-start justify-between gap-2">
        <h3 className="font-serif text-base text-foreground leading-tight">
          {strategy.name}
        </h3>
        <span
          className={cn(
            "text-[10px] uppercase tracking-wider px-1.5 py-0.5 border whitespace-nowrap",
            statusTint
          )}
        >
          {strategy.status}
        </span>
      </div>

      {/* Concept */}
      <p className="text-xs text-muted-foreground leading-relaxed line-clamp-3">
        {strategy.concept}
      </p>

      {/* Stats grid */}
      <div className="grid grid-cols-3 gap-2 mt-1">
        <Stat label="Win rate" value={`${strategy.winRate.toFixed(1)}%`} />
        <Stat label="R multiple" value={`${strategy.rMultiple.toFixed(1)}R`} />
        <Stat label="Sample" value={strategy.sampleSize.toString()} />
      </div>

      {/* Timeframe + confidence */}
      <div className="flex items-center justify-between gap-2 pt-2 border-t border-border">
        <span className="pepy-label">{strategy.timeframe}</span>
        <div className="flex items-center gap-2">
          <div className="w-16 h-1.5 bg-muted overflow-hidden">
            <div
              className="h-full bg-emerald-600 dark:bg-emerald-500"
              style={{ width: `${strategy.confidence * 100}%` }}
            />
          </div>
          <span className="pepy-value text-xs">
            {(strategy.confidence * 100).toFixed(0)}%
          </span>
        </div>
      </div>

      {/* Tags */}
      <div className="flex flex-wrap gap-1.5">
        {strategy.tags.slice(0, 4).map((tag) => (
          <span
            key={tag}
            className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 border border-border text-muted-foreground"
          >
            {tag}
          </span>
        ))}
      </div>

      {/* Instruments */}
      <div className="text-[11px] text-muted-foreground">
        <span className="font-serif">{strategy.instruments.length}</span> instruments
      </div>
    </article>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[10px] uppercase tracking-widest text-muted-foreground">
        {label}
      </span>
      <span className="font-tabular text-sm text-foreground">{value}</span>
    </div>
  );
}

function SignalRow({ sig }: { sig: IctSignal }) {
  const dirTint = DIR_TINT[sig.direction];
  return (
    <div className="grid grid-cols-[1fr_1.2fr_0.6fr_0.8fr_0.8fr_0.8fr_0.6fr] min-w-[820px] border-b border-border last:border-b-0 hover:bg-muted/20">
      <div className="px-3 py-2.5 font-serif text-xs text-foreground">
        {sig.symbol}
      </div>
      <div className="px-3 py-2.5 text-xs text-foreground truncate" title={sig.strategyId ?? sig.label}>
        {sig.strategyId ?? sig.label}
      </div>
      <div className="px-3 py-2.5">
        <span
          className={cn(
            "text-[10px] uppercase tracking-wider px-1.5 py-0.5 border inline-block",
            dirTint
          )}
        >
          {sig.direction}
        </span>
      </div>
      <div className="px-3 py-2.5 font-tabular text-xs text-foreground">
        {fmtPrice(sig.entry ?? 0)}
      </div>
      <div className="px-3 py-2.5 font-tabular text-xs text-destructive">
        {fmtPrice(sig.stop ?? 0)}
      </div>
      <div className="px-3 py-2.5 font-tabular text-xs text-emerald-600 dark:text-emerald-400">
        {fmtPrice(sig.target ?? 0)}
      </div>
      <div className="px-3 py-2.5 font-tabular text-xs text-foreground">
        {(((sig.confidence ?? 0)) * 100).toFixed(0)}%
      </div>
    </div>
  );
}

export default IctScannerPage;
