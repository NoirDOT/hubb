"use client";

import {
  TrendingUp, TrendingDown, Zap, ArrowRight,
} from "lucide-react";
import { cn } from "@/lib/utils";

// ════════════════════════════════════════════════════════════════════════
// PlayTicket — redesigned quant-macro setup card (pepy design system).
//
// Drop-in replacement for the original PotentialPlays card JSX in
// MarketOutlook.tsx. Accepts the SAME PlayCard shape that PotentialPlays
// already builds, so no data mapping is needed — just:
//
//   <PlayTicket
//     play={p}               // the PlayCard object
//     index={i + 1}           // 01, 02, 03
//     tracked={!!trackedMatch}
//     trackedPnl={trackedMatch?.pnl}
//     trackedTrades={trackedMatch?.trades}
//     onTrack={onTrack}
//   />
//
// Features:
//   • Header: instrument, direction pill, AI confidence
//   • Thesis narrative (the "why" + italic rationale + watch note)
//   • Pattern attribution chips (derivedFrom)
//   • Tracking status (shows PnL + trade count when in paper book)
//
// NOTE on confidence: the original PlayCard.confidence is already on a
// 0-100 scale (e.g. 75 for 75%). We display it directly — NO multiplication.
//
// NOTE: the price-level ladder (stop/entry/target bar + R:R/risk/reward
// stat strip) has been removed per request. The entry/stop/target prices
// are still forwarded to onTrack() so the paper trader can use them.
// ════════════════════════════════════════════════════════════════════════

// ─── Props (matches the original PlayCard shape) ───────────────────────────

interface PlayCardPlay {
  pair: string;
  direction: "LONG" | "SHORT";
  thesis: string;
  why: string;
  watch: string;
  entryPrice?: number | null;
  stopPrice?: number | null;
  targetPrice?: number | null;
  confidence: number;        // 0-100 scale (NOT 0-1)
  timeHorizon: string;
  fromAi: boolean;
  derivedFrom: string[];
}

interface Props {
  play: PlayCardPlay;
  index?: number;
  tracked?: boolean;
  trackedPnl?: number | null;
  trackedTrades?: number | null;
  onTrack: (setup: {
    pair: string;
    direction: "LONG" | "SHORT";
    thesis: string;
    entryPrice?: number | null;
    stopPrice?: number | null;
    targetPrice?: number | null;
  }) => void;
}

export function PlayTicket({
  play,
  index,
  tracked = false,
  trackedPnl,
  trackedTrades,
  onTrack,
}: Props) {
  const isLong = play.direction === "LONG";

  // Strip "Short "/"Long " prefix from pair name if present (the macro
  // best_pairs API embeds the direction in the pair string, e.g.
  // "Short NZD/JPY"). The direction pill already shows LONG/SHORT with
  // the right icon — we don't want it duplicated in the pair heading.
  const cleanPair = play.pair.replace(/^(short|long)\s+/i, "");

  return (
    <div
      className={cn(
        "rounded-xl border bg-[var(--paper)] overflow-hidden flex flex-col lift-on-hover",
        index === 1 ? "border-[var(--stem)] shadow-sm" : "border-[var(--rule)]"
      )}
    >
      {/* ── Header ── */}
      <div className="px-3 pt-3 pb-2.5 border-b border-[var(--rule)]/50">
        <div className="flex items-center justify-between gap-1.5 mb-1.5">
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            {index != null && (
              <span className="pepy-label shrink-0" style={{ opacity: 0.4, fontSize: 10 }}>
                {String(index).padStart(2, "0")}
              </span>
            )}
            <h3
              className="font-serif font-semibold text-foreground leading-none tracking-tight truncate"
              style={{ fontSize: 17, minWidth: 0 }}
            >
              {cleanPair}
            </h3>
          </div>
          {/* Direction pill — icon auto-correlates with signal: TrendingUp for LONG, TrendingDown for SHORT */}
          <span
            className={cn(
              "shrink-0 inline-flex items-center gap-1 border rounded-full px-2 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider",
              isLong
                ? "border-[var(--stem)] bg-[var(--green-soft)] text-[var(--stem)]"
                : "border-[var(--loss)] bg-[var(--red-soft)] text-[var(--loss)]"
            )}
          >
            {isLong ? <TrendingUp size={11} /> : <TrendingDown size={11} />}
            {play.direction}
          </span>
        </div>
        {/* Confidence + time horizon — label is now "CONFIDENCE" per user request (was "AI conf") */}
        {play.fromAi && (
          <div className="flex items-center gap-2 text-[10px]">
            <span className="pepy-label" style={{ opacity: 0.85 }}>
              CONFIDENCE{" "}
              <span style={{ color: "var(--stem)", fontWeight: 600 }}>
                {play.confidence.toFixed(0)}%
              </span>
            </span>
            <span className="text-muted-foreground/30">·</span>
            <span className="pepy-label" style={{ opacity: 0.7, textTransform: "none", letterSpacing: "0.04em" }}>
              {play.timeHorizon}
            </span>
          </div>
        )}
      </div>

      {/* ── Thesis (the "why") — the main detail, no separate "Macro composite" line ──
          Issue 5 fix: the LLM now generates detailed 4-6 sentence theses (was 1-2
          sentences). We give the thesis a max-height with scroll so a long
          detailed thesis doesn't blow up the card height — the user can read
          the full thesis by scrolling inside the card. */}
      <div className="px-3 py-3">
        <p
          className="font-serif text-foreground leading-snug overflow-y-auto"
          style={{ fontSize: 13, lineHeight: 1.5, maxHeight: 220 }}
        >
          {play.thesis}
        </p>
        {play.why && (
          <p
            className="font-serif italic text-[var(--ink-2)] mt-2 leading-snug overflow-y-auto"
            style={{ fontSize: 11, lineHeight: 1.4, maxHeight: 120 }}
          >
            <span className="pepy-label not-italic" style={{ opacity: 0.7, marginRight: 4 }}>entry:</span>
            {play.why}
          </p>
        )}
        {play.watch && (
          <p className="font-serif text-[var(--ink-2)] mt-2 leading-snug" style={{ fontSize: 11, lineHeight: 1.35 }}>
            <span className="pepy-label" style={{ opacity: 0.7, marginRight: 4 }}>watch:</span>
            {play.watch}
          </p>
        )}
      </div>

      {/* ── Footer: chips + CTA ── */}
      <div className="mt-auto border-t border-[var(--rule)]/50 bg-[var(--paper-2)]/30">
        {/* Built-from chips — only for AI briefs (macro composite provenance is noise) */}
        {play.fromAi && play.derivedFrom.length > 0 && (
          <div className="px-3 py-1.5 flex flex-wrap gap-1 border-b border-[var(--rule)]/40">
            {play.derivedFrom.map((chip, k) => (
              <span
                key={k}
                className="pepy-tag-blue"
                style={{ fontSize: 9, padding: "0.1rem 0.4rem" }}
              >
                {chip}
              </span>
            ))}
          </div>
        )}

        {/* CTA — tracking status or Track-as-paper button */}
        <div className="px-3 py-2">
          {tracked ? (
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 pepy-body-serif" style={{ fontSize: 12 }}>
                <span className="pepy-tag-green" style={{ fontSize: 9, padding: "0.15rem 0.4rem" }}>
                  ✓ TRACKING
                </span>
                <span className="font-mono tabular-nums" style={{ color: (trackedPnl ?? 0) >= 0 ? "var(--profit)" : "var(--loss)" }}>
                  {(trackedPnl ?? 0) >= 0 ? "+" : "−"}${Math.abs(trackedPnl ?? 0).toFixed(2)}
                </span>
                <span className="pepy-label" style={{ opacity: 0.7 }}>
                  · {trackedTrades ?? 0} {trackedTrades === 1 ? "lot" : "trades"}
                </span>
              </div>
              <button
                onClick={() =>
                  onTrack({
                    pair: play.pair,
                    direction: play.direction,
                    thesis: play.thesis,
                    entryPrice: play.entryPrice,
                    stopPrice: play.stopPrice,
                    targetPrice: play.targetPrice,
                  })
                }
                className="pepy-btn-outline w-full"
                style={{ height: "2rem", fontSize: 10 }}
              >
                <Zap size={11} />
                Add another paper trade
                <ArrowRight size={11} className="ml-auto" />
              </button>
            </div>
          ) : (
            <button
              onClick={() =>
                onTrack({
                  pair: play.pair,
                  direction: play.direction,
                  thesis: play.thesis,
                  entryPrice: play.entryPrice,
                  stopPrice: play.stopPrice,
                  targetPrice: play.targetPrice,
                })
              }
              className="pepy-btn-outline w-full"
              style={{ height: "2rem", fontSize: 10 }}
            >
              <Zap size={11} />
              Track as paper trade
              <ArrowRight size={11} className="ml-auto" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default PlayTicket;
