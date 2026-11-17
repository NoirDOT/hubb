import { NextResponse } from "next/server";
import { pushRunLog, getMacroData } from "@/lib/hub-data";

export const dynamic = "force-dynamic";

// Simulates the macro pipeline run. Each step sleeps briefly and appends a
// log entry, then returns the fresh macro snapshot.
export async function POST() {
  const steps: Array<{ pipeline: string; message: string }> = [
    { pipeline: "macro", message: "Fetching Yahoo quotes · 19 symbols" },
    { pipeline: "macro", message: "Computing currency-strength basket" },
    { pipeline: "macro", message: "Macro snapshot generated · regime=RISK_ON_MODERATE · vix=14.8" },
    { pipeline: "fractal", message: "EM-fitting 2-state Markov · 8 assets" },
    { pipeline: "fractal", message: "Fractal regimes fitted · 8/8 ok · baseKelly=14%" },
    { pipeline: "ai-brief", message: "Generating AI brief via macro lens" },
    { pipeline: "ai-brief", message: "AI brief generated · 3 patterns · 3 setups · 4 scenarios" },
  ];

  for (const s of steps) {
    await new Promise((r) => setTimeout(r, 220));
    pushRunLog({ pipeline: s.pipeline, status: "ok", message: s.message });
  }

  return NextResponse.json({
    ok: true,
    startedAt: new Date().toISOString(),
    macro: getMacroData(),
  });
}
