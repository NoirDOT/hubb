// ─────────────────────────────────────────────────────────────────────────────
// quant-loop/loop-governance.ts — Bridge QuantLoop ↔ Paperclip orchestration.
//
// Before each cycle, we check budget limits and governance rules.
// After each cycle, we record budget usage and log activity.
// Heartbeats are sent periodically by the scheduler.
//
// All methods are resilient: failures are logged but never crash the cycle.
// ─────────────────────────────────────────────────────────────────────────────

import { orchestrationService } from "@/lib/orchestration/orchestration-service";
import { db } from "@/lib/db";

// ── LoopGovernance ───────────────────────────────────────────────────────────

export class LoopGovernance {
  private readonly AGENT_WORKSPACE = "quantloop";

  // ── Agent ID lookup ───────────────────────────────────────────────────

  /**
   * Get the QuantLoop agent node ID from the orchestration DB.
   * Returns null if the agent hasn't been registered/seeded.
   *
   * AUTO-SEED: if no QuantLoop agent exists, this method creates one on the
   * fly (with default budgets + governance) so that preCycleCheck() and
   * postCycleReport() don't silently no-op on first use. The orchestration
   * /seed endpoint is the canonical seed path, but QuantLoop should be
   * self-bootstrapping so users don't have to call /seed manually before
   * running their first cycle.
   */
  async getAgentId(): Promise<string | null> {
    try {
      const agents = await orchestrationService.getAgents(this.AGENT_WORKSPACE);
      if (agents.length > 0) {
        return agents[0].id;
      }

      // ── Auto-seed the QuantLoop agent ────────────────────────────────
      // Creates a minimal agent row + the same budget/governance rules that
      // /api/orchestration/seed would create, but scoped to just QuantLoop.
      // Best-effort - if any step fails, we return null and let preCycleCheck
      // proceed in bootstrap mode (allowed = true).
      try {
        const agent = await orchestrationService.registerAgent(
          this.AGENT_WORKSPACE,
          "QuantLoop",
          "executor",
        );
        await db.agentBudget.createMany({
          data: [
            { agentId: agent.id, resourceKey: "max_position_size", limitValue: 10000, unit: "USD", period: "per_trade" },
            { agentId: agent.id, resourceKey: "max_drawdown_pct", limitValue: 2, unit: "%", period: "daily" },
            { agentId: agent.id, resourceKey: "daily_loss_limit", limitValue: 500, unit: "USD", period: "daily" },
            { agentId: agent.id, resourceKey: "daily_hypotheses", limitValue: 50, unit: "count", period: "daily" },
            { agentId: agent.id, resourceKey: "daily_backtests", limitValue: 100, unit: "count", period: "daily" },
          ],
        });
        await db.agentGovernance.createMany({
          data: [
            {
              agentId: agent.id,
              ruleName: "human_approval_above_10000",
              ruleType: "approval_required",
              condition: JSON.stringify({ thresholdKey: "positionSize", thresholdValue: 10000 }),
            },
            {
              agentId: agent.id,
              ruleName: "no_naked_short",
              ruleType: "deny",
              condition: JSON.stringify({ actions: ["naked_short", "uncovered_sell"] }),
            },
          ],
        });
        console.info("[LoopGovernance] Auto-seeded QuantLoop agent (id=" + agent.id + ")");
        return agent.id;
      } catch (seedErr) {
        console.warn("[LoopGovernance] Auto-seed failed:", seedErr);
        return null;
      }
    } catch (e) {
      console.warn("[LoopGovernance] getAgentId failed:", e);
      return null;
    }
  }

  // ── Pre-cycle checks ──────────────────────────────────────────────────

  /**
   * Check budget and governance before running a cycle.
   * If any budget is exceeded or governance rule denies, the cycle
   * should be aborted.
   */
  async preCycleCheck(): Promise<{
    allowed: boolean;
    reason?: string;
    budgetsChecked: Array<{
      resource: string;
      allowed: boolean;
      remaining: number;
    }>;
    governanceChecked: Array<{
      rule: string;
      allowed: boolean;
    }>;
  }> {
    const result = {
      allowed: true,
      reason: undefined as string | undefined,
      budgetsChecked: [] as Array<{
        resource: string;
        allowed: boolean;
        remaining: number;
      }>,
      governanceChecked: [] as Array<{
        rule: string;
        allowed: boolean;
      }>,
    };

    try {
      const agentId = await this.getAgentId();
      if (!agentId) {
        // No agent registered — allow by default (bootstrap mode)
        result.budgetsChecked.push({
          resource: "none",
          allowed: true,
          remaining: Infinity,
        });
        result.governanceChecked.push({
          rule: "none",
          allowed: true,
        });
        return result;
      }

      // ── Check budgets ────────────────────────────────────────────
      const budgets = await orchestrationService.getBudgets(agentId);
      for (const budget of budgets) {
        const remaining = budget.limitValue - budget.currentUsage;
        const allowed = remaining > 0;
        result.budgetsChecked.push({
          resource: budget.resourceKey,
          allowed,
          remaining,
        });

        if (!allowed) {
          result.allowed = false;
          result.reason = `Budget exceeded: ${budget.resourceKey} (limit: ${budget.limitValue}, used: ${budget.currentUsage})`;
        }
      }

      // ── Check governance ─────────────────────────────────────────
      const governanceResult = await orchestrationService.checkGovernance(
        agentId,
        "run_cycle",
        {},
      );

      const rules = await orchestrationService.getGovernanceRules(agentId);
      for (const rule of rules) {
        if (rule.isActive) {
          result.governanceChecked.push({
            rule: rule.ruleName,
            allowed: true, // individual rule didn't explicitly block
          });
        }
      }

      if (!governanceResult.allowed) {
        result.allowed = false;
        result.reason =
          governanceResult.reason ?? "Governance rule denied cycle execution";
        // Mark the specific rule that blocked
        result.governanceChecked.push({
          rule: "run_cycle_check",
          allowed: false,
        });
      }
    } catch (e) {
      console.warn("[LoopGovernance] preCycleCheck failed:", e);
      // On error, allow the cycle to proceed (resilient default)
    }

    return result;
  }

  // ── Post-cycle report ─────────────────────────────────────────────────

  /**
   * After a cycle completes, record budget usage and log activity
   * in the orchestration system.
   */
  async postCycleReport(report: {
    cycleNumber: number;
    status: "success" | "failed";
    durationMs: number;
    hypothesisGenerated: boolean;
    backtestRun: boolean;
    sharpe: number | null;
  }): Promise<void> {
    try {
      const agentId = await this.getAgentId();
      if (!agentId) return; // No agent — nothing to report

      // Record budget usage: 1 backtest run, 1 hypothesis generation
      if (report.hypothesisGenerated) {
        await orchestrationService.recordBudgetUsage(
          agentId,
          "daily_hypotheses",
          1,
        );
      }
      if (report.backtestRun) {
        await orchestrationService.recordBudgetUsage(
          agentId,
          "daily_backtests",
          1,
        );
      }

      // Log activity
      await orchestrationService.logActivity(
        agentId,
        "cycle_complete",
        {
          cycleNumber: report.cycleNumber,
          status: report.status,
          hypothesisGenerated: report.hypothesisGenerated,
          backtestRun: report.backtestRun,
        },
        {
          durationMs: report.durationMs,
          sharpe: report.sharpe,
        },
        report.durationMs,
        report.status === "success",
      );

      console.info(
        `[LoopGovernance] Post-cycle report: cycle ${report.cycleNumber} (${report.status}, ${report.durationMs}ms)`,
      );
    } catch (e) {
      console.warn("[LoopGovernance] postCycleReport failed:", e);
    }
  }

  // ── Heartbeat ─────────────────────────────────────────────────────────

  /**
   * Record a heartbeat for the QuantLoop agent.
   * Called periodically by the scheduler to indicate the loop is alive.
   */
  async sendHeartbeat(): Promise<void> {
    try {
      const agentId = await this.getAgentId();
      if (!agentId) return;

      // Measure latency by doing a quick DB read
      const start = Date.now();
      await db.qlCycleRun.findFirst({
        orderBy: { cycleNumber: "desc" },
        select: { cycleNumber: true },
      });
      const latencyMs = Date.now() - start;

      await orchestrationService.recordHeartbeat(
        agentId,
        latencyMs < 5000 ? "healthy" : "degraded",
        latencyMs,
        `QuantLoop heartbeat — DB latency: ${latencyMs}ms`,
      );
    } catch (e) {
      console.warn("[LoopGovernance] sendHeartbeat failed:", e);
    }
  }

  // ── Human approval check ──────────────────────────────────────────────

  /**
   * Check if a specific action requires human approval based on
   * governance rules. Used before risky operations like promoting
   * a strategy to live trading.
   */
  async needsHumanApproval(
    action: string,
    params: Record<string, unknown>,
  ): Promise<{
    required: boolean;
    reason?: string;
  }> {
    try {
      const agentId = await this.getAgentId();
      if (!agentId) {
        // No agent registered — require approval for safety
        return {
          required: true,
          reason: "QuantLoop agent not registered — manual approval required",
        };
      }

      const governanceResult = await orchestrationService.checkGovernance(
        agentId,
        action,
        params,
      );

      if (!governanceResult.allowed) {
        return {
          required: true,
          reason: governanceResult.reason,
        };
      }

      return { required: false };
    } catch (e) {
      console.warn("[LoopGovernance] needsHumanApproval failed:", e);
      // On error, require approval for safety
      return {
        required: true,
        reason: "Governance check failed — manual approval required for safety",
      };
    }
  }
}

// ── Singleton ────────────────────────────────────────────────────────────────

export const loopGovernance = new LoopGovernance();
