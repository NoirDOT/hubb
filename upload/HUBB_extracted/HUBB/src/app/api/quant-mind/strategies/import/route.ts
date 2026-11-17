// ─────────────────────────────────────────────────────────────────────────────
// POST /api/quant-mind/strategies/import
//
// Import a `quantmind.strategy.v1` strategy JSON document back into the
// database as a new QmIdea (or as a fork of an existing idea).
//
// This is the IMPORT side of the strategy JSON round-trip:
//   • Export:  GET /api/quant-mind/ideas/[id]/strategy-json  →  StrategyJsonDocument
//   • Import:  POST /api/quant-mind/strategies/import         →  new QmIdea row
//
// Request body:
//   {
//     document: <StrategyJsonDocument>,
//     mode?: "create" | "fork",   // default: "create"
//     parentId?: string           // required when mode === "fork"
//   }
//
// On success:
//   { success: true, ideaId: string, warnings: string[] }
//
// On failure:
//   { success: false, errors: string[] }
//
// ─── Modes ───────────────────────────────────────────────────────────────────
//
// create (default):
//   - Validates the document.
//   - Calls `strategyJsonToIdea(doc)` to extract the idea-level fields.
//   - Generates a fresh id via `crypto.randomUUID()`.
//   - Sets `notes` to record the source strategy id + verdict rule.
//   - Inserts via `db.qmIdea.create()`.
//   - Resets `backtestStatus` to "not_tested" (the imported idea hasn't been
//     tested in this new context yet — re-run the backtest bridge to test it).
//
// fork:
//   - Requires `parentId` (must point to an existing QmIdea row).
//   - Validates the document.
//   - Extracts idea-level fields, but OVERRIDES source_url + source_title
//     with the parent's values (lineage is preserved through the source
//     attribution).
//   - Sets `notes` to record both the source strategy id AND the parent
//     idea id ("Forked from idea <parentId>...").
//   - Inserts via `db.qmIdea.create()` with a fresh id.
//
// In both modes the new idea's id is unrelated to the source doc's
// `idea.id` — that field is treated as opaque source metadata only. The new
// idea gets a fresh id so it can't accidentally collide with the original.
//
// ─── HTTP status codes ───────────────────────────────────────────────────────
//
//   200 — success
//   400 — body missing required fields, document invalid, or fork parent not found
//   500 — unexpected DB error
//
// (Validation errors return 400 because the *request* was malformed — the
// caller can fix it and retry. Compare to the validate route, which returns
// 200 for invalid documents because there the request was just "check this"
// and we're reporting the check result.)
// ─────────────────────────────────────────────────────────────────────────────

import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { parseBody } from "@/lib/api-validate";
import {
  validateStrategyJson,
  strategyJsonToIdea,
  buildImportNotes,
  STRATEGY_JSON_SCHEMA_VERSION,
  type StrategyJsonDocument,
} from "@/lib/quant-mind/strategy-json-schema";
import type { QmTradingIdea } from "@/types/quant-mind";

export const dynamic = "force-dynamic";

interface ImportRequestBody {
  document?: unknown;
  mode?: "create" | "fork";
  parentId?: string;
}

interface ImportSuccessResponse {
  success: true;
  ideaId: string;
  warnings: string[];
}

interface ImportFailureResponse {
  success: false;
  errors: string[];
}

// Zod schema for the outer POST envelope. The inner `document` is validated
// separately by `validateStrategyJson` (which has its own rich error
// reporting via the ImportFailureResponse shape). Here we only constrain
// the envelope: `document` is any JSON value (the existing handler rejects
// `undefined` with a specific 400), `mode` is any string (the existing
// code only checks `=== "fork"`), `parentId` is any string. Permissive by
// design — the existing specific checks below still fire with their
// ImportFailureResponse shape.
const ImportBodySchema = z
  .object({
    document: z.unknown().optional(),
    mode: z.string().optional(),
    parentId: z.string().optional(),
  })
  .passthrough();

// ── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Build the Prisma `create` payload for a new QmIdea row from a partial
 * QmTradingIdea (output of `strategyJsonToIdea`). Mirrors the shape of
 * `ideaToDb()` in persist.ts but takes a Partial and fills in id/createdAt/notes.
 */
function buildCreateArgs(
  ideaFields: Partial<QmTradingIdea>,
  opts: { id: string; notes: string }
) {
  return {
    id: opts.id,
    title: ideaFields.title ?? "Untitled imported idea",
    description: ideaFields.description ?? "",
    ideaType: ideaFields.idea_type ?? "general_insight",
    sourceUrl: ideaFields.source_url ?? "",
    sourceTitle: ideaFields.source_title ?? "",
    confidence: ideaFields.confidence ?? 0,
    complexity: ideaFields.complexity ?? "medium",
    timeHorizon: ideaFields.time_horizon ?? "swing",
    assetClasses: JSON.stringify(ideaFields.asset_classes ?? []),
    keyIndicators: JSON.stringify(ideaFields.key_indicators ?? []),
    entryConditions: JSON.stringify(ideaFields.entry_conditions ?? []),
    exitConditions: JSON.stringify(ideaFields.exit_conditions ?? []),
    riskConsiderations: JSON.stringify(ideaFields.risk_considerations ?? []),
    backtestStatus: "not_tested",
    tags: JSON.stringify(ideaFields.tags ?? []),
    notes: opts.notes,
  };
}

// ── POST handler ─────────────────────────────────────────────────────────────

export async function POST(req: Request) {
  // ── Auth gate (no-op when auth disabled) ────────────────────────────────
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }

  // ── Rate limit: 10/min per IP (mutates strategy registry) ──────────────
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anonymous";
  const rl = rateLimit(`post:strategies-import:${ip}`, 10);
  if (!rl.ok) {
    return NextResponse.json(
      { error: "Rate limit exceeded. Retry shortly." },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) },
      }
    );
  }

  const body = await parseBody(req, ImportBodySchema);
  if (body instanceof NextResponse) return body;

  // ── Basic body shape check ─────────────────────────────────────────────────
  if (body.document === undefined) {
    const resp: ImportFailureResponse = {
      success: false,
      errors: ["Request body must include a `document` field."],
    };
    return NextResponse.json(resp, { status: 400 });
  }

  const mode: "create" | "fork" = body.mode === "fork" ? "fork" : "create";

  if (mode === "fork") {
    if (typeof body.parentId !== "string" || body.parentId.length === 0) {
      const resp: ImportFailureResponse = {
        success: false,
        errors: ["Fork mode requires a `parentId` (an existing QmIdea id)."],
      };
      return NextResponse.json(resp, { status: 400 });
    }
  }

  // ── Validate the document ──────────────────────────────────────────────────
  const result = validateStrategyJson(body.document);
  if (!result.valid || !result.sanitized) {
    const resp: ImportFailureResponse = {
      success: false,
      errors: result.errors.length > 0 ? result.errors : ["Document is invalid."],
    };
    return NextResponse.json(resp, { status: 400 });
  }

  const doc: StrategyJsonDocument = result.sanitized;
  const { ideaFields, warnings } = strategyJsonToIdea(doc);

  // ── Fork mode: look up parent + copy source metadata ───────────────────────
  let parentTitle: string | undefined;
  if (mode === "fork") {
    try {
      const parent = await db.qmIdea.findUnique({
        where: { id: body.parentId! },
        select: { id: true, title: true, sourceUrl: true, sourceTitle: true },
      });
      if (!parent) {
        const resp: ImportFailureResponse = {
          success: false,
          errors: [`Parent idea not found: ${body.parentId}`],
        };
        return NextResponse.json(resp, { status: 400 });
      }
      parentTitle = parent.title;
      // Copy source metadata from the parent (lineage preserved via source
      // attribution). If the parent had no source, the imported doc's
      // source_url/source_title (if any) are kept.
      if (parent.sourceUrl) ideaFields.source_url = parent.sourceUrl;
      if (parent.sourceTitle) ideaFields.source_title = parent.sourceTitle;
      warnings.push(
        `Forked from idea ${parent.id} ("${parent.title}"). Source metadata copied from parent.`
      );
    } catch (e) {
      console.error("[strategies/import] parent lookup failed:", e);
      const resp: ImportFailureResponse = {
        success: false,
        errors: [`Failed to look up parent idea: ${(e as Error).message}`],
      };
      return NextResponse.json(resp, { status: 500 });
    }
  }

  // ── Build the create payload + insert ──────────────────────────────────────
  const newId = `imp_${crypto.randomUUID()}`;
  const notes = buildImportNotes(doc, {
    mode,
    parentId: mode === "fork" ? body.parentId : undefined,
    parentTitle,
  });

  try {
    const created = await db.qmIdea.create({
      data: buildCreateArgs(ideaFields, { id: newId, notes }),
      select: { id: true },
    });

    const resp: ImportSuccessResponse = {
      success: true,
      ideaId: created.id,
      warnings,
    };
    return NextResponse.json(resp, { status: 200 });
  } catch (e) {
    console.error("[strategies/import] db.qmIdea.create failed:", e);
    const resp: ImportFailureResponse = {
      success: false,
      errors: [`Database insert failed: ${(e as Error).message}`],
    };
    return NextResponse.json(resp, { status: 500 });
  }
}

// ── GET (discoverability) ────────────────────────────────────────────────────
//
// A tiny GET endpoint that documents the expected body shape. Useful for
// ad-hoc curl exploration without reading the source. Returns the schema
// version + the request body shape.

export async function GET() {
  return NextResponse.json(
    {
      endpoint: "POST /api/quant-mind/strategies/import",
      schema: STRATEGY_JSON_SCHEMA_VERSION,
      bodyShape: {
        document: "StrategyJsonDocument",
        mode: '"create" | "fork"  (default: "create")',
        parentId: 'string  (required when mode === "fork")',
      },
      successResponse: { success: true, ideaId: "string", warnings: "string[]" },
      failureResponse: { success: false, errors: "string[]" },
    },
    { status: 200 }
  );
}
