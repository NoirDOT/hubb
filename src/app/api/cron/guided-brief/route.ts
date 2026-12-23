import { NextResponse } from "next/server";
import { recordCronRun } from "@/lib/cron-runs";
import { sendGuidedBrief } from "@/lib/quant-macro/guided-brief";
import { sendMacroExplainer } from "@/lib/quant-macro/macro-explainer";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function cronAuthorized(req: Request): boolean {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    console.warn("[cron/guided-brief] CRON_SECRET not set — allowing unauthenticated call (dev only).");
    return true;
  }
  const auth = req.headers.get("authorization") || "";
  return auth.replace(/^Bearer\s+/i, "") === cronSecret;
}

async function run(req: Request) {
  if (!cronAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized — invalid CRON_SECRET" }, { status: 401 });
  }
  const startedAt = new Date();
  try {
    const r = await sendGuidedBrief();
    if ("error" in r) {
      await recordCronRun("guided-brief", startedAt, "failed", r.error);
      return NextResponse.json({ ok: false, error: r.error }, { status: 503 });
    }
    // Long-form explainer right after the brief: model-by-model reasoning.
    // Failure here must not fail the brief itself.
    let explainer: { sent: string[]; chunks: number } | { error: string };
    try {
      explainer = await sendMacroExplainer();
    } catch (e: unknown) {
      explainer = { error: e instanceof Error ? e.message : String(e) };
    }
    await recordCronRun("guided-brief", startedAt, "success");
    return NextResponse.json({ ok: true, decision: r.thesis.decision, confidence: r.thesis.confidence, sent: r.sent, explainer });
  } catch (e: unknown) {
    await recordCronRun("guided-brief", startedAt, "failed", e instanceof Error ? e.message : String(e));
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}

export async function GET(req: Request) {
  return run(req);
}
export async function POST(req: Request) {
  return run(req);
}
