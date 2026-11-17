"use client";

// ═══════════════════════════════════════════════════════════════════════════
// DataChecksPanel — automated sanity checks on the current data
// ═══════════════════════════════════════════════════════════════════════════
// Extracted from MarketOutlook.tsx in HUB-MOCKUP-STRUCTURE-CREAM so it can be
// imported by the new NotificationSidebar (which merges RecentAlerts + Data
// Checks into one right-rail panel). The implementation is unchanged — it
// runs 6 automated sanity checks and renders FAIL/WARN/OK status pills for
// each. The panel fetches its own data (paper positions, fractal regimes,
// bot leaderboard) so it works wherever it's mounted.
//
// 6 checks:
//   1. Suggested sizes fit the account — Σ |Kelly%| vs the 100% hard limit.
//   2. Paper-book prices match the feed — entry_price within ±10× the
//      expected range for the symbol.
//   3. Percent fields are in range — SPX% / GOLD% / best_pairs.score_diff
//      all within ±100%.
//   4. Win rate is possible for the trade count — (winRate/100)*trades
//      must be a whole number.
//   5. Loaded data is shown — calendar has events + at least one is high
//      or medium impact.
//   6. Engines agree on the regime — AI brief vs raw macro label.
// ═══════════════════════════════════════════════════════════════════════════

import { useQuery } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";
import type { MacroData } from "@/types/quant-macro";

// ─── Types ─────────────────────────────────────────────────────────────────

interface DataCheck {
  status: "FAIL" | "WARN" | "OK";
  name: string;
  detail: string;
}

interface PaperPositionLike {
  symbol?: string;
  entry_price?: number | null;
  pnl?: number;
  trades?: number;
}

interface FractalAssetLike {
  asset?: string;
  dynamic_kelly_pct?: number;
  regime?: string;
}

interface BotLike {
  id?: string;
  strategy_id?: string;
  trade_count?: number;
  win_rate?: number;
}

// ─── Local AiBriefItem mirror (kept minimal to avoid a circular import) ──
// MarketOutlook.tsx owns the canonical AiBriefItem type. We only need the
// regime + best_pairs fields for these checks; define the subset here so
// DataChecksPanel can be imported by both MarketOutlook (which casts to
// the full type) and NotificationSidebar (which receives the same props).
export interface AiBriefSubset {
  regime?: {
    primary: string;
    secondary?: string;
    confidence?: number;
    drivers?: string[];
    shiftTriggers?: string[];
    narrative?: string;
  };
  setups?: unknown[];
  patterns?: unknown[];
  scenarios?: unknown[];
}

function reasonablePriceRangeForSymbol(sym: string): { min: number; max: number } | null {
  const s = (sym ?? "").toUpperCase();
  if (/^[A-Z]{6}$/.test(s) && !s.includes("X")) {
    if (s.endsWith("JPY")) return { min: 50, max: 400 };
    return { min: 0.4, max: 3 };
  }
  if (/BTC|ETH|SOL/.test(s)) return { min: 100, max: 500_000 };
  if (/(SPX|SP500|GOLD|SILVER|DXY|TLT|VIX)/.test(s)) return { min: 10, max: 6000 };
  return null;
}

// ─── Component ──────────────────────────────────────────────────────────────

export function DataChecksPanel({
  macro,
  brief,
  variant = "full",
}: {
  macro: MacroData | null;
  brief: AiBriefSubset | null;
  /** "full" → render the outer card + header (used when mounted standalone
   *  in the main column). "embedded" → render only the list rows (used when
   *  the panel is embedded inside NotificationSidebar's wrapper). */
  variant?: "full" | "embedded";
}) {
  // Fetch paper positions for check 2.
  const paperQ = useQuery<{ positions: PaperPositionLike[] }>({
    queryKey: ["hub", "paper-positions-checks"],
    queryFn: async () => {
      const r = await fetch("/api/paper/positions");
      if (!r.ok) return { positions: [] };
      return r.json();
    },
    staleTime: 30_000,
    retry: 1,
  });

  // Fetch fractal regimes for check 1.
  const fractalQ = useQuery<{ assets?: FractalAssetLike[] }>({
    queryKey: ["hub", "fractal-regimes-checks"],
    queryFn: async () => {
      const r = await fetch("/api/fractal/regimes");
      if (!r.ok) return {};
      return r.json();
    },
    staleTime: 5 * 60_000,
    retry: 1,
  });

  // Fetch bots for check 4.
  const botsQ = useQuery<{ bots?: BotLike[] }>({
    queryKey: ["hub", "bots-checks"],
    queryFn: async () => {
      const r = await fetch("/api/bots/list");
      if (!r.ok) return {};
      return r.json();
    },
    staleTime: 30_000,
    retry: 1,
  });

  const checks: DataCheck[] = [];

  // Check 1 — Suggested sizes fit the account
  {
    const assets = fractalQ.data?.assets ?? [];
    const kellySum = assets.reduce(
      (s, a) => s + Math.abs(a.dynamic_kelly_pct ?? 0),
      0
    );
    if (kellySum === 0) {
      checks.push({
        status: "WARN",
        name: "Suggested sizes fit the account",
        detail: "No Kelly sizes available — run the fractal regime pipeline.",
      });
    } else if (kellySum > 100) {
      checks.push({
        status: "FAIL",
        name: "Suggested sizes fit the account",
        detail: `Suggested sizes sum to ${kellySum.toFixed(1)}% of account — exceeds the 100% hard limit.`,
      });
    } else if (kellySum > 80) {
      checks.push({
        status: "WARN",
        name: "Suggested sizes fit the account",
        detail: `Suggested sizes sum to ${kellySum.toFixed(1)}% of account — over the 80% caution threshold.`,
      });
    } else {
      checks.push({
        status: "OK",
        name: "Suggested sizes fit the account",
        detail: `Suggested sizes sum to ${kellySum.toFixed(1)}% of account.`,
      });
    }
  }

  // Check 2 — Paper-book prices match the feed
  {
    const positions = paperQ.data?.positions ?? [];
    const outOfRange = positions.filter((p) => {
      const ep = p.entry_price;
      if (ep == null) return false;
      const range = reasonablePriceRangeForSymbol(p.symbol ?? "");
      if (!range) return false;
      return ep < range.min / 10 || ep > range.max * 10;
    });
    if (positions.length === 0) {
      checks.push({
        status: "OK",
        name: "Paper-book prices match the feed",
        detail: "No open paper positions.",
      });
    } else if (outOfRange.length > 0) {
      checks.push({
        status: "FAIL",
        name: "Paper-book prices match the feed",
        detail: `${outOfRange.length} position${outOfRange.length === 1 ? "" : "s"} have entry prices >10× outside the expected range for their pair (e.g. ${outOfRange[0].symbol} @ ${outOfRange[0].entry_price?.toFixed(2)}).`,
      });
    } else {
      checks.push({
        status: "OK",
        name: "Paper-book prices match the feed",
        detail: `All ${positions.length} paper position${positions.length === 1 ? "" : "s"} have entry prices in the expected range.`,
      });
    }
  }

  // Check 3 — Percent fields are in range
  {
    const pctFields: Array<{ name: string; value: number | null | undefined }> = [
      { name: "SPX %", value: macro?.regime?.spx_chg },
      { name: "GOLD %", value: macro?.regime?.gold_chg },
    ];
    (macro?.best_pairs ?? []).forEach((bp, i) => {
      if (typeof bp.score_diff === "number") {
        pctFields.push({ name: `Pair ${i + 1} score`, value: bp.score_diff });
      }
    });
    const bad = pctFields.filter(
      (f) => f.value != null && Math.abs(f.value as number) > 100
    );
    if (bad.length > 0) {
      checks.push({
        status: "FAIL",
        name: "Percent fields are in range",
        detail: `${bad.length} field${bad.length === 1 ? "" : "s"} exceed ±100% (e.g. ${bad[0].name}: ${bad[0].value?.toFixed(2)}%).`,
      });
    } else if (pctFields.length === 0) {
      checks.push({
        status: "WARN",
        name: "Percent fields are in range",
        detail: "No percent fields loaded yet — run the macro pipeline.",
      });
    } else {
      checks.push({
        status: "OK",
        name: "Percent fields are in range",
        detail: `All ${pctFields.length} percent fields are within ±100%.`,
      });
    }
  }

  // Check 4 — Win rate is possible for the trade count
  {
    const bots = botsQ.data?.bots ?? [];
    const impossible = bots.filter((b) => {
      const tc = b.trade_count ?? 0;
      const wr = b.win_rate ?? 0;
      if (tc === 0) return false;
      const wins = (wr / 100) * tc;
      return Math.abs(wins - Math.round(wins)) > 0.001;
    });
    if (bots.length === 0) {
      checks.push({
        status: "WARN",
        name: "Win rate is possible for the trade count",
        detail: "No bots deployed — win rate / trade count check idle.",
      });
    } else if (impossible.length > 0) {
      checks.push({
        status: "WARN",
        name: "Win rate is possible for the trade count",
        detail: `${impossible.length} bot${impossible.length === 1 ? "" : "s"} report a win rate that doesn't match an integer win count (e.g. ${impossible[0].strategy_id ?? impossible[0].id}: ${(impossible[0].win_rate ?? 0).toFixed(1)}% on ${impossible[0].trade_count} trades).`,
      });
    } else {
      checks.push({
        status: "OK",
        name: "Win rate is possible for the trade count",
        detail: `All ${bots.length} bot${bots.length === 1 ? "" : "s"} report win rates that map to whole win counts.`,
      });
    }
  }

  // Check 5 — Loaded data is shown
  {
    const calendar = macro?.calendar ?? [];
    const highImpact = calendar.filter(
      (e) =>
        (e.importance ?? "").toLowerCase() === "high" ||
        (e.importance ?? "").toLowerCase() === "medium"
    );
    if (calendar.length > 0 && highImpact.length === 0) {
      checks.push({
        status: "FAIL",
        name: "Loaded data is shown",
        detail: `Calendar has ${calendar.length} event${calendar.length === 1 ? "" : "s"} loaded but none are marked high/medium impact — the calendar UI shows "no events".`,
      });
    } else if (calendar.length === 0) {
      checks.push({
        status: "WARN",
        name: "Loaded data is shown",
        detail: "Calendar is empty — run the macro pipeline to load this week's events.",
      });
    } else {
      checks.push({
        status: "OK",
        name: "Loaded data is shown",
        detail: `${highImpact.length} high/medium-impact events surfaced from ${calendar.length} loaded.`,
      });
    }
  }

  // Check 6 — Engines agree on the regime
  {
    const macroLabel = (macro?.regime?.regime_label ?? "").toUpperCase();
    const aiLabel = (brief?.regime?.primary ?? "").toUpperCase();
    if (!macroLabel && !aiLabel) {
      checks.push({
        status: "WARN",
        name: "Engines agree on the regime",
        detail: "Neither engine has emitted a regime call yet.",
      });
    } else if (macroLabel && aiLabel && macroLabel !== aiLabel) {
      checks.push({
        status: "WARN",
        name: "Engines agree on the regime",
        detail: `Raw macro says ${macroLabel.replace(/_/g, " ")}; AI brief says ${aiLabel.replace(/_/g, " ")}. The two models measure different things — disagreement is informative, not a bug.`,
      });
    } else {
      checks.push({
        status: "OK",
        name: "Engines agree on the regime",
        detail: "Raw macro and AI brief agree (or only one is present).",
      });
    }
  }

  const failCount = checks.filter((c) => c.status === "FAIL").length;
  const warnCount = checks.filter((c) => c.status === "WARN").length;
  const okCount = checks.filter((c) => c.status === "OK").length;

  // Embedded mode — just the rows + the summary line. The wrapper card /
  // header is owned by the parent (NotificationSidebar).
  if (variant === "embedded") {
    return (
      <div>
        <div className="flex items-center gap-2 mb-2">
          <span className="pepy-label">Data checks</span>
          <span className="text-[11px] text-[var(--ink-2)]">
            {failCount > 0 && <span className="pepy-tag-red" style={{ fontSize: 9, padding: "0.15rem 0.4rem" }}>{failCount} FAIL</span>}
            {warnCount > 0 && <span className="pepy-tag-orange ml-1" style={{ fontSize: 9, padding: "0.15rem 0.4rem" }}>{warnCount} WARN</span>}
            <span className="pepy-tag-green ml-1" style={{ fontSize: 9, padding: "0.15rem 0.4rem" }}>{okCount} OK</span>
          </span>
        </div>
        <ul className="space-y-1.5 max-h-72 overflow-y-auto pr-1">
          {checks.map((c, i) => {
            const pill =
              c.status === "FAIL"
                ? "pepy-tag-red"
                : c.status === "WARN"
                ? "pepy-tag-orange"
                : "pepy-tag-green";
            return (
              <li key={i} className="flex items-start gap-2">
                <span className={cn("pepy-tag shrink-0", pill)} style={{ fontSize: 8, padding: "0.15rem 0.35rem" }}>
                  {c.status}
                </span>
                <div className="flex-1 min-w-0">
                  <div className="pepy-value" style={{ fontSize: 11, fontWeight: 600, lineHeight: 1.2 }}>
                    {c.name}
                  </div>
                  <div className="pepy-body-serif" style={{ fontSize: 11, color: "var(--ink-2)", lineHeight: 1.3 }}>
                    {c.detail}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    );
  }

  // Full mode — the outer card + header (used when mounted standalone).
  return (
    <div className="rounded-lg border border-[var(--rule)] bg-[var(--paper)] p-4">
      <div className="flex items-baseline justify-between gap-3 flex-wrap mb-3">
        <div className="flex items-baseline gap-3 flex-wrap">
          <ShieldCheck size={16} className="text-[var(--stem)]" />
          <span className="pepy-label">Data checks</span>
          <span className="pepy-body-serif" style={{ fontSize: "13px", opacity: 0.75 }}>
            Automated sanity checks on the current data
          </span>
        </div>
        <div className="flex items-center gap-2">
          {failCount > 0 && <span className="pepy-tag-red">{failCount} FAIL</span>}
          {warnCount > 0 && <span className="pepy-tag-orange">{warnCount} WARN</span>}
          <span className="pepy-tag-green">{okCount} OK</span>
        </div>
      </div>
      <ul className="space-y-2">
        {checks.map((c, i) => {
          const pill =
            c.status === "FAIL"
              ? "pepy-tag-red"
              : c.status === "WARN"
              ? "pepy-tag-orange"
              : "pepy-tag-green";
          return (
            <li key={i} className="flex items-start gap-3">
              <span className={cn("pepy-tag shrink-0", pill)} style={{ fontSize: "9px" }}>
                {c.status}
              </span>
              <div className="flex-1 min-w-0">
                <div className="pepy-value" style={{ fontSize: "13px", fontWeight: 600 }}>
                  {c.name}
                </div>
                <div className="pepy-body-serif" style={{ fontSize: "12px", color: "var(--ink-2)" }}>
                  {c.detail}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export default DataChecksPanel;
