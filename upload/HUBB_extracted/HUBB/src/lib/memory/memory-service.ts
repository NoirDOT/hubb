// ─── TencentDB-Agent-Memory: 4-Tier Memory Pipeline Service ─────────────
//
// Core service class wrapping Prisma calls for the 4 memory tiers:
//   ChatMemory → distill → Skill / Knowledge → promote → Wiki
//
// Each tier maps to a Quant Hub workspace:
//   ChatMemory  → EdgeLog   (raw trade logs, daily observations)
//   Skill       → QuantForge (validated strategy templates, backtest configs)
//   Knowledge   → QuantMind  (research findings, mined patterns, market regimes)
//   Wiki        → QuantMacro (persistent macro data, economic indicators)

import { db } from '@/lib/db'

// ── Type helpers ─────────────────────────────────────────────────────────

type ChatMemoryRow = {
  id: string
  sessionId: string
  role: string
  content: string
  metadata: string
  createdAt: Date
}

type SkillRow = {
  id: string
  name: string
  category: string
  content: string
  sourceSession: string | null
  confidence: number
  usageCount: number
  lastUsedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

type KnowledgeRow = {
  id: string
  title: string
  domain: string
  content: string
  sourceUrl: string | null
  sourceType: string
  relevance: number
  tags: string
  createdAt: Date
  updatedAt: Date
}

type WikiRow = {
  id: string
  title: string
  section: string
  content: string
  lastVerifiedAt: Date | null
  version: number
  createdAt: Date
  updatedAt: Date
}

// ── MemoryService ───────────────────────────────────────────────────────

export class MemoryService {
  // ── Tier 1: ChatMemory (short-term, ephemeral) ──────────────────────

  async addChatMemory(
    sessionId: string,
    role: string,
    content: string,
    metadata?: Record<string, unknown>,
  ): Promise<ChatMemoryRow> {
    return db.chatMemory.create({
      data: {
        sessionId,
        role,
        content,
        metadata: metadata ? JSON.stringify(metadata) : '{}',
      },
    })
  }

  async getSessionMemory(
    sessionId: string,
    limit = 100,
  ): Promise<ChatMemoryRow[]> {
    return db.chatMemory.findMany({
      where: { sessionId },
      orderBy: { createdAt: 'asc' },
      take: limit,
    })
  }

  /** Delete chat memory older than N days. Returns count of deleted rows. */
  async pruneOldSessions(olderThanDays: number): Promise<number> {
    const cutoff = new Date()
    cutoff.setDate(cutoff.getDate() - olderThanDays)

    const result = await db.chatMemory.deleteMany({
      where: { createdAt: { lt: cutoff } },
    })
    return result.count
  }

  // ── Tier 2: Skill (actionable procedures/templates) ──────────────────

  async createSkill(
    name: string,
    category: string,
    content: Record<string, unknown>,
    sourceSession?: string,
  ): Promise<SkillRow> {
    return db.skill.create({
      data: {
        name,
        category,
        content: JSON.stringify(content),
        sourceSession: sourceSession ?? null,
      },
    })
  }

  async getSkills(
    category?: string,
    minConfidence?: number,
  ): Promise<SkillRow[]> {
    const where: Record<string, unknown> = {}
    if (category) where.category = category
    if (minConfidence !== undefined) where.confidence = { gte: minConfidence }

    return db.skill.findMany({
      where,
      orderBy: { confidence: 'desc' },
    })
  }

  async updateSkillConfidence(
    id: string,
    confidence: number,
  ): Promise<SkillRow> {
    return db.skill.update({
      where: { id },
      data: { confidence: Math.min(1, Math.max(0, confidence)) },
    })
  }

  async incrementSkillUsage(id: string): Promise<void> {
    await db.skill.update({
      where: { id },
      data: {
        usageCount: { increment: 1 },
        lastUsedAt: new Date(),
      },
    })
  }

  // ── Tier 3: Knowledge (facts, context, patterns) ─────────────────────

  async addKnowledge(
    title: string,
    domain: string,
    content: string,
    opts?: {
      sourceUrl?: string
      sourceType?: string
      relevance?: number
      tags?: string[]
    },
  ): Promise<KnowledgeRow> {
    return db.knowledge.create({
      data: {
        title,
        domain,
        content,
        sourceUrl: opts?.sourceUrl ?? null,
        sourceType: opts?.sourceType ?? 'mined',
        relevance: opts?.relevance ?? 0,
        tags: opts?.tags ? JSON.stringify(opts.tags) : '[]',
      },
    })
  }

  async searchKnowledge(
    domain?: string,
    minRelevance?: number,
    tags?: string[],
  ): Promise<KnowledgeRow[]> {
    const where: Record<string, unknown> = {}
    if (domain) where.domain = domain
    if (minRelevance !== undefined) where.relevance = { gte: minRelevance }
    // Tag filtering: SQLite JSON isn't queryable natively in Prisma,
    // so we do a post-filter when tags are requested.
    const rows = await db.knowledge.findMany({
      where,
      orderBy: { relevance: 'desc' },
    })

    if (!tags || tags.length === 0) return rows

    // Post-filter: row.tags is a JSON string like '["tag1","tag2"]'
    return rows.filter((row) => {
      try {
        const rowTags: string[] = JSON.parse(row.tags)
        return tags.some((t) => rowTags.includes(t))
      } catch {
        return false
      }
    })
  }

  async updateKnowledgeRelevance(
    id: string,
    relevance: number,
  ): Promise<void> {
    await db.knowledge.update({
      where: { id },
      data: { relevance: Math.min(1, Math.max(0, relevance)) },
    })
  }

  // ── Tier 4: Wiki (persistent reference) ──────────────────────────────

  async upsertWiki(
    title: string,
    section: string,
    content: Record<string, unknown>,
  ): Promise<WikiRow> {
    // Upsert by title+section composite — if the same title in the same
    // section exists, bump version and overwrite content.
    const existing = await db.wiki.findFirst({ where: { title, section } })
    if (existing) {
      return db.wiki.update({
        where: { id: existing.id },
        data: {
          content: JSON.stringify(content),
          version: { increment: 1 },
        },
      })
    }
    return db.wiki.create({
      data: {
        title,
        section,
        content: JSON.stringify(content),
      },
    })
  }

  async getWikiSection(section: string): Promise<WikiRow[]> {
    return db.wiki.findMany({
      where: { section },
      orderBy: { title: 'asc' },
    })
  }

  async verifyWikiItem(id: string): Promise<void> {
    await db.wiki.update({
      where: { id },
      data: { lastVerifiedAt: new Date() },
    })
  }

  // ── Pipeline operations ──────────────────────────────────────────────

  /**
   * Distill a chat session into an actionable Skill.
   * Looks for patterns in the conversation that can be formalized as a
   * strategy template or execution rule. Returns null if nothing actionable
   * is found.
   *
   * BATCH-QLOOP-2 (Fix 6): skip messages whose content starts with
   * `[CYCLE_EVENT:` — those are QuantLoop system events written by
   * loopMemory.recordCycleEvent (e.g. `[CYCLE_EVENT:backtest_complete]
   * cycle=5 regime=RISK_ON ...`). Previously the bare event name
   * `"backtest_complete"` matched the "backtest" keyword in
   * strategyKeywords and got distilled into a useless Skill with no
   * actual strategy info. The structured prefix lets us filter them out
   * entirely here — distillation should only process real user/assistant
   * chat content.
   */
  async distillChatToSkill(sessionId: string): Promise<SkillRow | null> {
    const messages = await this.getSessionMemory(sessionId)
    if (messages.length === 0) return null

    // Heuristic: look for "assistant" messages that contain strategy-like
    // keywords. If found, package them as a Skill.
    const strategyKeywords = [
      'entry',
      'exit',
      'stop loss',
      'take profit',
      'strategy',
      'signal',
      'backtest',
      'indicator',
      'setup',
      'rule',
    ]

    const isSystemEvent = (content: string): boolean =>
      typeof content === 'string' && content.startsWith('[CYCLE_EVENT:')

    const strategyMessages = messages.filter(
      (m) =>
        m.role === 'assistant' &&
        !isSystemEvent(m.content) &&
        strategyKeywords.some((kw) => m.content.toLowerCase().includes(kw)),
    )

    if (strategyMessages.length === 0) return null

    // Combine strategy-relevant content into a skill definition
    const skillContent = {
      source: 'chat_distill',
      sessionId,
      distilledAt: new Date().toISOString(),
      rules: strategyMessages.map((m) => ({
        role: m.role,
        content: m.content.slice(0, 500), // truncate long messages
      })),
      messageCount: strategyMessages.length,
    }

    const skill = await this.createSkill(
      `distilled-${sessionId}-${Date.now()}`,
      'strategy',
      skillContent,
      sessionId,
    )

    await this.logPipelineOp(
      'chat',
      'skill',
      sessionId,
      'distill',
      `Distilled ${strategyMessages.length} strategy-relevant messages from session ${sessionId}`,
    )

    return skill
  }

  /**
   * Distill a chat session into Knowledge (facts/patterns).
   * Extracts observations and research-like content from the session.
   *
   * BATCH-QLOOP-2 (Fix 6): skip `[CYCLE_EVENT:` system events (same rationale
   * as distillChatToSkill above). Previously, cycle events like
   * `[CYCLE_EVENT:hypothesis_generated] regime=RISK_ON ...` could match
   * observation keywords like "regime" / "pattern" and pollute the
   * knowledge tier with low-value system-event echoes.
   */
  async distillChatToKnowledge(
    sessionId: string,
  ): Promise<KnowledgeRow | null> {
    const messages = await this.getSessionMemory(sessionId)
    if (messages.length === 0) return null

    // Heuristic: look for observation and research content
    const observationKeywords = [
      'observe',
      'pattern',
      'regime',
      'correlation',
      'trend',
      'finding',
      'research',
      'analysis',
      'note',
      'insight',
    ]

    const isSystemEvent = (content: string): boolean =>
      typeof content === 'string' && content.startsWith('[CYCLE_EVENT:')

    const obsMessages = messages.filter(
      (m) =>
        (m.role === 'assistant' || m.role === 'observation') &&
        !isSystemEvent(m.content) &&
        observationKeywords.some((kw) => m.content.toLowerCase().includes(kw)),
    )

    if (obsMessages.length === 0) return null

    const knowledgeContent = obsMessages
      .map((m) => `[${m.role}] ${m.content.slice(0, 300)}`)
      .join('\n\n')

    const knowledge = await this.addKnowledge(
      `Distilled from ${sessionId}`,
      'pattern',
      knowledgeContent,
      {
        sourceType: 'observation',
        relevance: Math.min(0.8, obsMessages.length * 0.15),
        tags: ['distilled', sessionId],
      },
    )

    await this.logPipelineOp(
      'chat',
      'knowledge',
      sessionId,
      'distill',
      `Distilled ${obsMessages.length} observations from session ${sessionId}`,
    )

    return knowledge
  }

  /**
   * Promote well-validated Knowledge to Wiki (persistent reference).
   * Only knowledge with high relevance (>= 0.7) is promoted.
   */
  async promoteKnowledgeToWiki(
    knowledgeId: string,
  ): Promise<WikiRow | null> {
    const knowledge = await db.knowledge.findUnique({
      where: { id: knowledgeId },
    })
    if (!knowledge) return null
    if (knowledge.relevance < 0.7) return null

    // Map domain → wiki section
    const domainToSection: Record<string, string> = {
      macro: 'macro_indicators',
      micro: 'market_structure',
      regime: 'market_structure',
      pattern: 'market_structure',
      research: 'economic_calendar',
    }

    const section = domainToSection[knowledge.domain] ?? 'market_structure'

    let wikiContent: Record<string, unknown>
    try {
      wikiContent = JSON.parse(knowledge.content)
    } catch {
      wikiContent = { text: knowledge.content }
    }

    const wiki = await this.upsertWiki(knowledge.title, section, {
      ...wikiContent,
      promotedFrom: knowledge.id,
      promotedAt: new Date().toISOString(),
      originalDomain: knowledge.domain,
      originalTags: knowledge.tags,
    })

    await this.logPipelineOp(
      'knowledge',
      'wiki',
      knowledgeId,
      'promote',
      `Promoted knowledge "${knowledge.title}" (relevance: ${knowledge.relevance.toFixed(2)}) to wiki section "${section}"`,
    )

    return wiki
  }

  /** Log a pipeline operation for audit trail. */
  async logPipelineOp(
    fromTier: string,
    toTier: string,
    sourceId: string,
    operation: string,
    summary: string,
  ): Promise<void> {
    await db.memoryPipelineLog.create({
      data: { fromTier, toTier, sourceId, operation, summary },
    })
  }

  // ── Stats (for dashboard) ────────────────────────────────────────────

  async getMemoryStats(): Promise<{
    chatMemory: { total: number; sessions: number }
    skills: { total: number; byCategory: Record<string, number> }
    knowledge: { total: number; byDomain: Record<string, number> }
    wiki: { total: number; bySection: Record<string, number> }
    pipeline: { total: number; recentOps: Array<{ fromTier: string; toTier: string; operation: string; summary: string; createdAt: Date }> }
  }> {
    // ChatMemory stats
    const chatTotal = await db.chatMemory.count()
    const chatSessions = await db.chatMemory.groupBy({
      by: ['sessionId'],
      _count: true,
    })

    // Skills stats
    const skillTotal = await db.skill.count()
    const skillCategories = await db.skill.groupBy({
      by: ['category'],
      _count: true,
    })

    // Knowledge stats
    const knowledgeTotal = await db.knowledge.count()
    const knowledgeDomains = await db.knowledge.groupBy({
      by: ['domain'],
      _count: true,
    })

    // Wiki stats
    const wikiTotal = await db.wiki.count()
    const wikiSections = await db.wiki.groupBy({
      by: ['section'],
      _count: true,
    })

    // Pipeline stats
    const pipelineTotal = await db.memoryPipelineLog.count()
    const recentOps = await db.memoryPipelineLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: {
        fromTier: true,
        toTier: true,
        operation: true,
        summary: true,
        createdAt: true,
      },
    })

    return {
      chatMemory: {
        total: chatTotal,
        sessions: chatSessions.length,
      },
      skills: {
        total: skillTotal,
        byCategory: Object.fromEntries(
          skillCategories.map((c) => [c.category, c._count]),
        ),
      },
      knowledge: {
        total: knowledgeTotal,
        byDomain: Object.fromEntries(
          knowledgeDomains.map((d) => [d.domain, d._count]),
        ),
      },
      wiki: {
        total: wikiTotal,
        bySection: Object.fromEntries(
          wikiSections.map((s) => [s.section, s._count]),
        ),
      },
      pipeline: {
        total: pipelineTotal,
        recentOps: recentOps.map((op) => ({
          fromTier: op.fromTier,
          toTier: op.toTier,
          operation: op.operation,
          summary: op.summary,
          createdAt: op.createdAt,
        })),
      },
    }
  }
}

// ── Singleton ────────────────────────────────────────────────────────────

export const memoryService = new MemoryService()
