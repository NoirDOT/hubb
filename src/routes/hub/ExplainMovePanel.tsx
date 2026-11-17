"use client";

// ─── ExplainMovePanel ───────────────────────────────────────────────────────
//
// HUBB's "Explain Move" feature — the answer to MRKT's killer feature.
// Given a symbol + timestamp + observed move, this panel:
//   1. Aggregates news + calendar + regime + ICT signals + user trades
//   2. LLM-synthesizes a plain-English explanation
//   3. Shows the explanation + the source data blocks
//
// This is BETTER than MRKT because HUBB includes:
//   • ICT/SMC structural signals (MRKT doesn't have these)
//   • The user's own trades from EdgeLog (MRKT doesn't have a journal)
//   • The macro regime context (MRKT has a bias dashboard but not the full regime)

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import {
  Sparkles,
  Loader2,
  AlertCircle,
  Newspaper,
  Calendar,
  TrendingUp,
  Activity,
  Wallet,
  ChevronDown,
  ChevronUp,
  Clock,
  ArrowUp,
  ArrowDown,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";

// ─── Types (mirror the API response) ────────────────────────────────────────

interface NewsItem {
  title: string;
  source: string;
  publishedAt: string;
  impact?: string;
  sentiment?: string;
}

interface CalendarEvent {
  date: string;
  time: string;
  currency: string;
  event: string;
  importance: string;
  forecast?: string;
  previous?: string;
  actual?: string;
}

interface IctSignalSummary {
  strategy: string;
  direction: string;
  killzone: string;
  confidence: number;
  note: string;
}

interface UserTradeSummary {
  ticket: number;
  symbol: string;
  direction: string;
  openPrice: number;
  closePrice: number | null;
  profit: number | null;
  rMultiple: number | null;
  status: string;
  openTime: string;
  closeTime: string | null;
  setup: string | null;
}

interface ExplainMoveResponse {
  symbol: string;
  timeframe: string;
  timestamp: string;
  direction: string;
  magnitudePct: number | null;
  explanation: string;
  sources: {
    news: NewsItem[];
    calendar: CalendarEvent[];
    regime: {
      label: string;
      vix?: number;
      hy_oas?: number;
      spx_chg?: number;
      gold_chg?: number;
    } | null;
    ictSignals: IctSignalSummary[];
    userTrades: UserTradeSummary[];
  };
  meta: {
    dataSourcesQueried: number;
    llmProvider: string;
    llmModel: string;
    durationMs: number;
  };
}

// ─── Quick-pick symbols ─────────────────────────────────────────────────────

const QUICK_SYMBOLS = ["XAUUSD", "BTCUSD", "EURUSD", "GBPUSD", "USDJPY", "SPX500"];
const QUICK_TIMEFRAMES = ["5m", "15m", "1h", "4h", "1d"];

// ─── Helpers ────────────────────────────────────────────────────────────────

function fmtTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString("en-US", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "UTC",
    }) + " UTC";
  } catch {
    return iso;
  }
}

function fmtRelative(iso: string): string {
  try {
    const d = new Date(iso).getTime();
    const now = Date.now();
    const diffMs = now - d;
    const diffMin = Math.round(diffMs / 60000);
    if (Math.abs(diffMin) < 60) return `${diffMin}m ago`;
    const diffHr = Math.round(diffMin / 60);
    if (Math.abs(diffHr) < 24) return `${diffHr}h ago`;
    return `${Math.round(diffHr / 24)}d ago`;
  } catch {
    return iso;
  }
}

const SENTIMENT_COLOR: Record<string, string> = {
  bullish: "text-emerald-500",
  bearish: "text-rose-500",
  neutral: "text-muted-foreground",
};

const IMPORTANCE_COLOR: Record<string, string> = {
  high: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
  medium: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  low: "bg-muted text-muted-foreground",
};

// ─── Source block components ────────────────────────────────────────────────

function NewsBlock({ items }: { items: NewsItem[] }) {
  const [expanded, setExpanded] = useState(false);
  if (items.length === 0) return null;
  const shown = expanded ? items : items.slice(0, 3);
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-muted-foreground">
        <Newspaper className="h-3 w-3" />
        News ({items.length})
      </div>
      {shown.map((n, i) => (
        <div key={i} className="text-xs flex items-start gap-1.5">
          <span className={cn("text-[10px] mt-0.5", SENTIMENT_COLOR[n.sentiment ?? "neutral"])}>•</span>
          <div className="min-w-0">
            <span className="text-foreground">{n.title}</span>
            <span className="text-muted-foreground ml-1 text-[10px]">— {n.source} · {fmtRelative(n.publishedAt)}</span>
          </div>
        </div>
      ))}
      {items.length > 3 && (
        <button
          onClick={() => setExpanded(!expanded)}
          className="text-[10px] text-primary hover:underline flex items-center gap-0.5"
        >
          {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          {expanded ? "Show less" : `Show ${items.length - 3} more`}
        </button>
      )}
    </div>
  );
}

function CalendarBlock({ items }: { items: CalendarEvent[] }) {
  if (items.length === 0) return null;
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-muted-foreground">
        <Calendar className="h-3 w-3" />
        Calendar ({items.length})
      </div>
      {items.map((c, i) => (
        <div key={i} className="text-xs flex items-start gap-1.5">
          <Badge className={cn("text-[9px] px-1 py-0 h-3.5", IMPORTANCE_COLOR[c.importance] ?? IMPORTANCE_COLOR.low)}>
            {c.currency}
          </Badge>
          <div className="min-w-0">
            <span className="text-foreground">{c.event}</span>
            <span className="text-muted-foreground ml-1 text-[10px]">@ {c.time} UTC</span>
            {c.actual && (
              <span className="ml-1 text-[10px] font-serif text-emerald-500">
                {c.actual}
              </span>
            )}
            {c.forecast && !c.actual && (
              <span className="ml-1 text-[10px] font-serif text-muted-foreground">
                f: {c.forecast}
              </span>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

function RegimeBlock({ regime }: { regime: ExplainMoveResponse["sources"]["regime"] }) {
  if (!regime) return null;
  const color =
    regime.label === "RISK_ON" ? "text-emerald-500"
    : regime.label === "RISK_OFF" ? "text-rose-500"
    : "text-amber-500";
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-muted-foreground">
        <Activity className="h-3 w-3" />
        Regime
      </div>
      <div className="text-xs flex items-center gap-2">
        <span className={cn("font-serif font-bold", color)}>{regime.label}</span>
        {regime.vix != null && <span className="text-muted-foreground text-[10px] font-serif">VIX {regime.vix.toFixed(1)}</span>}
        {regime.spx_chg != null && (
          <span className={cn("text-[10px] font-serif", regime.spx_chg >= 0 ? "text-emerald-500" : "text-rose-500")}>
            SPX {regime.spx_chg >= 0 ? "+" : ""}{regime.spx_chg.toFixed(2)}%
          </span>
        )}
      </div>
    </div>
  );
}

function IctBlock({ signals }: { signals: IctSignalSummary[] }) {
  if (signals.length === 0) return null;
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-muted-foreground">
        <TrendingUp className="h-3 w-3" />
        ICT Signals ({signals.length})
      </div>
      {signals.map((s, i) => (
        <div key={i} className="text-xs flex items-start gap-1.5">
          <span className="text-[10px] mt-0.5 text-blue-500">•</span>
          <div className="min-w-0">
            <span className="text-foreground font-serif">{s.strategy}</span>
            <span className={cn("ml-1 text-[10px]", s.direction === "bullish" || s.direction === "long" ? "text-emerald-500" : "text-rose-500")}>
              {s.direction.toUpperCase()}
            </span>
            <span className="text-muted-foreground ml-1 text-[10px]">{s.killzone} · {s.confidence}%</span>
          </div>
        </div>
      ))}
    </div>
  );
}

function TradesBlock({ trades }: { trades: UserTradeSummary[] }) {
  if (trades.length === 0) return null;
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-muted-foreground">
        <Wallet className="h-3 w-3" />
        Your Trades ({trades.length})
      </div>
      {trades.map((t, i) => (
        <div key={i} className="text-xs flex items-start gap-1.5">
          <span className={cn("text-[10px] mt-0.5", t.direction === "buy" ? "text-emerald-500" : "text-rose-500")}>
            {t.direction === "buy" ? "▲" : "▼"}
          </span>
          <div className="min-w-0">
            <span className="text-foreground font-serif">{t.direction.toUpperCase()} {t.symbol} @ {t.openPrice}</span>
            {t.closePrice != null ? (
              <span className="ml-1 text-[10px] font-serif text-muted-foreground">
                → {t.closePrice}
                {t.rMultiple != null && (
                  <span className={cn("ml-1", t.rMultiple >= 0 ? "text-emerald-500" : "text-rose-500")}>
                    ({t.rMultiple >= 0 ? "+" : ""}{t.rMultiple.toFixed(2)}R)
                  </span>
                )}
              </span>
            ) : (
              <span className="ml-1 text-[10px] text-amber-500">OPEN</span>
            )}
            {t.setup && <span className="ml-1 text-[10px] text-muted-foreground">— {t.setup}</span>}
          </div>
        </div>
      ))}
    </div>
  );
}

// ─── Main panel ─────────────────────────────────────────────────────────────

export function ExplainMovePanel() {
  const [symbol, setSymbol] = useState("XAUUSD");
  const [timeframe, setTimeframe] = useState("15m");
  const [timestamp, setTimestamp] = useState(() => {
    // Default to 30 min ago
    const d = new Date(Date.now() - 30 * 60 * 1000);
    return d.toISOString().slice(0, 16); // YYYY-MM-DDTHH:MM
  });
  const [direction, setDirection] = useState<"up" | "down" | "none">("none");
  const [magnitudePct, setMagnitudePct] = useState("");
  const [result, setResult] = useState<ExplainMoveResponse | null>(null);

  const mutation = useMutation({
    mutationFn: async () => {
      const body = {
        symbol,
        timeframe,
        timestamp: new Date(timestamp + "Z").toISOString(), // treat as UTC
        direction,
        magnitudePct: magnitudePct ? parseFloat(magnitudePct) : undefined,
      };
      const res = await fetch("/api/explain-move", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        throw new Error(err.error || `HTTP ${res.status}`);
      }
      return res.json() as Promise<ExplainMoveResponse>;
    },
    onSuccess: (data) => {
      setResult(data);
    },
  });

  function handleExplain() {
    if (!symbol || !timeframe || !timestamp) return;
    mutation.mutate();
  }

  function handleExplainNow() {
    // Set timestamp to now and explain
    const now = new Date();
    setTimestamp(now.toISOString().slice(0, 16));
    // Need to wait for state to update — use a microtask
    setTimeout(() => mutation.mutate(), 0);
  }

  const isLoading = mutation.isPending;
  const error = mutation.error;

  return (
    <Card className="border border-border bg-card/50 backdrop-blur-sm">
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between">
          <CardTitle className="text-sm flex items-center gap-1.5">
            <Sparkles className="h-4 w-4 text-primary" />
            Explain Move
          </CardTitle>
          <Button
            size="sm"
            variant="outline"
            onClick={handleExplainNow}
            disabled={isLoading}
            className="h-7 text-xs"
          >
            {isLoading ? (
              <Loader2 className="h-3 w-3 mr-1 animate-spin" />
            ) : (
              <Clock className="h-3 w-3 mr-1" />
            )}
            Explain Now
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {/* ─── Input row ─── */}
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1">
            <label className="text-[10px] uppercase tracking-wider text-muted-foreground">Symbol</label>
            <div className="flex gap-1 flex-wrap">
              {QUICK_SYMBOLS.map((s) => (
                <button
                  key={s}
                  onClick={() => setSymbol(s)}
                  className={cn(
                    "px-1.5 py-0.5 text-[10px] font-serif rounded border transition-colors",
                    symbol === s
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-border text-muted-foreground hover:bg-muted"
                  )}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1">
            <label className="text-[10px] uppercase tracking-wider text-muted-foreground">Timeframe</label>
            <div className="flex gap-1">
              {QUICK_TIMEFRAMES.map((tf) => (
                <button
                  key={tf}
                  onClick={() => setTimeframe(tf)}
                  className={cn(
                    "px-1.5 py-0.5 text-[10px] font-serif rounded border transition-colors",
                    timeframe === tf
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-border text-muted-foreground hover:bg-muted"
                  )}
                >
                  {tf}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1">
            <label className="text-[10px] uppercase tracking-wider text-muted-foreground">Time (UTC)</label>
            <Input
              type="datetime-local"
              value={timestamp}
              onChange={(e) => setTimestamp(e.target.value)}
              className="h-7 w-[180px] text-xs font-serif"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[10px] uppercase tracking-wider text-muted-foreground">Move</label>
            <div className="flex gap-1">
              <button
                onClick={() => setDirection("up")}
                className={cn(
                  "px-2 py-1 text-[10px] rounded border flex items-center gap-0.5 transition-colors",
                  direction === "up"
                    ? "border-emerald-500 bg-emerald-500/10 text-emerald-600"
                    : "border-border text-muted-foreground hover:bg-muted"
                )}
              >
                <ArrowUp className="h-3 w-3" /> Up
              </button>
              <button
                onClick={() => setDirection("down")}
                className={cn(
                  "px-2 py-1 text-[10px] rounded border flex items-center gap-0.5 transition-colors",
                  direction === "down"
                    ? "border-rose-500 bg-rose-500/10 text-rose-600"
                    : "border-border text-muted-foreground hover:bg-muted"
                )}
              >
                <ArrowDown className="h-3 w-3" /> Down
              </button>
            </div>
          </div>
          <div className="space-y-1">
            <label className="text-[10px] uppercase tracking-wider text-muted-foreground">% Move</label>
            <Input
              type="number"
              step="0.01"
              placeholder="e.g. -1.2"
              value={magnitudePct}
              onChange={(e) => setMagnitudePct(e.target.value)}
              className="h-7 w-[80px] text-xs font-serif"
            />
          </div>
          <Button
            size="sm"
            onClick={handleExplain}
            disabled={isLoading || !symbol || !timestamp}
            className="h-7 text-xs"
          >
            {isLoading ? (
              <Loader2 className="h-3 w-3 mr-1 animate-spin" />
            ) : (
              <Sparkles className="h-3 w-3 mr-1" />
            )}
            Explain
          </Button>
        </div>

        {/* ─── Error ─── */}
        {error && (
          <div className="flex items-center gap-2 text-xs text-destructive">
            <AlertCircle className="h-3.5 w-3.5" />
            {error.message}
          </div>
        )}

        {/* ─── Loading skeleton ─── */}
        {isLoading && !result && (
          <div className="space-y-2">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
          </div>
        )}

        {/* ─── Result ─── */}
        {result && !isLoading && (
          <div className="space-y-3 pt-2 border-t">
            {/* ─── LLM explanation ─── */}
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-muted-foreground">
                <Sparkles className="h-3 w-3" />
                Why {result.symbol} {result.direction === "up" ? "pumped" : result.direction === "down" ? "dumped" : "moved"}
                {result.magnitudePct != null && (
                  <span className={cn("font-serif", result.magnitudePct >= 0 ? "text-emerald-500" : "text-rose-500")}>
                    {result.magnitudePct >= 0 ? "+" : ""}{result.magnitudePct.toFixed(2)}%
                  </span>
                )}
              </div>
              <p className="text-sm leading-relaxed text-foreground">
                {result.explanation}
              </p>
              <div className="flex items-center gap-2 text-[9px] text-muted-foreground">
                <span>{result.meta.dataSourcesQueried} sources</span>
                <span>·</span>
                <span className="font-serif">{result.meta.llmProvider}/{result.meta.llmModel}</span>
                <span>·</span>
                <span className="font-serif">{result.meta.durationMs}ms</span>
              </div>
            </div>

            {/* ─── Source data blocks ─── */}
            <div className="space-y-2 pt-1">
              <NewsBlock items={result.sources.news} />
              <CalendarBlock items={result.sources.calendar} />
              <RegimeBlock regime={result.sources.regime} />
              <IctBlock signals={result.sources.ictSignals} />
              <TradesBlock trades={result.sources.userTrades} />
            </div>
          </div>
        )}

        {/* ─── Empty state ─── */}
        {!result && !isLoading && !error && (
          <div className="text-xs text-muted-foreground text-center py-4">
            Pick a symbol + time, then hit <strong>Explain</strong> — or click{" "}
            <strong>Explain Now</strong> for the current moment.
          </div>
        )}
      </CardContent>
    </Card>
  );
}
