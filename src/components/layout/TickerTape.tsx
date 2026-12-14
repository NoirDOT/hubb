"use client";

/**
 * <TickerTape />
 * --------------
 * A full-width horizontal marquee that scrolls live market quotes for forex
 * majors, indices, metals, commodities, and crypto across the top of every
 * page (mounted inside AppShell, directly under the header).
 *
 * - Polls `/api/market/quotes` via TanStack Query every 60s.
 * - Renders the quote list twice so the CSS `translateX(-50%)` loop is seamless.
 * - Hover pauses the scroll so a user can read a quote without it sliding away.
 * - Loading → skeleton shimmer. Error/empty → silent "Market data unavailable".
 * - Emerald (#10b981) for positive change, red (#ef4444) for negative.
 * - Tabular nums + JetBrains Mono for prices so digits don't jitter as they update.
 */

import { useEffect, useMemo, useState } from "react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Settings } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";

/* ── Types (mirrors the API route) ─────────────────────────────────────── */

interface TickerQuote {
  symbol: string;
  displaySymbol: string;
  name: string;
  price: number;
  change: number;
  changePercent: number;
  currency: string;
  category: "forex" | "index" | "metal" | "commodity" | "crypto";
}

interface QuoteResponse {
  quotes: TickerQuote[];
  fetchedAt: string;
  source?: "cache" | "live";
}

/* ── Per-symbol precision (so EUR/USD shows 5 decimals, BTC shows 0) ────── */

const PRECISION: Record<string, number> = {
  EURUSD: 4, GBPUSD: 4, USDJPY: 2, AUDUSD: 4, USDCAD: 4, USDCHF: 4, NZDUSD: 4,
  US30: 1, US500: 1, US100: 1, GER40: 1, JAP225: 1,
  XAUUSD: 2, XAGUSD: 3,
  WTI: 2, BRENT: 2, NGAS: 3,
  BTCUSD: 0, ETHUSD: 2,
};

function precisionFor(symbol: string): number {
  return PRECISION[symbol] ?? 2;
}

function formatPrice(price: number, symbol: string): string {
  const p = precisionFor(symbol);
  return price.toLocaleString("en-US", {
    minimumFractionDigits: p,
    maximumFractionDigits: p,
  });
}

function formatPercent(pct: number): string {
  const sign = pct >= 0 ? "+" : "";
  return `${sign}${pct.toFixed(2)}%`;
}

/* ── One ticker chip ───────────────────────────────────────────────────── */

function TickerChip({ q }: { q: TickerQuote }) {
  const isUp = q.change >= 0;
  const arrow = isUp ? <ArrowUp size={10} /> : <ArrowDown size={10} />;

  return (
    <div
      className={cn(
        "flex items-center gap-2 px-3 py-1 mx-1 rounded-lg",
        "bg-muted/40 hover:bg-muted/70 transition-colors",
        "border border-border/60 shrink-0"
      )}
      role="group"
      aria-label={`${q.displaySymbol} ${formatPrice(q.price, q.symbol)} ${formatPercent(q.changePercent)}`}
    >
      {/* Symbol */}
      <span className="font-serif text-xs font-semibold text-foreground tracking-tight">
        {q.displaySymbol}
      </span>

      {/* Price */}
      <span
        className="font-serif text-xs tabular-nums text-foreground/90"
        title={`${q.name} — ${q.currency}`}
      >
        {formatPrice(q.price, q.symbol)}
      </span>

      {/* Change % */}
      <span
        className={cn(
          "flex items-center gap-0.5 font-serif text-[11px] tabular-nums font-medium",
          isUp ? "text-emerald-500" : "text-red-500"
        )}
        style={{ color: isUp ? "#10b981" : "#ef4444" }}
      >
        {arrow}
        {formatPercent(q.changePercent)}
      </span>
    </div>
  );
}

/* ── Loading skeleton chips ────────────────────────────────────────────── */

function SkeletonChips({ count = 12 }: { count?: number }) {
  return (
    <div className="flex items-center gap-2 px-3 py-1">
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="skeleton h-5 w-24 rounded-md mx-1"
          aria-hidden="true"
        />
      ))}
    </div>
  );
}

/* ── Inner hook (uses TanStack Query) ──────────────────────────────────── */

function useTickerQuotes() {
  return useQuery<QuoteResponse>({
    queryKey: ["ticker-tape", "market-quotes"],
    queryFn: async () => {
      const r = await fetch("/api/market/quotes");
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return (await r.json()) as QuoteResponse;
    },
    refetchInterval: 120_000,  // poll every 2 min (was 60s — fewer function calls)
    staleTime: 60_000,         // consider fresh for 60s, then refetch in background
    gcTime: 5 * 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
  });
}

/* ── Configurable instrument visibility (localStorage-backed) ───────────────
 * The settings gear (top-right of the tape) opens a Popover with a checkbox
 * per instrument. Hidden instruments are filtered from the marquee AND from
 * the doubled render. Prefs persist under key `hubb:ticker-prefs`.
 *
 * On first load (no prefs): all instruments visible (default behaviour).
 * Invalid / unknown symbols in prefs are ignored gracefully. */

const TICKER_PREFS_KEY = "hubb:ticker-prefs";

function loadPrefs(): Set<string> | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(TICKER_PREFS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return new Set(parsed.filter((s): s is string => typeof s === "string"));
  } catch {
    return null;
  }
}

function savePrefs(visible: Set<string>) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      TICKER_PREFS_KEY,
      JSON.stringify(Array.from(visible))
    );
  } catch {
    /* ignore quota / privacy mode errors */
  }
}

/* ── The tape strip (renders track twice for seamless loop) ────────────── */

function TickerStrip() {
  const { data, isLoading, isError } = useTickerQuotes();
  const allQuotes = data?.quotes ?? [];

  // Hidden symbols (filter from marquee). On first mount we read from
  // localStorage; `null` means no prefs → show all.
  const [visible, setVisible] = useState<Set<string> | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => {
    setVisible(loadPrefs());
  }, []);

  // Apply filter (null = show all; Set = show only those in the set).
  const quotes = useMemo(() => {
    if (!visible || visible.size === 0) return allQuotes;
    return allQuotes.filter((q) => visible.has(q.symbol));
  }, [allQuotes, visible]);

  function toggleSymbol(symbol: string) {
    setVisible((prev) => {
      // Start from current state; if no prefs yet, all are visible so the
      // starting set is "all symbols currently shown".
      const base =
        prev ??
        new Set(allQuotes.map((q) => q.symbol));
      const next = new Set(base);
      if (next.has(symbol)) {
        next.delete(symbol);
      } else {
        next.add(symbol);
      }
      savePrefs(next);
      return next;
    });
  }

  function selectAll() {
    const all = new Set(allQuotes.map((q) => q.symbol));
    setVisible(all);
    savePrefs(all);
  }

  function hideAll() {
    const empty = new Set<string>();
    setVisible(empty);
    savePrefs(empty);
  }

  // Render the doubled list once quotes are present.
  // We use the array reference for keys (with a duplicate suffix) — React
  // treats these as separate items in the marquee so we get the seamless loop.
  const doubled = useMemo(() => [...quotes, ...quotes], [quotes]);

  // Loading state — animate a row of placeholder chips so the tape doesn't
  // pop in abruptly on first mount.
  if (isLoading && allQuotes.length === 0) {
    return (
      <div className="ticker-strip-inner overflow-hidden">
        <div className="ticker-track">
          <SkeletonChips count={14} />
          <SkeletonChips count={14} />
        </div>
      </div>
    );
  }

  // Error / empty — silent fallback so the rest of the page still works.
  if (isError || allQuotes.length === 0) {
    return (
      <div
        className="flex items-center h-full px-4 text-xs text-muted-foreground/70 font-serif uppercase tracking-widest"
        aria-live="polite"
      >
        Market data unavailable
      </div>
    );
  }

  const hiddenCount =
    visible != null ? allQuotes.length - quotes.length : 0;

  return (
    <div className="relative h-full">
      {/* Settings gear (top-right of the tape) */}
      <Popover open={settingsOpen} onOpenChange={setSettingsOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label="Ticker settings"
            title="Show / hide instruments"
            className="absolute right-0 top-0 bottom-0 z-10 flex items-center px-2 bg-background/95 hover:bg-background border-l border-border"
          >
            <Settings size={13} className="text-muted-foreground" />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          sideOffset={6}
          className="w-[260px] p-0"
          style={{
            background: "var(--paper)",
            border: "1px solid var(--rule)",
            borderRadius: "10px",
          }}
        >
          <div
            className="flex items-center justify-between px-3 py-2 border-b border-[var(--rule)]"
            style={{ background: "var(--paper-2)" }}
          >
            <span className="pepy-label">Instruments</span>
            <span className="pepy-label" style={{ opacity: 0.6 }}>
              {visible ? `${quotes.length}/${allQuotes.length}` : `${allQuotes.length}/${allQuotes.length}`}
            </span>
          </div>

          <div className="max-h-[280px] overflow-y-auto py-1">
            {allQuotes.map((q) => {
              const isVisible =
                visible == null || visible.has(q.symbol);
              return (
                <label
                  key={q.symbol}
                  className="flex items-center gap-2 px-3 py-1.5 cursor-pointer hover:bg-[var(--paper-2)]"
                >
                  <Checkbox
                    checked={isVisible}
                    onCheckedChange={() => toggleSymbol(q.symbol)}
                  />
                  <span
                    className="pepy-value flex-1 truncate"
                    style={{ fontSize: "12px" }}
                  >
                    {q.displaySymbol}
                  </span>
                  <span
                    className="pepy-label"
                    style={{ opacity: 0.55 }}
                  >
                    {q.category}
                  </span>
                </label>
              );
            })}
          </div>

          <div
            className="flex items-center justify-between gap-2 px-3 py-2 border-t border-[var(--rule)]"
            style={{ background: "var(--paper-2)" }}
          >
            <button
              type="button"
              onClick={selectAll}
              className="pepy-btn-ghost"
              style={{ height: "1.75rem", padding: "0 0.5rem", fontSize: "9px" }}
            >
              Show all
            </button>
            <button
              type="button"
              onClick={hideAll}
              className="pepy-btn-ghost"
              style={{ height: "1.75rem", padding: "0 0.5rem", fontSize: "9px" }}
            >
              Hide all
            </button>
          </div>
        </PopoverContent>
      </Popover>

      {/* Empty-after-filter notice (still show the gear so users can re-enable) */}
      {quotes.length === 0 ? (
        <div
          className="flex items-center h-full pl-4 pr-12 text-xs text-muted-foreground/70 font-serif uppercase tracking-widest"
          aria-live="polite"
        >
          {hiddenCount > 0
            ? `${hiddenCount} instrument${hiddenCount === 1 ? "" : "s"} hidden`
            : "Market data unavailable"}
        </div>
      ) : (
        <div className="ticker-strip-inner overflow-hidden">
          <div
            className="ticker-track"
            aria-label="Live market quotes"
            style={{ paddingRight: "1.5rem" }}
          >
            {doubled.map((q, i) => (
              <TickerChip
                key={`${q.symbol}-${i}`}
                q={q}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/* ── Outer wrapper (owns the QueryClient + the strip container) ──────────
 * Per TanStack Query SSR guidance, we instantiate the QueryClient inside
 * useState so each render gets a stable instance (no cross-request leaks
 * on the server). No need for a `mounted` flag — useQuery returns
 * `status: 'pending'` on first paint (both server + client), so the
 * skeleton renders consistently without hydration mismatches.
 */

export function TickerTape() {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            refetchOnWindowFocus: false,
            retry: 1,
          },
        },
      })
  );

  return (
    <QueryClientProvider client={queryClient}>
      <div
        className={cn(
          "w-full h-9 shrink-0 border-b border-border bg-background/95 backdrop-blur-sm z-30",
          "overflow-hidden select-none"
        )}
        role="region"
        aria-label="Live market quotes ticker"
      >
        <TickerStrip />
      </div>
    </QueryClientProvider>
  );
}
