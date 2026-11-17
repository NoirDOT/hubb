// ─────────────────────────────────────────────────────────────────────────────
// POST /api/quant-mind/strategies/validate
//
// Validates a JSON document against the `quantmind.strategy.v1` schema WITHOUT
// persisting anything. Used by the "Import JSON" dialog's "Validate" button so
// the user gets fast feedback before committing to an import.
//
// Request body:  { document: unknown }
//   • `document` can be any JSON value. If it's not a valid strategy doc, we
//     return `{ valid: false, errors: [...] }`.
//
// Response (200, always — validation failures are NOT HTTP errors):
//   {
//     valid: boolean,
//     errors: string[],
//     schema: "quantmind.strategy.v1"
//   }
//
// Design note: we deliberately return 200 for invalid documents. A 4xx would
// be misleading — the *request* was valid, the *document* wasn't. The body's
// `valid` field carries the real signal. This matches how schema validators
// typically behave (ajv.validate returns false, not throws).
// ─────────────────────────────────────────────────────────────────────────────

import { NextResponse } from "next/server";
import {
  validateStrategyJson,
  STRATEGY_JSON_SCHEMA_VERSION,
} from "@/lib/quant-mind/strategy-json-schema";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";

export const dynamic = "force-dynamic";

interface ValidateRequestBody {
  document?: unknown;
}

export async function POST(req: Request) {
  // BATCH-QMIND-1 fix: require admin for consistency with the sibling
  // strategies/import route (which has requireAdmin + rateLimit). The
  // validator is stateless, but consistency matters — anonymous callers
  // shouldn't be able to probe the schema surface.
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }

  let body: ValidateRequestBody;
  try {
    body = (await req.json()) as ValidateRequestBody;
  } catch {
    return NextResponse.json(
      {
        valid: false,
        errors: ["Request body must be valid JSON: { document: <strategy-json> }."],
        schema: STRATEGY_JSON_SCHEMA_VERSION,
      },
      { status: 200 }
    );
  }

  if (body.document === undefined) {
    return NextResponse.json(
      {
        valid: false,
        errors: ["Request body must include a `document` field."],
        schema: STRATEGY_JSON_SCHEMA_VERSION,
      },
      { status: 200 }
    );
  }

  // validateStrategyJson never throws — it returns either a sanitized doc or
  // a list of human-readable errors.
  const result = validateStrategyJson(body.document);

  return NextResponse.json(
    {
      valid: result.valid,
      errors: result.errors,
      schema: STRATEGY_JSON_SCHEMA_VERSION,
    },
    { status: 200 }
  );
}
