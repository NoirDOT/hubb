// ─── Persistence helpers for backtest results ──────────────────────────────
//
// Reads from Prisma `QmFeatureEdgeResult` and `QmFeatureComboResult` and
// assembles them into the JSON shapes consumed by the dashboard pages
// (`feature_edge_results.json` and `feature_combo_results.json`).
//
// Returns `null` when the DB has no rows (first-time users → API falls back
// to the bundled sample JSON).
//
// Also exposes `saveEdgeResult()` and `saveComboResult()` which accept the
// JSON payload returned by the **Python hybrid service**
// (`mini-services/backtest-svc/`) and persist it to Prisma. This lets the
// TS API routes use the Python service for the math-heavy backtests while
// still keeping a single source of truth (the DB) for the dashboard.

import { db } from "@/lib/db";
import { saveMacroRun, updateMacroRun } from "./persist";
import type {
  EdgeBacktestBestPerPair,
  EdgeBacktestResult,
  EdgeBacktestRow,
  EdgeBacktestSummaryRow,
  EdgeBacktestTopEdge,
} from "./backtest-edge";
import type {
  ComboBacktestBestPerPair,
  ComboBacktestResult,
  ComboBacktestRow,
  ComboBacktestTop,
} from "./backtest-combo";
import { mean, median, round } from "./backtest-helpers";

// ─── Edge backtest ─────────────────────────────────────────────────────────

export async function getFeatureEdgeResults(): Promise<EdgeBacktestResult | null> {
  let rows: any[];
  try {
    rows = await db.qmFeatureEdgeResult.findMany({
      orderBy: [{ holdDays: "asc" }, { sharpe: "desc" }],
    });
  } catch (e: unknown) {
    console.warn(`  [PERSIST] getFeatureEdgeResults query failed: ${(e instanceof Error ? e.message : String(e))}`);
    return null;
  }
  if (!rows || rows.length === 0) return null;

  const edgeRows: EdgeBacktestRow[] = rows.map((r) => ({
    pair: r.pair,
    feature: r.feature,
    hold_days: r.holdDays,
    n_obs: r.nObs,
    sharpe: r.sharpe,
    win_rate: r.winRate,
    cagr: r.cagr,
    max_dd: r.maxDd,
    mean_daily: r.meanDaily,
    t_stat: r.tStat,
    p_value: r.pValue,
    significant: r.significant,
    ic: r.ic,
    perm_p: r.permP,
    oos_sharpe: r.oosSharpe ?? null,
    oos_n: r.oosN ?? 0,
    psr: r.psr ?? null,
    edge: r.edge,
  }));

  // Aggregate the most recent generatedAt across all rows.
  const latestGenerated =
    rows.reduce<Date | null>((latest: Date | null, r) => {
      if (!latest || r.generatedAt > latest) return r.generatedAt;
      return latest;
    }, null) ?? new Date();

  const features = Array.from(new Set(edgeRows.map((r) => r.feature)));
  const holdDaysList = Array.from(new Set(edgeRows.map((r) => r.hold_days))).sort(
    (a, b) => a - b
  );

  return {
    generated_at: latestGenerated
      .toISOString()
      .replace("T", " ")
      .slice(0, 19) + " UTC",
    total_tests: edgeRows.length,
    pairs_tested: new Set(edgeRows.map((r) => r.pair)).size,
    features_tested: features.length,
    edge_count: edgeRows.filter((r) => r.edge).length,
    summary: buildEdgeSummary(edgeRows, features, holdDaysList),
    best_per_pair: buildEdgeBestPerPair(edgeRows),
    top_edges: buildEdgeTopEdges(edgeRows),
  };
}

function buildEdgeSummary(
  rows: EdgeBacktestRow[],
  features: string[],
  holdDaysList: number[]
): EdgeBacktestSummaryRow[] {
  const summary: EdgeBacktestSummaryRow[] = [];
  for (const feature of features) {
    for (const hold of holdDaysList) {
      const sub = rows.filter((r) => r.feature === feature && r.hold_days === hold);
      if (sub.length === 0) continue;
      const sharpes = sub.map((r) => r.sharpe);
      const pairsWithEdge = sub.filter((r) => r.edge).length;
      const ics = sub
        .map((r) => r.ic)
        .filter((v): v is number => v != null);
      const permPs = sub.map((r) => r.perm_p);
      const cagrs = sub.map((r) => r.cagr);
      const sigs = sub.filter((r) => r.significant).length;
      summary.push({
        feature,
        hold_days: hold,
        pairs_tested: sub.length,
        pairs_with_edge: pairsWithEdge,
        mean_sharpe: round(mean(sharpes), 4),
        mean_oos_sharpe: round(mean(sub.map((r) => r.oos_sharpe ?? 0)), 4),
        median_sharpe: round(median(sharpes), 3),
        mean_win_rate: round(mean(sub.map((r) => r.win_rate)), 4),
        mean_ic: round(ics.length > 0 ? mean(ics) : 0, 4),
        mean_perm_p: round(mean(permPs), 4),
        mean_cagr: round(mean(cagrs), 4),
        pct_significant: round(sigs / sub.length, 4),
        edge_rate: round(pairsWithEdge / sub.length, 3),
      });
    }
  }
  summary.sort((a, b) => {
    if (a.hold_days !== b.hold_days) return a.hold_days - b.hold_days;
    return b.mean_sharpe - a.mean_sharpe;
  });
  return summary;
}

function buildEdgeBestPerPair(rows: EdgeBacktestRow[]): EdgeBacktestBestPerPair[] {
  const d1 = rows.filter((r) => r.hold_days === 1);
  const byPair = new Map<string, EdgeBacktestRow>();
  for (const r of d1) {
    const cur = byPair.get(r.pair);
    if (!cur || r.sharpe > cur.sharpe) {
      byPair.set(r.pair, r);
    }
  }
  return Array.from(byPair.values())
    .map((r) => ({
      pair: r.pair,
      feature: r.feature,
      sharpe: r.sharpe,
      oos_sharpe: r.oos_sharpe,
      psr: r.psr,
      win_rate: r.win_rate,
      ic: r.ic,
      perm_p: r.perm_p,
      cagr: r.cagr,
      max_dd: r.max_dd,
      edge: r.edge,
    }))
    .sort((a, b) => b.sharpe - a.sharpe);
}

function buildEdgeTopEdges(rows: EdgeBacktestRow[]): EdgeBacktestTopEdge[] {
  return rows
    .filter((r) => r.edge)
    .sort((a, b) => b.sharpe - a.sharpe)
    .slice(0, 10)
    .map((r) => ({
      pair: r.pair,
      feature: r.feature,
      hold_days: r.hold_days,
      sharpe: r.sharpe,
      oos_sharpe: r.oos_sharpe,
      psr: r.psr,
      win_rate: r.win_rate,
      ic: r.ic,
      perm_p: r.perm_p,
      cagr: r.cagr,
      max_dd: r.max_dd,
    }));
}

// ─── Combo backtest ────────────────────────────────────────────────────────

export async function getFeatureComboResults(): Promise<ComboBacktestResult | null> {
  let rows: any[];
  try {
    rows = await db.qmFeatureComboResult.findMany({
      orderBy: [{ holdDays: "asc" }, { sharpe: "desc" }],
    });
  } catch (e: unknown) {
    console.warn(`  [PERSIST] getFeatureComboResults query failed: ${(e instanceof Error ? e.message : String(e))}`);
    return null;
  }
  if (!rows || rows.length === 0) return null;

  const comboRows: ComboBacktestRow[] = rows.map((r) => ({
    pair: r.pair,
    combo_name: r.comboName,
    features: r.features,
    n_features: r.nFeatures,
    method: r.method,
    hold_days: r.holdDays,
    sharpe: r.sharpe,
    win_rate: 0, // not stored in DB schema — recompute would require fetching strategy returns
    cagr: 0, // ditto — DB schema doesn't persist win_rate / cagr for combos
    max_dd: 0,
    t_stat: 0,
    p_value: 0,
    significant: false,
    ic: r.ic,
    perm_p: r.permP,
    oos_sharpe: r.oosSharpe ?? null,
    oos_n: r.oosN ?? 0,
    psr: r.psr ?? null,
    edge: r.edge,
    beats_single: r.beatsSingle,
    best_single_sharpe: r.bestSingleSharpe,
    lift: r.lift,
    sharpe_risk_on: r.sharpeRiskOn,
    sharpe_risk_off: r.sharpeRiskOff,
    sharpe_neutral: r.sharpeNeutral,
    n_risk_on: r.nRiskOn ?? 0,
    n_risk_off: r.nRiskOff ?? 0,
  }));

  void comboRows; // comboRows is currently unused beyond length — kept for future use.

  const latestGenerated =
    rows.reduce<Date | null>((latest: Date | null, r) => {
      if (!latest || r.generatedAt > latest) return r.generatedAt;
      return latest;
    }, null) ?? new Date();

  const combosBeatingSingle = rows.filter((r) => r.beatsSingle).length;
  const confirmedEdges = rows.filter((r) => r.edge).length;
  const improvementRate =
    rows.length > 0 ? round(combosBeatingSingle / rows.length, 3) : 0;

  const byPair = new Map<string, (typeof rows)[number]>();
  for (const r of rows) {
    const cur = byPair.get(r.pair);
    if (!cur || r.sharpe > cur.sharpe) {
      byPair.set(r.pair, r);
    }
  }
  const bestPerPair: ComboBacktestBestPerPair[] = Array.from(byPair.values())
    .map((r) => ({
      pair: r.pair,
      best_combo: r.comboName,
      features: r.features.split("|"),
      method: r.method,
      hold_days: r.holdDays,
      sharpe: r.sharpe,
      oos_sharpe: r.oosSharpe ?? null,
      psr: r.psr ?? null,
      best_single_sharpe: r.bestSingleSharpe,
      lift: round(r.sharpe - r.bestSingleSharpe, 3),
      ic: r.ic,
      perm_p: r.permP,
      edge: r.edge,
      sharpe_risk_on: r.sharpeRiskOn,
      sharpe_risk_off: r.sharpeRiskOff,
    }))
    .sort((a, b) => b.sharpe - a.sharpe);

  const topCombos: ComboBacktestTop[] = rows
    .filter((r) => r.beatsSingle)
    .sort((a, b) => b.sharpe - a.sharpe)
    .slice(0, 20)
    .map((r) => ({
      pair: r.pair,
      combo_name: r.comboName,
      features: r.features.split("|"),
      method: r.method,
      hold_days: r.holdDays,
      sharpe: r.sharpe,
      oos_sharpe: r.oosSharpe ?? null,
      psr: r.psr ?? null,
      best_single_sharpe: r.bestSingleSharpe,
      ic: r.ic,
      perm_p: r.permP,
      edge: r.edge,
    }));

  return {
    generated_at: latestGenerated
      .toISOString()
      .replace("T", " ")
      .slice(0, 19) + " UTC",
    total_combos_tested: rows.length,
    combos_beating_single: combosBeatingSingle,
    confirmed_edges: confirmedEdges,
    improvement_rate: improvementRate,
    best_per_pair: bestPerPair,
    top_combos: topCombos,
  };
}

// ─── Hybrid: persist results returned by the Python backtest service ──────
//
// These functions accept the JSON shape that the Python service
// (`mini-services/backtest-svc/app/main.py`) returns in its `payload`
// field. They write the rows to Prisma so the existing read endpoints
// (`/api/quant-macro/feature-edge` and `/api/quant-macro/feature-combo`)
// return the Python-computed results without any code change on the read
// side.
//
// The payload shape mirrors what the original Python
// `export_json_for_dashboard()` writes — namely the
// `feature_edge_results.json` / `feature_combo_results.json` files. We
// re-expand the `best_per_pair` / `top_edges` / `top_combos` summaries into
// the underlying per-row Prisma records so SQL queries can still filter by
// pair / feature / holdDays.
//
// Robustness: every field is coerced with `Number(...)` / `Boolean(...)` so
// a slightly-off Python payload (e.g. a `null` for `ic`) doesn't crash the
// whole persist step.

// ─── Types matching the Python JSON shape ──────────────────────────────────
export interface PythonEdgePayload {
  generated_at: string;
  total_tests: number;
  pairs_tested: number;
  features_tested: number;
  edge_count: number;
  summary?: EdgeBacktestSummaryRow[];
  best_per_pair?: Array<{
    pair: string;
    feature: string;
    sharpe: number;
    win_rate: number;
    ic: number;
    perm_p: number;
    cagr: number;
    max_dd: number;
    edge: boolean;
  }>;
  top_edges?: Array<{
    pair: string;
    feature: string;
    hold_days: number;
    sharpe: number;
    win_rate: number;
    ic: number;
    perm_p: number;
    cagr: number;
    max_dd: number;
  }>;
  // The Python service may also include a `results` array with the full
  // per-row detail. If present we persist those rows; otherwise we persist
  // what we can derive from best_per_pair + top_edges.
  results?: Array<{
    pair: string;
    feature: string;
    hold_days: number;
    n_obs: number;
    sharpe: number;
    win_rate: number;
    cagr: number;
    max_dd: number;
    mean_daily: number;
    t_stat: number;
    p_value: number;
    significant: boolean;
    ic: number;
    perm_p: number;
    oos_sharpe?: number | null;
    oos_n?: number;
    psr?: number | null;
    edge: boolean;
  }>;
}

export interface PythonComboPayload {
  generated_at: string;
  total_combos_tested?: number;
  confirmed_edges?: number;
  improvement_rate?: number;
  combos_beating_single?: number;
  best_per_pair?: Array<{
    pair: string;
    combo_name: string;
    features: string[] | string;
    n_features: number;
    method: string;
    hold_days: number;
    sharpe: number;
    best_single_sharpe: number;
    lift?: number;
    ic: number;
    perm_p: number;
    edge: boolean;
    beats_single: boolean;
    sharpe_risk_on?: number;
    sharpe_risk_off?: number;
    sharpe_neutral?: number;
    n_risk_on?: number;
    n_risk_off?: number;
  }>;
  top_combos?: Array<{
    pair: string;
    combo_name: string;
    features: string[] | string;
    method: string;
    hold_days: number;
    sharpe: number;
    best_single_sharpe: number;
    ic: number;
    perm_p: number;
    edge: boolean;
  }>;
  results?: Array<{
    pair: string;
    combo_name: string;
    features: string[] | string;
    n_features: number;
    method: string;
    hold_days: number;
    sharpe: number;
    best_single_sharpe: number;
    lift: number;
    ic: number;
    perm_p: number;
    edge: boolean;
    beats_single: boolean;
    sharpe_risk_on?: number;
    sharpe_risk_off?: number;
    sharpe_neutral?: number;
    n_risk_on?: number;
    n_risk_off?: number;
  }>;
}

// ─── Edge: persist Python payload → Prisma ──────────────────────────────────
export async function saveEdgeResult(
  payload: PythonEdgePayload
): Promise<{ persisted: number; runId: string }> {
  const startedAt = Date.now();
  const runId = await saveMacroRun({
    pipeline: "feature-edge",
    fredApiKeyPresent: Boolean(process.env.FRED_API_KEY),
    status: "running",
    featuresTested: payload.features_tested ?? 8,
    pairsTested: payload.pairs_tested ?? 11,
  });

  const generatedAtDate = new Date();
  const rows = payload.results ?? [];
  let persisted = 0;

  // If the Python service returned the full per-row `results` array, use it.
  // Otherwise fall back to `top_edges` (which has most of the same fields
  // minus n_obs / t_stat / p_value — we fill those with sensible defaults).
  const source = rows.length > 0
    ? rows
    : (payload.top_edges ?? []).map((r) => ({
        pair: r.pair,
        feature: r.feature,
        hold_days: r.hold_days,
        n_obs: 0,
        sharpe: r.sharpe,
        win_rate: r.win_rate,
        cagr: r.cagr,
        max_dd: r.max_dd,
        mean_daily: 0,
        t_stat: 0,
        p_value: r.perm_p,
        significant: r.perm_p < 0.05,
        ic: r.ic,
        perm_p: r.perm_p,
        edge: true,
      }));

  // Sanitize a value to a finite number — NaN, Infinity, -Infinity, null,
  // undefined all become 0. SQLite rejects NaN + Infinity (Prisma surfaces
  // this as PrismaClientUnknownRequestError with an empty message), which
  // was causing every edge-backtest row to fail to persist. Using `|| 0`
  // is insufficient because `Infinity || 0` = Infinity (Infinity is truthy)
  // and `NaN || 0` = 0 (NaN is falsy) — so Infinity slipped through.
  const safeNum = (v: unknown): number => {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0;
    return n;
  };

  for (const row of source) {
    try {
      await db.qmFeatureEdgeResult.upsert({
        where: {
          pair_feature_holdDays: {
            pair: String(row.pair ?? ""),
            feature: String(row.feature ?? ""),
            holdDays: safeNum(row.hold_days) || 1,
          },
        },
        create: {
          pair: String(row.pair ?? ""),
          feature: String(row.feature ?? ""),
          holdDays: safeNum(row.hold_days) || 1,
          nObs: safeNum(row.n_obs),
          sharpe: safeNum(row.sharpe),
          winRate: safeNum(row.win_rate),
          cagr: safeNum(row.cagr),
          maxDd: safeNum(row.max_dd),
          meanDaily: safeNum(row.mean_daily),
          tStat: safeNum(row.t_stat),
          pValue: safeNum(row.p_value),
          significant: Boolean(row.significant),
          ic: safeNum(row.ic),
          permP: safeNum(row.perm_p),
          oosSharpe: safeNum((row as any).oos_sharpe),
          oosN: (row as any).oos_n != null ? Number((row as any).oos_n) : null,
          psr: safeNum((row as any).psr),
          edge: Boolean(row.edge),
          generatedAt: generatedAtDate,
        },
        update: {
          nObs: safeNum(row.n_obs),
          sharpe: safeNum(row.sharpe),
          winRate: safeNum(row.win_rate),
          cagr: safeNum(row.cagr),
          maxDd: safeNum(row.max_dd),
          meanDaily: safeNum(row.mean_daily),
          tStat: safeNum(row.t_stat),
          pValue: safeNum(row.p_value),
          significant: Boolean(row.significant),
          ic: safeNum(row.ic),
          permP: safeNum(row.perm_p),
          oosSharpe: safeNum((row as any).oos_sharpe),
          oosN: (row as any).oos_n != null ? Number((row as any).oos_n) : null,
          psr: safeNum((row as any).psr),
          edge: Boolean(row.edge),
          generatedAt: generatedAtDate,
        },
      });
      persisted++;
    } catch (e: unknown) {
      // Prisma validation errors sometimes have an empty .message — log the
      // full error (name + message + stack first line) so the actual reason
      // (missing field, wrong type, unknown constraint) is visible.
      const errName = e instanceof Error ? e.name : typeof e;
      const errMsg = e instanceof Error ? e.message : String(e);
      const errStack = e instanceof Error && e.stack ? e.stack.split("\n")[0] : "";
      console.warn(
        `  [PERSIST-PY] upsert failed for ${row.pair}/${row.feature}/H${row.hold_days}: ` +
          `[${errName}] ${errMsg || errStack || "(no message)"}`
      );
    }
  }

  await updateMacroRun(runId, {
    status: "success",
    durationMs: Date.now() - startedAt,
    pairsTested: payload.pairs_tested ?? 11,
    featuresTested: payload.features_tested ?? 8,
  });

  console.log(
    `  [PERSIST-PY] edge: persisted ${persisted}/${source.length} rows, runId=${runId}`
  );

  return { persisted, runId };
}

// ─── Combo: persist Python payload → Prisma ────────────────────────────────
export async function saveComboResult(
  payload: PythonComboPayload
): Promise<{ persisted: number; runId: string }> {
  const startedAt = Date.now();
  const runId = await saveMacroRun({
    pipeline: "feature-combo",
    fredApiKeyPresent: Boolean(process.env.FRED_API_KEY),
    status: "running",
    combosTested: payload.total_combos_tested ?? 0,
  });

  const generatedAtDate = new Date();
  const rows = payload.results ?? [];
  let persisted = 0;

  // Same fallback pattern as saveEdgeResult.
  const source = rows.length > 0
    ? rows
    : (payload.best_per_pair ?? []).map((r) => ({
        pair: r.pair,
        combo_name: r.combo_name,
        features: r.features,
        n_features: r.n_features,
        method: r.method,
        hold_days: r.hold_days,
        sharpe: r.sharpe,
        best_single_sharpe: r.best_single_sharpe,
        lift: 0,
        ic: r.ic,
        perm_p: r.perm_p,
        edge: r.edge,
        beats_single: r.beats_single,
        sharpe_risk_on: r.sharpe_risk_on,
        sharpe_risk_off: r.sharpe_risk_off,
        sharpe_neutral: r.sharpe_neutral,
        n_risk_on: r.n_risk_on,
        n_risk_off: r.n_risk_off,
      }));

  for (const row of source) {
    try {
      const featuresJoined = Array.isArray(row.features)
        ? row.features.join("|")
        : String(row.features ?? "");

      await db.qmFeatureComboResult.upsert({
        where: {
          pair_comboName_method_holdDays: {
            pair: String(row.pair),
            comboName: String(row.combo_name),
            method: String(row.method),
            holdDays: Number(row.hold_days) || 5,
          },
        },
        create: {
          pair: String(row.pair),
          comboName: String(row.combo_name),
          features: featuresJoined,
          nFeatures: Number(row.n_features) || 0,
          method: String(row.method),
          holdDays: Number(row.hold_days) || 5,
          sharpe: Number(row.sharpe) || 0,
          bestSingleSharpe: Number(row.best_single_sharpe) || 0,
          lift: Number(row.lift) || 0,
          ic: Number(row.ic) || 0,
          permP: Number(row.perm_p) || 0,
          oosSharpe: (row as any).oos_sharpe != null ? Number((row as any).oos_sharpe) : null,
          oosN: (row as any).oos_n != null ? Number((row as any).oos_n) : null,
          psr: (row as any).psr != null ? Number((row as any).psr) : null,
          edge: Boolean(row.edge),
          beatsSingle: Boolean(row.beats_single),
          sharpeRiskOn: row.sharpe_risk_on ?? null,
          sharpeRiskOff: row.sharpe_risk_off ?? null,
          sharpeNeutral: row.sharpe_neutral ?? null,
          nRiskOn: row.n_risk_on ?? null,
          nRiskOff: row.n_risk_off ?? null,
          generatedAt: generatedAtDate,
        },
        update: {
          features: featuresJoined,
          nFeatures: Number(row.n_features) || 0,
          sharpe: Number(row.sharpe) || 0,
          bestSingleSharpe: Number(row.best_single_sharpe) || 0,
          lift: Number(row.lift) || 0,
          ic: Number(row.ic) || 0,
          permP: Number(row.perm_p) || 0,
          oosSharpe: (row as any).oos_sharpe != null ? Number((row as any).oos_sharpe) : null,
          oosN: (row as any).oos_n != null ? Number((row as any).oos_n) : null,
          psr: (row as any).psr != null ? Number((row as any).psr) : null,
          edge: Boolean(row.edge),
          beatsSingle: Boolean(row.beats_single),
          sharpeRiskOn: row.sharpe_risk_on ?? null,
          sharpeRiskOff: row.sharpe_risk_off ?? null,
          sharpeNeutral: row.sharpe_neutral ?? null,
          nRiskOn: row.n_risk_on ?? null,
          nRiskOff: row.n_risk_off ?? null,
          generatedAt: generatedAtDate,
        },
      });
      persisted++;
    } catch (e: unknown) {
      console.warn(
        `  [PERSIST-PY] combo upsert failed for ${row.pair}/${row.combo_name}: ${(e instanceof Error ? e.message : String(e))}`
      );
    }
  }

  await updateMacroRun(runId, {
    status: "success",
    durationMs: Date.now() - startedAt,
    combosTested: payload.total_combos_tested ?? persisted,
  });

  console.log(
    `  [PERSIST-PY] combo: persisted ${persisted}/${source.length} rows, runId=${runId}`
  );

  return { persisted, runId };
}
