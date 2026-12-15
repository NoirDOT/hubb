import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

// Singleton server copy of the Study Guide Socratic progress (single-admin
// app). Client merges by updatedAt vs its localStorage savedAt.

function sanitizeProgress(input: unknown): Record<string, unknown> | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const p = input as Record<string, any>;
  const numMap = (v: unknown, clamp?: [number, number]) => {
    const out: Record<string, number> = {};
    if (v && typeof v === "object") {
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
        const n = Number(val);
        if (Number.isFinite(n)) {
          out[k] = clamp ? Math.min(clamp[1], Math.max(clamp[0], Math.round(n))) : n;
        }
      }
    }
    return out;
  };
  const strMap = (v: unknown) => {
    const out: Record<string, string> = {};
    if (v && typeof v === "object") {
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
        if (typeof val === "string") out[k] = val;
      }
    }
    return out;
  };
  return {
    levels: numMap(p.levels, [0, 5]),
    correctByModule: numMap(p.correctByModule),
    lastReviewAt: strMap(p.lastReviewAt),
    level3At: strMap(p.level3At),
    diagnosticDone: p.diagnosticDone === true,
    finalPassed: p.finalPassed === true,
    finalScorePct:
      typeof p.finalScorePct === "number" && Number.isFinite(p.finalScorePct) ? p.finalScorePct : null,
    finalMissed: Array.isArray(p.finalMissed)
      ? p.finalMissed.filter((x: unknown) => Number.isFinite(Number(x))).map((x: unknown) => Number(x))
      : [],
  };
}

export async function GET() {
  try {
    const row = await db.studyProgress.findUnique({ where: { id: "current" } }).catch(() => null);
    if (!row) return NextResponse.json({ progress: null, updatedAt: null });
    let progress: unknown = null;
    try {
      progress = JSON.parse(row.data);
    } catch {
      progress = null;
    }
    return NextResponse.json({ progress, updatedAt: row.updatedAt.toISOString() });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e), progress: null, updatedAt: null },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const clean = sanitizeProgress(body?.progress);
  if (!clean) {
    return NextResponse.json({ error: "progress object required" }, { status: 400 });
  }
  try {
    const row = await db.studyProgress.upsert({
      where: { id: "current" },
      create: { id: "current", data: JSON.stringify(clean) },
      update: { data: JSON.stringify(clean) },
    });
    return NextResponse.json({ ok: true, updatedAt: row.updatedAt.toISOString() });
  } catch (e: unknown) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}
