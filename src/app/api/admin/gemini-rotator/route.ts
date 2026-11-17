import { NextRequest, NextResponse } from "next/server";
import path from "node:path";
import {
  geminiRotator,
  DEFAULT_BUDGETS,
  type Pool,
} from "@/lib/quant-mind/gemini-rotator";

export const dynamic = "force-dynamic";

// ─── Admin endpoint for the Gemini free-tier rotator ────────────────────────
//
// Local dev tool — NO AUTH. Designed to be called from a browser, curl,
// or an admin UI to inspect and reset the rotator's per-model RPD state.
//
// GET  /api/admin/gemini-rotator
//   → { date, statePath, stateDate, pools: { chat: {...}, extraction: {...}, lightweight: {...} },
//      models: [...] }
//
// POST /api/admin/gemini-rotator   { action: "reset-all" | "reset-model",
//                                    modelId?: string }
//   → performs the requested reset, then returns the new status (same shape
//     as GET).
//
// "reset-all"   → geminiRotator.forceRollover()  (clears every model's
//                 counter and re-stamps the date)
// "reset-model" → geminiRotator.resetModel(modelId)  (clears only one
//                 model's counter; useful when a transient 429 wrongly
//                 marked it exhausted)

const STATE_PATH = path.join(
  process.cwd(),
  "db",
  "gemini-rotation-state.json"
);

function snapshot() {
  const chat = geminiRotator.status("chat" as Pool);
  const extraction = geminiRotator.status("extraction" as Pool);
  const lightweight = geminiRotator.status("lightweight" as Pool);
  return {
    date: new Date().toISOString(),
    statePath: STATE_PATH,
    stateDate: (geminiRotator as unknown as {
      state: { date: string };
    }).state?.date,
    pools: {
      chat,
      extraction,
      lightweight,
    },
    models: DEFAULT_BUDGETS.map((b) => ({
      modelId: b.modelId,
      pool: b.pool,
      tier: b.tier,
      rpm: b.rpm,
      rpd: b.rpd,
    })),
  };
}

export async function GET() {
  return NextResponse.json(snapshot());
}

export async function POST(req: NextRequest) {
  let body: { action?: string; modelId?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON body" },
      { status: 400 }
    );
  }

  const action = body?.action;
  if (action !== "reset-all" && action !== "reset-model") {
    return NextResponse.json(
      {
        error:
          'Unknown action. Must be "reset-all" or "reset-model". ' +
          `Got: ${JSON.stringify(action)}`,
      },
      { status: 400 }
    );
  }

  if (action === "reset-all") {
    geminiRotator.forceRollover();
    return NextResponse.json({
      ok: true,
      action: "reset-all",
      message: "All model counters reset; date re-stamped to today UTC.",
      status: snapshot(),
    });
  }

  // action === "reset-model"
  const modelId = body?.modelId;
  if (!modelId || typeof modelId !== "string") {
    return NextResponse.json(
      {
        error:
          'action="reset-model" requires a "modelId" field (string).',
      },
      { status: 400 }
    );
  }

  // Validate modelId against known budgets so the API returns a clean
  // 400 instead of relying on the rotator's no-op-with-warning path.
  const known = DEFAULT_BUDGETS.some((b) => b.modelId === modelId);
  if (!known) {
    return NextResponse.json(
      {
        error: `Unknown modelId: ${modelId}`,
        knownModels: Array.from(
          new Set(DEFAULT_BUDGETS.map((b) => b.modelId))
        ),
      },
      { status: 400 }
    );
  }

  geminiRotator.resetModel(modelId);
  return NextResponse.json({
    ok: true,
    action: "reset-model",
    modelId,
    message: `Counter for ${modelId} reset to 0.`,
    status: snapshot(),
  });
}
