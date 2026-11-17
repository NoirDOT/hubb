import { db } from '@/lib/db'

// ─── Types ────────────────────────────────────────────────────────────────

export interface TreeNode {
  id: string
  name: string
  workspaceId: string
  role: string
  status: string
  children: TreeNode[]
}

// ─── OrchestrationService ─────────────────────────────────────────────────

export class OrchestrationService {
  // ── Agent management ──────────────────────────────────────────────

  async registerAgent(
    workspaceId: string,
    name: string,
    role: string,
    parentId?: string,
  ) {
    return db.agentNode.create({
      data: {
        workspaceId,
        name,
        role,
        parentId: parentId ?? null,
        status: 'idle',
        config: '{}',
      },
    })
  }

  async getAgents(workspaceId?: string, status?: string) {
    const where: Record<string, string> = {}
    if (workspaceId) where.workspaceId = workspaceId
    if (status) where.status = status
    return db.agentNode.findMany({
      where,
      include: {
        budgets: true,
        governance: true,
        goals: true,
      },
      orderBy: { workspaceId: 'asc' },
    })
  }

  async getAgentById(id: string) {
    return db.agentNode.findUnique({
      where: { id },
      include: {
        budgets: true,
        governance: true,
        goals: true,
        heartbeats: { take: 1, orderBy: { checkedAt: 'desc' } },
      },
    })
  }

  async updateAgentStatus(id: string, status: string) {
    return db.agentNode.update({
      where: { id },
      data: { status },
    })
  }

  async deleteAgent(id: string) {
    return db.agentNode.delete({ where: { id } })
  }

  /** Returns hierarchical org chart as a tree */
  async getOrgChart(): Promise<TreeNode[]> {
    const agents = await db.agentNode.findMany({
      orderBy: { workspaceId: 'asc' },
    })

    const map = new Map<string, TreeNode>()
    const roots: TreeNode[] = []

    // First pass: create all nodes
    for (const a of agents) {
      map.set(a.id, {
        id: a.id,
        name: a.name,
        workspaceId: a.workspaceId,
        role: a.role,
        status: a.status,
        children: [],
      })
    }

    // Second pass: build tree
    for (const a of agents) {
      const node = map.get(a.id)!
      if (a.parentId && map.has(a.parentId)) {
        map.get(a.parentId)!.children.push(node)
      } else {
        roots.push(node)
      }
    }

    return roots
  }

  // ── Budget management ──────────────────────────────────────────────

  async setBudget(
    agentId: string,
    resourceKey: string,
    limitValue: number,
    unit: string = '',
    period: string = 'daily',
  ) {
    // Upsert: if a budget for this agent+key exists, update it
    const existing = await db.agentBudget.findFirst({
      where: { agentId, resourceKey },
    })

    if (existing) {
      return db.agentBudget.update({
        where: { id: existing.id },
        data: { limitValue, unit, period },
      })
    }

    return db.agentBudget.create({
      data: {
        agentId,
        resourceKey,
        limitValue,
        currentUsage: 0,
        unit,
        period,
      },
    })
  }

  async checkBudget(agentId: string, resourceKey: string, proposedUsage: number) {
    const budget = await db.agentBudget.findFirst({
      where: { agentId, resourceKey },
    })

    if (!budget) {
      // No budget defined → allow by default
      return { allowed: true, remaining: Infinity }
    }

    const remaining = budget.limitValue - budget.currentUsage
    return {
      allowed: proposedUsage <= remaining,
      remaining,
    }
  }

  async recordBudgetUsage(agentId: string, resourceKey: string, amount: number) {
    const budget = await db.agentBudget.findFirst({
      where: { agentId, resourceKey },
    })

    if (!budget) return

    await db.agentBudget.update({
      where: { id: budget.id },
      data: {
        currentUsage: budget.currentUsage + amount,
      },
    })
  }

  async resetBudgets(period: string) {
    // Reset all budgets of the given period
    const budgets = await db.agentBudget.findMany({
      where: { period },
    })

    await db.$transaction(
      budgets.map((b) =>
        db.agentBudget.update({
          where: { id: b.id },
          data: {
            currentUsage: 0,
            resetAt: new Date(),
          },
        }),
      ),
    )
  }

  async getBudgets(agentId?: string) {
    if (agentId) {
      return db.agentBudget.findMany({ where: { agentId } })
    }
    return db.agentBudget.findMany()
  }

  // ── Governance ─────────────────────────────────────────────────────

  async addGovernanceRule(
    agentId: string,
    ruleName: string,
    ruleType: string,
    condition: Record<string, unknown> = {},
  ) {
    return db.agentGovernance.create({
      data: {
        agentId,
        ruleName,
        ruleType,
        condition: JSON.stringify(condition),
        isActive: true,
      },
    })
  }

  async checkGovernance(
    agentId: string,
    action: string,
    params: Record<string, unknown> = {},
  ) {
    const rules = await db.agentGovernance.findMany({
      where: { agentId, isActive: true },
    })

    for (const rule of rules) {
      const cond = JSON.parse(rule.condition || '{}')

      switch (rule.ruleType) {
        case 'deny':
          // If the rule's action matches, deny
          if (cond.actions && Array.isArray(cond.actions) && cond.actions.includes(action)) {
            return { allowed: false, reason: `Denied by rule: ${rule.ruleName}` }
          }
          // If condition has no actions list, deny everything for this agent
          if (!cond.actions) {
            return { allowed: false, reason: `Denied by blanket rule: ${rule.ruleName}` }
          }
          break

        case 'approval_required':
          // Check if params exceed thresholds
          if (cond.thresholdKey && cond.thresholdValue != null) {
            const val = params[cond.thresholdKey as string]
            if (typeof val === 'number' && val > cond.thresholdValue) {
              return {
                allowed: false,
                reason: `Approval required by rule: ${rule.ruleName} (${cond.thresholdKey}=${val} > ${cond.thresholdValue})`,
              }
            }
          }
          break

        case 'conditional':
          // If condition specifies max values, check them
          if (cond.maxValues && typeof cond.maxValues === 'object') {
            for (const [key, max] of Object.entries(cond.maxValues as Record<string, number>)) {
              const val = params[key]
              if (typeof val === 'number' && val > max) {
                return {
                  allowed: false,
                  reason: `Exceeded limit in rule ${rule.ruleName}: ${key}=${val} > ${max}`,
                }
              }
            }
          }
          break

        case 'allow':
          // Allow rules don't block
          break
      }
    }

    return { allowed: true }
  }

  async getGovernanceRules(agentId?: string) {
    if (agentId) {
      return db.agentGovernance.findMany({ where: { agentId } })
    }
    return db.agentGovernance.findMany()
  }

  async toggleGovernanceRule(id: string, isActive: boolean) {
    return db.agentGovernance.update({
      where: { id },
      data: { isActive },
    })
  }

  // ── Goals ─────────────────────────────────────────────────────────

  async setGoal(
    agentId: string,
    title: string,
    metric: string,
    targetValue: number,
    priority: string = 'medium',
  ) {
    return db.agentGoal.create({
      data: {
        agentId,
        title,
        metric,
        targetValue,
        currentValue: 0,
        priority,
      },
    })
  }

  async updateGoalProgress(id: string, currentValue: number) {
    const goal = await db.agentGoal.findUnique({ where: { id } })
    const achievedAt = goal && currentValue >= goal.targetValue ? new Date() : undefined

    return db.agentGoal.update({
      where: { id },
      data: {
        currentValue,
        ...(achievedAt ? { achievedAt } : {}),
      },
    })
  }

  async getGoals(agentId?: string) {
    if (agentId) {
      return db.agentGoal.findMany({ where: { agentId } })
    }
    return db.agentGoal.findMany()
  }

  // ── Heartbeats ────────────────────────────────────────────────────

  async recordHeartbeat(
    agentId: string,
    status: string,
    latencyMs?: number,
    message?: string,
  ) {
    await db.agentHeartbeat.create({
      data: {
        agentId,
        status,
        latencyMs,
        message,
      },
    })

    // Also update agent node status based on heartbeat
    const agentStatus = status === 'healthy' ? 'active' : status === 'degraded' ? 'paused' : 'error'
    try {
      await db.agentNode.update({
        where: { id: agentId },
        data: { status: agentStatus },
      })
    } catch {
      // Agent might not exist — ignore
    }
  }

  async getLatestHeartbeats() {
    // Get the most recent heartbeat for each agent
    const agents = await db.agentNode.findMany()
    const latest: Awaited<ReturnType<typeof db.agentHeartbeat.findFirst>>[] = []

    for (const agent of agents) {
      const hb = await db.agentHeartbeat.findFirst({
        where: { agentId: agent.id },
        orderBy: { checkedAt: 'desc' },
      })
      if (hb) latest.push(hb)
    }

    return latest
  }

  /** Find agents that haven't sent a heartbeat within the threshold */
  async checkStaleAgents(staleThresholdMinutes: number): Promise<{
    id: string
    name: string
    workspaceId: string
    lastHeartbeatAt: Date | null
  }[]> {
    const cutoff = new Date(Date.now() - staleThresholdMinutes * 60 * 1000)
    const agents = await db.agentNode.findMany({
      where: { status: 'active' },
    })

    const stale: { id: string; name: string; workspaceId: string; lastHeartbeatAt: Date | null }[] = []

    for (const agent of agents) {
      const lastHb = await db.agentHeartbeat.findFirst({
        where: { agentId: agent.id },
        orderBy: { checkedAt: 'desc' },
      })

      if (!lastHb || lastHb.checkedAt < cutoff) {
        stale.push({
          id: agent.id,
          name: agent.name,
          workspaceId: agent.workspaceId,
          lastHeartbeatAt: lastHb?.checkedAt ?? null,
        })
      }
    }

    return stale
  }

  // ── Activity logging ──────────────────────────────────────────────

  async logActivity(
    agentId: string,
    action: string,
    detail: Record<string, unknown> = {},
    result: Record<string, unknown> = {},
    durationMs?: number,
    success: boolean = true,
  ) {
    await db.agentActivity.create({
      data: {
        agentId,
        action,
        detail: JSON.stringify(detail),
        result: JSON.stringify(result),
        durationMs,
        success,
      },
    })
  }

  async getRecentActivity(agentId?: string, limit: number = 50) {
    const where = agentId ? { agentId } : {}
    return db.agentActivity.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: limit,
    })
  }

  // ── Dashboard ─────────────────────────────────────────────────────

  async getOrchestrationDashboard() {
    const [
      allAgents,
      allBudgets,
      allGovernance,
      allGoals,
      latestHeartbeats,
      recentActivity,
    ] = await Promise.all([
      db.agentNode.findMany(),
      db.agentBudget.findMany(),
      db.agentGovernance.findMany(),
      db.agentGoal.findMany(),
      this.getLatestHeartbeats(),
      this.getRecentActivity(undefined, 20),
    ])

    // Agents stats
    const byWorkspace: Record<string, number> = {}
    for (const a of allAgents) {
      byWorkspace[a.workspaceId] = (byWorkspace[a.workspaceId] || 0) + 1
    }

    // Budgets stats
    const breached = allBudgets.filter((b) => b.currentUsage >= b.limitValue).length

    // Governance stats
    const activeRules = allGovernance.filter((g) => g.isActive).length

    // Goals stats
    const achieved = allGoals.filter((g) => g.achievedAt != null).length
    const atRisk = allGoals.filter((g) => {
      if (g.achievedAt) return false
      if (g.deadline && g.deadline < new Date()) return true
      // Consider at risk if progress < 50% and deadline is within 7 days
      if (g.deadline) {
        const daysLeft = (g.deadline.getTime() - Date.now()) / (1000 * 60 * 60 * 24)
        const progress = g.targetValue > 0 ? g.currentValue / g.targetValue : 0
        if (daysLeft < 7 && progress < 0.5) return true
      }
      return false
    }).length

    // Heartbeat stats
    const healthy = latestHeartbeats.filter((h) => h?.status === 'healthy').length
    const degraded = latestHeartbeats.filter((h) => h?.status === 'degraded').length
    const unresponsive = latestHeartbeats.filter((h) => h?.status === 'unresponsive').length

    return {
      agents: {
        total: allAgents.length,
        active: allAgents.filter((a) => a.status === 'active').length,
        byWorkspace,
      },
      budgets: {
        total: allBudgets.length,
        breached,
      },
      governance: {
        total: allGovernance.length,
        active: activeRules,
      },
      goals: {
        total: allGoals.length,
        achieved,
        atRisk,
      },
      heartbeats: {
        healthy,
        degraded,
        unresponsive,
      },
      recentActivity,
    }
  }
}

export const orchestrationService = new OrchestrationService()
