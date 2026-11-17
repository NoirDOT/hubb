// ─── Heartbeat API — /api/quant-loop/heartbeat ───────────────────────────────
//
// POST: Record a heartbeat via loopGovernance.sendHeartbeat()
// GET:  Return latest heartbeat status and stale agent info

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { loopGovernance } from "@/lib/quant-loop/loop-governance";
import { orchestrationService } from "@/lib/orchestration/orchestration-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(_req: NextRequest) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  try {
    await loopGovernance.sendHeartbeat();
    return NextResponse.json({
      ok: true,
      message: "Heartbeat recorded",
      timestamp: new Date().toISOString(),
    });
  } catch (e: unknown) {
    console.error("[/api/quant-loop/heartbeat] POST failed:", e);
    return NextResponse.json(
      { error: (e instanceof Error ? e.message : "Heartbeat failed") },
      { status: 500 },
    );
  }
}

export async function GET() {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  try {
    const agentId = await loopGovernance.getAgentId();

    if (!agentId) {
      return NextResponse.json({
        agentId: null,
        status: "not_registered",
        latestHeartbeat: null,
        staleAgents: [],
      });
    }

    // Get latest heartbeats across all agents
    const latestHeartbeats = await orchestrationService.getLatestHeartbeats();

    // Find this agent's latest heartbeat
    const myHeartbeat = latestHeartbeats.find((hb) => hb?.agentId === agentId) ?? null;

    // Check for stale agents (threshold: 5 minutes)
    const staleAgents = await orchestrationService.checkStaleAgents(5);

    return NextResponse.json({
      agentId,
      latestHeartbeat: myHeartbeat
        ? {
            status: myHeartbeat.status,
            latencyMs: myHeartbeat.latencyMs,
            message: myHeartbeat.message,
            checkedAt: myHeartbeat.checkedAt,
          }
        : null,
      staleAgents: staleAgents.map((s) => ({
        id: s.id,
        name: s.name,
        workspaceId: s.workspaceId,
        lastHeartbeatAt: s.lastHeartbeatAt,
      })),
      timestamp: new Date().toISOString(),
    });
  } catch (e: unknown) {
    console.error("[/api/quant-loop/heartbeat] GET failed:", e);
    return NextResponse.json(
      { error: (e instanceof Error ? e.message : "Failed to get heartbeat status") },
      { status: 500 },
    );
  }
}
