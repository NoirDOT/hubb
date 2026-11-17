// ─── POST /api/quant-macro/ai-brief/[id]/convert-setup ──────────────────────
//
// Closes the macro→idea→backtest loop.
//
//   Loads a saved QmAiBriefing row, picks one SetupCard out of its
//   `setupsJson` array (by index), and converts it into a new `QmIdea` row
//   via `setupCardToIdeaFields()`. The new idea is immediately available in
//   Quant Mind → Ideas, where it can be backtested by the existing idea
//   backtest bridge (src/lib/quant-mind/idea-backtest.ts).
//
// ─── Request body ───────────────────────────────────────────────────────────
//
//   {
//     setupIndex: number,             // index into briefing.setups[]
//     mode?: "create" | "fork",       // default: "create"
//     parentId?: string               // required when mode === "fork"
//   }
//
// ─── Response (200) ─────────────────────────────────────────────────────────
//
//   {
//     success: true,
//     ideaId: string,                 // `brf_<briefingId>_<setupIndex>`
//                                      //   (create mode — idempotent)
//                                      //   (fork mode — `brf_<briefingId>_<setupIndex>_fork_<8-char-uuid>`)
//     warnings: string[],             // normalization notes from the converter
//     idea: QmTradingIdea             // the full hydrated idea row
//   }
//
// ─── Response (4xx/5xx) ─────────────────────────────────────────────────────
//
//   400 — bad body, missing/invalid setupIndex, fork mode missing parentId,
//         setupIndex out of range, parent idea not found
//   404 — briefing not found
//   409 — idea already exists (create mode is idempotent; re-converting the
//         same setup in create mode collides on the primary key — surface as
//         409 so the UI can prompt to use fork mode or delete the existing row)
//   500 — unexpected DB error
//
// ─── Modes ──────────────────────────────────────────────────────────────────
//
// create (default):
//   - id = `brf_${briefing.id}_${setupIndex}` — idempotent: re-converting the
//     same setup returns 409 (already exists) instead of creating a duplicate.
//   - Source metadata (sourceUrl, sourceTitle) comes from the converter.
//
// fork:
//   - Requires `parentId` (must point to an existing QmIdea row).
//   - id = `brf_${briefing.id}_${setupIndex}_fork_${8-char-uuid}` — always
//     unique, so forking the same setup repeatedly produces N distinct rows.
//   - Source metadata (sourceUrl, sourceTitle) is copied from the parent
//     (lineage preserved through source attribution).

import { NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { db } from "@/lib/db";
import { getBriefing } from "@/lib/quant-macro/ai-briefing-persist";
import { setupCardToIdeaFields } from "@/lib/quant-macro/setup-to-idea";
import type { QmTradingIdea } from "@/types/quant-mind";

export const dynamic = "force-dynamic";

interface ConvertRequestBody {
  setupIndex?: number;
  mode?: "create" | "fork";
  parentId?: string;
}

interface ConvertSuccessResponse {
  success: true;
  ideaId: string;
  warnings: string[];
  idea: QmTradingIdea;
}

interface ConvertFailureResponse {
  success: false;
  error: string;
}

// ── Helpers ─────────────────────────────────────────────────────────────────

/** Parse a JSON string field that's expected to be an array. */
function safeParseArr(s: string | null | undefined): string[] {
  if (!s) return [];
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}

/**
 * Hydrate a Prisma QmIdea row (camelCase, JSON-stringified arrays) into the
 * QmTradingIdea shape (snake_case, real arrays) the frontend expects. Mirrors
 * `dbToIdea()` in src/lib/quant-mind/persist.ts.
 */
function dbRowToIdea(row: {
  id: string;
  title: string;
  description: string;
  ideaType: string;
  sourceUrl: string;
  sourceTitle: string;
  confidence: number;
  complexity: string;
  timeHorizon: string;
  assetClasses: string;
  keyIndicators: string;
  entryConditions: string;
  exitConditions: string;
  riskConsiderations: string;
  backtestStatus: string;
  tags: string;
  createdAt: Date;
  notes: string;
}): QmTradingIdea {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    idea_type: row.ideaType as QmTradingIdea["idea_type"],
    source_url: row.sourceUrl,
    source_title: row.sourceTitle,
    confidence: row.confidence,
    complexity: row.complexity as QmTradingIdea["complexity"],
    time_horizon: row.timeHorizon as QmTradingIdea["time_horizon"],
    asset_classes: safeParseArr(row.assetClasses) as QmTradingIdea["asset_classes"],
    key_indicators: safeParseArr(row.keyIndicators),
    entry_conditions: safeParseArr(row.entryConditions),
    exit_conditions: safeParseArr(row.exitConditions),
    risk_considerations: safeParseArr(row.riskConsiderations),
    backtest_status: row.backtestStatus as QmTradingIdea["backtest_status"],
    tags: safeParseArr(row.tags),
    created_at:
      row.createdAt?.toISOString?.() ?? String(row.createdAt ?? ""),
    notes: row.notes ?? "",
  };
}

/** Build the Prisma create payload from the converter's partial fields. */
function buildCreateArgs(
  fields: Partial<{
    title: string;
    description: string;
    ideaType: string;
    sourceUrl: string;
    sourceTitle: string;
    confidence: number;
    complexity: string;
    timeHorizon: string;
    assetClasses: string;
    keyIndicators: string;
    entryConditions: string;
    exitConditions: string;
    riskConsiderations: string;
    backtestStatus: string;
    tags: string;
    notes: string;
  }>,
  opts: { id: string }
) {
  return {
    id: opts.id,
    title: fields.title ?? "Untitled macro setup",
    description: fields.description ?? "",
    ideaType: fields.ideaType ?? "strategy_hypothesis",
    sourceUrl: fields.sourceUrl ?? "",
    sourceTitle: fields.sourceTitle ?? "",
    confidence: fields.confidence ?? 0,
    complexity: fields.complexity ?? "medium",
    timeHorizon: fields.timeHorizon ?? "swing",
    assetClasses: fields.assetClasses ?? JSON.stringify(["forex"]),
    keyIndicators: fields.keyIndicators ?? JSON.stringify([]),
    entryConditions: fields.entryConditions ?? JSON.stringify([]),
    exitConditions: fields.exitConditions ?? JSON.stringify([]),
    riskConsiderations: fields.riskConsiderations ?? JSON.stringify([]),
    backtestStatus: fields.backtestStatus ?? "not_tested",
    tags: fields.tags ?? JSON.stringify([]),
    notes: fields.notes ?? "",
  };
}

// ── POST handler ────────────────────────────────────────────────────────────

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  const { id: briefingId } = await params;

  // ── Parse body ──────────────────────────────────────────────────────────
  let body: ConvertRequestBody;
  try {
    body = (await req.json()) as ConvertRequestBody;
  } catch {
    const resp: ConvertFailureResponse = {
      success: false,
      error: "Request body must be valid JSON: { setupIndex, mode?, parentId? }.",
    };
    return NextResponse.json(resp, { status: 400 });
  }

  if (
    typeof body.setupIndex !== "number" ||
    !Number.isInteger(body.setupIndex) ||
    body.setupIndex < 0
  ) {
    const resp: ConvertFailureResponse = {
      success: false,
      error: "Body must include a non-negative integer `setupIndex`.",
    };
    return NextResponse.json(resp, { status: 400 });
  }

  const mode: "create" | "fork" = body.mode === "fork" ? "fork" : "create";

  if (mode === "fork") {
    if (typeof body.parentId !== "string" || body.parentId.length === 0) {
      const resp: ConvertFailureResponse = {
        success: false,
        error: "Fork mode requires a `parentId` (an existing QmIdea id).",
      };
      return NextResponse.json(resp, { status: 400 });
    }
  }

  // ── Load the briefing ───────────────────────────────────────────────────
  const briefing = await getBriefing(briefingId);
  if (!briefing) {
    const resp: ConvertFailureResponse = {
      success: false,
      error: `Briefing not found: ${briefingId}`,
    };
    return NextResponse.json(resp, { status: 404 });
  }

  const setups = Array.isArray(briefing.setups) ? briefing.setups : [];
  if (body.setupIndex >= setups.length) {
    const resp: ConvertFailureResponse = {
      success: false,
      error: `setupIndex ${body.setupIndex} out of range (briefing has ${setups.length} setup${setups.length === 1 ? "" : "s"}).`,
    };
    return NextResponse.json(resp, { status: 400 });
  }

  const setup = setups[body.setupIndex];
  const { fields, warnings } = setupCardToIdeaFields(setup, briefing);

  // ── Fork mode: copy parent source metadata ──────────────────────────────
  if (mode === "fork") {
    try {
      const parent = await db.qmIdea.findUnique({
        where: { id: body.parentId! },
        select: { id: true, title: true, sourceUrl: true, sourceTitle: true },
      });
      if (!parent) {
        const resp: ConvertFailureResponse = {
          success: false,
          error: `Parent idea not found: ${body.parentId}`,
        };
        return NextResponse.json(resp, { status: 400 });
      }
      if (parent.sourceUrl) fields.sourceUrl = parent.sourceUrl;
      if (parent.sourceTitle) fields.sourceTitle = parent.sourceTitle;
      warnings.push(
        `Forked from idea ${parent.id} ("${parent.title}"). Source metadata copied from parent.`
      );
    } catch (e) {
      console.error("[convert-setup] parent lookup failed:", e);
      const resp: ConvertFailureResponse = {
        success: false,
        error: `Failed to look up parent idea: ${(e as Error).message}`,
      };
      return NextResponse.json(resp, { status: 500 });
    }
  }

  // ── Build the id ────────────────────────────────────────────────────────
  //   create: `brf_<briefingId>_<setupIndex>`     — idempotent
  //   fork:   `brf_<briefingId>_<setupIndex>_fork_<8char>`  — always unique
  const newId =
    mode === "fork"
      ? `brf_${briefingId}_${body.setupIndex}_fork_${crypto.randomUUID().slice(0, 8)}`
      : `brf_${briefingId}_${body.setupIndex}`;

  // ── Insert ──────────────────────────────────────────────────────────────
  try {
    const created = await db.qmIdea.create({
      data: buildCreateArgs(fields, { id: newId }),
    });

    const resp: ConvertSuccessResponse = {
      success: true,
      ideaId: created.id,
      warnings,
      idea: dbRowToIdea(created),
    };
    return NextResponse.json(resp, { status: 200 });
  } catch (e: unknown) {
    // Prisma unique-constraint violation → 409 (idea already converted).
    const code = (e as { code?: string })?.code;
    const msg = (e as Error)?.message ?? "unknown error";
    if (code === "P2002") {
      const resp: ConvertFailureResponse = {
        success: false,
        error: `Idea already exists with id '${newId}'. Use fork mode to create a variant, or delete the existing idea first.`,
      };
      return NextResponse.json(resp, { status: 409 });
    }
    console.error("[convert-setup] db.qmIdea.create failed:", e);
    const resp: ConvertFailureResponse = {
      success: false,
      error: `Database insert failed: ${msg}`,
    };
    return NextResponse.json(resp, { status: 500 });
  }
}

// ── GET (discoverability) ───────────────────────────────────────────────────
//
// Tiny GET endpoint that documents the expected body shape. Useful for ad-hoc
// curl exploration without reading the source.

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  return NextResponse.json(
    {
      endpoint: `POST /api/quant-macro/ai-brief/${id}/convert-setup`,
      bodyShape: {
        setupIndex: "number (required, index into briefing.setups[])",
        mode: '"create" | "fork"  (default: "create")',
        parentId: 'string  (required when mode === "fork")',
      },
      successResponse: {
        success: true,
        ideaId:
          "string — `brf_<briefingId>_<setupIndex>` (create) or `brf_<briefingId>_<setupIndex>_fork_<8char>` (fork)",
        warnings: "string[]",
        idea: "QmTradingIdea",
      },
      failureResponse: { success: false, error: "string" },
      notes:
        "create mode is idempotent — re-converting the same setup returns 409. Use fork mode to create a variant.",
    },
    { status: 200 }
  );
}
