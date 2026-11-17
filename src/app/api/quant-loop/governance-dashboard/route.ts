// ─── GET /api/quant-loop/governance-dashboard — QuantLoop governance + memory ──
//
// Returns a combined dashboard with:
//   - Agent info (from orchestration)
//   - Budget usage (from orchestration)
//   - Governance rules (from orchestration)
//   - Heartbeat status (from orchestration)
//   - Recent activity log (from orchestration)
//   - Memory tier stats (from memory pipeline)

import { NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { loopGovernance } from "@/lib/quant-loop/loop-governance";
import { orchestrationService } from "@/lib/orchestration/orchestration-service";
import { memoryService } from "@/lib/memory/memory-service";
import { db } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

    // Parallel fetch all governance data
    const [agents, budgets, governanceRules, latestHeartbeats, staleAgents, memoryStats] =
      await Promise.all([
        // Agent info
        agentId
          ? orchestrationService.getAgents("quantloop")
          : Promise.resolve([]),
        // Budgets
        agentId
          ? orchestrationService.getBudgets(agentId)
          : Promise.resolve([]),
        // Governance rules
        agentId
          ? orchestrationService.getGovernanceRules(agentId)
          : Promise.resolve([]),
        // Heartbeats
        orchestrationService.getLatestHeartbeats().catch(() => []),
        // Stale agents
        orchestrationService.checkStaleAgents(5).catch(() => []),
        // Memory stats
        memoryService.getMemoryStats().catch(() => ({
          chatMemoryCount: 0,
          skillCount: 0,
          knowledgeCount: 0,
          wikiCount: 0,
          pipelineLogCount: 0,
        })),
      ]);

    // Recent activity (last 20 entries)
    let recentActivity: any[] = [];
    if (agentId) {
      try {
        recentActivity = await orchestrationService.getRecentActivity(agentId, 20);
      } catch {
        // ignore
      }
    }

    // Cycle run stats for the dashboard
    const cycleStats = await db.qlCycleRun.aggregate({
      _count: true,
      _avg: { durationMs: true },
      where: { status: "success" },
    });

    const totalCycles = await db.qlCycleRun.count();
    const successCycles = await db.qlCycleRun.count({ where: { status: "success" } });
    const failedCycles = await db.qlCycleRun.count({ where: { status: "failed" } });

    // Find the QuantLoop agent's heartbeat
    const myHeartbeat = agentId
      ? latestHeartbeats.find((hb: any) => hb?.agentId === agentId) ?? null
      : null;

    return NextResponse.json({
      agent: agentId
        ? {
            id: agentId,
            name: agents[0]?.name ?? "QuantLoop",
            workspaceId: agents[0]?.workspaceId ?? "quantloop",
          }
        : null,
      budgets: budgets.map((b) => ({
        resourceKey: b.resourceKey,
        limitValue: b.limitValue,
        currentUsage: b.currentUsage,
        remaining: b.limitValue - b.currentUsage,
        usagePercent: b.limitValue > 0 ? (b.currentUsage / b.limitValue) * 100 : 0,
        period: b.period,
        resetAt: b.resetAt?.toISOString() ?? null,
      })),
      governanceRules: governanceRules.map((r) => ({
        ruleName: r.ruleName,
        ruleType: r.ruleType,
        isActive: r.isActive,
        condition: r.condition,
      })),
      heartbeat: myHeartbeat
        ? {
            status: myHeartbeat.status,
            latencyMs: myHeartbeat.latencyMs,
            message: myHeartbeat.message,
            checkedAt: myHeartbeat.checkedAt,
          }
        : null,
      staleAgents: staleAgents.map((s: any) => ({
        id: s.id,
        name: s.name,
        workspaceId: s.workspaceId,
        lastHeartbeatAt: s.lastHeartbeatAt,
      })),
      recentActivity: recentActivity.map((a: any) => ({
        action: a.action,
        detail: typeof a.detail === "string" ? JSON.parse(a.detail) : a.detail,
        result: typeof a.result === "string" ? JSON.parse(a.result) : a.result,
        success: a.success,
        durationMs: a.durationMs,
        timestamp: a.createdAt?.toISOString() ?? null,
      })),
      memory: memoryStats,
      cycleStats: {
        total: totalCycles,
        success: successCycles,
        failed: failedCycles,
        successRate: totalCycles > 0 ? (successCycles / totalCycles) * 100 : 0,
        avgDurationMs: cycleStats._avg.durationMs ?? 0,
      },
    });
  } catch (e: unknown) {
    console.error("[/api/quant-loop/governance-dashboard] failed:", e);
    return NextResponse.json(
      { error: (e instanceof Error ? e.message : "Governance dashboard query failed") },
      { status: 500 }
    );
  }
}
