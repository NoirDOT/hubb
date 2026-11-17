// Seed script for the 4-tier memory pipeline
// Run with: bun run scripts/seed-memory.ts

import { db } from '@/lib/db'
import { memoryService } from '@/lib/memory/memory-service'

async function seed() {
  console.log('🌱 Seeding 4-tier memory pipeline...\n')

  // ── Tier 1: ChatMemory (a sample EdgeLog session) ──────────────────
  const sessionId = 'edgelog-2026-03-09'

  const existingChat = await db.chatMemory.findFirst({
    where: { sessionId },
  })
  if (!existingChat) {
    await memoryService.addChatMemory(
      sessionId,
      'observation',
      'EUR/USD showed a strong FVG at 1.0850-1.0865 during London open. Price retraced to FVG and bounced, confirming institutional interest.',
      { instrument: 'EUR/USD', pnl: null },
    )
    await memoryService.addChatMemory(
      sessionId,
      'assistant',
      'Strategy identified: ICT FVG Scalp on EUR/USD. Entry at FVG midpoint (1.0857), SL below FVG low (1.0845), TP at previous swing high (1.0880). Risk:Reward = 1:1.9. Backtest win rate on this setup is 68% over 200 occurrences.',
      { instrument: 'EUR/USD', strategy: 'ICT_FVG_Scalp' },
    )
    await memoryService.addChatMemory(
      sessionId,
      'observation',
      'GBP/JPY displayed a mean-reversion signal: RSI divergence on H1 + price at 2.5 std dev from 20-day VWAP. This is consistent with the MeanRev regime classification for crosses.',
      { instrument: 'GBP/JPY', regime: 'mean_reversion' },
    )
    console.log('  ✓ ChatMemory: 3 entries seeded')
  } else {
    console.log('  · ChatMemory: already seeded, skipping')
  }

  // ── Tier 2: Skills (QuantForge strategy templates) ──────────────────
  const existingSkills = await db.skill.count()
  if (existingSkills < 4) {
    await memoryService.createSkill(
      'ICT_FVG_Scalp',
      'strategy',
      {
        name: 'ICT FVG Scalp',
        description:
          'Fair Value Gap scalping strategy based on ICT concepts. Identifies unfilled FVGs on M15/H1 and enters at FVG midpoint on retracement.',
        entryRules: [
          'Identify unfilled FVG (3-candle imbalance) on M15 or H1',
          'Wait for price to retrace into the FVG zone',
          'Enter at FVG midpoint (50% of gap)',
          'Confirm with order block or liquidity sweep nearby',
        ],
        exitRules: [
          'TP1: Previous swing high/low (1:1.5 R:R)',
          'TP2: Opposite FVG or order block (1:2.5 R:R)',
          'SL: Below FVG low (for buys) or above FVG high (for sells)',
        ],
        parameters: {
          timeframe: 'M15/H1',
          minGapPips: 5,
          maxGapPips: 30,
          session: ['London', 'New York'],
          minWinRate: 0.6,
        },
        riskManagement: {
          maxRiskPerTrade: 0.01,
          maxDailyRisk: 0.03,
          maxCorrelatedExposure: 0.02,
        },
      },
      sessionId,
    )
    const ictSkill = await db.skill.findFirst({ where: { name: 'ICT_FVG_Scalp' } })
    if (ictSkill) {
      await db.skill.update({ where: { id: ictSkill.id }, data: { confidence: 0.85, usageCount: 47 } })
    }

    await memoryService.createSkill(
      'MeanRev_RSI_Divergence',
      'strategy',
      {
        name: 'Mean Reversion RSI Divergence',
        description:
          'Mean-reversion strategy combining RSI divergence with VWAP deviation bands. Designed for ranging markets and cross pairs.',
        entryRules: [
          'RSI divergence on H1 (bearish div at overbought, bullish div at oversold)',
          'Price at or beyond 2.0 std dev from VWAP',
          'Volume below 20-period average (confirmation of ranging)',
          'Enter on divergence confirmation candle close',
        ],
        exitRules: [
          'TP: VWAP mean (primary) or opposite band (secondary)',
          'SL: Beyond 3.0 std dev from VWAP',
          'Time-based exit: Close if no move within 4 hours',
        ],
        parameters: {
          timeframe: 'H1',
          rsiPeriod: 14,
          rsiOverbought: 70,
          rsiOversold: 30,
          vwapStdDev: 2.0,
          maxHoldHours: 4,
        },
        riskManagement: {
          maxRiskPerTrade: 0.008,
          maxDailyRisk: 0.025,
        },
      },
    )
    const mrSkill = await db.skill.findFirst({ where: { name: 'MeanRev_RSI_Divergence' } })
    if (mrSkill) {
      await db.skill.update({ where: { id: mrSkill.id }, data: { confidence: 0.72, usageCount: 23 } })
    }

    await memoryService.createSkill(
      'Default_Backtest_Config',
      'backtest_config',
      {
        name: 'Default Backtest Configuration',
        description: 'Standard backtest parameters used across all strategy validations',
        config: {
          initialCapital: 10000,
          commission: 0.0002,
          slippage: 0.5,
          startDate: '2024-01-01',
          endDate: '2025-12-31',
          dataFrequency: 'M15',
          walkForwardPeriods: 5,
          inSampleRatio: 0.7,
          minTrades: 30,
          verdictRules: {
            minSharpe: 1.0,
            minTotalReturn: 0.1,
            maxDrawdown: -0.25,
            minWinRate: 0.5,
          },
        },
      },
    )
    const btSkill = await db.skill.findFirst({ where: { name: 'Default_Backtest_Config' } })
    if (btSkill) {
      await db.skill.update({ where: { id: btSkill.id }, data: { confidence: 0.95 } })
    }

    await memoryService.createSkill(
      'Risk_Rule_1Percent',
      'execution_rule',
      {
        name: '1% Risk Per Trade Rule',
        description:
          'Core risk management rule: never risk more than 1% of account equity on a single trade',
        rule: {
          maxRiskPercent: 1.0,
          calculationMethod: 'account_equity',
          includesCommission: true,
          includesSwap: true,
          hardStop: true,
        },
      },
    )
    const riskSkill = await db.skill.findFirst({ where: { name: 'Risk_Rule_1Percent' } })
    if (riskSkill) {
      await db.skill.update({ where: { id: riskSkill.id }, data: { confidence: 0.99, usageCount: 150 } })
    }

    console.log('  ✓ Skills: 4 entries seeded (ICT_FVG_Scalp, MeanRev_RSI_Divergence, Default_Backtest_Config, Risk_Rule_1Percent)')
  } else {
    console.log('  · Skills: already seeded, skipping')
  }

  // ── Tier 3: Knowledge (QuantMind findings) ─────────────────────────
  const existingKnowledge = await db.knowledge.count()
  if (existingKnowledge === 0) {
    await memoryService.addKnowledge(
      'London-NY Overlap Shows Highest Volatility',
      'regime',
      'Analysis of 2 years of tick data confirms that the London-New York session overlap (13:00-17:00 UTC) consistently produces 2.3x higher volatility than either session alone. This effect is strongest for EUR/USD, GBP/USD, and USD/JPY. FVG formation rate is 3.1x higher during overlap, making it the optimal window for ICT FVG scalping.',
      {
        sourceType: 'research',
        relevance: 0.85,
        tags: ['session', 'volatility', 'overlap', 'ICT', 'optimal-window'],
      },
    )

    await memoryService.addKnowledge(
      'VIX Regime Classification Framework',
      'regime',
      'VIX levels provide reliable regime classification for forex risk appetite:\n- VIX < 15: Risk-on regime → carry trades and breakout strategies favored\n- VIX 15-25: Normal regime → trend-following and ICT strategies optimal\n- VIX 25-35: Elevated regime → mean-reversion and hedging strategies\n- VIX > 35: Risk-off regime → defensive positioning, avoid directional trades\nTransitions between regimes often produce the best trading opportunities (2-3 day windows).',
      {
        sourceType: 'research',
        relevance: 0.92,
        tags: ['VIX', 'regime', 'risk-appetite', 'classification', 'macro'],
      },
    )

    await memoryService.addKnowledge(
      'Mean Reversion Dominates in Range-Bound Markets',
      'pattern',
      'Statistical analysis of 18 months of data shows that when Bollinger Band width (20,2) contracts below the 20th percentile, mean-reversion strategies achieve 2.1x higher Sharpe ratios than trend-following. This effect is most pronounced in AUD/NZD, EUR/CHF, and EUR/GBP (natural range-bound pairs). The regime typically persists for 5-15 trading days before a volatility expansion.',
      {
        sourceType: 'backtest',
        relevance: 0.78,
        tags: ['mean-reversion', 'range-bound', 'bollinger', 'regime'],
      },
    )

    await memoryService.addKnowledge(
      'FVG Fill Rate by Session',
      'pattern',
      'Fair Value Gap fill statistics across 12 months:\n- London session: 72% fill rate within 4 hours\n- NY session: 68% fill rate within 4 hours\n- Asia session: 54% fill rate within 8 hours (slower, lower probability)\n- Overlap: 81% fill rate within 2 hours (highest probability, fastest fill)\nPartial fills (>50% of gap) occur in 89% of cases across all sessions.',
      {
        sourceType: 'observation',
        relevance: 0.82,
        tags: ['FVG', 'fill-rate', 'session', 'ICT', 'statistics'],
      },
    )

    await memoryService.addKnowledge(
      'Yield Curve Inversion Precedes USD Weakness',
      'macro',
      'Historical analysis shows that 2s10s yield curve inversions preceded USD weakness by 60-90 days in 7 of the last 8 occurrences since 2000. The effect is strongest against JPY and CHF (safe haven flows reverse). Current 2s10s spread is -45bps, inversion began 2026-02-15. Based on historical patterns, USD weakness window opens approximately 2026-04-15 to 2026-05-15.',
      {
        sourceType: 'research',
        relevance: 0.88,
        tags: ['yield-curve', 'inversion', 'USD', 'macro', 'timing'],
      },
    )

    console.log('  ✓ Knowledge: 5 entries seeded (regime, pattern, macro findings)')
  } else {
    console.log('  · Knowledge: already seeded, skipping')
  }

  // ── Tier 4: Wiki (QuantMacro persistent data) ──────────────────────
  const existingWiki = await db.wiki.count()
  if (existingWiki === 0) {
    await memoryService.upsertWiki(
      'Major Central Bank Rates',
      'macro_indicators',
      {
        description: 'Current policy rates for major central banks, updated monthly',
        lastUpdated: '2026-03-01',
        rates: {
          FED: { rate: 4.5, direction: 'holding', nextMeeting: '2026-03-18' },
          ECB: { rate: 2.5, direction: 'cutting', nextMeeting: '2026-03-12' },
          BOJ: { rate: 0.5, direction: 'hiking', nextMeeting: '2026-03-19' },
          BOE: { rate: 4.25, direction: 'cutting', nextMeeting: '2026-03-20' },
          RBA: { rate: 3.85, direction: 'holding', nextMeeting: '2026-04-01' },
          SNB: { rate: 1.5, direction: 'cutting', nextMeeting: '2026-03-20' },
          BOC: { rate: 3.0, direction: 'cutting', nextMeeting: '2026-04-16' },
          RBNZ: { rate: 3.5, direction: 'holding', nextMeeting: '2026-04-09' },
        },
      },
    )

    await memoryService.upsertWiki(
      'US Treasury Yield Curve',
      'yield_curve',
      {
        description: 'US Treasury yield curve key tenors and spreads',
        lastUpdated: '2026-03-09',
        yields: {
          '2Y': 4.65,
          '5Y': 4.32,
          '10Y': 4.20,
          '30Y': 4.35,
        },
        spreads: {
          '2s10s': -0.45,
          '5s30s': 0.03,
          '2s5s': -0.33,
        },
        shape: 'inverted_2s10s',
        inversionDays: 22,
        historicalContext: '2s10s has been inverted since 2026-02-15. Average inversion duration before recession: 14 months.',
      },
    )

    await memoryService.upsertWiki(
      'Global Economic Calendar - March 2026',
      'economic_calendar',
      {
        description: 'High-impact economic events for March 2026',
        lastUpdated: '2026-03-09',
        events: [
          { date: '2026-03-12', event: 'ECB Rate Decision', impact: 'high', currency: 'EUR' },
          { date: '2026-03-13', event: 'US CPI', impact: 'high', currency: 'USD' },
          { date: '2026-03-18', event: 'FOMC Rate Decision', impact: 'high', currency: 'USD' },
          { date: '2026-03-19', event: 'BOJ Rate Decision', impact: 'high', currency: 'JPY' },
          { date: '2026-03-20', event: 'BOE Rate Decision', impact: 'high', currency: 'GBP' },
          { date: '2026-03-20', event: 'SNB Rate Decision', impact: 'high', currency: 'CHF' },
          { date: '2026-03-28', event: 'US PCE Core', impact: 'high', currency: 'USD' },
          { date: '2026-03-31', event: 'Eurozone CPI Flash', impact: 'high', currency: 'EUR' },
        ],
      },
    )

    await memoryService.upsertWiki(
      'Forex Market Session Structure',
      'market_structure',
      {
        description: 'Forex market session times and characteristics (UTC)',
        lastUpdated: '2026-01-01',
        sessions: {
          sydney: { open: '21:00', close: '06:00', volume: 'low', pairs: ['AUD/NZD', 'AUD/USD'] },
          tokyo: { open: '00:00', close: '09:00', volume: 'medium', pairs: ['USD/JPY', 'AUD/JPY', 'NZD/JPY'] },
          london: { open: '07:00', close: '16:00', volume: 'high', pairs: ['EUR/USD', 'GBP/USD', 'EUR/GBP'] },
          newYork: { open: '12:00', close: '21:00', volume: 'high', pairs: ['EUR/USD', 'GBP/USD', 'USD/CAD'] },
          overlap: { open: '12:00', close: '16:00', volume: 'highest', pairs: ['EUR/USD', 'GBP/USD', 'USD/JPY'] },
        },
        keyInsight: 'London-NY overlap accounts for ~70% of daily FX volume. Best liquidity and tightest spreads occur during this window.',
      },
    )

    console.log('  ✓ Wiki: 4 entries seeded (macro_indicators, yield_curve, economic_calendar, market_structure)')
  } else {
    console.log('  · Wiki: already seeded, skipping')
  }

  // ── Pipeline log entry ──────────────────────────────────────────────
  const existingLogs = await db.memoryPipelineLog.count()
  if (existingLogs === 0) {
    await memoryService.logPipelineOp(
      'chat',
      'skill',
      sessionId,
      'distill',
      'Initial seed: chat observations distilled into ICT_FVG_Scalp and MeanRev_RSI_Divergence skills',
    )
    await memoryService.logPipelineOp(
      'chat',
      'knowledge',
      sessionId,
      'distill',
      'Initial seed: chat observations distilled into regime and pattern knowledge',
    )
    await memoryService.logPipelineOp(
      'knowledge',
      'wiki',
      'seed-knowledge',
      'promote',
      'Initial seed: high-relevance knowledge promoted to wiki (central bank rates, yield curve)',
    )
    console.log('  ✓ Pipeline log: 3 entries seeded')
  } else {
    console.log('  · Pipeline log: already seeded, skipping')
  }

  console.log('\n✅ Memory pipeline seed complete!')
}

seed()
  .then(async () => {
    await db.$disconnect()
    process.exit(0)
  })
  .catch(async (err) => {
    console.error('Seed failed:', err)
    await db.$disconnect()
    process.exit(1)
  })
