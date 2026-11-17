// ─────────────────────────────────────────────────────────────────────────────
// strategy-json-schema.ts — Schema + validator + idea-importer for the
// `quantmind.strategy.v1` strategy JSON document format.
//
// This is the IMPORT side of the strategy JSON round-trip (Task ID 1D).
// The EXPORT side lives in `idea-backtest.ts` → `buildStrategyJson()`, which
// produces a `StrategyJsonDocument`. This file:
//
//   1. Re-exports `StrategyJsonDocument` so consumers have ONE canonical type
//      (no drift between export + import paths).
//   2. Declares `STRATEGY_JSON_SCHEMA_VERSION` — the string the document's
//      `$schema` field must equal.
//   3. Exports a static JSON Schema (draft-07) object for tooling that wants
//      to use ajv or similar validators.
//   4. Provides `validateStrategyJson()` — a runtime validator that returns
//      either a clean `sanitized` document or a list of human-readable errors.
//   5. Provides `strategyJsonToIdea()` — converts a validated document into
//      the Prisma `QmIdea` create fields (so the import route can insert it).
//
// Design notes:
//   • The validator is hand-rolled rather than using ajv at runtime. ajv would
//     pull in ~80KB of code + compile the schema, which is overkill for one
//     shape. The exported JSON Schema object is still useful for editors,
//     schema stores, or external tooling that DOES want ajv.
//   • Validation is structural (types + required fields) AND semantic (ranges
//     like confidence 0-1, capital > 0). Both produce errors.
//   • The validator is total — it never throws. On failure it returns
//     `{ valid: false, errors }`. On success it returns a `sanitized` doc
//     that's been normalized (defaults applied for optional fields, strings
//     trimmed, numbers coerced where safe).
//   • `strategyJsonToIdea()` is forgiving — it never throws on slightly-off
//     values, it clamps/defaults + records a `warnings` list the caller can
//     surface to the user.
// ─────────────────────────────────────────────────────────────────────────────

import type {
  QmTradingIdea,
  IdeaType,
  Complexity,
  TimeHorizon,
  AssetClass,
} from "@/types/quant-mind";
import type { BacktestVerdict } from "@/lib/quant-mind/idea-backtest";

// Re-export the canonical document type so anything that needs to type a
// strategy JSON document imports it from here (single source of truth).
// The actual definition lives in `idea-backtest.ts` next to `buildStrategyJson()`
// because that's where it's produced.
export type { StrategyJsonDocument } from "@/lib/quant-mind/idea-backtest";
import type { StrategyJsonDocument } from "@/lib/quant-mind/idea-backtest";

// ─── Schema version constant ─────────────────────────────────────────────────

/**
 * The string a `quantmind.strategy.v1` document must place in its `$schema`
 * field. Bump this (and add a migration) if the document shape ever changes
 * in a backwards-incompatible way.
 */
export const STRATEGY_JSON_SCHEMA_VERSION = "quantmind.strategy.v1" as const;

// ─── Allowed value sets (mirrors src/types/quant-mind.ts unions) ─────────────

const VALID_IDEA_TYPES = new Set<IdeaType>([
  "strategy_hypothesis",
  "market_anomaly",
  "factor_signal",
  "risk_model",
  "execution_algo",
  "market_structure",
  "general_insight",
]);

const VALID_COMPLEXITIES = new Set<Complexity>(["low", "medium", "high"]);

const VALID_TIME_HORIZONS = new Set<TimeHorizon>(["intraday", "swing", "position"]);

const VALID_ASSET_CLASSES = new Set<AssetClass>([
  "forex",
  "equities",
  "crypto",
  "commodities",
  "bonds",
]);

const VALID_BACKTEST_STATUSES = new Set<string>([
  "not_tested",
  "testing",
  "passed",
  "failed",
  // BATCH-QMIND-1 fix: include "error" so strategy JSONs exported for ideas
  // whose status was set to "error" (by QuantLoop's notifyQuantMindOfOutcome
  // OR by QuantMind's own saveBacktestRun when verdict="error") can be
  // re-imported. Without this, the validator rejects them.
  "error",
]);

const VALID_VERDICTS = new Set<string>(["passed", "failed", "error"]);

// ─── Static JSON Schema (draft-07) ───────────────────────────────────────────
//
// Exported for tooling that wants ajv or a JSON Schema validator. This is a
// faithful mirror of `StrategyJsonDocument` (idea-backtest.ts:536-644). Kept
// in sync by hand — when the type changes, update this schema too.

export const STRATEGY_JSON_SCHEMA = {
  $schema: "http://json-schema.org/draft-07/schema#",
  $id: "https://quantmind.local/schemas/strategy.v1.json",
  title: "Quant Mind Strategy Document",
  description:
    "Portable description of how a Quant Mind trading idea translates into an executable strategy + backtest config. Produced by buildStrategyJson() and re-importable via POST /api/quant-mind/strategies/import.",
  type: "object",
  additionalProperties: false,
  required: [
    "$schema",
    "generatedAt",
    "source",
    "idea",
    "translation",
    "strategy",
    "backtestConfig",
    "verdictRule",
  ],
  properties: {
    $schema: { type: "string", const: STRATEGY_JSON_SCHEMA_VERSION },
    generatedAt: { type: "string", format: "date-time" },
    source: { type: "string", const: "quant-mind-ideas" },
    idea: {
      type: "object",
      additionalProperties: false,
      required: [
        "id",
        "title",
        "description",
        "ideaType",
        "confidence",
        "complexity",
        "timeHorizon",
        "assetClasses",
        "keyIndicators",
        "entryConditions",
        "exitConditions",
        "riskConsiderations",
        "tags",
      ],
      properties: {
        id: { type: "string", minLength: 1 },
        title: { type: "string", minLength: 1 },
        description: { type: "string" },
        ideaType: {
          type: "string",
          enum: [...VALID_IDEA_TYPES],
        },
        confidence: { type: "number", minimum: 0, maximum: 1 },
        complexity: { type: "string", enum: [...VALID_COMPLEXITIES] },
        timeHorizon: { type: "string", enum: [...VALID_TIME_HORIZONS] },
        assetClasses: {
          type: "array",
          items: { type: "string" },
        },
        keyIndicators: { type: "array", items: { type: "string" } },
        entryConditions: { type: "array", items: { type: "string" } },
        exitConditions: { type: "array", items: { type: "string" } },
        riskConsiderations: { type: "array", items: { type: "string" } },
        tags: { type: "array", items: { type: "string" } },
        sourceUrl: { type: "string" },
        sourceTitle: { type: "string" },
        createdAt: { type: "string" },
        backtestStatus: { type: "string", enum: [...VALID_BACKTEST_STATUSES] },
      },
    },
    translation: {
      type: "object",
      additionalProperties: false,
      required: [
        "matchedStrategyId",
        "matchedStrategyName",
        "matchConfidence",
        "matchHits",
        "notes",
        "minMatchConfidence",
      ],
      properties: {
        matchedStrategyId: { type: "string", minLength: 1 },
        matchedStrategyName: { type: "string", minLength: 1 },
        matchConfidence: { type: "number", minimum: 0, maximum: 1 },
        matchHits: { type: "array", items: { type: "string" } },
        notes: { type: "string" },
        minMatchConfidence: { type: "number", minimum: 0, maximum: 1 },
      },
    },
    strategy: {
      type: "object",
      additionalProperties: false,
      required: [
        "id",
        "name",
        "description",
        "category",
        "paramDefs",
        "defaultParams",
        "resolvedParams",
      ],
      properties: {
        id: { type: "string", minLength: 1 },
        name: { type: "string", minLength: 1 },
        description: { type: "string" },
        category: { type: "string" },
        preferredTimeframe: { type: "string" },
        paramDefs: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: [
              "name",
              "label",
              "defaultValue",
              "min",
              "max",
              "step",
              "description",
            ],
            properties: {
              name: { type: "string", minLength: 1 },
              label: { type: "string" },
              defaultValue: { type: "number" },
              min: { type: "number" },
              max: { type: "number" },
              step: { type: "number" },
              description: { type: "string" },
            },
          },
        },
        defaultParams: {
          type: "object",
          additionalProperties: { type: "number" },
        },
        resolvedParams: {
          type: "object",
          additionalProperties: { type: "number" },
        },
      },
    },
    backtestConfig: {
      type: "object",
      additionalProperties: false,
      required: [
        "strategyId",
        "symbol",
        "startDate",
        "endDate",
        "initialCapital",
        "commissionPerTrade",
        "slippagePct",
        "positionSizePct",
        "timeframe",
        "dataSource",
        "bars",
        "strategyParams",
      ],
      properties: {
        strategyId: { type: "string", minLength: 1 },
        symbol: { type: "string", minLength: 1 },
        startDate: { type: "string" },
        endDate: { type: "string" },
        initialCapital: { type: "number", exclusiveMinimum: 0 },
        commissionPerTrade: { type: "number", minimum: 0 },
        slippagePct: { type: "number", minimum: 0 },
        positionSizePct: { type: "number", exclusiveMinimum: 0 },
        timeframe: { type: "string" },
        dataSource: { type: "string" },
        bars: { type: "integer", minimum: 0 },
        strategyParams: {
          type: "object",
          additionalProperties: { type: "number" },
        },
      },
    },
    verdictRule: {
      type: "object",
      additionalProperties: false,
      required: ["minTrades", "minSharpe", "minTotalReturn", "maxDrawdown"],
      properties: {
        minTrades: { type: "integer", minimum: 0 },
        minSharpe: { type: "number" },
        minTotalReturn: { type: "number" },
        maxDrawdown: { type: "number", minimum: 0, maximum: 1 },
      },
    },
    backtest: {
      oneOf: [
        { type: "null" },
        {
          type: "object",
          additionalProperties: false,
          required: [
            "verdict",
            "verdictReason",
            "runAt",
            "engineMs",
            "dataSource",
            "finalEquity",
            "initialCapital",
            "totalTrades",
            "metrics",
          ],
          properties: {
            verdict: { type: "string", enum: [...VALID_VERDICTS] },
            verdictReason: { type: "string" },
            runAt: { type: "string" },
            engineMs: { type: "integer", minimum: 0 },
            dataSource: { type: "string" },
            finalEquity: { type: "number" },
            initialCapital: { type: "number", exclusiveMinimum: 0 },
            totalTrades: { type: "integer", minimum: 0 },
            metrics: {
              type: "object",
              additionalProperties: false,
              required: [
                "totalReturn",
                "annualizedReturn",
                "sharpeRatio",
                "sortinoRatio",
                "maxDrawdown",
                "winRate",
                "profitFactor",
                "expectancy",
              ],
              properties: {
                totalReturn: { type: "number" },
                annualizedReturn: { type: "number" },
                sharpeRatio: { type: "number" },
                sortinoRatio: { type: "number" },
                maxDrawdown: { type: "number" },
                winRate: { type: "number", minimum: 0, maximum: 1 },
                profitFactor: { type: "number" },
                expectancy: { type: "number" },
              },
            },
          },
        },
      ],
    },
  },
} as const;

// ─── Validator ───────────────────────────────────────────────────────────────

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  /** Only present when `valid === true`. The normalized document. */
  sanitized?: StrategyJsonDocument;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isStringArray(v: unknown, fieldName: string, errors: string[]): v is string[] {
  if (!Array.isArray(v)) {
    errors.push(`${fieldName} must be an array of strings.`);
    return false;
  }
  let ok = true;
  for (let i = 0; i < v.length; i++) {
    if (typeof v[i] !== "string") {
      errors.push(`${fieldName}[${i}] must be a string (got ${typeof v[i]}).`);
      ok = false;
    }
  }
  return ok;
}

function isNumberMap(
  v: unknown,
  fieldName: string,
  errors: string[]
): v is Record<string, number> {
  if (!isPlainObject(v)) {
    errors.push(`${fieldName} must be an object of {string: number}.`);
    return false;
  }
  let ok = true;
  for (const [k, val] of Object.entries(v)) {
    if (typeof val !== "number" || !Number.isFinite(val)) {
      errors.push(`${fieldName}.${k} must be a finite number (got ${typeof val}).`);
      ok = false;
    }
  }
  return ok;
}

function isIsoString(v: unknown, fieldName: string, errors: string[]): v is string {
  if (typeof v !== "string" || v.length === 0) {
    errors.push(`${fieldName} must be a non-empty ISO timestamp string.`);
    return false;
  }
  // Try to parse — accept any string that Date can parse to a finite value.
  // We don't strictly require ISO 8601 (older docs may use other formats),
  // but it must be a valid date.
  const parsed = Date.parse(v);
  if (Number.isNaN(parsed)) {
    errors.push(`${fieldName} is not a parseable date: ${JSON.stringify(v)}.`);
    return false;
  }
  return true;
}

// ── Per-section validators ───────────────────────────────────────────────────

function validateIdeaSection(
  raw: unknown,
  errors: string[]
): StrategyJsonDocument["idea"] | null {
  if (!isPlainObject(raw)) {
    errors.push("idea must be an object.");
    return null;
  }

  const out: Partial<StrategyJsonDocument["idea"]> = {};

  if (typeof raw.id !== "string" || raw.id.length === 0) {
    errors.push("idea.id must be a non-empty string.");
  } else {
    out.id = raw.id;
  }

  if (typeof raw.title !== "string" || raw.title.trim().length === 0) {
    errors.push("idea.title must be a non-empty string.");
  } else {
    out.title = raw.title.trim();
  }

  if (typeof raw.description !== "string") {
    errors.push("idea.description must be a string.");
  } else {
    out.description = raw.description;
  }

  // ideaType
  if (typeof raw.ideaType !== "string" || !VALID_IDEA_TYPES.has(raw.ideaType as IdeaType)) {
    errors.push(
      `idea.ideaType must be one of: ${[...VALID_IDEA_TYPES].join(", ")} (got ${JSON.stringify(raw.ideaType)}).`
    );
  } else {
    out.ideaType = raw.ideaType as IdeaType;
  }

  // confidence — number in [0, 1]
  if (
    typeof raw.confidence !== "number" ||
    !Number.isFinite(raw.confidence) ||
    raw.confidence < 0 ||
    raw.confidence > 1
  ) {
    errors.push(
      `idea.confidence must be a number in [0, 1] (got ${JSON.stringify(raw.confidence)}).`
    );
  } else {
    out.confidence = raw.confidence;
  }

  // complexity
  if (
    typeof raw.complexity !== "string" ||
    !VALID_COMPLEXITIES.has(raw.complexity as Complexity)
  ) {
    errors.push(
      `idea.complexity must be one of low|medium|high (got ${JSON.stringify(raw.complexity)}).`
    );
  } else {
    out.complexity = raw.complexity as "low" | "medium" | "high";
  }

  // timeHorizon
  if (
    typeof raw.timeHorizon !== "string" ||
    !VALID_TIME_HORIZONS.has(raw.timeHorizon as TimeHorizon)
  ) {
    errors.push(
      `idea.timeHorizon must be one of intraday|swing|position (got ${JSON.stringify(raw.timeHorizon)}).`
    );
  } else {
    out.timeHorizon = raw.timeHorizon as TimeHorizon;
  }

  // arrays
  if (isStringArray(raw.assetClasses, "idea.assetClasses", errors)) {
    out.assetClasses = raw.assetClasses;
  }
  if (isStringArray(raw.keyIndicators, "idea.keyIndicators", errors)) {
    out.keyIndicators = raw.keyIndicators;
  }
  if (isStringArray(raw.entryConditions, "idea.entryConditions", errors)) {
    out.entryConditions = raw.entryConditions;
  }
  if (isStringArray(raw.exitConditions, "idea.exitConditions", errors)) {
    out.exitConditions = raw.exitConditions;
  }
  if (isStringArray(raw.riskConsiderations, "idea.riskConsiderations", errors)) {
    out.riskConsiderations = raw.riskConsiderations;
  }
  if (isStringArray(raw.tags, "idea.tags", errors)) {
    out.tags = raw.tags;
  }

  // optionals
  if (raw.sourceUrl !== undefined) {
    if (typeof raw.sourceUrl !== "string") {
      errors.push("idea.sourceUrl must be a string if present.");
    } else {
      out.sourceUrl = raw.sourceUrl;
    }
  }
  if (raw.sourceTitle !== undefined) {
    if (typeof raw.sourceTitle !== "string") {
      errors.push("idea.sourceTitle must be a string if present.");
    } else {
      out.sourceTitle = raw.sourceTitle;
    }
  }
  if (raw.createdAt !== undefined) {
    if (isIsoString(raw.createdAt, "idea.createdAt", errors)) {
      out.createdAt = raw.createdAt;
    }
  }
  if (raw.backtestStatus !== undefined) {
    if (
      typeof raw.backtestStatus !== "string" ||
      !VALID_BACKTEST_STATUSES.has(raw.backtestStatus)
    ) {
      errors.push(
        `idea.backtestStatus must be one of ${[...VALID_BACKTEST_STATUSES].join("|")} if present (got ${JSON.stringify(raw.backtestStatus)}).`
      );
    } else {
      out.backtestStatus = raw.backtestStatus;
    }
  }

  // If we're missing required fields, we can't build a complete object —
  // signal failure by returning null even though we may have collected
  // partial data (the errors list is the source of truth).
  const requiredFilled =
    out.id !== undefined &&
    out.title !== undefined &&
    out.description !== undefined &&
    out.ideaType !== undefined &&
    out.confidence !== undefined &&
    out.complexity !== undefined &&
    out.timeHorizon !== undefined &&
    out.assetClasses !== undefined &&
    out.keyIndicators !== undefined &&
    out.entryConditions !== undefined &&
    out.exitConditions !== undefined &&
    out.riskConsiderations !== undefined &&
    out.tags !== undefined;
  if (!requiredFilled) return null;

  return out as StrategyJsonDocument["idea"];
}

function validateTranslationSection(
  raw: unknown,
  errors: string[]
): StrategyJsonDocument["translation"] | null {
  if (!isPlainObject(raw)) {
    errors.push("translation must be an object.");
    return null;
  }

  const out: Partial<StrategyJsonDocument["translation"]> = {};

  if (typeof raw.matchedStrategyId !== "string" || raw.matchedStrategyId.length === 0) {
    errors.push("translation.matchedStrategyId must be a non-empty string.");
  } else {
    out.matchedStrategyId = raw.matchedStrategyId;
  }

  if (typeof raw.matchedStrategyName !== "string" || raw.matchedStrategyName.length === 0) {
    errors.push("translation.matchedStrategyName must be a non-empty string.");
  } else {
    out.matchedStrategyName = raw.matchedStrategyName;
  }

  if (
    typeof raw.matchConfidence !== "number" ||
    !Number.isFinite(raw.matchConfidence) ||
    raw.matchConfidence < 0 ||
    raw.matchConfidence > 1
  ) {
    errors.push("translation.matchConfidence must be a number in [0, 1].");
  } else {
    out.matchConfidence = raw.matchConfidence;
  }

  if (isStringArray(raw.matchHits, "translation.matchHits", errors)) {
    out.matchHits = raw.matchHits;
  }

  if (typeof raw.notes !== "string") {
    errors.push("translation.notes must be a string.");
  } else {
    out.notes = raw.notes;
  }

  if (
    typeof raw.minMatchConfidence !== "number" ||
    !Number.isFinite(raw.minMatchConfidence) ||
    raw.minMatchConfidence < 0 ||
    raw.minMatchConfidence > 1
  ) {
    errors.push("translation.minMatchConfidence must be a number in [0, 1].");
  } else {
    out.minMatchConfidence = raw.minMatchConfidence;
  }

  const requiredFilled =
    out.matchedStrategyId !== undefined &&
    out.matchedStrategyName !== undefined &&
    out.matchConfidence !== undefined &&
    out.matchHits !== undefined &&
    out.notes !== undefined &&
    out.minMatchConfidence !== undefined;
  if (!requiredFilled) return null;

  return out as StrategyJsonDocument["translation"];
}

function validateStrategySection(
  raw: unknown,
  errors: string[]
): StrategyJsonDocument["strategy"] | null {
  if (!isPlainObject(raw)) {
    errors.push("strategy must be an object.");
    return null;
  }

  const out: Partial<StrategyJsonDocument["strategy"]> = {};

  if (typeof raw.id !== "string" || raw.id.length === 0) {
    errors.push("strategy.id must be a non-empty string.");
  } else {
    out.id = raw.id;
  }

  if (typeof raw.name !== "string" || raw.name.length === 0) {
    errors.push("strategy.name must be a non-empty string.");
  } else {
    out.name = raw.name;
  }

  if (typeof raw.description !== "string") {
    errors.push("strategy.description must be a string.");
  } else {
    out.description = raw.description;
  }

  if (typeof raw.category !== "string") {
    errors.push("strategy.category must be a string.");
  } else {
    out.category = raw.category;
  }

  if (raw.preferredTimeframe !== undefined) {
    if (typeof raw.preferredTimeframe !== "string") {
      errors.push("strategy.preferredTimeframe must be a string if present.");
    } else {
      out.preferredTimeframe = raw.preferredTimeframe;
    }
  }

  // paramDefs
  if (!Array.isArray(raw.paramDefs)) {
    errors.push("strategy.paramDefs must be an array.");
  } else {
    const paramDefs: StrategyJsonDocument["strategy"]["paramDefs"] = [];
    let paramDefsOk = true;
    for (let i = 0; i < raw.paramDefs.length; i++) {
      const pd = raw.paramDefs[i];
      if (!isPlainObject(pd)) {
        errors.push(`strategy.paramDefs[${i}] must be an object.`);
        paramDefsOk = false;
        continue;
      }
      const required = ["name", "label", "defaultValue", "min", "max", "step", "description"];
      let pdOk = true;
      for (const key of required) {
        if (pd[key] === undefined) {
          errors.push(`strategy.paramDefs[${i}].${key} is required.`);
          pdOk = false;
        }
      }
      // type-check string fields
      if (typeof pd.name !== "string" || pd.name.length === 0) {
        errors.push(`strategy.paramDefs[${i}].name must be a non-empty string.`);
        pdOk = false;
      }
      if (typeof pd.label !== "string") {
        errors.push(`strategy.paramDefs[${i}].label must be a string.`);
        pdOk = false;
      }
      if (typeof pd.description !== "string") {
        errors.push(`strategy.paramDefs[${i}].description must be a string.`);
        pdOk = false;
      }
      // numeric fields
      for (const numKey of ["defaultValue", "min", "max", "step"]) {
        if (
          pd[numKey] !== undefined &&
          (typeof pd[numKey] !== "number" || !Number.isFinite(pd[numKey]))
        ) {
          errors.push(`strategy.paramDefs[${i}].${numKey} must be a finite number.`);
          pdOk = false;
        }
      }
      if (pdOk) {
        paramDefs.push({
          name: pd.name as string,
          label: pd.label as string,
          defaultValue: pd.defaultValue as number,
          min: pd.min as number,
          max: pd.max as number,
          step: pd.step as number,
          description: pd.description as string,
        });
      } else {
        paramDefsOk = false;
      }
    }
    if (paramDefsOk) {
      out.paramDefs = paramDefs;
    }
  }

  if (isNumberMap(raw.defaultParams, "strategy.defaultParams", errors)) {
    out.defaultParams = raw.defaultParams;
  }
  if (isNumberMap(raw.resolvedParams, "strategy.resolvedParams", errors)) {
    out.resolvedParams = raw.resolvedParams;
  }

  const requiredFilled =
    out.id !== undefined &&
    out.name !== undefined &&
    out.description !== undefined &&
    out.category !== undefined &&
    out.paramDefs !== undefined &&
    out.defaultParams !== undefined &&
    out.resolvedParams !== undefined;
  if (!requiredFilled) return null;

  return out as StrategyJsonDocument["strategy"];
}

function validateBacktestConfigSection(
  raw: unknown,
  errors: string[]
): StrategyJsonDocument["backtestConfig"] | null {
  if (!isPlainObject(raw)) {
    errors.push("backtestConfig must be an object.");
    return null;
  }

  const out: Partial<StrategyJsonDocument["backtestConfig"]> = {};

  if (typeof raw.strategyId !== "string" || raw.strategyId.length === 0) {
    errors.push("backtestConfig.strategyId must be a non-empty string.");
  } else {
    out.strategyId = raw.strategyId;
  }

  if (typeof raw.symbol !== "string" || raw.symbol.length === 0) {
    errors.push("backtestConfig.symbol must be a non-empty string.");
  } else {
    out.symbol = raw.symbol;
  }

  if (typeof raw.startDate !== "string") {
    errors.push("backtestConfig.startDate must be a string.");
  } else {
    out.startDate = raw.startDate;
  }

  if (typeof raw.endDate !== "string") {
    errors.push("backtestConfig.endDate must be a string.");
  } else {
    out.endDate = raw.endDate;
  }

  // initialCapital > 0
  if (
    typeof raw.initialCapital !== "number" ||
    !Number.isFinite(raw.initialCapital) ||
    raw.initialCapital <= 0
  ) {
    errors.push("backtestConfig.initialCapital must be a number > 0.");
  } else {
    out.initialCapital = raw.initialCapital;
  }

  // commissionPerTrade >= 0
  if (
    typeof raw.commissionPerTrade !== "number" ||
    !Number.isFinite(raw.commissionPerTrade) ||
    raw.commissionPerTrade < 0
  ) {
    errors.push("backtestConfig.commissionPerTrade must be a number >= 0.");
  } else {
    out.commissionPerTrade = raw.commissionPerTrade;
  }

  // slippagePct >= 0
  if (
    typeof raw.slippagePct !== "number" ||
    !Number.isFinite(raw.slippagePct) ||
    raw.slippagePct < 0
  ) {
    errors.push("backtestConfig.slippagePct must be a number >= 0.");
  } else {
    out.slippagePct = raw.slippagePct;
  }

  // positionSizePct > 0
  if (
    typeof raw.positionSizePct !== "number" ||
    !Number.isFinite(raw.positionSizePct) ||
    raw.positionSizePct <= 0
  ) {
    errors.push("backtestConfig.positionSizePct must be a number > 0.");
  } else {
    out.positionSizePct = raw.positionSizePct;
  }

  if (typeof raw.timeframe !== "string") {
    errors.push("backtestConfig.timeframe must be a string.");
  } else {
    out.timeframe = raw.timeframe;
  }

  if (typeof raw.dataSource !== "string") {
    errors.push("backtestConfig.dataSource must be a string.");
  } else {
    out.dataSource = raw.dataSource;
  }

  // bars — non-negative integer
  if (
    typeof raw.bars !== "number" ||
    !Number.isInteger(raw.bars) ||
    raw.bars < 0
  ) {
    errors.push("backtestConfig.bars must be a non-negative integer.");
  } else {
    out.bars = raw.bars;
  }

  if (isNumberMap(raw.strategyParams, "backtestConfig.strategyParams", errors)) {
    out.strategyParams = raw.strategyParams;
  }

  const requiredFilled =
    out.strategyId !== undefined &&
    out.symbol !== undefined &&
    out.startDate !== undefined &&
    out.endDate !== undefined &&
    out.initialCapital !== undefined &&
    out.commissionPerTrade !== undefined &&
    out.slippagePct !== undefined &&
    out.positionSizePct !== undefined &&
    out.timeframe !== undefined &&
    out.dataSource !== undefined &&
    out.bars !== undefined &&
    out.strategyParams !== undefined;
  if (!requiredFilled) return null;

  return out as StrategyJsonDocument["backtestConfig"];
}

function validateVerdictRuleSection(
  raw: unknown,
  errors: string[]
): StrategyJsonDocument["verdictRule"] | null {
  if (!isPlainObject(raw)) {
    errors.push("verdictRule must be an object.");
    return null;
  }

  const out: Partial<StrategyJsonDocument["verdictRule"]> = {};

  if (
    typeof raw.minTrades !== "number" ||
    !Number.isInteger(raw.minTrades) ||
    raw.minTrades < 0
  ) {
    errors.push("verdictRule.minTrades must be a non-negative integer.");
  } else {
    out.minTrades = raw.minTrades;
  }

  if (typeof raw.minSharpe !== "number" || !Number.isFinite(raw.minSharpe)) {
    errors.push("verdictRule.minSharpe must be a finite number.");
  } else {
    out.minSharpe = raw.minSharpe;
  }

  if (typeof raw.minTotalReturn !== "number" || !Number.isFinite(raw.minTotalReturn)) {
    errors.push("verdictRule.minTotalReturn must be a finite number.");
  } else {
    out.minTotalReturn = raw.minTotalReturn;
  }

  if (
    typeof raw.maxDrawdown !== "number" ||
    !Number.isFinite(raw.maxDrawdown) ||
    raw.maxDrawdown < 0 ||
    raw.maxDrawdown > 1
  ) {
    errors.push("verdictRule.maxDrawdown must be a number in [0, 1].");
  } else {
    out.maxDrawdown = raw.maxDrawdown;
  }

  const requiredFilled =
    out.minTrades !== undefined &&
    out.minSharpe !== undefined &&
    out.minTotalReturn !== undefined &&
    out.maxDrawdown !== undefined;
  if (!requiredFilled) return null;

  return out as StrategyJsonDocument["verdictRule"];
}

function validateBacktestSection(
  raw: unknown,
  errors: string[]
): StrategyJsonDocument["backtest"] | null {
  // backtest is optional — null is valid.
  if (raw === null || raw === undefined) return null;

  if (!isPlainObject(raw)) {
    errors.push("backtest must be an object or null.");
    return null;
  }

  const out: Partial<StrategyJsonDocument["backtest"]> = {};

  if (typeof raw.verdict !== "string" || !VALID_VERDICTS.has(raw.verdict)) {
    errors.push(
      `backtest.verdict must be one of ${[...VALID_VERDICTS].join("|")} (got ${JSON.stringify(raw.verdict)}).`
    );
  } else {
    out.verdict = raw.verdict as BacktestVerdict;
  }

  if (typeof raw.verdictReason !== "string") {
    errors.push("backtest.verdictReason must be a string.");
  } else {
    out.verdictReason = raw.verdictReason;
  }

  if (!isIsoString(raw.runAt, "backtest.runAt", errors)) {
    // error already pushed
  } else {
    out.runAt = raw.runAt;
  }

  if (typeof raw.engineMs !== "number" || !Number.isInteger(raw.engineMs) || raw.engineMs < 0) {
    errors.push("backtest.engineMs must be a non-negative integer.");
  } else {
    out.engineMs = raw.engineMs;
  }

  if (typeof raw.dataSource !== "string") {
    errors.push("backtest.dataSource must be a string.");
  } else {
    out.dataSource = raw.dataSource;
  }

  if (typeof raw.finalEquity !== "number" || !Number.isFinite(raw.finalEquity)) {
    errors.push("backtest.finalEquity must be a finite number.");
  } else {
    out.finalEquity = raw.finalEquity;
  }

  if (
    typeof raw.initialCapital !== "number" ||
    !Number.isFinite(raw.initialCapital) ||
    raw.initialCapital <= 0
  ) {
    errors.push("backtest.initialCapital must be a number > 0.");
  } else {
    out.initialCapital = raw.initialCapital;
  }

  if (typeof raw.totalTrades !== "number" || !Number.isInteger(raw.totalTrades) || raw.totalTrades < 0) {
    errors.push("backtest.totalTrades must be a non-negative integer.");
  } else {
    out.totalTrades = raw.totalTrades;
  }

  // metrics sub-object
  const m = raw.metrics;
  if (!isPlainObject(m)) {
    errors.push("backtest.metrics must be an object.");
  } else {
    const metrics: Partial<NonNullable<StrategyJsonDocument["backtest"]>["metrics"]> = {};
    const metricNumFields = [
      "totalReturn",
      "annualizedReturn",
      "sharpeRatio",
      "sortinoRatio",
      "maxDrawdown",
      "winRate",
      "profitFactor",
      "expectancy",
    ] as const;
    let metricsOk = true;
    for (const key of metricNumFields) {
      const v = m[key];
      if (typeof v !== "number" || !Number.isFinite(v)) {
        errors.push(`backtest.metrics.${key} must be a finite number.`);
        metricsOk = false;
      } else {
        (metrics as Record<string, number>)[key] = v;
      }
    }
    // winRate in [0, 1]
    if (
      typeof m.winRate === "number" &&
      Number.isFinite(m.winRate) &&
      (m.winRate < 0 || m.winRate > 1)
    ) {
      errors.push("backtest.metrics.winRate must be in [0, 1].");
      metricsOk = false;
    }
    if (metricsOk) {
      out.metrics = metrics as NonNullable<StrategyJsonDocument["backtest"]>["metrics"];
    }
  }

  const requiredFilled =
    out.verdict !== undefined &&
    out.verdictReason !== undefined &&
    out.runAt !== undefined &&
    out.engineMs !== undefined &&
    out.dataSource !== undefined &&
    out.finalEquity !== undefined &&
    out.initialCapital !== undefined &&
    out.totalTrades !== undefined &&
    out.metrics !== undefined;
  if (!requiredFilled) return null;

  return out as StrategyJsonDocument["backtest"];
}

// ─── Top-level validator ─────────────────────────────────────────────────────

/**
 * Validate an unknown value against the `quantmind.strategy.v1` schema.
 *
 * Returns `{ valid: true, errors: [], sanitized }` on success, or
 * `{ valid: false, errors: [...] }` on failure. Never throws.
 *
 * The `sanitized` document is the validated + normalized version of the
 * input (e.g. whitespace-trimmed strings, defaults applied for optional
 * fields). It's safe to feed to `strategyJsonToIdea()`.
 */
export function validateStrategyJson(doc: unknown): ValidationResult {
  const errors: string[] = [];

  if (!isPlainObject(doc)) {
    return {
      valid: false,
      errors: ["Document must be a JSON object (got " + typeof doc + ")."],
    };
  }

  // $schema — must be exactly "quantmind.strategy.v1"
  if (doc.$schema !== STRATEGY_JSON_SCHEMA_VERSION) {
    errors.push(
      `$schema must be exactly "${STRATEGY_JSON_SCHEMA_VERSION}" (got ${JSON.stringify(doc.$schema)}).`
    );
  }

  // generatedAt — ISO timestamp
  let generatedAt: string | undefined;
  if (isIsoString(doc.generatedAt, "generatedAt", errors)) {
    generatedAt = doc.generatedAt;
  }

  // source — must be "quant-mind-ideas"
  if (doc.source !== "quant-mind-ideas") {
    errors.push(
      `source must be "quant-mind-ideas" (got ${JSON.stringify(doc.source)}).`
    );
  }

  // Required sections — each one is validated independently so we collect
  // ALL errors across the document, not just the first failure.
  const idea = validateIdeaSection(doc.idea, errors);
  const translation = validateTranslationSection(doc.translation, errors);
  const strategy = validateStrategySection(doc.strategy, errors);
  const backtestConfig = validateBacktestConfigSection(doc.backtestConfig, errors);
  const verdictRule = validateVerdictRuleSection(doc.verdictRule, errors);
  const backtest = validateBacktestSection(doc.backtest, errors);

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  // All sections validated. The non-null assertions here are safe because
  // each validator returns null iff it pushed at least one error to `errors`,
  // and we just checked errors.length === 0.
  const sanitized: StrategyJsonDocument = {
    $schema: STRATEGY_JSON_SCHEMA_VERSION,
    generatedAt: generatedAt!,
    source: "quant-mind-ideas",
    idea: idea!,
    translation: translation!,
    strategy: strategy!,
    backtestConfig: backtestConfig!,
    verdictRule: verdictRule!,
    backtest: backtest,
  };

  return { valid: true, errors: [], sanitized };
}

// ─── Document → QmIdea converter ─────────────────────────────────────────────

/**
 * Convert a validated strategy JSON document into the `QmTradingIdea` fields
 * needed to insert a new row via `db.qmIdea.create()`.
 *
 * Only the `idea.*` fields are re-imported — the `translation`, `strategy`,
 * `backtestConfig`, `verdictRule`, and `backtest` sections describe how the
 * idea was *previously* translated, and when we re-import the idea the
 * translator will run fresh on the free-text conditions. (We don't try to
 * restore a prior backtest — that history belongs to the old idea id.)
 *
 * The returned `ideaFields` is `Partial<QmTradingIdea>` (no `id`, `notes`,
 * `created_at` — the caller fills those in based on import mode).
 *
 * `warnings` lists every normalization decision the converter made (clamped
 * confidence, unknown asset class dropped, etc.) so the import route can
 * surface them in the API response.
 */
export function strategyJsonToIdea(doc: StrategyJsonDocument): {
  ideaFields: Partial<QmTradingIdea>;
  warnings: string[];
} {
  const warnings: string[] = [];
  const i = doc.idea;

  // ideaType
  let ideaType: IdeaType;
  if (VALID_IDEA_TYPES.has(i.ideaType)) {
    ideaType = i.ideaType;
  } else {
    ideaType = "general_insight";
    warnings.push(
      `idea.ideaType "${i.ideaType}" is not in the known set; defaulted to "general_insight".`
    );
  }

  // confidence — clamp to [0, 1]
  let confidence = i.confidence;
  if (confidence < 0) {
    confidence = 0;
    warnings.push("idea.confidence was below 0; clamped to 0.");
  } else if (confidence > 1) {
    confidence = 1;
    warnings.push("idea.confidence was above 1; clamped to 1.");
  }

  // complexity
  let complexity: Complexity;
  if (VALID_COMPLEXITIES.has(i.complexity)) {
    complexity = i.complexity;
  } else {
    complexity = "medium";
    warnings.push(
      `idea.complexity "${i.complexity}" is not low|medium|high; defaulted to "medium".`
    );
  }

  // time_horizon
  let timeHorizon: TimeHorizon;
  if (VALID_TIME_HORIZONS.has(i.timeHorizon)) {
    timeHorizon = i.timeHorizon;
  } else {
    timeHorizon = "swing";
    warnings.push(
      `idea.timeHorizon "${i.timeHorizon}" is not intraday|swing|position; defaulted to "swing".`
    );
  }

  // asset_classes — drop unknown values, keep the rest
  const asset_classes: AssetClass[] = (i.assetClasses || []).filter((ac): ac is AssetClass => {
    if (VALID_ASSET_CLASSES.has(ac as AssetClass)) return true;
    warnings.push(`Removed unknown asset class "${ac}".`);
    return false;
  });

  const ideaFields: Partial<QmTradingIdea> = {
    title: i.title,
    description: i.description,
    idea_type: ideaType,
    confidence,
    complexity,
    time_horizon: timeHorizon,
    asset_classes,
    key_indicators: i.keyIndicators || [],
    entry_conditions: i.entryConditions || [],
    exit_conditions: i.exitConditions || [],
    risk_considerations: i.riskConsiderations || [],
    tags: i.tags || [],
    source_url: i.sourceUrl || "",
    source_title: i.sourceTitle || "",
    // Reset backtest status — the imported idea hasn't been tested in this
    // new context yet, even if the source document recorded one.
    backtest_status: "not_tested",
    // id, notes, created_at are intentionally NOT set here — the import
    // route fills those in based on mode (create vs fork).
  };

  return { ideaFields, warnings };
}

/**
 * Build a `notes` string for an imported idea. Includes the source strategy
 * id, the verdict rule (so the rule that produced the original backtest is
 * preserved in the new idea's metadata), and the import timestamp.
 *
 * Used by the import route for both `create` and `fork` modes (the caller
 * appends fork lineage info if applicable).
 */
export function buildImportNotes(
  doc: StrategyJsonDocument,
  opts: { mode: "create" | "fork"; parentId?: string; parentTitle?: string }
): string {
  const parts: string[] = [];
  parts.push(
    `Imported from strategy JSON (${$schemaTag()}) at ${new Date().toISOString()}.`
  );
  parts.push(`Source strategy id: ${doc.idea.id}.`);
  parts.push(`Source idea title: ${doc.idea.title}.`);
  if (doc.translation) {
    parts.push(
      `Matched strategy: ${doc.translation.matchedStrategyName} (${doc.translation.matchedStrategyId}) at ${(doc.translation.matchConfidence * 100).toFixed(0)}% confidence.`
    );
  }
  if (doc.verdictRule) {
    parts.push(
      `Verdict rule: minTrades=${doc.verdictRule.minTrades}, minSharpe=${doc.verdictRule.minSharpe}, minTotalReturn=${doc.verdictRule.minTotalReturn}, maxDrawdown=${doc.verdictRule.maxDrawdown}.`
    );
  }
  if (opts.mode === "fork" && opts.parentId) {
    parts.push(
      `Forked from idea ${opts.parentId}${opts.parentTitle ? ` ("${opts.parentTitle}")` : ""}.`
    );
  }
  return parts.join(" ");
}

function $schemaTag(): string {
  return STRATEGY_JSON_SCHEMA_VERSION;
}
