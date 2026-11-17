// ─── Prisma persistence for AI briefing pipeline ───────────────────────────
//
//   saveBriefing(result)              — insert a new QmAiBriefing row
//   listBriefings(limit)              — newest-first summary list
//   getBriefing(id)                   — full row, JSON-parsed into BriefingRecord
//   updateBriefingRating(id, rating, notes) — patch feedback columns
//   addFollowupTurn(id, turn)         — append to followupsJson

import { db } from "@/lib/db";
import type {
  BriefingPipelineResult,
  FollowupTurn,
  Pattern,
  RegimeClassification,
  SetupCard,
  Validation,
  MacroContextBlob,
} from "./ai-briefing";
import { buildScenarioTriggers, buildCrossAssetMatrix } from "./ai-briefing";

export interface BriefingListItem {
  id: string;
  createdAt: string;
  lens: string;
  question: string;
  dataSource: string;
  snapshotAt: string;
  regimeLabel: string | null;
  userRating: number | null;
  setupsCount: number;
  briefingExcerpt: string;
  /** A/B variant used for the synthesis pass. May be null on legacy rows. */
  promptVariant: string | null;
  // ── First-item-only structured data (only set on items[0] from listBriefings) ──
  // These let the Hub Market Outlook render Panels 2-5 without a second fetch.
  patterns?: Array<{ type: string; title: string; description: string; evidence: string[]; confidence: number; implications: string }>;
  regime?: { primary: string; secondary: string; confidence: number; drivers: string[]; shiftTriggers: string[]; narrative: string };
  setups?: Array<{ pair: string; direction: "LONG" | "SHORT"; thesis: string; entryRationale: string; keyLevels: string; riskFlags: string[]; confidence: number; timeHorizon: string }>;
  scenarios?: Array<{ condition: string; threshold: string; newRegime: string; action: string; reasoning?: string }>;
  crossAssetMatrix?: Array<{ asset: string; level: string; change1d: string; change1w: string; reading: string }>;
}

export interface BriefingRecord extends BriefingPipelineResult {
  id: string;
  createdAt: string;
  userRating: number | null;
  userNotes: string | null;
  followups: FollowupTurn[];
}

function rowToRecord(row: any): BriefingRecord {
  let rawContext: MacroContextBlob;
  try {
    rawContext = JSON.parse(row.rawContextJson);
  } catch {
    rawContext = {
      snapshotAt: row.snapshotAt ?? "",
      regime: { label: "", vix: null, hyOas: null, spxChg: null, goldChg: null },
      fearGreed: { value: null, label: null },
      bullishFactors: [],
      bearishFactors: [],
      composite: [],
      centralBanks: [],
      cot: [],
      intermarket: [],
      bestPairs: [],
      news: [],
      // AI-BRIEF-3-IMPROVEMENTS: new fields default to empty arrays so the
      // follow-up prompt + UI code paths can rely on them being present
      // even on legacy briefings persisted before the new fields shipped.
      calendar: [],
      economicData: [],
    };
  }
  const safeParse = <T>(s: string | null, fallback: T): T => {
    if (!s) return fallback;
    try {
      return JSON.parse(s) as T;
    } catch {
      return fallback;
    }
  };
  let followups: FollowupTurn[] = safeParse<FollowupTurn[]>(
    row.followupsJson,
    []
  );
  if (!Array.isArray(followups)) followups = [];

  const base: BriefingPipelineResult = {
    lens: row.lens,
    question: row.question ?? "",
    dataSource: row.dataSource ?? "sample",
    snapshotAt: row.snapshotAt ?? "",
    rawContext,
    patterns: safeParse<Pattern[]>(row.patternsJson, []),
    regime: safeParse<RegimeClassification>(row.regimeJson, {
      primary: "",
      secondary: "",
      confidence: 0,
      drivers: [],
      shiftTriggers: [],
      narrative: "",
    }),
    validations: safeParse<Validation[]>(row.validationsJson, []),
    setups: safeParse<SetupCard[]>(row.setupsJson, []),
    briefing: row.briefing ?? "",
    modelUsed: "",
    passes: [],
    // Persisted column may carry legacy values like "v2-pipeline" — surface
    // them as-is so the A/B UI can still bucket them, but coerce null/empty
    // to "balanced" for downstream consistency.
    promptVariant: (row.promptVariant ?? "balanced") as BriefingPipelineResult["promptVariant"],
  };

  // Compute scenarios + crossAssetMatrix on-the-fly from rawContext
  // (no DB column needed - these are deterministic functions of the macro snapshot).
  // This means the Hub UI always has Panel 3 + Panel 5 data available even on
  // historical briefings persisted before the 5-panel redesign shipped.
  (base as any).scenarios = buildScenarioTriggers(rawContext);
  (base as any).crossAssetMatrix = buildCrossAssetMatrix(rawContext);
  return {
    ...base,
    id: row.id,
    createdAt: row.createdAt?.toISOString?.() ?? String(row.createdAt ?? ""),
    userRating: row.userRating ?? null,
    userNotes: row.userNotes ?? null,
    followups,
  };
}

export async function saveBriefing(
  result: BriefingPipelineResult
): Promise<string> {
  const row = await db.qmAiBriefing.create({
    data: {
      lens: result.lens,
      question: result.question ?? "",
      dataSource: result.dataSource,
      snapshotAt: result.snapshotAt ?? "",
      rawContextJson: JSON.stringify(result.rawContext),
      patternsJson: JSON.stringify(result.patterns),
      regimeJson: JSON.stringify(result.regime),
      validationsJson: JSON.stringify(result.validations),
      setupsJson: JSON.stringify(result.setups),
      briefing: result.briefing ?? "",
      followupsJson: "[]",
      // Persist the A/B variant actually used for this run. Coerce to
      // "balanced" if missing so legacy / unconfigured callers still
      // produce a queryable bucket.
      // ── QUANT-MACRO TAB FIX: when the pipeline carried a timeHorizon,
      // suffix it onto promptVariant as "balanced-{horizon}" so the UI
      // can filter briefs by the active tab (balanced-daily /
      // balanced-weekly / balanced-monthly). Without this suffix, every
      // brief lands in the plain "balanced" bucket and the per-tab
      // pickDisplayBrief selector can't tell them apart — so all three
      // tabs render the same newest brief.
      promptVariant: result.timeHorizon
        ? `${result.promptVariant ?? "balanced"}-${result.timeHorizon}`
        : (result.promptVariant ?? "balanced"),
      regimeLabel: result.regime?.primary ?? null,
    },
  });
  return row.id;
}

export async function listBriefings(
  limit = 20
): Promise<BriefingListItem[]> {
  const rows = await db.qmAiBriefing.findMany({
    orderBy: { createdAt: "desc" },
    take: limit,
    select: {
      id: true,
      createdAt: true,
      lens: true,
      question: true,
      dataSource: true,
      snapshotAt: true,
      regimeLabel: true,
      userRating: true,
      setupsJson: true,
      briefing: true,
      promptVariant: true,
      // Also pull rawContextJson so the Hub UI can render Panel 3 + Panel 5
      // (scenarios + crossAssetMatrix) without a second fetch.
      rawContextJson: true,
      patternsJson: true,
      regimeJson: true,
      validationsJson: true,
    },
  });
  return rows.map((r: any) => {
    let setupsCount = 0;
    try {
      const arr = JSON.parse(r.setupsJson ?? "[]");
      if (Array.isArray(arr)) setupsCount = arr.length;
    } catch {
      /* ignore */
    }
    const briefing = r.briefing ?? "";
    const excerpt =
      briefing.length > 160 ? briefing.slice(0, 160) + "…" : briefing;
    return {
      id: r.id,
      createdAt: r.createdAt?.toISOString?.() ?? String(r.createdAt),
      lens: r.lens,
      question: r.question ?? "",
      dataSource: r.dataSource,
      snapshotAt: r.snapshotAt ?? "",
      regimeLabel: r.regimeLabel,
      userRating: r.userRating,
      setupsCount,
      briefingExcerpt: excerpt,
      promptVariant: r.promptVariant ?? null,
      // ── QUANT-MACRO TAB FIX ──────────────────────────────────────────
      // Previously the full structured payload (patterns, regime, setups,
      // scenarios, crossAssetMatrix, full briefing markdown) was attached
      // ONLY to items[0] (the newest row) as a payload-size optimization.
      // That broke the per-tab rendering: pickDisplayBrief now (correctly)
      // selects each tab's horizon-specific brief (balanced-daily /
      // balanced-weekly / balanced-monthly), but only items[0] carried the
      // setups/patterns/regime data — so the non-newest tabs' plays,
      // patterns, and triggers panels rendered empty, making all three
      // tabs look identical (same empty panels).
      //
      // Now we attach the full structured payload to EVERY item so whichever
      // brief the active tab resolves to has everything it needs to render.
      // The list payload grows, but the Hub only fetches the latest 30 and
      // this is a dashboard, not a public feed — correctness over bytes.
      ...(() => {
        try {
          const rawCtx = JSON.parse(r.rawContextJson ?? "{}");
          return {
            patterns: JSON.parse(r.patternsJson ?? "[]"),
            regime: JSON.parse(r.regimeJson ?? "{}"),
            setups: JSON.parse(r.setupsJson ?? "[]"),
            scenarios: buildScenarioTriggers(rawCtx),
            crossAssetMatrix: buildCrossAssetMatrix(rawCtx),
            // Full briefing markdown for the hero rendering. The list-view
            // BriefingsPage still uses briefingExcerpt for compact cards;
            // MarketOutlook uses `briefing` when present.
            briefing: r.briefing ?? "",
          };
        } catch {
          return {};
        }
      })(),
    } as any;
  });
}

export async function getBriefing(id: string): Promise<BriefingRecord | null> {
  const row = await db.qmAiBriefing.findUnique({ where: { id } });
  if (!row) return null;
  return rowToRecord(row);
}

export async function updateBriefingRating(
  id: string,
  rating: number | null,
  notes?: string | null
): Promise<void> {
  const data: any = {};
  if (rating !== null) data.userRating = rating;
  if (notes !== undefined) data.userNotes = notes;
  await db.qmAiBriefing.update({ where: { id }, data });
}

export async function addFollowupTurn(
  id: string,
  turn: FollowupTurn
): Promise<FollowupTurn[]> {
  const row = await db.qmAiBriefing.findUnique({
    where: { id },
    select: { followupsJson: true },
  });
  let followups: FollowupTurn[] = [];
  if (row?.followupsJson) {
    try {
      const parsed = JSON.parse(row.followupsJson);
      if (Array.isArray(parsed)) followups = parsed as FollowupTurn[];
    } catch {
      /* ignore */
    }
  }
  followups.push(turn);
  await db.qmAiBriefing.update({
    where: { id },
    data: { followupsJson: JSON.stringify(followups) },
  });
  return followups;
}

// ─── A/B variants aggregation ──────────────────────────────────────────────

export interface VariantAggregationRow {
  promptVariant: string;
  count: number;
  avgUserRating: number | null;
  avgRegimeConfidence: number | null;
  avgSetupsExtracted: number | null;
  /** How many of the briefings in this bucket have a user rating set. */
  ratedCount: number;
}

/**
 * Aggregate every persisted briefing by `promptVariant` for the A/B variants
 * page. We pull the lightweight columns needed for the four metrics (count,
 * avg user rating, avg regime confidence, avg setups extracted) and do the
 * aggregation in JS — the dataset is small (historical briefings, not a
 * high-volume table), so a single findMany + reduce is fine and avoids
 * Prisma's raw-SQL groupBy quirks across SQLite.
 *
 * Briefings without a `promptVariant` (legacy rows persisted before the A/B
 * loop shipped) get bucketed under the literal string "(unset)" so they
 * still show up in the table — the user can see they exist and rate them
 * if they want, but they won't contaminate the "balanced" / "concise" /
 * "detailed" buckets.
 */
export async function aggregateBriefingsByVariant(): Promise<
  VariantAggregationRow[]
> {
  const rows = await db.qmAiBriefing.findMany({
    select: {
      promptVariant: true,
      userRating: true,
      regimeJson: true,
      setupsJson: true,
    },
  });

  type Acc = {
    count: number;
    ratedCount: number;
    ratingSum: number;
    confidenceSum: number;
    setupsSum: number;
  };
  const buckets = new Map<string, Acc>();

  const bucketFor = (variant: string | null): Acc => {
    const key = variant && variant.length > 0 ? variant : "(unset)";
    let acc = buckets.get(key);
    if (!acc) {
      acc = {
        count: 0,
        ratedCount: 0,
        ratingSum: 0,
        confidenceSum: 0,
        setupsSum: 0,
      };
      buckets.set(key, acc);
    }
    return acc;
  };

  for (const r of rows) {
    const acc = bucketFor(r.promptVariant);
    acc.count += 1;
    if (typeof r.userRating === "number" && r.userRating > 0) {
      acc.ratedCount += 1;
      acc.ratingSum += r.userRating;
    }
    // regime.confidence is a 0-100 number inside the regimeJson blob.
    try {
      const regime = JSON.parse(r.regimeJson ?? "{}");
      if (typeof regime?.confidence === "number") {
        acc.confidenceSum += regime.confidence;
      }
    } catch {
      /* ignore malformed rows */
    }
    try {
      const setups = JSON.parse(r.setupsJson ?? "[]");
      if (Array.isArray(setups)) acc.setupsSum += setups.length;
    } catch {
      /* ignore */
    }
  }

  const out: VariantAggregationRow[] = [];
  for (const [variant, acc] of buckets) {
    out.push({
      promptVariant: variant,
      count: acc.count,
      ratedCount: acc.ratedCount,
      avgUserRating:
        acc.ratedCount > 0
          ? Math.round((acc.ratingSum / acc.ratedCount) * 100) / 100
          : null,
      avgRegimeConfidence:
        acc.count > 0
          ? Math.round((acc.confidenceSum / acc.count) * 100) / 100
          : null,
      avgSetupsExtracted:
        acc.count > 0
          ? Math.round((acc.setupsSum / acc.count) * 100) / 100
          : null,
    });
  }
  // Stable ordering: concise, balanced, detailed, then anything else
  // alphabetically, with "(unset)" pushed to the end.
  const order = ["concise", "balanced", "detailed"];
  out.sort((a, b) => {
    const ai = order.indexOf(a.promptVariant);
    const bi = order.indexOf(b.promptVariant);
    if (ai !== -1 && bi !== -1) return ai - bi;
    if (ai !== -1) return -1;
    if (bi !== -1) return 1;
    if (a.promptVariant === "(unset)") return 1;
    if (b.promptVariant === "(unset)") return -1;
    return a.promptVariant.localeCompare(b.promptVariant);
  });
  return out;
}
