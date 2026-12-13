import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, UnauthorizedError } from "@/lib/auth";
import { db } from "@/lib/db";
import { computeKPIs, breakdownBy, type TradeWithTags } from "@/lib/analytics";
import { callLLM } from "@/lib/ai/llm-router";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// AI coaching endpoint — uses the unified LLM router (src/lib/ai/llm-router.ts)
// which tries Gemini's reserved "chat" pool first (1.5-flash is reserved here
// so background extraction can't day-exhaust it), then transparently falls
// back to z-ai-web-dev-sdk if Gemini is unavailable (no key, all models
// exhausted, all in cooldown, etc.). The user's AI Coach can NEVER hard-fail
// just because Gemini is down.

export async function POST(req: NextRequest) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  try {
    const { question } = await req.json();
    if (!question) {
      return NextResponse.json({ error: "Question required" }, { status: 400 });
    }

    // Gather context — last 50 trades + 30-day analytics
    const trades = (await db.trade.findMany({
      where: { status: "closed", netProfit: { not: null } },
      include: { tags: true, playbook: true },
      orderBy: { openTime: "desc" },
      take: 50,
    })) as TradeWithTags[];

    const last30 = (await db.trade.findMany({
      where: {
        status: "closed",
        netProfit: { not: null },
        closeTime: { gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) },
      },
      include: { tags: true, playbook: true },
    })) as TradeWithTags[];

    // Memory: the last few coaching answers, so the coach can follow the same
    // thread instead of starting cold on every question.
    const memory = await db.aiSession.findMany({
      orderBy: { createdAt: "desc" },
      take: 6,
    });

    const kpis = computeKPIs(last30);
    const bySymbol = breakdownBy(last30, t => t.symbol).slice(0, 5);
    const bySession = breakdownBy(last30, t => t.session);
    const byEmotion = breakdownBy(last30, t => t.emotion);
    const bySetup = breakdownBy(last30, t => t.playbook?.name ?? t.setup);
    const byDayOfWeek = breakdownBy(last30, t =>
      ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(t.openTime).getDay()]
    );

    // Build context for AI
    const context = {
      kpis: {
        netPnl: kpis.netPnl.toFixed(2),
        winRate: kpis.winRate.toFixed(1),
        profitFactor: (kpis.profitFactor ?? 0).toFixed(2),
        expectancy: kpis.expectancy.toFixed(2),
        avgWin: kpis.avgWin.toFixed(2),
        avgLoss: kpis.avgLoss.toFixed(2),
        maxDrawdown: kpis.maxDrawdown.toFixed(2),
        totalTrades: kpis.totalTrades,
        streakWin: kpis.streakWin,
        streakLoss: kpis.streakLoss,
        currentStreak: kpis.currentStreak,
        avgRMultiple: (kpis.avgRMultiple ?? 0).toFixed(2),
      },
      bySymbol: bySymbol.map(s => ({
        symbol: s.key, trades: s.trades, winRate: s.winRate.toFixed(1),
        pnl: s.pnl.toFixed(2), avgR: (s.avgR ?? 0).toFixed(2),
      })),
      bySession: bySession.map(s => ({
        session: s.key, trades: s.trades, winRate: s.winRate.toFixed(1),
        pnl: s.pnl.toFixed(2),
      })),
      byEmotion: byEmotion.map(s => ({
        emotion: s.key, trades: s.trades, winRate: s.winRate.toFixed(1),
        pnl: s.pnl.toFixed(2),
      })),
      bySetup: bySetup.map(s => ({
        setup: s.key, trades: s.trades, winRate: s.winRate.toFixed(1),
        pnl: s.pnl.toFixed(2), avgR: (s.avgR ?? 0).toFixed(2),
      })),
      byDayOfWeek: byDayOfWeek.map(s => ({
        day: s.key, trades: s.trades, winRate: s.winRate.toFixed(1),
        pnl: s.pnl.toFixed(2),
      })),
      recentTrades: trades.slice(0, 20).map(t => ({
        symbol: t.symbol,
        direction: t.direction,
        pnl: (t.netProfit ?? 0).toFixed(2),
        rMultiple: t.rMultiple?.toFixed(2),
        emotion: t.emotion,
        setup: t.playbook?.name ?? t.setup,
        notes: t.notes?.slice(0, 100),
        mistakes: t.mistakes?.slice(0, 100),
        session: t.session,
        dayOfWeek: ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"][new Date(t.openTime).getDay()],
      })),
      // Earlier conversations, newest first. The coach may refer back to them.
      memory: memory.map((m) => ({
        askedAt: m.createdAt.toISOString(),
        question: m.question.slice(0, 300),
        answer: m.answer.slice(0, 700),
      })),
    };

    const systemPrompt = `You are EdgeLog AI, an elite trading coach with deep expertise in ICT/SMC methodology, risk management, and trading psychology. You analyze a trader's actual journal data and provide specific, actionable, data-driven coaching.

Your tone: direct, professional, like a senior prop trader mentoring a junior. No fluff, no generic advice — every recommendation must reference specific numbers, patterns, or trades from the context.

Always structure your response with markdown headers (##) and bullet points. Use $ for money, R for risk multiples. Cite specific stats from the data when relevant.

If the data shows clear issues (low win rate with specific emotions, drawdowns on specific days, etc.), call them out directly. If the data shows strengths, reinforce them with specifics.

You have memory. The context field "memory" holds your earlier answers, newest first. Use it: if you gave an instruction before, check whether the trades since then followed it, and say so. Do not repeat an old answer word for word.

Trainer's journal data context:\n${JSON.stringify(context)}`;

    const { content, provider, modelUsed } = await callLLM(
      [{ role: "user", content: question }],
      {
        pool: "chat",
        systemInstruction: systemPrompt,
        temperature: 0.4,
        maxOutputTokens: 4096,
      }
    );

    const answer = content || "I couldn't generate a response. Please try again.";

    // Save to session history
    const session = await db.aiSession.create({
      data: { question, answer },
    });

    return NextResponse.json({
      answer,
      sessionId: session.id,
      provider,
      modelUsed,
    });
  } catch (e: unknown) {
    console.error("AI Coach error:", e);
    return NextResponse.json(
      { error: "Failed to generate response. " + ((e instanceof Error ? e.message : "Unknown error")) },
      { status: 500 }
    );
  }
}

export async function GET() {
  // Security: requireAdmin — caught in AUDIT-EDGELOG. GET returns AI Coach
  // session history (past Q&A may contain sensitive strategy discussion and
  // self-identified weaknesses). Previously unauthenticated.
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof UnauthorizedError) {
      return NextResponse.json({ error: e.message }, { status: e.statusCode });
    }
    throw e;
  }
  const sessions = await db.aiSession.findMany({
    orderBy: { createdAt: "desc" },
    take: 30,
  });
  return NextResponse.json(sessions);
}
