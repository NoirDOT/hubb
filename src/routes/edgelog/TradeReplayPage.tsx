"use client";

import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import {
  Play, Pause, SkipBack, SkipForward, Rewind, FastForward,
  ChevronLeft, ChevronRight, Trophy, TrendingDown, TrendingUp, Target,
  Activity, Clock, Zap, Bookmark, BarChart3, ArrowRight,
  ZoomIn, ZoomOut, Maximize2, MousePointer2, Move, AlertTriangle,
} from "lucide-react";
import { CandleChart } from "@/components/edgelog/trade/candle-chart";
import type { PlaybackData, PlaybackEvent } from "@/lib/playback";
import {
  fmtPrice, fmtTime, fmtClock,
  isRealTimeframeAvailable, TF_RETENTION_DAYS,
} from "@/lib/playback";

/* ── Timeframe options ──────────────────────────────────────── */

// No H4 option: Yahoo has no 4h bars, so "H4" was silently daily candles
// mislabelled as 4-hour. Daily replays live under D1 (the API still maps
// legacy H4 requests to 1d honestly).
const TIMEFRAMES = [
  { value: "M1",  label: "1 min" },
  { value: "M5",  label: "5 min" },
  { value: "M15", label: "15 min" },
  { value: "M30", label: "30 min" },
  { value: "H1",  label: "1 hour" },
  { value: "D1",  label: "Daily" },
] as const;

type Timeframe = typeof TIMEFRAMES[number]["value"];

/* ── Types ──────────────────────────────────────────────────── */

interface TradeReplayPageProps {
  initialTradeId?: string | null;
  onNavigate?: (page: "trades") => void;
}

interface TradeListItem {
  id: string;
  ticket: number;
  symbol: string;
  direction: string;
  openTime: string;
  closeTime: string | null;
  openPrice: number;
  closePrice: number | null;
  netProfit: number | null;
  rMultiple: number | null;
  status: string;
  playbook?: { name: string; color: string } | null;
  emotion: string | null;
}

const SPEEDS = [0.5, 1, 2, 4, 8];

export function TradeReplayPage({ initialTradeId, onNavigate }: TradeReplayPageProps) {
  const [tradeList, setTradeList] = useState<TradeListItem[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listLoadingMore, setListLoadingMore] = useState(false);
  const [listPage, setListPage] = useState(1);
  const [listPages, setListPages] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(initialTradeId ?? null);
  const [data, setData] = useState<PlaybackData | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [current, setCurrent] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(2);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "wins" | "losses">("all");

  // Timeframe state
  const [timeframe, setTimeframe] = useState<Timeframe>("H1");
  const [tfOpen, setTfOpen] = useState(false);
  const tfRef = useRef<HTMLDivElement>(null);

  // Chart zoom state (exposed for external controls)
  const [chartZoom, setChartZoom] = useState(12);
  const chartZoomRef = useRef(12);

  const updateChartZoom = useCallback((newZoom: number) => {
    chartZoomRef.current = newZoom;
    setChartZoom(newZoom);
    // Dispatch custom event for CandleChart to pick up
    window.dispatchEvent(new CustomEvent('chartZoom', { detail: { zoom: newZoom } }));
  }, []);

  // Close TF dropdown on outside click
  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (tfRef.current && !tfRef.current.contains(e.target as Node)) setTfOpen(false);
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);

  // Follow the trade picked in the Trade Log. When it changes, open it.
  useEffect(() => {
    if (initialTradeId) setSelectedId(initialTradeId);
  }, [initialTradeId]);

  // Clear the `?tradeId=` param after the page has read it, so a later visit
  // to Replay from the side nav opens the newest trade again.
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has("tradeId")) {
        url.searchParams.delete("tradeId");
        window.history.replaceState({}, "", url.toString());
      }
    } catch {
      /* ignore */
    }
  }, []);

  // Load trade list (page 1). Older pages load on demand.
  useEffect(() => {
    (async () => {
      setListLoading(true);
      try {
        // days=3650: the trades API defaults to a 30-day window, which hid
        // older trades from the replay library entirely.
        const r = await fetch("/api/edgelog/trades?limit=200&page=1&status=closed&days=3650");
        const j = await r.json();
        const rows = Array.isArray(j?.trades) ? j.trades : [];
        setTradeList(rows);
        setListPage(1);
        setListPages(Number(j?.pages) || 1);
        if (!selectedId && rows.length) {
          setSelectedId(rows[0].id);
        }
      } catch (e) {
        console.error(e);
      } finally {
        setListLoading(false);
      }
    })();
  }, []);

  const loadMoreTrades = async () => {
    if (listLoadingMore || listPage >= listPages) return;
    setListLoadingMore(true);
    try {
      const next = listPage + 1;
      const r = await fetch(`/api/edgelog/trades?limit=200&page=${next}&status=closed&days=3650`);
      const j = await r.json();
      const rows: TradeListItem[] = Array.isArray(j?.trades) ? j.trades : [];
      if (r.ok && rows.length) {
        setTradeList((prev) => {
          const seen = new Set(prev.map((t) => t.id));
          return [...prev, ...rows.filter((t) => !seen.has(t.id))];
        });
        setListPage(next);
      }
      if (Number(j?.pages)) setListPages(Number(j.pages));
    } catch (e) {
      console.error(e);
    } finally {
      setListLoadingMore(false);
    }
  };

  // Load playback data when selectedId or timeframe changes
  useEffect(() => {
    if (!selectedId) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      setPlaying(false);
      setData(null); // Clear previous data while loading
      setLoadError(null);
      try {
        const r = await fetch(`/api/edgelog/trades/${selectedId}/playback?timeframe=${timeframe}`);
        if (!r.ok) {
          const errText = await r.text().catch(() => "");
          let msg = `HTTP ${r.status}`;
          try {
            const ej = JSON.parse(errText);
            msg = ej?.error ? `${ej.error}${ej?.reason ? ` — ${ej.reason}` : ""}` : msg;
          } catch { /* keep HTTP status message */ }
          throw new Error(msg);
        }
        
        // Check if response has content before parsing JSON
        const text = await r.text();
        if (!text || text.trim().length === 0) {
          throw new Error('Empty response from server');
        }
        
        let j: PlaybackData;
        try {
          j = JSON.parse(text);
        } catch (parseErr) {
          console.error('[Playback] JSON parse error:', parseErr, 'Response:', text.substring(0, 200));
          throw new Error('Invalid response format');
        }
        
        // Validate required fields exist
        if (!j || !j.candles || !j.meta) {
          console.error('[Playback] Invalid data structure:', j);
          throw new Error('Invalid data structure received');
        }
        
        if (cancelled) return;
        setData(j);
        setCurrent(j.meta?.entryIndex ?? 0);
      } catch (e) {
        console.error('[Playback] Load error:', e);
        if (!cancelled) {
          setData(null);
          setLoadError(e instanceof Error ? e.message : "Failed to load replay");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [selectedId, timeframe, retryNonce]);

  // Playback loop
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!playing || !data || !data.candles || data.candles.length === 0) return;
    if (current >= data.candles.length - 1) {
      setPlaying(false);
      return;
    }
    const interval = Math.max(40, 600 / speed);
    timerRef.current = setTimeout(() => {
      setCurrent(c => Math.min(c + 1, (data?.candles?.length ?? 1) - 1));
    }, interval);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [playing, current, data, speed]);

  // Dispatch play/pause events for live candle animation
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('playbackState', { detail: { playing } }));
  }, [playing]);

  const filteredList = useMemo(() => {
    let list = tradeList;
    if (filter === "wins") list = list.filter(t => (t.netProfit ?? 0) > 0);
    if (filter === "losses") list = list.filter(t => (t.netProfit ?? 0) <= 0);
    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter(t =>
        t.symbol.toLowerCase().includes(q) ||
        String(t.ticket).includes(q) ||
        t.playbook?.name.toLowerCase().includes(q)
      );
    }
    return list;
  }, [tradeList, filter, search]);

  const currentCandle = data && data.candles && data.candles.length > 0 
    ? data.candles[Math.min(current, data.candles.length - 1)] 
    : null;
  const exitReached = !!data && current >= data.meta.exitIndex;

  const livePnl = useMemo(() => {
    if (!data || !currentCandle) return 0;
    if (current < data.meta.entryIndex) return 0;
    if (current >= data.meta.exitIndex) return data.trade.netProfit ?? 0;
    return (currentCandle.c - data.meta.entryPrice) * data.meta.pnlPerPriceUnit;
  }, [data, current, currentCandle]);

  const liveR = useMemo(() => {
    if (!data || !data.meta.slPrice) return undefined;
    if (!currentCandle) return undefined;
    if (current < data.meta.entryIndex) return 0;
    const slDist = Math.abs(data.meta.slPrice - data.meta.entryPrice);
    if (slDist === 0) return undefined;
    const sign = data.meta.direction === "buy" ? 1 : -1;
    return ((currentCandle.c - data.meta.entryPrice) * sign) / slDist;
  }, [data, current, currentCandle]);

  const currentEvent = useMemo(() => {
    if (!data) return null;
    return data.events.find(e => e.index === current) || null;
  }, [data, current]);

  // Selected trade's times (list item first, loaded trade as fallback) —
  // drives which timeframes Yahoo can still serve real bars for.
  const selectedTrade = useMemo(() => {
    const fromList = tradeList.find(t => t.id === selectedId);
    if (fromList) return fromList;
    if (data) {
      return {
        openTime: data.trade.openTime as unknown as string,
        closeTime: data.trade.closeTime as unknown as string | null,
      };
    }
    return undefined;
  }, [tradeList, selectedId, data]);

  // If the current timeframe has no real bars at this trade's age, jump
  // to the best available one (H1 preferred, then Daily).
  useEffect(() => {
    if (!selectedTrade) return;
    if (isRealTimeframeAvailable(timeframe, selectedTrade.openTime)) return;
    const preference: Timeframe[] = ["H1", "D1", "M30", "M15", "M5", "M1"];
    const fallback = preference.find(v => isRealTimeframeAvailable(v, selectedTrade.openTime));
    if (fallback) setTimeframe(fallback);
  }, [selectedTrade, timeframe]);

  const goPrevTrade = useCallback(() => {
    if (!selectedId || !filteredList.length) return;
    const idx = filteredList.findIndex(t => t.id === selectedId);
    if (idx > 0) setSelectedId(filteredList[idx - 1].id);
  }, [selectedId, filteredList]);

  const goNextTrade = useCallback(() => {
    if (!selectedId || !filteredList.length) return;
    const idx = filteredList.findIndex(t => t.id === selectedId);
    if (idx < filteredList.length - 1) setSelectedId(filteredList[idx + 1].id);
  }, [selectedId, filteredList]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT" || (e.target as HTMLElement)?.tagName === "TEXTAREA") return;
      if (e.code === "Space") {
        e.preventDefault();
        setPlaying(p => !p);
      } else if (e.code === "ArrowRight") {
        setPlaying(false);
        setCurrent(c => Math.min(c + 1, (data?.candles?.length ?? 1) - 1));
      } else if (e.code === "ArrowLeft") {
        setPlaying(false);
        setCurrent(c => Math.max(c - 1, 0));
      } else if (e.code === "KeyN") {
        goNextTrade();
      } else if (e.code === "KeyP") {
        goPrevTrade();
      } else if (e.code === "Equal" || e.code === "NumpadAdd") {
        // Zoom in with + key
        e.preventDefault();
        updateChartZoom(Math.min(48, chartZoomRef.current + 4));
      } else if (e.code === "Minus" || e.code === "NumpadSubtract") {
        // Zoom out with - key
        e.preventDefault();
        updateChartZoom(Math.max(4, chartZoomRef.current - 4));
      } else if (e.code === "Digit0") {
        // Reset zoom with 0
        e.preventDefault();
        updateChartZoom(12);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [data, goNextTrade, goPrevTrade, updateChartZoom]);

  return (
    <div className="px-4 md:px-6 lg:px-8 py-5 max-w-[1600px] mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between mb-4 gap-3 flex-wrap">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 bg-gradient-to-br from-[var(--purple)] to-[var(--blue)] flex items-center justify-center shadow-lg">
              <Play className="w-4 h-4 text-[var(--bg-0)]" strokeWidth={2.5} fill="var(--bg-0)" />
            </div>
            <div>
              <h1 className="text-[22px] font-bold tracking-tight" style={{ fontFamily: "var(--font-newsreader)" }}>
                Trade Replay
              </h1>
              <div className="label-mono mt-0.5">Relive the price action · play-by-play</div>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={goPrevTrade}
            disabled={!filteredList.length || filteredList.findIndex(t => t.id === selectedId) <= 0}
            className="edgelog-card px-3 py-2 text-[12px] flex items-center gap-1.5 disabled:opacity-40 hover:border-[var(--rule)] transition">
            <ChevronLeft className="w-4 h-4" /> Prev
          </button>
          <button onClick={goNextTrade}
            disabled={!filteredList.length || filteredList.findIndex(t => t.id === selectedId) >= filteredList.length - 1}
            className="edgelog-card px-3 py-2 text-[12px] flex items-center gap-1.5 disabled:opacity-40 hover:border-[var(--rule)] transition">
            Next <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[1fr_320px] gap-4">
        {/* MAIN COLUMN */}
        <div className="space-y-4 min-w-0">
          {/* Chart Card */}
          <div className="edgelog-card p-3 md:p-4">
            {loading ? (
              <div className="h-[460px] flex items-center justify-center text-[var(--text-3)]">
                <div className="text-center"><div className="skeleton w-full h-[460px]" /></div>
              </div>
            ) : loadError ? (
              <div className="h-[460px] flex items-center justify-center">
                <div className="text-center max-w-md px-4">
                  <AlertTriangle className="w-8 h-8 mx-auto mb-3 text-amber-500" />
                  <div className="text-[15px] font-semibold tracking-tight mb-1" style={{ fontFamily: "var(--font-newsreader)" }}>
                    No real price history for this trade
                  </div>
                  <p className="text-[12px] text-[var(--text-3)] mb-4">
                    {loadError}. Replay only serves real market bars — it never fabricates candles.
                    Try a different timeframe (Daily usually reaches furthest back), or retry if the provider is temporarily unavailable.
                  </p>
                  <div className="flex items-center justify-center gap-1.5 mb-4 flex-wrap">
                    {TIMEFRAMES.map(tf => {
                      const available = !selectedTrade || isRealTimeframeAvailable(tf.value, selectedTrade.openTime);
                      return (
                        <button
                          key={tf.value}
                          disabled={!available}
                          onClick={() => setTimeframe(tf.value)}
                          className={`px-2.5 py-1.5 edgelog-card text-[11px] font-serif font-semibold transition ${
                            timeframe === tf.value ? "text-[var(--green)]" : "text-[var(--text-2)]"
                          } ${!available ? "opacity-40 cursor-not-allowed" : "hover:border-[var(--rule)]"}`}
                        >
                          {tf.value}
                        </button>
                      );
                    })}
                  </div>
                  <button
                    onClick={() => setRetryNonce(n => n + 1)}
                    className="edgelog-card px-3 py-2 text-[12px] hover:border-[var(--rule)] transition"
                  >
                    Retry
                  </button>
                </div>
              </div>
            ) : !data ? (
              <div className="h-[460px] flex items-center justify-center text-[var(--text-3)]">
                <div className="text-center"><div className="skeleton w-full h-[460px]" /></div>
              </div>
            ) : (
              <>
                {/* Trade header strip */}
                <div className="flex items-center justify-between mb-3 flex-wrap gap-3">
                  <div className="flex items-center gap-3">
                    <div className={`pill ${data.meta.direction === "buy" ? "bg-profit-soft text-profit" : "bg-loss-soft text-loss"}`}>
                      {data.meta.direction === "buy" ? "LONG" : "SHORT"}
                    </div>
                    <div>
                      <div className="text-[15px] font-semibold tracking-tight flex items-center gap-2" style={{ fontFamily: "var(--font-newsreader)" }}>
                        {data.trade.symbol} · #{data.trade.ticket}
                        {/* Data source badge */}
                        {(data as any)._meta?.source === "real" ? (
                          <span className="text-[9px] px-1.5 py-0.5 rounded bg-[var(--green-soft)] text-[var(--green)] font-serif font-normal">
                            Live
                          </span>
                        ) : (
                          <span className="text-[9px] px-1.5 py-0.5 rounded bg-[var(--bg-3)] text-[var(--text-3)] font-serif font-normal" title={(data as any)._meta?.reason || "Using simulated price action"}>
                            Simulated
                          </span>
                        )}
                      </div>
                      <div className="label-mono mt-0.5 flex items-center gap-2">
                        {data.meta.timeframe} · {data.candles.length} candles · {data.meta.lots} lots
                        {(data as any).meta?.dataSource === "yahoo-finance" && (
                          <span className="text-[8px] opacity-60">via Yahoo Finance</span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 text-[12px]">
                    <div className="text-right">
                      <div className="label-mono">Entry</div>
                      <div className="font-serif font-semibold text-[var(--gold)]"
                        title={data.meta.fillAnchored === false
                          ? "Logged fill is on a different scale — chart line uses the market price"
                          : "Your logged fill price"}>
                        {fmtPrice(data.meta.loggedEntryPrice ?? data.meta.entryPrice, data.meta.pipSize)}
                      </div>
                    </div>
                    <ArrowRight className="w-3 h-3 text-[var(--text-3)]" />
                    <div className="text-right">
                      <div className="label-mono">Exit</div>
                      {exitReached ? (
                        <div className={`font-serif font-semibold ${(data.trade.netProfit ?? 0) >= 0 ? "text-profit" : "text-loss"}`}>
                          {fmtPrice(data.meta.loggedExitPrice ?? data.meta.exitPrice, data.meta.pipSize)}
                        </div>
                      ) : (
                        <div className="font-serif font-semibold text-[var(--text-3)]">Hidden</div>
                      )}
                    </div>
                    <div className="text-right pl-3 border-l border-[var(--rule)]">
                      <div className="label-mono">Result</div>
                      {exitReached ? (
                        <div className={`font-serif font-bold ${(data.trade.netProfit ?? 0) >= 0 ? "text-profit" : "text-loss"}`}>
                          {(data.trade.netProfit ?? 0) >= 0 ? "+" : ""}${(data.trade.netProfit ?? 0).toFixed(2)}
                        </div>
                      ) : (
                        <div className="font-serif font-bold text-[var(--text-3)]">Hidden</div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Chart */}
                <div className="relative">
                  <CandleChart data={data} current={current} onSeek={(i) => { setPlaying(false); setCurrent(i); }} />
                  
                  {/* Quick zoom controls below chart */}
                  <div className="absolute bottom-3 left-3 z-10 flex items-center gap-1 bg-[var(--bg-2)]/90 backdrop-blur-sm border border-[var(--rule)] rounded-lg px-2 py-1">
                    <ZoomOut className="w-3 h-3 text-[var(--text-3)]" />
                    <input
                      type="range"
                      min={4}
                      max={48}
                      value={chartZoom}
                      onChange={(e) => updateChartZoom(parseInt(e.target.value))}
                      className="w-20 h-1 accent-[var(--purple)]"
                      title="Candle size"
                    />
                    <ZoomIn className="w-3 h-3 text-[var(--text-3)]" />
                    <button
                      onClick={() => updateChartZoom(12)}
                      className="ml-1 p-1 rounded hover:bg-[var(--bg-3)] text-[var(--text-3)] hover:text-[var(--text-1)] transition"
                      title="Reset zoom (0)"
                    >
                      <Maximize2 className="w-3 h-3" />
                    </button>
                  </div>
                  
                  {/* Interaction hints */}
                  <div className="absolute top-3 left-3 z-10 flex items-center gap-2 text-[8px] font-serif text-[var(--text-3)]/60 bg-[var(--bg-2)]/80 backdrop-blur-sm px-2 py-1 rounded border border-[var(--rule)]/50">
                    <MousePointer2 className="w-3 h-3" />
                    <span>Scroll: Zoom</span>
                    <Move className="w-3 h-3 ml-1" />
                    <span>Drag: Pan</span>
                  </div>
                </div>

                {/* Player controls */}
                <div className="mt-3 px-1">
                  {/* Scrubber */}
                  <div className="flex items-center gap-2 mb-2.5">
                    <span className="label-mono whitespace-nowrap">
                      {currentCandle ? fmtClock(currentCandle.t) : "--"}
                    </span>
                    <input
                      type="range" min={0} max={data.candles.length - 1} value={current}
                      onChange={(e) => { setPlaying(false); setCurrent(parseInt(e.target.value)); }}
                      className="flex-1 edgelog-range"
                      style={{
                        background: `linear-gradient(to right, var(--green) 0%, var(--green) ${(current / Math.max(1, data.candles.length - 1)) * 100}%, var(--bg-3) ${(current / Math.max(1, data.candles.length - 1)) * 100}%, var(--bg-3) 100%)`,
                      }}
                    />
                    <span className="label-mono whitespace-nowrap">{data.candles.length} bars</span>
                  </div>

                  {/* Buttons row */}
                  <div className="flex items-center gap-2 justify-center flex-wrap">
                    {/* ★ Timeframe selector */}
                    <div className="relative" ref={tfRef}>
                      <button
                        onClick={() => setTfOpen(!tfOpen)}
                        className="flex items-center gap-1.5 px-3 py-1.5 edgelog-card text-[11px] font-serif font-semibold hover:border-[var(--rule)] transition"
                      >
                        <Clock className="w-3 h-3" />
                        {timeframe}
                        <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                        </svg>
                      </button>
                      {tfOpen && (
                        <div className="absolute bottom-full left-0 mb-1 bg-[var(--bg-2)] border border-[var(--rule)] shadow-lg z-20 min-w-[130px]">
                          <div className="px-3 py-1.5 text-[9px] font-serif text-[var(--text-3)] uppercase tracking-wider border-b border-[var(--rule)]">
                            Timeframe
                          </div>
                          {TIMEFRAMES.map(tf => {
                            const available = !selectedTrade || isRealTimeframeAvailable(tf.value, selectedTrade.openTime);
                            const days = TF_RETENTION_DAYS[tf.value];
                            return (
                              <button
                                key={tf.value}
                                disabled={!available}
                                title={available ? tf.label : `No real ${tf.label} bars for a trade this old (Yahoo keeps ~${days} days)`}
                                onClick={() => { setTimeframe(tf.value); setTfOpen(false); }}
                                className={`block w-full px-3 py-2 text-[11px] font-serif text-left transition ${
                                  !available
                                    ? "opacity-40 cursor-not-allowed text-[var(--text-3)]"
                                    : timeframe === tf.value
                                      ? "text-[var(--green)] font-semibold bg-[var(--green-soft)] hover:bg-[var(--bg-4)]"
                                      : "text-[var(--text-2)] hover:bg-[var(--bg-4)]"
                                }`}
                              >
                                {tf.value} <span className="text-[var(--text-3)] ml-1">{available ? tf.label : "no real data"}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div className="w-px h-5 bg-[var(--rule)]" />

                    <button onClick={() => { setPlaying(false); setCurrent(0); }}
                      className="w-9 h-9 edgelog-card flex items-center justify-center hover:border-[var(--rule)] transition" title="Jump to start">
                      <Rewind className="w-4 h-4" />
                    </button>
                    <button onClick={() => { setPlaying(false); setCurrent(c => Math.max(0, c - 1)); }}
                      className="w-9 h-9 edgelog-card flex items-center justify-center hover:border-[var(--rule)] transition" title="Step back (←)">
                      <SkipBack className="w-4 h-4" />
                    </button>
                    <button onClick={() => setPlaying(p => !p)}
                      className="w-12 h-12 rounded-full bg-gradient-to-br from-[var(--green)] to-[var(--green)] flex items-center justify-center text-[var(--bg-0)] shadow-lg shadow-[var(--green-glow)] hover:scale-105 transition"
                      title="Play/Pause (Space)">
                      {playing ? <Pause className="w-5 h-5" fill="var(--bg-0)" /> : <Play className="w-5 h-5" fill="var(--bg-0)" />}
                    </button>
                    <button onClick={() => { setPlaying(false); setCurrent(c => Math.min(data.candles.length - 1, c + 1)); }}
                      className="w-9 h-9 edgelog-card flex items-center justify-center hover:border-[var(--rule)] transition" title="Step forward (→)">
                      <SkipForward className="w-4 h-4" />
                    </button>
                    <button onClick={() => { setPlaying(false); setCurrent(data.candles.length - 1); }}
                      className="w-9 h-9 edgelog-card flex items-center justify-center hover:border-[var(--rule)] transition" title="Jump to end">
                      <FastForward className="w-4 h-4" />
                    </button>

                    <div className="w-px h-5 bg-[var(--rule)]" />

                    {/* Speed */}
                    <div className="flex items-center gap-1 edgelog-card px-2 py-1">
                      <Zap className="w-3.5 h-3.5 text-[var(--gold)]" />
                      {SPEEDS.map(s => (
                        <button key={s} onClick={() => setSpeed(s)}
                          className={`px-2 py-0.5 rounded text-[11px] font-serif font-semibold transition ${
                            speed === s ? "bg-[var(--gold-soft)] text-[var(--gold)]" : "text-[var(--text-3)] hover:text-[var(--text-1)]"
                          }`}>
                          {s}×
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>

          {/* ── Session Statistics ── */}
          {data && (
            <div className="edgelog-card p-4">
              <div className="flex items-center gap-2 mb-3">
                <Activity className="w-4 h-4 text-[var(--blue)]" />
                <h3 className="text-[14px] font-semibold tracking-tight" style={{ fontFamily: "var(--font-newsreader)" }}>
                  Session Statistics
                </h3>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <Stat label="Total Candles" value={String(data.candles.length)} mono />
                <Stat label="Pre-Trade Bars" value={String(data.meta.preCount)} mono />
                <Stat label="Active Bars" value={String(data.meta.tradeCount)} mono />
                <Stat label="Post-Trade Bars" value={String(data.meta.postCount)} mono />
                {exitReached && (() => {
                  const tradeCandles = data.candles.slice(data.meta.entryIndex, data.meta.exitIndex + 1);
                  const sign = data.meta.direction === "buy" ? 1 : -1;
                  const maeVal = tradeCandles.length > 0 ? (Math.min(...tradeCandles.map(c => c.l)) - data.meta.entryPrice) * sign * data.meta.pnlPerPriceUnit : 0;
                  const mfeVal = tradeCandles.length > 0 ? (Math.max(...tradeCandles.map(c => c.h)) - data.meta.entryPrice) * sign * data.meta.pnlPerPriceUnit : 0;
                  return (
                    <>
                      <Stat label="Max Adverse" value={`$${maeVal.toFixed(2)}`} mono tone="loss" />
                      <Stat label="Max Favorable" value={`$${mfeVal.toFixed(2)}`} mono tone="profit" />
                    </>
                  );
                })()}
                {exitReached && <Stat label="Duration" value={`${Math.round((data.meta.exitIndex - data.meta.entryIndex) * data.meta.timeframeSeconds / 60)} min`} mono />}
                <Stat label="Volatility" value={(data.meta.volatility * 100).toFixed(2) + "%"} mono />
              </div>
            </div>
          )}

          {/* Event Timeline */}
          {data && (
            <div className="edgelog-card p-4">
              <div className="flex items-center gap-2 mb-3">
                <Bookmark className="w-4 h-4 text-[var(--purple)]" />
                <h3 className="text-[14px] font-semibold tracking-tight" style={{ fontFamily: "var(--font-newsreader)" }}>
                  Event Timeline
                </h3>
                <div className="label-mono ml-auto">{data.events.filter((e) => e.index <= current).length} / {data.events.length} milestones</div>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-2">
                {data.events.filter((e) => e.index <= current).map((e, i) => {
                  const isPast = e.index <= current;
                  const isCurrent = e.index === current;
                  const color = (
                    e.type === "entry" ? "var(--gold)" :
                    e.type === "exit" ? ((data.trade.netProfit ?? 0) >= 0 ? "var(--green)" : "var(--red)") :
                    e.type === "mae" ? "var(--red)" :
                    e.type === "mfe" ? "var(--green)" :
                    e.type === "breakeven" ? "var(--blue)" :
                    "var(--text-3)"
                  );
                  const Icon = (
                    e.type === "entry" ? Target :
                    e.type === "exit" ? Trophy :
                    e.type === "mae" ? TrendingDown :
                    e.type === "mfe" ? TrendingUp :
                    e.type === "breakeven" ? Activity :
                    Activity
                  );
                  return (
                    <button key={i} onClick={() => { setPlaying(false); setCurrent(e.index); }}
                      className={`text-left p-2.5 border transition ${
                        isCurrent ? "bg-[var(--bg-3)]" : "bg-[var(--bg-2)]"
                      } ${isPast ? "border-[var(--rule)]" : "border-[var(--border-soft)] opacity-50"}`}
                      style={isCurrent ? { borderColor: color } : {}}>
                      <div className="flex items-center gap-1.5 mb-1">
                        <Icon className="w-3 h-3" style={{ color }} />
                        <span className="text-[10px] font-serif font-semibold uppercase tracking-wider" style={{ color }}>
                          {e.label}
                        </span>
                      </div>
                      <div className="text-[11px] font-serif text-[var(--text-1)]">
                        {fmtPrice(e.price, data.meta.pipSize)}
                      </div>
                      {e.pnl !== undefined && (
                        <div className={`text-[10px] font-serif mt-0.5 ${e.pnl >= 0 ? "text-profit" : "text-loss"}`}>
                          {e.pnl >= 0 ? "+" : ""}${e.pnl.toFixed(2)}
                          {e.rMultiple !== undefined && (
                            <span className="text-[var(--text-3)] ml-1">({e.rMultiple >= 0 ? "+" : ""}{e.rMultiple.toFixed(2)}R)</span>
                          )}
                        </div>
                      )}
                      <div className="text-[9px] text-[var(--text-3)] font-serif mt-1">
                        {fmtClock(e.t)}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* SIDE COLUMN */}
        <div className="space-y-4">
          {/* Live readout */}
          {data && currentCandle && (
            <div className="edgelog-card p-4">
              <div className="label-mono mb-3">Live Position</div>
              <div className="grid grid-cols-2 gap-3 mb-3">
                <Stat label="Current Price" value={fmtPrice(currentCandle.c, data.meta.pipSize)} mono />
                <Stat label="Candle Time" value={fmtClock(currentCandle.t)} mono />
                <Stat label="Unrealized P&L"
                  value={`${livePnl >= 0 ? "+" : ""}$${livePnl.toFixed(2)}`} mono
                  tone={livePnl > 0 ? "profit" : livePnl < 0 ? "loss" : "neutral"} />
                <Stat label="R-Multiple"
                  value={liveR === undefined ? "—" : `${liveR >= 0 ? "+" : ""}${liveR.toFixed(2)}R`} mono
                  tone={liveR === undefined ? "neutral" : liveR > 0 ? "profit" : liveR < 0 ? "loss" : "neutral"} />
              </div>

              {/* Progress bar */}
              <div className="mb-3">
                <div className="flex items-center justify-between mb-1">
                  <span className="label-mono">Trade Progress</span>
                  <span className="text-[10px] font-serif text-[var(--text-2)]">
                    {current < data.meta.entryIndex ? "Pre-trade" :
                     current >= data.meta.exitIndex ? "Post-trade" :
                     `${Math.round(((current - data.meta.entryIndex) / Math.max(1, data.meta.exitIndex - data.meta.entryIndex)) * 100)}%`}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-[var(--bg-3)] overflow-hidden relative">
                  <div className="absolute top-0 bottom-0 w-px bg-[var(--gold)] opacity-60"
                    style={{ left: `${(data.meta.entryIndex / Math.max(1, data.candles.length - 1)) * 100}%` }} />
                  <div className="absolute top-0 bottom-0 w-px bg-[var(--text-3)] opacity-60"
                    style={{ left: `${(data.meta.exitIndex / Math.max(1, data.candles.length - 1)) * 100}%` }} />
                  <div className="h-full rounded-full transition-all" style={{
                    width: `${(current / Math.max(1, data.candles.length - 1)) * 100}%`,
                    background: livePnl >= 0 ? "var(--green)" : "var(--red)", opacity: 0.7,
                  }} />
                </div>
              </div>

              {currentEvent && (
                <div className="p-3 bg-[var(--bg-3)] border border-[var(--rule)]">
                  <div className="flex items-center gap-2 mb-1">
                    <div className="w-2 h-2 rounded-full" style={{
                      background: currentEvent.type === "entry" ? "var(--gold)" :
                        currentEvent.type === "exit" ? "var(--text-1)" :
                        currentEvent.type === "mae" ? "var(--red)" :
                        currentEvent.type === "mfe" ? "var(--green)" : "var(--blue)",
                    }} />
                    <span className="text-[11px] font-serif uppercase tracking-wider text-[var(--text-2)]">
                      {currentEvent.label} reached
                    </span>
                  </div>
                  <div className="text-[11px] text-[var(--text-2)] leading-relaxed">
                    {currentEvent.description}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Trade context */}
          {data && (
            <div className="edgelog-card p-4">
              <div className="label-mono mb-3">Trade Context</div>
              <div className="space-y-2.5 text-[12px]">
                <Row label="Symbol" value={data.trade.symbol} mono />
                <Row label="Direction" value={data.meta.direction.toUpperCase()} mono
                  tone={data.meta.direction === "buy" ? "profit" : "loss"} />
                <Row label="Lots" value={String(data.meta.lots)} mono />
                <Row label="Timeframe" value={timeframe} mono />
                <Row label="Session" value={data.trade.session ?? "—"} />
                {data.trade.playbook && (
                  <div className="flex items-center justify-between">
                    <span className="label-mono">Playbook</span>
                    <span className="pill" style={{ background: `${data.trade.playbook.color}22`, color: data.trade.playbook.color }}>
                      {data.trade.playbook.name}
                    </span>
                  </div>
                )}
                {data.trade.emotion && <Row label="Emotion" value={data.trade.emotion} />}
                {data.trade.rating && (
                  <Row label="Rating" value={"★".repeat(data.trade.rating) + "☆".repeat(5 - data.trade.rating)} />
                )}
                <Row label="Opened" value={fmtTime(new Date(data.trade.openTime).getTime())} mono />
                {data.trade.closeTime && exitReached && (
                  <Row label="Closed" value={fmtTime(new Date(data.trade.closeTime).getTime())} mono />
                )}
                <div className="pt-2 border-t border-[var(--rule)]">
                  <div className="label-mono mb-1.5">Open → Close</div>
                  {exitReached ? (
                    <div className="font-serif text-[11px] text-[var(--text-2)]">
                      {fmtPrice(data.meta.loggedEntryPrice ?? data.meta.entryPrice, data.meta.pipSize)} → {fmtPrice(data.meta.loggedExitPrice ?? data.meta.exitPrice, data.meta.pipSize)}
                      <span className={`ml-2 ${(data.trade.netProfit ?? 0) >= 0 ? "text-profit" : "text-loss"}`}>
                        ({(((data.meta.loggedExitPrice ?? data.meta.exitPrice) - (data.meta.loggedEntryPrice ?? data.meta.entryPrice)) * (data.meta.direction === "buy" ? 1 : -1) >= 0 ? "+" : "")}
                        {(((data.meta.loggedExitPrice ?? data.meta.exitPrice) - (data.meta.loggedEntryPrice ?? data.meta.entryPrice)) * (data.meta.direction === "buy" ? 1 : -1)).toFixed(data.meta.pipSize >= 1 ? 2 : data.meta.pipSize >= 0.01 ? 3 : 5)})
                      </span>
                    </div>
                  ) : (
                    <div className="font-serif text-[11px] text-[var(--text-3)]">Exit and result stay hidden until the replay reaches the close.</div>
                  )}
                </div>
              </div>

              {exitReached && data.trade.notes && (
                <div className="mt-3 pt-3 border-t border-[var(--rule)]">
                  <div className="label-mono mb-1.5">Journal Notes</div>
                  <div className="text-[12px] text-[var(--text-2)] leading-relaxed">{data.trade.notes}</div>
                </div>
              )}
              {exitReached && data.trade.mistakes && (
                <div className="mt-3 pt-3 border-t border-[var(--rule)]">
                  <div className="label-mono mb-1.5 text-[var(--red)]">Mistakes</div>
                  <div className="text-[12px] text-[var(--text-2)] leading-relaxed">{data.trade.mistakes}</div>
                </div>
              )}
              {data.trade.tags && data.trade.tags.length > 0 && (
                <div className="mt-3 pt-3 border-t border-[var(--rule)]">
                  <div className="label-mono mb-1.5">Tags</div>
                  <div className="flex flex-wrap gap-1.5">
                    {data.trade.tags.map((t, i) => (
                      <span key={i} className="pill bg-[var(--bg-3)] text-[var(--text-2)]">{t.tag}</span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ── Keyboard Shortcuts Help ── */}
      <div className="mt-4 edgelog-card p-3">
        <div className="flex items-center gap-2 mb-2">
          <span className="label-mono">Keyboard Shortcuts</span>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[10px] font-serif text-[var(--text-3)]">
          <span><kbd className="px-1 py-0.5 bg-[var(--bg-3)] rounded border border-[var(--rule)]">Space</kbd> Play/Pause</span>
          <span><kbd className="px-1 py-0.5 bg-[var(--bg-3)] rounded border border-[var(--rule)]">←→</kbd> Step frame</span>
          <span><kbd className="px-1 py-0.5 bg-[var(--bg-3)] rounded border border-[var(--rule)]">+/-</kbd> Zoom in/out</span>
          <span><kbd className="px-1 py-0.5 bg-[var(--bg-3)] rounded border border-[var(--rule)]">0</kbd> Reset zoom</span>
          <span><kbd className="px-1 py-0.5 bg-[var(--bg-3)] rounded border border-[var(--rule)]">N/P</kbd> Next/Prev trade</span>
        </div>
      </div>

      {/* Trade selector strip at bottom */}
      <div className="mt-4 edgelog-card p-3">
        <div className="flex items-center gap-2 mb-2 flex-wrap">
          <BarChart3 className="w-3.5 h-3.5 text-[var(--text-3)]" />
          <span className="label-mono">Trade Library</span>
          <div className="ml-auto flex items-center gap-1">
            {(["all", "wins", "losses"] as const).map(f => (
              <button key={f} onClick={() => setFilter(f)}
                className={`px-2 py-1 rounded text-[11px] font-medium transition ${
                  filter === f ? "bg-[var(--bg-3)] text-[var(--text-1)]" : "text-[var(--text-3)] hover:text-[var(--text-1)]"
                }`}>
                {f === "all" ? "All" : f === "wins" ? "Wins" : "Losses"}
              </button>
            ))}
            <input type="text" placeholder="Search symbol/ticket/playbook..."
              value={search} onChange={(e) => setSearch(e.target.value)}
              className="ml-2 bg-[var(--bg-3)] border border-[var(--rule)] px-2.5 py-1 text-[12px] w-[200px]" />
          </div>
        </div>
        <div className="flex gap-2 overflow-x-auto pb-1">
          {listLoading ? (
            <div className="text-[12px] text-[var(--text-3)] px-2 py-1">Loading trades...</div>
          ) : filteredList.length === 0 ? (
            <div className="text-[12px] text-[var(--text-3)] px-2 py-1">No trades match.</div>
          ) : (
            filteredList.map((t) => {
              const isWin = (t.netProfit ?? 0) >= 0;
              const isSelected = t.id === selectedId;
              return (
                <button key={t.id} onClick={() => setSelectedId(t.id)}
                  className={`shrink-0 px-3 py-2 border text-left transition min-w-[140px] ${
                    isSelected ? "bg-[var(--bg-3)] border-[var(--green)]" : "bg-[var(--bg-2)] border-[var(--rule)] hover:border-[var(--rule)]"
                  }`}>
                  <div className="flex items-center justify-between mb-0.5">
                    <span className="text-[11px] font-serif font-semibold">{t.symbol}</span>
                    <span className={`pill ${isWin ? "bg-profit-soft text-profit" : "bg-loss-soft text-loss"}`}>
                      {t.direction === "buy" ? "L" : "S"}
                    </span>
                  </div>
                  <div className={`text-[12px] font-serif font-semibold ${isWin ? "text-profit" : "text-loss"}`}>
                    {isWin ? "+" : ""}${(t.netProfit ?? 0).toFixed(2)}
                  </div>
                  <div className="text-[9px] font-serif text-[var(--text-3)] mt-0.5">
                    #{t.ticket} · {new Date(t.openTime).toLocaleDateString()}
                  </div>
                </button>
              );
            })
          )}
          {!listLoading && listPage < listPages && (
            <button
              onClick={loadMoreTrades}
              disabled={listLoadingMore}
              className="shrink-0 px-3 py-2 border border-[var(--rule)] bg-[var(--bg-2)] text-[11px] font-serif text-[var(--text-2)] hover:border-[var(--green)] disabled:opacity-50"
            >
              {listLoadingMore ? "Loading…" : "Load older trades"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/* ─── Sub-components ────────────────────────────────────────── */

function Stat({ label, value, mono, tone = "neutral" }: {
  label: string; value: string; mono?: boolean;
  tone?: "profit" | "loss" | "neutral";
}) {
  return (
    <div>
      <div className="label-mono mb-0.5">{label}</div>
      <div className={`${mono ? "font-serif" : ""} text-[14px] font-semibold ${
        tone === "profit" ? "text-profit" : tone === "loss" ? "text-loss" : "text-[var(--text-1)]"
      }`}>
        {value}
      </div>
    </div>
  );
}

function Row({ label, value, mono, tone = "neutral" }: {
  label: string; value: string; mono?: boolean;
  tone?: "profit" | "loss" | "neutral";
}) {
  return (
    <div className="flex items-center justify-between">
      <span className="label-mono">{label}</span>
      <span className={`${mono ? "font-serif" : ""} text-[var(--text-1)] ${
        tone === "profit" ? "text-profit" : tone === "loss" ? "text-loss" : ""
      }`}>
        {value}
      </span>
    </div>
  );
}
export default TradeReplayPage;
