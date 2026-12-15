import { NextResponse } from "next/server";
import { getMacroSnapshot } from "@/lib/quant-macro/persist";
import { buildGuidedThesis } from "@/lib/quant-macro/guided-thesis";
import { getRiskLimits } from "@/lib/edgelog/risk-settings";
import { pushToChannels } from "@/lib/edgelog/channels";
import { recordCronRun } from "@/lib/cron-runs";
import bundledSnapshot from "@/data/macro_last_live.json";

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
    let snapshot = (await getMacroSnapshot().catch(() => null)) as Record<string, any> | null;
    if (!snapshot) {
      const bundled = bundledSnapshot as { timestamp?: string } | null;
      if (bundled && typeof bundled.timestamp === "string") {
        snapshot = { ...bundled, _source: "snapshot" };
      } else {
        await recordCronRun("guided-brief", startedAt, "failed", "no macro snapshot available");
        return NextResponse.json(
          { ok: false, error: "No macro snapshot available — run the refresh pipeline first" },
          { status: 503 },
        );
      }
    }
    const limits = await getRiskLimits();
    const thesis = buildGuidedThesis(
      snapshot,
      { equity: limits.equity, riskPct: limits.perTradePct, riskUsd: limits.perTradeAmount },
      new Date(),
    );

    // Structured fields render as Discord embed fields / Telegram blocks
    // (see lib/edgelog/channels.ts formatters). Markdown escaping for
    // Telegram now happens centrally in formatTelegramText.
    const fields: Array<{ name: string; value: string; inline?: boolean }> = [];
    if (thesis.card) {
      fields.push(
        { name: "🎯 Trigger", value: String(thesis.card.trigger), inline: true },
        { name: "🛑 Stop", value: String(thesis.card.stop), inline: true },
        { name: "🏁 Target", value: `${thesis.card.target} (${thesis.card.riskReward}R)`, inline: true },
        {
          name: "💰 Size",
          value: `Risk $${thesis.card.size.riskUsd.toFixed(2)} (${thesis.card.size.riskPct}% of $${thesis.card.size.equityUsd.toLocaleString()})${thesis.card.size.lots != null ? ` · ${thesis.card.size.lots} lots` : ""}`,
        },
        { name: "❌ Wrong if", value: thesis.card.invalidation },
      );
    }
    const failedGates = thesis.gates.filter((g) => !g.passed).map((g) => g.label);
    if (failedGates.length > 0) {
      fields.push({
        name: thesis.card ? "⚠️ Gates failing" : "⛔ Blocked by",
        value: failedGates.join(", "),
      });
    }
    const site = process.env.NEXTAUTH_URL;

    const sent = await pushToChannels({
      title: `Guided brief — ${thesis.confidence}`,
      message: `${thesis.headline}\n\n${thesis.plainSummary}`,
      severity: thesis.decision === "guided_trade" ? "medium" : "low",
      emoji: thesis.decision === "guided_trade" ? "🧭" : "⏸️",
      fields: fields.length > 0 ? fields : undefined,
      linkUrl: site ? `${site}/?project=quantmacro&section=guided` : undefined,
      linkLabel: "Open today's brief →",
    });
    await recordCronRun("guided-brief", startedAt, "success");
    return NextResponse.json({ ok: true, decision: thesis.decision, confidence: thesis.confidence, sent });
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
