// ── /api/quant-macro/social-sentiment ─────────────────────────────────────
//
// Calls runSocialSentiment() and returns the JSON. force-dynamic + 60s
// maxDuration so Vercel doesn't cache it. Wrap in try/catch — even if the
// underlying call throws, the API returns valid JSON so the UI panel can
// show the error rather than crashing.

import { NextResponse } from "next/server";
import { runSocialSentiment } from "@/lib/quant-macro/social-sentiment";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    const result = await runSocialSentiment();
    return NextResponse.json(result, { status: 200 });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[/api/quant-macro/social-sentiment] failed:", msg);
    return NextResponse.json(
      {
        ok: false,
        error: msg,
        overall: null,
        perCurrency: [],
        topBullish: [],
        topBearish: [],
        sources: [],
        generatedAt: new Date().toISOString(),
        errors: [msg],
      },
      { status: 200 }, // 200 so the panel can show the error inline
    );
  }
}
