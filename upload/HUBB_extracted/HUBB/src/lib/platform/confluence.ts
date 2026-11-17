// ─────────────────────────────────────────────────────────────────────────────
// confluence.ts — Cross-workspace signal synthesis engine for the Hub.
//
// The Hub's job is to answer "what should I pay attention to right now?" The
// individual workspaces (QuantForge ICT scanner, Quant Mind ideas, Quant Macro
// best-pairs) each see one slice of the market. The confluence engine joins
// them: when 2+ independent sources agree on a directional bias for the same
// instrument or asset class, that's a high-conviction opportunity worth
// surfacing above everything else.
//
// Sources joined:
//   1. ICT scanner signals  — specific symbol + direction + confidence
//   2. Macro best_pairs     — "LONG USD/JPY" + score_diff + confidence
//   3. Macro regime         — RISK_ON / RISK_OFF / NEUTRAL (directional bias)
//   4. QM ideas             — asset-class + confidence (thematic, not symbol-specific)
//
// Scoring:
//   Each source that agrees with the signal's direction adds +1 to the
//   confluence score (max 4). We also weight by each source's own confidence
//   so a 90%-confidence ICT signal backed by a High-confidence macro pair
//   outranks a 60% signal backed by a Low-confidence pair.
//
//   convictionTier:
//     4  → "very_high"  (3+ sources agree) — surface at the top
//     3  → "high"       (2 sources agree, or 1 strong + regime aligned)
//     2  → "medium"     (1 source + regime aligned)
//     ≤1 → not surfaced (single-source signals stay in their own workspace)
// ─────────────────────────────────────────────────────────────────────────────

import { getLatestScan } from "@/lib/ict-scanner/persist";
import { getAllIdeas } from "@/lib/quant-mind/persist";
import { getMacroSnapshot } from "@/lib/quant-macro/persist";
import {
  normalizeSymbol,
  normalizeAssetClass,
  type NormalizedSymbol,
  type AssetClass,
} from "./symbol-normalize";
import type { IctSignal } from "@/types/ict-scanner";
import type { QmTradingIdea } from "@/types/quant-mind";
import type { MacroData, BestPair, Regime } from "@/types/quant-macro";
// BATCH-QMACRO: sampleMacroData import removed — DB is the single source of truth.

// ── Types ───────────────────────────────────────────────────────────────────

export type Direction = "LONG" | "SHORT" | "FLAT";
export type ConvictionTier = "very_high" | "high" | "medium";

export type ConfluenceSource =
  | "ict_scanner"
  | "macro_best_pair"
  | "macro_regime"
  | "quant_mind_ideas";

export interface ConfluenceSourceRef {
  source: ConfluenceSource;
  direction: Direction;
  /** 0–1 confidence — used for weighting. */
  confidence: number;
  /** Human-readable detail shown in the UI (e.g. "ICT: London killzone LONG"). */
  detail: string;
}

export interface Confluence {
  id: string;
  canonical: string;
  display: string;
  assetClass: AssetClass;
  direction: Direction;
  /** 0–100 — composite conviction. */
  convictionScore: number;
  convictionTier: ConvictionTier;
  /** How many independent sources agree. */
  sourceCount: number;
  sources: ConfluenceSourceRef[];
  /** Best entry / stop / target if ICT signal is present, else null. */
  ict: {
    entry: number;
    stop: number;
    target: number;
    rr: number;
    strategy: string;
    timeframe: string;
    killzone: string;
  } | null;
  generatedAt: string;
}

export interface ConfluenceResponse {
  confluences: Confluence[];
  topDirection: Direction;
  totalSignalsScanned: number;
  generatedAt: string;
  /** Which sources were available (true = had data, false = empty/errored). */
  sourcesAvailable: Record<ConfluenceSource, boolean>;
}

// ── Helpers ─────────────────────────────────────────────────────────────────

function parseBias(raw: string): Direction {
  const s = (raw || "").toUpperCase();
  if (s.startsWith("LONG") || s.startsWith("BUY")) return "LONG";
  if (s.startsWith("SHORT") || s.startsWith("SELL")) return "SHORT";
  return "FLAT";
}

/**
 * Does the macro regime support a given direction on a given instrument?
 *
 * Heuristic — risk currencies (EUR, GBP, AUD, NZD, CAD) and risk assets
 * (equity indices, crypto, industrial metals) should be LONG in RISK_ON and
 * SHORT in RISK_OFF. Safe havens (JPY, CHF, USD, Gold) should be SHORT in
 * RISK_ON and LONG in RISK_OFF.
 */
function regimeSupportsDirection(
  regime: Regime["regime_label"],
  norm: NormalizedSymbol,
  dir: Direction
): boolean {
  if (dir === "FLAT") return false;
  if (regime === "NEUTRAL") return false;

  // Safe-haven currencies / assets.
  const isSafeHaven =
    norm.baseCcy === "JPY" ||
    norm.baseCcy === "CHF" ||
    norm.baseCcy === "USD" ||
    norm.canonical === "XAUUSD" ||
    norm.canonical === "XAGUSD";

  if (regime === "RISK_ON") {
    // Risk-on: long risk assets, short safe havens.
    return isSafeHaven ? dir === "SHORT" : dir === "LONG";
  }
  // RISK_OFF
  return isSafeHaven ? dir === "LONG" : dir === "SHORT";
}

// ── Source fetchers (each returns [] / null on error — never throws) ────────

interface IctSource {
  signal: IctSignal;
  norm: NormalizedSymbol;
}

async function fetchIctSignals(): Promise<IctSource[]> {
  try {
    const scan = await getLatestScan();
    if (!scan?.signals?.length) return [];
    const out: IctSource[] = [];
    for (const signal of scan.signals) {
      const norm = normalizeSymbol(signal.symbol ?? "");
      if (!norm) continue;
      out.push({ signal, norm });
    }
    return out;
  } catch {
    return [];
  }
}

interface MacroSource {
  regime: any;
  bestPairs: Array<{ pair: BestPair; norm: NormalizedSymbol | null; bias: Direction }>;
}

async function fetchMacro(): Promise<MacroSource> {
  try {
    // BATCH-QMACRO fix: removed the `sampleMacroData` fallback — when no
    // live macro snapshot exists, return an empty MacroSource (no regime,
    // no best pairs). The confluence scorer will simply skip the macro
    // source until a real snapshot is available. Fabricating one from a
    // stale sample would produce misleading confluence signals.
    const snap = (await getMacroSnapshot()) as (MacroData & { _source?: string }) | null;
    if (!snap) {
      return { regime: null, bestPairs: [] };
    }
    const regime = snap.regime ?? null;
    const bestPairs = (snap.best_pairs ?? []).map((pair) => {
      const bias = parseBias(pair.pair ?? "");
      // Strip the bias prefix before normalizing the symbol.
      const stripped = (pair.pair ?? "").replace(/^(long|short|buy|sell)\s+/i, "");
      const norm = normalizeSymbol(stripped);
      return { pair, norm, bias };
    });
    return { regime, bestPairs };
  } catch {
    return { regime: null, bestPairs: [] };
  }
}

interface IdeasSource {
  ideas: QmTradingIdea[];
  /** Ideas grouped by normalized asset class. */
  byAssetClass: Map<AssetClass, QmTradingIdea[]>;
}

async function fetchIdeas(): Promise<IdeasSource> {
  try {
    // BATCH-QMIND: sample-data fallback removed — DB is the single source of truth.
    // If getAllIdeas() returns empty, ideas is [] and asset-class synthesis
    // simply contributes no sources.
    const ideas = await getAllIdeas();
    const byAssetClass = new Map<AssetClass, QmTradingIdea[]>();
    for (const idea of ideas) {
      const classes = idea.asset_classes ?? [];
      for (const cls of classes) {
        const ac = normalizeAssetClass(cls);
        if (!ac) continue;
        if (!byAssetClass.has(ac)) byAssetClass.set(ac, []);
        byAssetClass.get(ac)!.push(idea);
      }
    }
    return { ideas, byAssetClass };
  } catch {
    return { ideas: [], byAssetClass: new Map() };
  }
}

// ── Core: build confluences from the 3 sources ─────────────────────────────

function buildConfluences(
  ict: IctSource[],
  macro: MacroSource,
  ideas: IdeasSource
): Confluence[] {
  // Bucket ICT signals by canonical symbol — if multiple signals exist for
  // the same symbol (different strategies/timeframes), pick the highest-
  // confidence one as the "primary" ICT reference for that symbol.
  const ictByCanonical = new Map<string, IctSource>();
  for (const s of ict) {
    const existing = ictByCanonical.get(s.norm.canonical);
    if (!existing || (s.signal.confidence ?? 0) > (existing.signal.confidence ?? 0)) {
      ictByCanonical.set(s.norm.canonical, s);
    }
  }

  // Bucket macro best_pairs by canonical symbol (some may not normalize —
  // those still contribute at the asset-class level if we can infer it).
  const macroByCanonical = new Map<string, MacroSource["bestPairs"][number]>();
  for (const bp of macro.bestPairs) {
    if (!bp.norm) continue;
    const existing = macroByCanonical.get(bp.norm.canonical);
    if (!existing || Math.abs(bp.pair.score_diff ?? 0) > Math.abs(existing.pair.score_diff ?? 0)) {
      macroByCanonical.set(bp.norm.canonical, bp);
    }
  }

  // Union of all canonical symbols seen in either ICT or macro.
  const allCanonicals = new Set<string>([
    ...ictByCanonical.keys(),
    ...macroByCanonical.keys(),
  ]);

  const results: Confluence[] = [];
  const now = new Date().toISOString();

  for (const canonical of allCanonicals) {
    const ictEntry = ictByCanonical.get(canonical);
    const macroEntry = macroByCanonical.get(canonical);

    // Need at least one of the two to have a direction.
    if (!ictEntry && !macroEntry) continue;

    const norm = ictEntry?.norm ?? macroEntry?.norm;
    if (!norm) continue;

    // The "primary" direction is whichever source is present. If both are
    // present and they disagree, we skip — a conflicting signal is not a
    // confluence. If they agree, that's the confluence.
    const ictDir = ictEntry ? (ictEntry.signal.direction as Direction) : null;
    const macroDir = macroEntry?.bias ?? null;

    let direction: Direction;
    if (ictDir && macroDir) {
      if (ictDir !== macroDir) continue; // conflict — skip
      direction = ictDir;
    } else {
      direction = (ictDir ?? macroDir) as Direction;
    }
    if (direction === "FLAT") continue;

    const sources: ConfluenceSourceRef[] = [];

    // Source 1: ICT scanner
    if (ictEntry) {
      sources.push({
        source: "ict_scanner",
        direction,
        confidence: ictEntry.signal.confidence ?? 0,
        detail: `ICT ${ictEntry.signal.strategy} · ${ictEntry.signal.killzone} killzone · ${ictEntry.signal.timeframe}`,
      });
    }

    // Source 2: Macro best_pair
    if (macroEntry) {
      // confidence from BestPair.confidence: High=0.85, Medium=0.6, Low=0.35
      const confMap: Record<string, number> = { High: 0.85, Medium: 0.6, Low: 0.35 };
      const conf = confMap[String(macroEntry.pair.confidence)] ?? 0.5;
      sources.push({
        source: "macro_best_pair",
        direction,
        confidence: conf,
        detail: `Macro best-pair · score diff ${(macroEntry.pair.score_diff ?? 0) >= 0 ? "+" : ""}${(macroEntry.pair.score_diff ?? 0).toFixed(1)} · ${macroEntry.pair.confidence} confidence`,
      });
    }

    // Source 3: Macro regime alignment
    if (macro.regime) {
      const supports = regimeSupportsDirection(macro.regime.regime_label, norm, direction);
      if (supports) {
        const regimeConf =
          macro.regime.regime_label === "NEUTRAL" ? 0.3 : 0.7;
        sources.push({
          source: "macro_regime",
          direction,
          confidence: regimeConf,
          detail: `Regime ${String(macro.regime.regime_label ?? "").replace("_", " ")} supports ${direction}`,
        });
      }
    }

    // Source 4: QM ideas at the asset-class level
    const assetClassIdeas = ideas.byAssetClass.get(norm.assetClass) ?? [];
    // Only count ideas with confidence >= 0.6 as "supporting" — a low-conf
    // idea shouldn't inflate the confluence score.
    const strongIdeas = assetClassIdeas.filter((i) => (i.confidence ?? 0) >= 0.6);
    if (strongIdeas.length > 0) {
      const avgConf =
        strongIdeas.reduce((sum, i) => sum + (i.confidence ?? 0), 0) /
        strongIdeas.length;
      sources.push({
        source: "quant_mind_ideas",
        direction,
        confidence: avgConf,
        detail: `${strongIdeas.length} high-conf idea${strongIdeas.length > 1 ? "s" : ""} on ${norm.assetClass}`,
      });
    }

    // Score: 0–100 composite.
    // Each source contributes (1 / 4) * 100 * confidence — so 4 perfect sources = 100.
    const convictionScore = Math.min(
      100,
      Math.round(
        sources.reduce((sum, s) => sum + (25 * s.confidence), 0)
      )
    );

    const sourceCount = sources.length;
    let tier: ConvictionTier;
    if (sourceCount >= 3) tier = "very_high";
    else if (sourceCount === 2) tier = "high";
    else if (sourceCount === 1 && macro.regime && regimeSupportsDirection(macro.regime.regime_label, norm, direction)) {
      // 1 source + regime aligned but regime didn't add a source entry (can
      // happen if the regime is NEUTRAL but the single source is strong).
      tier = "medium";
    } else {
      // Single source — not a confluence, don't surface.
      continue;
    }

    results.push({
      id: `${canonical}-${direction}-${now}`,
      canonical,
      display: norm.display,
      assetClass: norm.assetClass,
      direction,
      convictionScore,
      convictionTier: tier,
      sourceCount,
      sources,
      ict: ictEntry
        ? {
            entry: ictEntry.signal.entry ?? 0,
            stop: ictEntry.signal.sl ?? 0,
            target: ictEntry.signal.tp ?? 0,
            rr: ictEntry.signal.rr ?? 0,
            strategy: ictEntry.signal.strategy ?? "",
            timeframe: ictEntry.signal.timeframe ?? "",
            killzone: String(ictEntry.signal.killzone ?? ""),
          } as any
        : null,
      generatedAt: now,
    });
  }

  // Sort: highest conviction score first, then most sources, then highest RR.
  results.sort((a, b) => {
    if (b.convictionScore !== a.convictionScore) return b.convictionScore - a.convictionScore;
    if (b.sourceCount !== a.sourceCount) return b.sourceCount - a.sourceCount;
    return (b.ict?.rr ?? 0) - (a.ict?.rr ?? 0);
  });

  return results;
}

// ── Public entry point ──────────────────────────────────────────────────────

export async function computeConfluences(): Promise<ConfluenceResponse> {
  const [ict, macro, ideas] = await Promise.all([
    fetchIctSignals(),
    fetchMacro(),
    fetchIdeas(),
  ]);

  const confluences = buildConfluences(ict, macro, ideas);

  // Top direction = the modal direction among the top 5 confluences.
  const top5 = confluences.slice(0, 5);
  const longCount = top5.filter((c) => c.direction === "LONG").length;
  const shortCount = top5.filter((c) => c.direction === "SHORT").length;
  const topDirection: Direction =
    longCount > shortCount ? "LONG" : shortCount > longCount ? "SHORT" : "FLAT";

  return {
    confluences: confluences.slice(0, 8), // cap at 8 for the UI
    topDirection,
    totalSignalsScanned: ict.length,
    generatedAt: new Date().toISOString(),
    sourcesAvailable: {
      ict_scanner: ict.length > 0,
      macro_best_pair: macro.bestPairs.length > 0,
      macro_regime: macro.regime !== null,
      quant_mind_ideas: ideas.ideas.length > 0,
    },
  };
}
