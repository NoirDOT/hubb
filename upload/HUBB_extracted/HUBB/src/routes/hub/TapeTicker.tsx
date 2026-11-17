"use client";

// ═══════════════════════════════════════════════════════════════════════════
// TapeTicker — scrolling marquee of live market quotes at the top of the HUB
// ═══════════════════════════════════════════════════════════════════════════
// Renders a single-line horizontal marquee of instrument quotes (forex majors,
// indices, metals, commodities, crypto). Each entry shows symbol + price + %
// change (green ▲ if up, red ▼ if down). The content is duplicated twice so
// the CSS `translateX(-50%)` loop is seamless. Pauses on hover.
//
// Data: GET /api/market/quotes (60s in-memory cache on the server side).
//   Returns: { quotes: TickerQuote[], fetchedAt, source } where each quote
//   has { symbol, displaySymbol, name, price, change, changePercent, ... }.
//
// Theme: warm cream (NOT dark mode). Background is `hsl(36 30% 88%)` — a touch
// darker than `var(--paper)` so the strip reads as a chrome bar, not a card.
// Font: JetBrains Mono, 11px, letter-spacing 0.04em.
// ═══════════════════════════════════════════════════════════════════════════

import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";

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

interface QuotesResponse {
  quotes: TickerQuote[];
  fetchedAt: string;
  source?: "cache" | "live";
}

function fmtPrice(q: TickerQuote): string {
  if (q.category === "forex") {
    // JPY pairs → 3 decimals; other FX → 5 decimals.
    return q.symbol.endsWith("JPY") ? q.price.toFixed(3) : q.price.toFixed(5);
  }
  if (q.category === "crypto") {
    return q.price >= 1000
      ? q.price.toLocaleString("en-US", { maximumFractionDigits: 0 })
      : q.price.toFixed(2);
  }
  // Indices, metals, commodities — 2 decimals unless very large.
  return q.price >= 1000
    ? q.price.toLocaleString("en-US", { maximumFractionDigits: 1 })
    : q.price.toFixed(2);
}

export function TapeTicker() {
  const q = useQuery<QuotesResponse>({
    queryKey: ["market-quotes"],
    queryFn: async () => {
      const r = await fetch("/api/market/quotes");
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    },
    staleTime: 60_000,
    refetchInterval: 60_000,
    retry: 1,
  });

  // Loading state — slim bar with a spinner.
  if (q.isLoading) {
    return (
      <div className="h-8 px-4 flex items-center gap-2 border-b border-[var(--rule)] bg-[hsl(36_30%_88%)] text-[var(--ink-2)]">
        <Loader2 size={11} className="animate-spin" />
        <span
          className="text-[11px] tracking-wider"
          style={{ fontFamily: "var(--font-geist-mono), monospace" }}
        >
          loading live quotes…
        </span>
      </div>
    );
  }

  // Error / empty — render nothing (silent fail; the rest of the page still
  // loads). We deliberately don't show an error bar here because the tape is
  // chrome, not content.
  if (q.isError || !q.data) return null;
  const quotes = q.data.quotes ?? [];
  if (quotes.length === 0) return null;

  // Duplicate the list so the translateX(-50%) loop is seamless. The marquee
  // width = 2× the content; when the animation moves -50% the second copy is
  // exactly where the first started → no visible jump.
  const loop = [...quotes, ...quotes];

  return (
    <div
      className="overflow-hidden border-b border-[var(--rule)] bg-[hsl(36_30%_88%)] whitespace-nowrap"
      role="marquee"
      aria-label="Live market quotes"
      aria-live="polite"
    >
      <div className="animate-tape inline-flex py-1.5 will-change-transform">
        {loop.map((quote, i) => {
          const up = (quote.change ?? 0) >= 0;
          const arrow = up ? "▲" : "▼";
          const tone = up ? "var(--profit)" : "var(--loss)";
          const pct = Math.abs(quote.changePercent ?? 0).toFixed(2);
          return (
            <span
              key={`${quote.symbol}-${i}`}
              className="inline-flex items-baseline gap-1.5 mx-4 text-[11px]"
              style={{
                fontFamily: "var(--font-geist-mono), monospace",
                letterSpacing: "0.04em",
                color: "var(--ink)",
              }}
            >
              <span style={{ fontWeight: 600 }}>{quote.displaySymbol}</span>
              <span style={{ color: "var(--ink-2)" }}>{fmtPrice(quote)}</span>
              <span style={{ color: tone, fontWeight: 600 }}>
                {arrow}
                {pct}%
              </span>
              <span aria-hidden style={{ color: "var(--rule)", marginLeft: 8 }}>
                ·
              </span>
            </span>
          );
        })}
      </div>
    </div>
  );
}

export default TapeTicker;
