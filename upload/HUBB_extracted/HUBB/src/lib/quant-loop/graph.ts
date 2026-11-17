// ─────────────────────────────────────────────────────────────────────────────
// quant-loop/graph.ts — Hypothesis graph operations (CRUD + lineage queries).
//
// Wraps the new QlHypothesis, QlHypothesisEdge, QlFailureLog tables. The
// existing QmHypothesisLesson + hypothesis-graph.ts continue to handle the
// "Fine-tune & Re-run" feature for individual backtests — this module is for
// the compounding loop's persistent memory.
//
// Key operations:
//   - createHypothesis (with lineage)
//   - addEdge (DERIVATIVE_OF, CONTRADICTS, COMBINES, DECAYED_INTO, SIMILAR_TO)
//   - getLineage (walk ancestors via DERIVATIVE_OF + RESPONDS_TO_FAILURE)
//   - getFailuresForRegime (retrieve past failures to feed the Research Agent)
//   - updateHypothesisStatus (lifecycle)
//   - recordFailureLog (semantic failure entry)
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db";
import type {
  EdgeType,
  FailureType,
  HypothesisStatus,
  MechanismFamily,
  RegimeLabel,
} from "./types";

// ── Types ───────────────────────────────────────────────────────────────────

export interface CreateHypothesisInput {
  statement: string;
  mechanismFamily: MechanismFamily;
  archetype: string;
  codeSpecJson: string;             // JSON.stringify of GeneratedHypothesis.codeSpec
  regimeTags: RegimeLabel[];
  cycleCreated: number;
  respondsToFailureIds: string[];
  sourceIdeaId?: string | null;
}

export interface HypothesisRow {
  id: string;
  statement: string;
  mechanismFamily: MechanismFamily;
  archetype: string;
  codeSpecJson: string;
  status: HypothesisStatus;
  regimeTags: RegimeLabel[];
  cycleCreated: number;
  cycleValidated: number | null;
  respondsToFailureIds: string[];
  failureType: FailureType | null;
  failedAssumption: string | null;
  avoidanceRule: string | null;
  repairCondition: string | null;
  btSharpe: number | null;
  btDeflatedSharpe: number | null;
  btMaxDrawdown: number | null;
  btTotalTrades: number | null;
  btTotalReturn: number | null;
  btRegimeResults: Record<string, unknown> | null;
  livePnl: number | null;
  liveSlippageBps: number | null;
  liveCapacityUsd: number | null;
  liveBacktestGap: number | null;
  /** PaperPosition.id when this hypothesis has been promoted to live (paper).
   *  Set by promoteToLive(); null when not yet promoted. Twin-replay audits
   *  the closed trades from this position and writes the live-vs-bt gap. */
  livePositionId: string | null;
  sourceIdeaId: string | null;
  createdAt: string;
  updatedAt: string;
}

// ── Conversions ─────────────────────────────────────────────────────────────

function rowToHypothesis(r: any): HypothesisRow {
  return {
    id: r.id,
    statement: r.statement,
    mechanismFamily: r.mechanismFamily as MechanismFamily,
    archetype: r.archetype,
    codeSpecJson: r.codeSpecJson,
    status: r.status as HypothesisStatus,
    regimeTags: safeParse(r.regimeTags, []) as RegimeLabel[],
    cycleCreated: r.cycleCreated,
    cycleValidated: r.cycleValidated ?? null,
    respondsToFailureIds: safeParse(r.respondsToFailureIds, []) as string[],
    failureType: (r.failureType as FailureType | null) ?? null,
    failedAssumption: r.failedAssumption ?? null,
    avoidanceRule: r.avoidanceRule ?? null,
    repairCondition: r.repairCondition ?? null,
    btSharpe: r.btSharpe ?? null,
    btDeflatedSharpe: r.btDeflatedSharpe ?? null,
    btMaxDrawdown: r.btMaxDrawdown ?? null,
    btTotalTrades: r.btTotalTrades ?? null,
    btTotalReturn: r.btTotalReturn ?? null,
    btRegimeResults: r.btRegimeResults ? safeParse(r.btRegimeResults, null) : null,
    livePnl: r.livePnl ?? null,
    liveSlippageBps: r.liveSlippageBps ?? null,
    liveCapacityUsd: r.liveCapacityUsd ?? null,
    liveBacktestGap: r.liveBacktestGap ?? null,
    livePositionId: r.livePositionId ?? null,
    sourceIdeaId: r.sourceIdeaId ?? null,
    createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : String(r.createdAt),
    updatedAt: r.updatedAt instanceof Date ? r.updatedAt.toISOString() : String(r.updatedAt),
  };
}

function safeParse<T>(s: string | null, fallback: T): T {
  if (!s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}

// ── Create ──────────────────────────────────────────────────────────────────

/**
 * Create a new hypothesis node + materialize lineage edges.
 *
 * The respondsToFailureIds array is stored as JSON on the row (cheap index)
 * AND materialized as QlHypothesisEdge rows of type RESPONDS_TO_FAILURE
 * (queryable graph). Both are kept in sync by this function.
 */
export async function createHypothesis(
  input: CreateHypothesisInput
): Promise<HypothesisRow> {
  const row = await db.qlHypothesis.create({
    data: {
      statement: input.statement,
      mechanismFamily: input.mechanismFamily,
      archetype: input.archetype,
      codeSpecJson: input.codeSpecJson,
      status: "proposed",
      regimeTags: JSON.stringify(input.regimeTags),
      cycleCreated: input.cycleCreated,
      respondsToFailureIds: JSON.stringify(input.respondsToFailureIds),
      sourceIdeaId: input.sourceIdeaId ?? null,
    },
  });

  // Materialize lineage edges
  for (const ancestorId of input.respondsToFailureIds) {
    try {
      await db.qlHypothesisEdge.upsert({
        where: {
          fromId_toId_edgeType: {
            fromId: row.id,
            toId: ancestorId,
            edgeType: "RESPONDS_TO_FAILURE",
          },
        },
        update: {},
        create: {
          fromId: row.id,
          toId: ancestorId,
          edgeType: "RESPONDS_TO_FAILURE",
          weight: 1.0,
        },
      });
    } catch (e) {
      // Edge creation is best-effort — a missing ancestor id shouldn't break the cycle
      console.warn(`[quant-loop/graph] failed to add RESPONDS_TO_FAILURE edge to ${ancestorId}:`, e);
    }
  }

  return rowToHypothesis(row);
}

// ── Read ────────────────────────────────────────────────────────────────────

export async function getHypothesis(id: string): Promise<HypothesisRow | null> {
  const row = await db.qlHypothesis.findUnique({ where: { id } });
  return row ? rowToHypothesis(row) : null;
}

export async function listHypotheses(opts: {
  status?: HypothesisStatus;
  mechanismFamily?: MechanismFamily;
  regimeLabel?: RegimeLabel;
  limit?: number;
  skip?: number;
} = {}): Promise<{ items: HypothesisRow[]; total: number }> {
  const where: any = {};
  if (opts.status) where.status = opts.status;
  if (opts.mechanismFamily) where.mechanismFamily = opts.mechanismFamily;
  // Regime filter — JSON contains query (SQLite JSON1)
  if (opts.regimeLabel) {
    where.regimeTags = { contains: opts.regimeLabel };
  }

  const limit = opts.limit ?? 50;
  const skip = opts.skip ?? 0;

  const [rows, total] = await Promise.all([
    db.qlHypothesis.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
      skip,
    }),
    db.qlHypothesis.count({ where }),
  ]);

  return { items: rows.map(rowToHypothesis), total };
}

// ── Edges ───────────────────────────────────────────────────────────────────

export async function addEdge(
  fromId: string,
  toId: string,
  edgeType: EdgeType,
  weight = 1.0,
  contextJson?: Record<string, unknown>
): Promise<void> {
  await db.qlHypothesisEdge.upsert({
    where: {
      fromId_toId_edgeType: { fromId, toId, edgeType },
    },
    update: { weight, contextJson: contextJson ? JSON.stringify(contextJson) : null },
    create: {
      fromId,
      toId,
      edgeType,
      weight,
      contextJson: contextJson ? JSON.stringify(contextJson) : null,
    },
  });
}

/**
 * Walk the lineage of a hypothesis — all ancestors via RESPONDS_TO_FAILURE
 * and DERIVATIVE_OF edges, up to `maxDepth` hops.
 *
 * Returns the hypotheses in reverse-chronological order (most recent ancestor first).
 */
export async function getLineage(
  hypothesisId: string,
  maxDepth = 5
): Promise<HypothesisRow[]> {
  const visited = new Set<string>();
  const result: HypothesisRow[] = [];
  const queue: { id: string; depth: number }[] = [{ id: hypothesisId, depth: 0 }];
  visited.add(hypothesisId);

  while (queue.length > 0) {
    const { id, depth } = queue.shift()!;
    if (depth >= maxDepth) continue;

    // Find all ancestors of `id` via incoming RESPONDS_TO_FAILURE / DERIVATIVE_OF edges
    const edges = await db.qlHypothesisEdge.findMany({
      where: {
        fromId: id,
        edgeType: { in: ["RESPONDS_TO_FAILURE", "DERIVATIVE_OF"] },
      },
    });

    for (const edge of edges) {
      if (visited.has(edge.toId)) continue;
      visited.add(edge.toId);
      const ancestor = await db.qlHypothesis.findUnique({
        where: { id: edge.toId },
      });
      if (ancestor) {
        result.push(rowToHypothesis(ancestor));
        queue.push({ id: edge.toId, depth: depth + 1 });
      }
    }
  }

  return result;
}

// ── Failures ────────────────────────────────────────────────────────────────

/**
 * Retrieve past failures for a given regime — feeds the Research Agent's
 * "what to avoid" context.
 *
 * Returns the most recent N failed hypotheses tagged with the given regime,
 * including their failure semantics (failureType, failedAssumption, avoidanceRule).
 */
export async function getFailuresForRegime(
  regimeLabel: RegimeLabel,
  limit = 10
): Promise<HypothesisRow[]> {
  const rows = await db.qlHypothesis.findMany({
    where: {
      status: "failed",
      regimeTags: { contains: regimeLabel },
      failureType: { not: null },
    },
    orderBy: { updatedAt: "desc" },
    take: limit,
  });
  return rows.map(rowToHypothesis);
}

/**
 * Record a semantic failure log entry. Called by the orchestrator after a
 * backtest fails + the LLM post-mortem has run.
 */
export async function recordFailureLog(input: {
  hypothesisId: string;
  cycleNumber: number;
  regimeLabel: RegimeLabel;
  failureType: FailureType;
  failedAssumption: string;
  avoidanceRule: string;
  repairCondition?: string | null;
  btSharpe?: number | null;
  btDeflatedSharpe?: number | null;
  btMaxDrawdown?: number | null;
  autopsyText?: string | null;
}): Promise<void> {
  await db.qlFailureLog.create({
    data: {
      hypothesisId: input.hypothesisId,
      cycleNumber: input.cycleNumber,
      regimeLabel: input.regimeLabel,
      failureType: input.failureType,
      failedAssumption: input.failedAssumption,
      avoidanceRule: input.avoidanceRule,
      repairCondition: input.repairCondition ?? null,
      btSharpe: input.btSharpe ?? null,
      btDeflatedSharpe: input.btDeflatedSharpe ?? null,
      btMaxDrawdown: input.btMaxDrawdown ?? null,
      autopsyText: input.autopsyText ?? null,
    },
  });
}

// ── Update ──────────────────────────────────────────────────────────────────

export interface UpdateHypothesisInput {
  status?: HypothesisStatus;
  cycleValidated?: number;
  failureType?: FailureType | null;
  failedAssumption?: string | null;
  avoidanceRule?: string | null;
  repairCondition?: string | null;
  btSharpe?: number | null;
  btDeflatedSharpe?: number | null;
  btMaxDrawdown?: number | null;
  btTotalTrades?: number | null;
  btTotalReturn?: number | null;
  btRegimeResults?: Record<string, unknown> | null;
  livePnl?: number | null;
  liveSlippageBps?: number | null;
  liveCapacityUsd?: number | null;
  liveBacktestGap?: number | null;
  /** PaperPosition.id — set when the hypothesis is promoted to live. */
  livePositionId?: string | null;
}

export async function updateHypothesis(
  id: string,
  patch: UpdateHypothesisInput
): Promise<HypothesisRow | null> {
  const data: any = {};
  if (patch.status !== undefined) data.status = patch.status;
  if (patch.cycleValidated !== undefined) data.cycleValidated = patch.cycleValidated;
  if (patch.failureType !== undefined) data.failureType = patch.failureType;
  if (patch.failedAssumption !== undefined) data.failedAssumption = patch.failedAssumption;
  if (patch.avoidanceRule !== undefined) data.avoidanceRule = patch.avoidanceRule;
  if (patch.repairCondition !== undefined) data.repairCondition = patch.repairCondition;
  if (patch.btSharpe !== undefined) data.btSharpe = patch.btSharpe;
  if (patch.btDeflatedSharpe !== undefined) data.btDeflatedSharpe = patch.btDeflatedSharpe;
  if (patch.btMaxDrawdown !== undefined) data.btMaxDrawdown = patch.btMaxDrawdown;
  if (patch.btTotalTrades !== undefined) data.btTotalTrades = patch.btTotalTrades;
  if (patch.btTotalReturn !== undefined) data.btTotalReturn = patch.btTotalReturn;
  if (patch.btRegimeResults !== undefined) data.btRegimeResults = patch.btRegimeResults ? JSON.stringify(patch.btRegimeResults) : null;
  if (patch.livePnl !== undefined) data.livePnl = patch.livePnl;
  if (patch.liveSlippageBps !== undefined) data.liveSlippageBps = patch.liveSlippageBps;
  if (patch.liveCapacityUsd !== undefined) data.liveCapacityUsd = patch.liveCapacityUsd;
  if (patch.liveBacktestGap !== undefined) data.liveBacktestGap = patch.liveBacktestGap;
  if (patch.livePositionId !== undefined) data.livePositionId = patch.livePositionId;

  const row = await db.qlHypothesis.update({
    where: { id },
    data,
  });
  return rowToHypothesis(row);
}

// ── Aggregate stats ─────────────────────────────────────────────────────────

export interface GraphStats {
  total: number;
  byStatus: Record<string, number>;
  byMechanismFamily: Record<string, number>;
  byFailureType: Record<string, number>;
  byRegime: Record<string, number>;
  totalEdges: number;
  totalFailures: number;
  totalCycleRuns: number;
  currentCycle: number;
}

export async function getGraphStats(): Promise<GraphStats> {
  const [
    total,
    byStatusRows,
    totalEdges,
    totalFailures,
    totalCycleRuns,
    latestCycle,
  ] = await Promise.all([
    db.qlHypothesis.count(),
    db.qlHypothesis.groupBy({ by: ["status"], _count: true }),
    db.qlHypothesisEdge.count(),
    db.qlFailureLog.count(),
    db.qlCycleRun.count(),
    db.qlCycleRun.findFirst({ orderBy: { cycleNumber: "desc" } }),
  ]);

  const byStatus: Record<string, number> = {};
  for (const r of byStatusRows) byStatus[r.status] = r._count;

  // By mechanism family + failure type + regime — fetch all rows and compute in TS
  // (small enough; this is not a high-frequency query)
  const allHypotheses = await db.qlHypothesis.findMany({
    select: { mechanismFamily: true, failureType: true, regimeTags: true },
    take: 10000,
  });

  const byMechanismFamily: Record<string, number> = {};
  const byFailureType: Record<string, number> = {};
  const byRegime: Record<string, number> = {};

  for (const r of allHypotheses) {
    byMechanismFamily[r.mechanismFamily] = (byMechanismFamily[r.mechanismFamily] ?? 0) + 1;
    if (r.failureType) {
      byFailureType[r.failureType] = (byFailureType[r.failureType] ?? 0) + 1;
    }
    const regimes = safeParse<RegimeLabel[]>(r.regimeTags, []);
    for (const reg of regimes) {
      byRegime[reg] = (byRegime[reg] ?? 0) + 1;
    }
  }

  return {
    total,
    byStatus,
    byMechanismFamily,
    byFailureType,
    byRegime,
    totalEdges,
    totalFailures,
    totalCycleRuns,
    currentCycle: latestCycle?.cycleNumber ?? 0,
  };
}
