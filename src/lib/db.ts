import { PrismaClient } from '@prisma/client'

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
  // Schema-version stamp — bumped when a Prisma schema change adds new
  // models. The cached PrismaClient instance is invalidated when the
  // stamp changes (dev-mode HMR keeps the global cache alive across
  // reloads, so without this the client wouldn't pick up the new model
  // until the dev server is fully restarted).
  prismaSchemaStamp?: string
}

// Current stamp — bump this whenever the schema gains a new model or
// changes a model's shape in a way that needs a fresh client. The most
// recent addition was the Paperclip orchestration models (AgentNode,
// AgentBudget, AgentGovernance, AgentGoal, AgentHeartbeat, AgentActivity).
  // Bump history: telegram-link added TelegramLink; verified-fingerprint adds
// Trade.verified, Trade.fingerprint and PreMarketRoutine.readinessScore.
// forced-flag adds Trade.forced (bot "force" lines, split in /week).
// daily-loss-cap adds RiskSetting.maxDailyLossPct (bot holds new trades
// after today's closed loss reaches the cap; "force" goes past it).
// week-review-card adds WeekendReview.behaviour and WeekendReview.fixNextWeek
export const CURRENT_STAMP = 'openalice-macro-v1-2026-12-week-review-card';

if (
  process.env.NODE_ENV !== 'production' &&
  globalForPrisma.prisma &&
  globalForPrisma.prismaSchemaStamp !== CURRENT_STAMP
) {
  // Cached client predates the current schema — disconnect + drop it so
  // the new PrismaClient() below picks up the regenerated @prisma/client
  // (which knows about the new models).
  try {
    void globalForPrisma.prisma.$disconnect()
  } catch {
    /* ignore — best-effort cleanup */
  }
  globalForPrisma.prisma = undefined
}

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    // Only log errors/warnings — not every query. Query-level logging
    // generates massive I/O (every SQL statement × every request) which
    // contributes to OOM kills on memory-constrained dev boxes.
    log: ['error', 'warn'],
  })

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = db
  globalForPrisma.prismaSchemaStamp = CURRENT_STAMP
}