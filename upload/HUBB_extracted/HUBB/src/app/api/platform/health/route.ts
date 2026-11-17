// ─────────────────────────────────────────────────────────────────────────────
// /api/platform/health — Real health endpoint
//
// Surfaces the runtime observability signals added in Round 2:
//   • bar cache stats (LRU size + TTL)
//   • Gemini LLM usage (token counts, calls, retries, per-model breakdown)
//   • market-data source availability (mt5 / alpaca / yfinance)
//   • scheduler driver status (is the cron loop running?)
//   • DB connectivity (1=ok, 0=down)
//
// This replaces the old "always return 200" pseudo-health with a real
// snapshot of subsystem health. Use it for uptime monitoring + debugging
// "why is X slow / why did Y fail" investigations.
// ─────────────────────────────────────────────────────────────────────────────

import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getBarCacheStats, getDataSourceAvailability } from "@/lib/quant-mind/market-data-router";
import { getGeminiUsage } from "@/lib/quant-mind/gemini-client";
import { isSchedulerRunning } from "@/lib/quant-mind/scheduler-driver";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const t0 = Date.now();
  const checks: Record<string, { ok: boolean; ms?: number; detail?: unknown }> = {};

  // ── DB connectivity (SELECT 1) ─────────────────────────────────────────────
  try {
    const dbT0 = Date.now();
    await db.$queryRaw`SELECT 1`;
    checks.db = { ok: true, ms: Date.now() - dbT0 };
  } catch (e: unknown) {
    checks.db = { ok: false, detail: (e instanceof Error ? e.message : String(e)) };
  }

  // ── Bar cache stats (instant — in-memory) ──────────────────────────────────
  try {
    checks.barCache = { ok: true, detail: getBarCacheStats() };
  } catch (e: unknown) {
    checks.barCache = { ok: false, detail: (e instanceof Error ? e.message : String(e)) };
  }

  // ── Gemini LLM usage (instant — in-memory accumulator) ─────────────────────
  try {
    const usage = getGeminiUsage();
    checks.geminiUsage = {
      ok: true,
      detail: {
        totalCalls: usage.totalCalls,
        totalTokens: usage.totalTokens,
        totalRetries: usage.totalRetries,
        byModel: usage.byModel,
      },
    };
  } catch (e: unknown) {
    checks.geminiUsage = { ok: false, detail: (e instanceof Error ? e.message : String(e)) };
  }

  // ── Market-data source availability (probes Python engine + Alpaca env) ───
  // Cached for 30s inside market-data-router so repeat calls are fast.
  try {
    const avail = await getDataSourceAvailability();
    checks.dataSources = {
      ok: avail.mt5 || avail.alpaca || avail.yfinance,
      detail: avail,
    };
  } catch (e: unknown) {
    checks.dataSources = { ok: false, detail: (e instanceof Error ? e.message : String(e)) };
  }

  // ── Scheduler driver status ────────────────────────────────────────────────
  try {
    checks.scheduler = { ok: true, detail: { driverRunning: isSchedulerRunning() } };
  } catch (e: unknown) {
    checks.scheduler = { ok: false, detail: (e instanceof Error ? e.message : String(e)) };
  }

  // ── Aggregate status ───────────────────────────────────────────────────────
  // "healthy" iff DB is up. Other subsystems can be degraded without making
  // the whole app "down" (e.g. LLM being rate-limited doesn't kill reads).
  const overallOk = checks.db.ok === true;

  return NextResponse.json(
    {
      status: overallOk ? "healthy" : "degraded",
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
      durationMs: Date.now() - t0,
      checks,
    },
    { status: overallOk ? 200 : 503 }
  );
}
