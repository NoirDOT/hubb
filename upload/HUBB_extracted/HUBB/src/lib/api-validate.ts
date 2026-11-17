import { NextResponse } from "next/server";
import type { ZodSchema, ZodError } from "zod";

/**
 * Parse a JSON request body against a Zod schema. Returns either the parsed
 * body (success) or a 400 NextResponse (failure). Use with:
 *
 *   const parsed = await parseBody(req, MySchema);
 *   if (parsed instanceof NextResponse) return parsed;
 *   // parsed is now typed as z.infer<typeof MySchema>
 *
 * When the request body cannot be parsed as JSON (empty / malformed), a 400
 * is returned. Use {@link parseOptionalBody} for routes whose body is
 * legitimately allowed to be empty.
 */
export async function parseBody<T>(
  req: Request,
  schema: ZodSchema<T>
): Promise<T | NextResponse> {
  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const result = schema.safeParse(json);
  if (!result.success) {
    return NextResponse.json(
      {
        error: "Validation failed",
        issues: formatZodError(result.error),
      },
      { status: 400 }
    );
  }
  return result.data;
}

/**
 * Like {@link parseBody}, but returns `null` when the request has no body
 * (or the body is empty / not valid JSON). Use this for routes whose POST
 * body is optional — the caller treats `null` as "use defaults".
 *
 *   const parsed = await parseOptionalBody(req, MySchema);
 *   if (parsed instanceof NextResponse) return parsed;
 *   // parsed is now T | null
 */
export async function parseOptionalBody<T>(
  req: Request,
  schema: ZodSchema<T>
): Promise<T | null | NextResponse> {
  let json: unknown;
  try {
    json = await req.json();
  } catch {
    // Empty / unparseable body — caller uses defaults.
    return null;
  }
  const result = schema.safeParse(json);
  if (!result.success) {
    return NextResponse.json(
      {
        error: "Validation failed",
        issues: formatZodError(result.error),
      },
      { status: 400 }
    );
  }
  return result.data;
}

/** Parse a URL search-param string against a Zod schema. */
export function parseQuery<T>(
  url: URL,
  schema: ZodSchema<T>
): T | NextResponse {
  const obj: Record<string, string> = {};
  url.searchParams.forEach((value, key) => {
    obj[key] = value;
  });
  const result = schema.safeParse(obj);
  if (!result.success) {
    return NextResponse.json(
      {
        error: "Validation failed",
        issues: formatZodError(result.error),
      },
      { status: 400 }
    );
  }
  return result.data;
}

function formatZodError(
  err: ZodError
): Array<{ path: string; message: string }> {
  // Zod v4 exposes issues on `.issues` (v3 used `.errors`). Both are arrays
  // of issue objects carrying `path: PropertyKey[]` + `message: string`.
  const issues =
    (err as unknown as { issues?: unknown[] }).issues ??
    (err as unknown as { errors?: unknown[] }).errors ??
    [];
  return (issues as Array<{ path?: PropertyKey[]; message?: string }>).map(
    (i) => ({
      path: (i.path ?? []).map((p) => String(p)).join("."),
      message: i.message ?? "Invalid value",
    })
  );
}
