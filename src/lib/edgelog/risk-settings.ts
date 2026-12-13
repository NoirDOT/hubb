// ─────────────────────────────────────────────────────────────────────────────
// risk-settings.ts — read and write the account size and risk caps.
//
// Order of precedence:
//   1. The RiskSetting row (one row, id "current") — edited in the app.
//   2. The environment: TRADING_ACCOUNT_EQUITY, RISK_PER_TRADE_PCT,
//      RISK_MAX_OPEN_PCT, RISK_MAX_DAILY_LOSS_PCT.
//   3. The built-in defaults: 10000, 0.5%, 1.5%, 1.5%.
//
// The bot reads this on every message, so a change on the page takes effect
// on the next trade. No redeploy, no env edit.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db";
import { riskLimitsFromEnv, type RiskLimits } from "./risk-guard";

export interface ResolvedRiskLimits extends RiskLimits {
  source: "database" | "env" | "default";
}

function shape(
  equity: number,
  perTradePct: number,
  maxOpenPct: number,
  maxDailyLossPct: number,
  source: ResolvedRiskLimits["source"]
): ResolvedRiskLimits {
  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    equity,
    perTradePct,
    maxOpenPct,
    maxDailyLossPct,
    perTradeAmount: round(equity * (perTradePct / 100)),
    maxOpenAmount: round(equity * (maxOpenPct / 100)),
    maxDailyLossAmount: round(equity * (maxDailyLossPct / 100)),
    source,
  };
}

/** The caps in force now. Never throws: a broken row falls back to env. */
export async function getRiskLimits(): Promise<ResolvedRiskLimits> {
  try {
    const row = await db.riskSetting.findUnique({ where: { id: "current" } });
    if (row && row.equity > 0) {
      return shape(row.equity, row.perTradePct, row.maxOpenPct, row.maxDailyLossPct ?? 1.5, "database");
    }
  } catch (e) {
    console.error("[risk] settings read failed:", e);
  }
  const env = riskLimitsFromEnv();
  const usedEnv = Boolean(process.env.TRADING_ACCOUNT_EQUITY);
  return { ...env, source: usedEnv ? "env" : "default" };
}

/** Save the caps. Bad numbers are replaced by the current values. */
export async function saveRiskSettings(input: {
  equity?: unknown;
  perTradePct?: unknown;
  maxOpenPct?: unknown;
  maxDailyLossPct?: unknown;
}): Promise<ResolvedRiskLimits> {
  const current = await getRiskLimits();

  const pick = (raw: unknown, fallback: number, max: number) => {
    const n = Number(raw);
    if (!isFinite(n) || n <= 0) return fallback;
    return Math.min(n, max);
  };

  const equity = Math.round(pick(input.equity, current.equity, 1_000_000_000) * 100) / 100;
  const perTradePct = pick(input.perTradePct, current.perTradePct, 100);
  const maxOpenPct = pick(input.maxOpenPct, current.maxOpenPct, 100);
  const maxDailyLossPct = pick(input.maxDailyLossPct, current.maxDailyLossPct, 100);

  await db.riskSetting.upsert({
    where: { id: "current" },
    create: { id: "current", equity, perTradePct, maxOpenPct, maxDailyLossPct },
    update: { equity, perTradePct, maxOpenPct, maxDailyLossPct },
  });

  return shape(equity, perTradePct, maxOpenPct, maxDailyLossPct, "database");
}
