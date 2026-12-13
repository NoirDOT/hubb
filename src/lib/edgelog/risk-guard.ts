// ─────────────────────────────────────────────────────────────────────────────
// risk-guard.ts — pure risk rules for the Telegram journal bot.
//
// The trader's rule: 0.5% risk per trade on the prop account. The bot cannot
// read the broker, so it uses two numbers from the environment:
//
//   TRADING_ACCOUNT_EQUITY   account size in USD (default 10000)
//   RISK_PER_TRADE_PCT       cap for one trade, in percent (default 0.5)
//   RISK_MAX_OPEN_PCT        cap for all open risk, in percent (default 1.5)
//
// The guard never blocks a save by itself. The bot asks for the word "force"
// when a trade breaks a cap, so the trader still has the last word. That keeps
// the journal honest and keeps the rule visible.
// ─────────────────────────────────────────────────────────────────────────────

export interface RiskLimits {
  equity: number;
  perTradePct: number;
  maxOpenPct: number;
  /** Money cap for one trade. */
  perTradeAmount: number;
  /** Money cap for all open trades together. */
  maxOpenAmount: number;
}

export interface RiskVerdict {
  /** True when both caps hold. */
  ok: boolean;
  /** True when the trade has no stop, so the risk cannot be measured. */
  noStop: boolean;
  newRisk: number;
  openRisk: number;
  totalRisk: number;
  perTradeCap: number;
  openCap: number;
  /** Short lines the bot can put in a reply. Empty when ok. */
  reasons: string[];
}

function num(raw: string | undefined, fallback: number): number {
  const n = raw == null ? NaN : Number(raw);
  return isFinite(n) && n > 0 ? n : fallback;
}

export function riskLimitsFromEnv(env: Record<string, string | undefined> = process.env): RiskLimits {
  const equity = num(env.TRADING_ACCOUNT_EQUITY, 10000);
  const perTradePct = num(env.RISK_PER_TRADE_PCT, 0.5);
  const maxOpenPct = num(env.RISK_MAX_OPEN_PCT, 1.5);
  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    equity,
    perTradePct,
    maxOpenPct,
    perTradeAmount: round(equity * (perTradePct / 100)),
    maxOpenAmount: round(equity * (maxOpenPct / 100)),
  };
}

/** Check one new trade against the caps. Pure: no database, no clock. */
export function checkTradeRisk(input: {
  limits: RiskLimits;
  newRisk: number | null;
  openRisk: number;
}): RiskVerdict {
  const { limits, newRisk, openRisk } = input;
  const risk = newRisk == null ? 0 : Math.abs(newRisk);
  const noStop = newRisk == null;
  const totalRisk = Math.round((openRisk + risk) * 100) / 100;
  const reasons: string[] = [];

  if (noStop) {
    reasons.push(
      `No stop loss, so I cannot size the risk. The rule is a stop on every trade.`
    );
  } else if (risk > limits.perTradeAmount) {
    reasons.push(
      `This trade risks $${risk.toFixed(2)}. Your cap is ${limits.perTradePct}% of $${limits.equity} = $${limits.perTradeAmount.toFixed(2)}.`
    );
  }

  if (totalRisk > limits.maxOpenAmount) {
    reasons.push(
      `Open risk would be $${totalRisk.toFixed(2)}. Your cap is ${limits.maxOpenPct}% = $${limits.maxOpenAmount.toFixed(2)}.`
    );
  }

  return {
    ok: reasons.length === 0,
    noStop,
    newRisk: risk,
    openRisk: Math.round(openRisk * 100) / 100,
    totalRisk,
    perTradeCap: limits.perTradeAmount,
    openCap: limits.maxOpenAmount,
    reasons,
  };
}
