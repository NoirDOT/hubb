import { NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { getBriefing, addFollowupTurn } from "@/lib/quant-macro/ai-briefing-persist";
import { runFollowup, type FollowupTurn } from "@/lib/quant-macro/ai-briefing";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// POST /api/quant-macro/ai-brief/followup
//   body: { id: string, message: string }
//   → loads the full briefing record, runs a context-retained follow-up,
//     persists the new turn pair, returns the assistant reply.
export async function POST(req: Request) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }

  // BATCH-QMACRO fix: rate limit — 10 followups/minute per IP. Each
  // followup invokes a context-retained LLM call (~5-15s) so a runaway
  // script could burn the Gemini daily RPD budget in minutes.
  const ip =
    (req.headers.get("x-forwarded-for") || "").split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "unknown";
  const rl = rateLimit(`post:ai-brief-followup:${ip}`, 10);
  if (!rl.ok) {
    return NextResponse.json(
      {
        error: `Rate limit: max 10 followups/minute. Retry in ${Math.ceil(rl.retryAfterMs / 1000)}s.`,
      },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(rl.retryAfterMs / 1000)) },
      }
    );
  }

  try {
    const { id, message } = await req.json().catch(() => ({} as any));
    if (!id || typeof id !== "string") {
      return NextResponse.json(
        { error: "missing briefing id" },
        { status: 400 }
      );
    }
    const userMessage = String(message ?? "").trim();
    if (!userMessage) {
      return NextResponse.json(
        { error: "empty message" },
        { status: 400 }
      );
    }

    const record = await getBriefing(id);
    if (!record) {
      return NextResponse.json(
        { error: "briefing not found" },
        { status: 404 }
      );
    }

    const priorTurns: FollowupTurn[] = record.followups ?? [];
    const { content, modelUsed } = await runFollowup(
      record,
      priorTurns,
      userMessage
    );

    const now = new Date().toISOString();
    await addFollowupTurn(id, { role: "user", content: userMessage, at: now });
    const updated = await addFollowupTurn(id, {
      role: "assistant",
      content,
      at: new Date().toISOString(),
    });

    return NextResponse.json({
      reply: content,
      modelUsed,
      followups: updated,
    });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: (e instanceof Error ? e.message : "follow-up failed") },
      { status: 500 }
    );
  }
}
