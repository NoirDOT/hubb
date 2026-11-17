"use client";

// ═══════════════════════════════════════════════════════════════════════════
// AssetBiasStrip — 8 EQUAL tiles per-asset bias dashboard
// ═══════════════════════════════════════════════════════════════════════════
// Surfaces the fractal Markov regime probabilities as 8 equal-width tiles in
// a single row (collapsing to 4 / 2 columns on tablet / mobile). Each tile
// shows:
//   • Asset name (top, bold)              | BULL/BEAR pill (right)
//   • Bull probability %  (large Fraunces)
//   • 6px meter bar (emerald if bull, red if bear)
//   • Kelly % at bottom (small, mono)
//
// Below the tiles: a single-line caption "8 ASSETS · 2-STATE MARKOV (90D, EM-FIT)".
//
// Data: GET /api/fractal/regimes (10-min cache, ~instant on subsequent loads).
// Each asset has current_bull_prob_pct / current_bear_prob_pct + a regime
// label (BULL / BEAR / BULL_LEAN / BEAR_LEAN / TRANSITION) + Kelly sizing.
//
// This file was rewritten in HUB-MOCKUP-STRUCTURE-CREAM to switch back from
// the grouped-matrix layout (Risk / Havens / Dollar+vol tables) to the
// original 8-equal-tiles layout the user's mockup shows.
// ═══════════════════════════════════════════════════════════════════════════

import { useQuery } from "@tanstack/react-query";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

// ─── Types (mirrors the fractal API response) ──────────────────────────────

interface AssetRegime {
  asset: string;
  yahooSymbol?: string;
  status: "ok" | "insufficient_data" | "fit_failed" | "fetch_failed";
  current_bull_prob_pct?: number;
  current_bear_prob_pct?: number;
  regime?: string;
  regime_color?: string;
  regime_action?: string;
  dynamic_kelly_pct?: number;
  base_kelly_pct?: number;
  kelly_reduction_pct?: number;
  p_bull_to_bear?: number;
  p_bear_to_bull?: number;
  latest_close?: number;
  latest_date?: string;
}

interface FractalSnapshot {
  date: string;
  generated_at: string;
  risk_profile: string;
  base_kelly_pct: number;
  vix_regime: {
    vix_level?: number;
    regime?: string;
    santa_filter_pass?: boolean;
  };
  assets: AssetRegime[];
  source: string;
}

// ─── Helpers ────────────────────────────────────────────────────────────────

const PRIORITY_ASSETS = [
  // The 8 canonical tiles, in the order the user expects to see them on
  // desktop. Unknown / extra assets get appended after these in name order.
  "SP500",
  "GOLD",
  "BTC",
  "TLT",
  "DXY",
  "EURUSD",
  "VIX",
  "TENYYR",
];

function biasLabel(regime: string | undefined): string {
  if (!regime) return "—";
  const r = regime.toUpperCase();
  if (r === "BULL") return "BULL";
  if (r === "BULL_LEAN") return "BULL LEAN";
  if (r === "BEAR") return "BEAR";
  if (r === "BEAR_LEAN") return "BEAR LEAN";
  if (r === "TRANSITION") return "TRANSITION";
  return regime;
}

function biasTone(regime: string | undefined): "green" | "red" | "orange" | "neutral" {
  if (!regime) return "neutral";
  const r = regime.toUpperCase();
  if (r === "BULL" || r === "BULL_LEAN") return "green";
  if (r === "BEAR" || r === "BEAR_LEAN") return "red";
  if (r === "TRANSITION") return "orange";
  return "neutral";
}

function isBull(regime: string | undefined): boolean {
  const r = (regime ?? "").toUpperCase();
  return r === "BULL" || r === "BULL_LEAN";
}

function fmtTimeAgo(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso).getTime();
  if (isNaN(d)) return "—";
  const s = Math.floor((Date.now() - d) / 1000);
  if (s < 0) return "just now";
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

function canonicalName(raw: string): string {
  // Friendly label for the priority assets that have cryptic API names.
  const a = (raw ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  switch (a) {
    case "SP500":
    case "SPX":
      return "S&P 500";
    case "TENYYR":
    case "TY":
      return "10Y Yield";
    case "EURUSD":
    case "EURFX":
      return "EUR/USD";
    case "DXY":
    case "DX":
      return "Dollar Index";
    case "GOLD":
    case "XAU":
    case "GC":
      return "Gold";
    case "BTC":
    case "BTCUSD":
      return "Bitcoin";
    case "VIX":
      return "VIX";
    case "TLT":
      return "Long Bond";
    default:
      return raw;
  }
}

// ─── Component ──────────────────────────────────────────────────────────────

export function AssetBiasStrip() {
  const q = useQuery<FractalSnapshot>({
    queryKey: ["hub", "asset-bias-strip"],
    queryFn: async () => {
      const res = await fetch("/api/fractal/regimes");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
    staleTime: 5 * 60_000,
    refetchInterval: 5 * 60_000,
    retry: 1,
  });

  if (q.isLoading) {
    return (
      <div className="space-y-2">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-40 w-full rounded-lg" />
      </div>
    );
  }

  if (q.isError || !q.data) {
    return (
      <div className="text-center py-4 text-sm text-[var(--ink-2)] font-serif">
        Fractal regime data unavailable — run the macro pipeline to generate.
      </div>
    );
  }

  const snap = q.data;
  const okAssets = snap.assets.filter((a) => a.status === "ok");
  const vixLevel = snap.vix_regime.vix_level;
  const vixRegime = snap.vix_regime.regime;

  // Order the 8 tiles: priority assets first (in their canonical order),
  // then any extras sorted alphabetically. We take exactly 8 for the tile row
  // (matching the user's mockup); extras are dropped silently — the gross
  // exposure calc below still uses ALL ok assets so the math is honest.
  const ordered: AssetRegime[] = [];
  const remaining = [...okAssets];
  for (const needle of PRIORITY_ASSETS) {
    const idx = remaining.findIndex((a) =>
      (a.asset ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").includes(needle)
    );
    if (idx >= 0) {
      ordered.push(remaining.splice(idx, 1)[0]);
    }
    if (ordered.length >= 8) break;
  }
  // Top up from remaining (alphabetical) if we have fewer than 8 priority hits.
  remaining.sort((a, b) => (a.asset ?? "").localeCompare(b.asset ?? ""));
  for (const a of remaining) {
    if (ordered.length >= 8) break;
    ordered.push(a);
  }
  const tiles = ordered.slice(0, 8);

  return (
    <div className="space-y-3">
      {/* Header row */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-baseline gap-3 flex-wrap">
          <span className="pepy-label">Per-asset bias</span>
          <span className="text-xs text-[var(--ink-2)] font-serif">
            Markov regime probabilities · {okAssets.length} assets · 2-state, 90d, EM-fit
          </span>
        </div>
        <div className="flex items-baseline gap-3 flex-wrap">
          <span className="pepy-label" style={{ opacity: 0.75 }}>
            from Quant Macro{snap.generated_at ? ` · ${fmtTimeAgo(snap.generated_at)}` : ""} · refreshes every 5 min
          </span>
          {vixLevel != null && (
            <div className="flex items-center gap-2 text-xs">
              <span className="pepy-label">VIX {vixLevel.toFixed(1)}</span>
              {vixRegime && (
                <span className={cn("pepy-tag", vixRegime.includes("CALM") || vixRegime.includes("RISK_ON") ? "pepy-tag-green" : "pepy-tag-orange")}>
                  {vixRegime}
                </span>
              )}
              {snap.vix_regime.santa_filter_pass && <span className="pepy-tag-green">Santa ✓</span>}
            </div>
          )}
        </div>
      </div>

      {/* ── 8 EQUAL tiles ──
          Single row on desktop (grid-cols-8), 4 cols on tablet, 2 on mobile.
          Each tile: ~120×140 compact, var(--paper) bg, var(--rule) border. */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
        {tiles.map((a, i) => {
          const bullPct = a.current_bull_prob_pct ?? 0;
          const kelly = a.dynamic_kelly_pct ?? 0;
          const tone = biasTone(a.regime);
          const tagCls =
            tone === "green"
              ? "pepy-tag-green"
              : tone === "red"
              ? "pepy-tag-red"
              : tone === "orange"
              ? "pepy-tag-orange"
              : "pepy-tag";
          const meterColor = tone === "red" ? "var(--loss)" : tone === "orange" ? "var(--copper)" : "var(--stem)";
          const probColor = tone === "red" ? "var(--loss)" : tone === "orange" ? "var(--copper)" : "var(--stem)";
          return (
            <div
              key={i}
              className="rounded-lg border border-[var(--rule)] bg-[var(--paper)] p-3 flex flex-col gap-2"
            >
              {/* Row 1: asset name + bias pill */}
              <div className="flex items-baseline justify-between gap-1.5">
                <span
                  className="pepy-value"
                  style={{ fontSize: 13, fontWeight: 600, lineHeight: 1.1 }}
                >
                  {canonicalName(a.asset)}
                </span>
                <span className={cn("pepy-tag", tagCls)} style={{ fontSize: 8, padding: "0.15rem 0.4rem" }}>
                  {biasLabel(a.regime)}
                </span>
              </div>

              {/* Row 2: bull probability % (large Fraunces serif) */}
              <div
                className="pepy-value"
                style={{
                  fontSize: 21,
                  fontWeight: 600,
                  color: probColor,
                  fontFamily: "var(--font-newsreader), Georgia, serif",
                  lineHeight: 1.1,
                }}
              >
                {bullPct.toFixed(0)}%
              </div>

              {/* Row 3: 6px meter bar */}
              <div
                className="h-1.5 rounded-full bg-[var(--rule)] overflow-hidden"
                aria-label={`Bull probability ${bullPct.toFixed(0)}%`}
              >
                <div
                  className="h-full rounded-full transition-all duration-700"
                  style={{ width: `${bullPct}%`, background: meterColor }}
                />
              </div>

              {/* Row 4: Kelly % at bottom */}
              <div className="flex items-baseline justify-between text-[10px]">
                <span className="pepy-label" style={{ textTransform: "none", letterSpacing: "0.04em" }}>
                  Kelly
                </span>
                <span
                  className="font-mono tabular-nums"
                  style={{
                    color: kelly > 0 ? "var(--stem)" : kelly < 0 ? "var(--loss)" : "var(--ink-2)",
                  }}
                >
                  {kelly > 0 ? "+" : kelly < 0 ? "−" : ""}
                  {Math.abs(kelly).toFixed(1)}%
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Caption row — single line, no gross exposure */}
      <div className="flex items-baseline gap-2 flex-wrap text-[11px]">
        <span className="pepy-label" style={{ textTransform: "none", letterSpacing: "0.04em" }}>
          {tiles.length} ASSETS · 2-STATE MARKOV (90D, EM-FIT)
        </span>
      </div>

      {/* Footer note */}
      <p className="text-[10px] text-[var(--ink-2)] font-serif mt-1">
        Bias from 2-state Markov regime model (90d history, EM-fitted). Kelly = dynamic position size adjusted for VIX regime + transition probabilities. Updated every 5 min.
      </p>
    </div>
  );
}

export default AssetBiasStrip;
