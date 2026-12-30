import { NextRequest, NextResponse } from "next/server";
import {
  fetchKeyMacroHistory,
} from "@/lib/quant-macro/historical-series";
import { COT_CONTRACTS } from "@/lib/quant-macro/constants";

// Historical context is a UI concern — we re-render the sparkline cards on
// every page load but cap the upstream FRED calls at one batch per 15 minutes
// via the in-memory cache in historical-series.ts.
//
// IMPROVE-2 (Task 1 & 5): the route now accepts optional query params:
//   • days=30        — used by the Hub's RegimeTimeline strip (regime history)
//   • type=regime    — return only the regime-history payload (last N days)
//   • type=cot       — return COT history for a currency (ccy=USD&months=12)
//   • no type        — legacy behavior: return the full FRED series bundle
//
// Both new branches degrade gracefully to an empty payload if the underlying
// data isn't available — the UI shows its own empty-state messaging.
export const dynamic = "force-dynamic";
export const revalidate = 900; // 15 minutes

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const type = (sp.get("type") || "").toLowerCase();

  // ─── COT history branch ──────────────────────────────────────────────────
  // Returns the last N months of COT observations for the requested currency.
  // Empty array on any failure (DB unreachable, no records, parse error) — the
  // UI shows "COT history not available".
  if (type === "cot") {
    try {
      const ccy = (sp.get("ccy") || "USD").toUpperCase();
      const months = Math.min(Math.max(parseInt(sp.get("months") || "12", 10) || 12, 1), 60);
      const since = new Date(Date.now() - months * 30 * 24 * 60 * 60 * 1000);

      const { loadCot } = await import("@/lib/quant-macro/cot");
      const records = await loadCot();

      // Filter by currency and trim to the requested window. Most sources
      // (FuturesBench, CFTC) do not fill CotRecord.currency, so match the
      // contract keyword instead (e.g. AUD -> "AUSTRALIAN DOLLAR"). The
      // market name never contains the ISO code, so a plain `includes(ccy)`
      // matched nothing (only EUR passed by accident via "EURO FX").
      const contractKw =
        ccy === "USD" ? "DOLLAR INDEX" : COT_CONTRACTS[ccy] || ccy;
      const kwUpper = contractKw.toUpperCase();
      const points = records
        .filter((r) => {
          const ts = Date.parse(r.date);
          if (isNaN(ts) || ts < since.getTime()) return false;
          const c = (r.currency || "").toUpperCase();
          if (c === ccy) return true;
          const m = (r.market_name || "").toUpperCase();
          return m.includes(kwUpper);
        })
        .map((r) => ({
          date: r.date,
          net_long_k: (r.net_lev ?? 0) / 1000,
          net_pct: r.net_pct ?? 0,
          open_interest: r.open_interest ?? 0,
          long_all: r.long_all ?? 0,
          short_all: r.short_all ?? 0,
          market_name: r.market_name ?? "",
          currency: r.currency ?? ccy,
        }))
        .sort((a, b) => (a.date < b.date ? -1 : 1));

      return NextResponse.json({
        type: "cot",
        ccy,
        months,
        points,
        _source: "live",
      });
    } catch (e: unknown) {
      return NextResponse.json(
        {
          type: "cot",
          ccy: sp.get("ccy") || "USD",
          months: parseInt(sp.get("months") || "12", 10) || 12,
          points: [],
          _source: "live",
          error: e instanceof Error ? e.message : "failed to fetch cot history",
        },
        { status: 200 }
      );
    }
  }

  // ─── Composite history branch ───────────────────────────────────────────
  // Per-currency composite scores over the last N days, from stored
  // snapshot payloads (sparkline trajectories on Currency Strength).
  if (type === "composite") {
    try {
      const days = Math.min(Math.max(parseInt(sp.get("days") || "30", 10) || 30, 1), 90);
      const since = Date.now() - days * 86400000;
      const { getMacroSnapshotHistory } = await import("@/lib/quant-macro/persist");
      const rows = await getMacroSnapshotHistory(300, true);
      const points = rows
        .filter((r) => r.generatedAt.getTime() >= since && (r.payload as any)?.composite)
        .sort((a, b) => a.generatedAt.getTime() - b.generatedAt.getTime())
        .map((r) => {
          const comp = (r.payload as any).composite as Record<string, unknown>;
          const pick = (k: string) => {
            const v = Number(comp?.[k]);
            return Number.isFinite(v) ? v : null;
          };
          return {
            date: r.generatedAt.toISOString().slice(0, 10),
            USD: pick("USD"), EUR: pick("EUR"), GBP: pick("GBP"), JPY: pick("JPY"),
            AUD: pick("AUD"), CAD: pick("CAD"), NZD: pick("NZD"), CHF: pick("CHF"),
          };
        });
      return NextResponse.json({ type: "composite", days, points, _source: "live" });
    } catch (e: unknown) {
      return NextResponse.json(
        { type: "composite", days: 30, points: [], _source: "live", error: e instanceof Error ? e.message : "failed to fetch composite history" },
        { status: 200 },
      );
    }
  }

  // ─── Regime history branch ──────────────────────────────────────────────
  // Returns the last N days of regime snapshots from the macro-snapshot history
  // table. Each entry has { date, regime, vix, hyOas } so the UI can render a
  // colored strip of regime blocks.
  if (type === "regime" || sp.get("days")) {
    try {
      const days = Math.min(Math.max(parseInt(sp.get("days") || "30", 10) || 30, 1), 365);

      const { getMacroSnapshotHistory } = await import("@/lib/quant-macro/persist");
      const rows = await getMacroSnapshotHistory(days, false);

      // Map the engine's regimeLabel strings to the four canonical labels the
      // UI knows how to color (RISK_ON / TRANSITION / RISK_OFF / NEUTRAL).
      // Unknown labels fall back to NEUTRAL so the strip never breaks.
      const points = rows
        .slice()
        .reverse() // history is newest-first; we want oldest-first for the strip
        .map((r) => {
          const raw = (r.regimeLabel || "").toUpperCase();
          let regime: "RISK_ON" | "TRANSITION" | "RISK_OFF" | "NEUTRAL";
          if (raw.includes("RISK_ON") || raw.includes("RISK-ON") || raw.includes("BULL") || raw.includes("RISK ON")) {
            regime = "RISK_ON";
          } else if (raw.includes("RISK_OFF") || raw.includes("RISK-OFF") || raw.includes("BEAR") || raw.includes("RISK OFF")) {
            regime = "RISK_OFF";
          } else if (raw.includes("TRANSITION") || raw.includes("TRANS")) {
            regime = "TRANSITION";
          } else if (raw === "") {
            regime = "NEUTRAL";
          } else {
            regime = "NEUTRAL";
          }
          return {
            date: r.generatedAt.toISOString().slice(0, 10),
            regime,
            regimeLabel: r.regimeLabel ?? "",
            vix: r.vix,
            hyOas: r.hyOas,
          };
        });

      return NextResponse.json({
        type: "regime",
        days,
        points,
        _source: "live",
      });
    } catch (e: unknown) {
      return NextResponse.json(
        {
          type: "regime",
          days: parseInt(sp.get("days") || "30", 10) || 30,
          points: [],
          _source: "live",
          error: e instanceof Error ? e.message : "failed to fetch regime history",
        },
        { status: 200 }
      );
    }
  }

  // ─── Default: FRED series bundle (legacy behavior) ──────────────────────
  try {
    const series = await fetchKeyMacroHistory();
    return NextResponse.json({ series, _source: "live" });
  } catch (e: unknown) {
    // Never crash the page — return an empty payload with the error message
    // so the UI can show its own retry affordance.
    return NextResponse.json(
      {
        series: [],
        _source: "live",
        error: (e instanceof Error ? e.message : "failed to fetch historical series"),
      },
      { status: 200 }
    );
  }
}
