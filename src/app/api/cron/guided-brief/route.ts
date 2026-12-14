import { NextResponse } from "next/server";
import { getMacroSnapshot } from "@/lib/quant-macro/persist";
import { buildGuidedThesis } from "@/lib/quant-macro/guided-thesis";
import { getRiskLimits } from "@/lib/edgelog/risk-settings";
import { pushToChannels } from "@/lib/edgelog/channels";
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

function esc(s: string): string {
  return s.replace(/[*_`[\]]/g, "");
}

async function run(req: Request) {
  if (!cronAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized — invalid CRON_SECRET" }, { status: 401 });
  }
  try {
    let snapshot = (await getMacroSnapshot().catch(() => null)) as Record<string, any> | null;
    if (!snapshot) {
      const bundled = bundledSnapshot as { timestamp?: string } | null;
      snapshot = bundled && typeof bundled.timestamp === "string"
        ? { ...bundled, _source: "snapshot" }
        : { _source: "sample", timestamp: new Date().toISOString() };
    }
    const limits = await getRiskLimits();
    const thesis = buildGuidedThesis(
      snapshot,
      { equity: limits.equity, riskPct: limits.perTradePct, riskUsd: limits.perTradeAmount },
      new Date(),
    );

    const lines: string[] = [esc(thesis.headline), esc(thesis.plainSummary)];
    if (thesis.card) {
      lines.push(
        `Trigger ${thesis.card.trigger} · Stop ${thesis.card.stop} · Target ${thesis.card.target} (${thesis.card.riskReward}R)`,
        `Size: risk $${thesis.card.size.riskUsd.toFixed(2)} (${thesis.card.size.riskPct}% of $${thesis.card.size.equityUsd.toLocaleString()})${thesis.card.size.lots != null ? ` · ${thesis.card.size.lots} lots` : ""}`,
        `Wrong if: ${esc(thesis.card.invalidation)}`,
      );
    } else {
      const failed = thesis.gates.filter((g) => !g.passed).map((g) => g.label);
      if (failed.length) lines.push(`Blocked by: ${failed.join(", ")}`);
    }
    const failedGates = thesis.gates.filter((g) => !g.passed);
    if (failedGates.length) lines.push(`Gates failing: ${failedGates.map((g) => g.label).join(", ")}`);
    const site = process.env.NEXTAUTH_URL;
    if (site) lines.push(`Full brief: ${site}/?project=quantmacro&section=guided`);

    const sent = await pushToChannels({
      title: `Guided brief — ${thesis.confidence}`,
      message: lines.join("\n"),
      severity: thesis.decision === "guided_trade" ? "medium" : "low",
      emoji: thesis.decision === "guided_trade" ? "🧭" : "⏸️",
    });
    return NextResponse.json({ ok: true, decision: thesis.decision, confidence: thesis.confidence, sent });
  } catch (e: unknown) {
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
