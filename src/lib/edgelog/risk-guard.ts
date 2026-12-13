// ─────────────────────────────────────────────────────────────────────────────
// risk-guard.ts — pure risk rules for the Telegram journal bot.
//
// The trader's rule: 0.5% risk per trade on the prop account. The bot cannot
// read the broker, so it uses two numbers from the environment:
//
//   TRADING_ACCOUNT_EQUITY   account size in USD (default 10000)
//   RISK_PER_TRADE_PCT       cap for one trade, in percent (default 0.5)
//   RISK_MAX_OPEN_PCT        cap for all open risk, in percent (default 1.5)
//   RISK_MAX_DAILY_LOSS_PCT  cap for loss taken today, in percent (default 1.5)
//
// The guard never blocks a save by itself. The bot asks for the word "force"
// when a trade breaks a cap, so the trader still has the last word. That keeps
// the journal honest and keeps the rule visible.
// ─────────────────────────────────────────────────────────────────────────────

// A day's risk is warned at 80% of the limit, so the trader still has room to
// stop before the cap.
export const DAY_WARN_RATIO = 0.8;

export interface RiskLimits {
  equity: number;
  perTradePct: number;
  maxOpenPct: number;
  maxDailyLossPct: number;
  /** Money cap for one trade. */
  perTradeAmount: number;
  /** Money cap for all open trades together. */
  maxOpenAmount: number;
  /** Money cap for the loss taken today. */
  maxDailyLossAmount: number;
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
  const maxDailyLossPct = num(env.RISK_MAX_DAILY_LOSS_PCT, 1.5);
  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    equity,
    perTradePct,
    maxOpenPct,
    maxDailyLossPct,
    perTradeAmount: round(equity * (perTradePct / 100)),
    maxOpenAmount: round(equity * (maxOpenPct / 100)),
    maxDailyLossAmount: round(equity * (maxDailyLossPct / 100)),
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

export interface DayLossVerdict {
  /** Loss taken today in money, as a positive number. 0 when today is flat or up. */
  dayLoss: number;
  /** Closed profit and loss today in money. Negative means a loss. */
  dayPnl: number;
  /** Money cap for the loss taken today. */
  cap: number;
  /** dayLoss / cap. 1.0 means the daily loss limit is reached. */
  ratio: number;
  /** True when today's loss is at or past the cap. New trades are held. */
  capped: boolean;
  /** True when the trader should be warned (80% of the cap or more). */
  warn: boolean;
  lines: string[];
}

/**
 * Check today's closed loss against the daily loss cap. Pure: no database,
 * no clock. The caller passes today's realized profit and loss: for example,
 * -$160 means a loss of $160 today. A win today does not hide a loss: the
 * number is the net of today's closed trades.
 */
export function checkDailyLoss(input: {
  limits: RiskLimits;
  /** Net profit of trades closed today. Negative means a loss. */
  dayPnl: number;
}): DayLossVerdict {
  const { limits } = input;
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const dayPnl = round2(isFinite(input.dayPnl) ? input.dayPnl : 0);
  const dayLoss = round2(Math.max(0, -dayPnl));
  const cap = round2(limits.maxDailyLossAmount);
  const ratio = cap > 0 ? dayLoss / cap : 0;
  const capped = cap > 0 && dayLoss >= cap;
  const warn = capped || ratio >= DAY_WARN_RATIO;
  const pct = Math.round(ratio * 100);
  const money = (n: number) => `$${n.toFixed(2)}`;
  const lines: string[] = [];
  if (capped) {
    lines.push(
      `Today's loss ${money(dayLoss)} is at your daily loss limit of ${limits.maxDailyLossPct}% (${money(cap)}). Stop for today.`
    );
  } else if (warn) {
    lines.push(
      `Today's loss ${money(dayLoss)} is ${pct}% of your daily loss limit of ${limits.maxDailyLossPct}% (${money(cap)}).`
    );
  }
  return {
    dayLoss,
    dayPnl,
    cap,
    ratio: Math.round(ratio * 100) / 100,
    capped,
    warn,
    lines,
  };
}

export interface DayRiskVerdict {
  /** Risk taken today, in money. All trades opened today. When `extraRisk`
      is given, this is today plus that extra trade. */
  dayRisk: number;
  /** Risk already taken today, before any extra trade. */
  baseDayRisk: number;
  /** Extra risk added for a check before a save. 0 when not given. */
  extraRisk: number;
  /** Money cap of one trade: the 0.5% prop rule. */
  unitCap: number;
  /** Money cap for all open risk, used as the day budget. */
  dayCap: number;
  /** dayRisk / unitCap. 1.0 means one full 0.5% unit is used. */
  unitRatio: number;
  /** dayRisk / dayCap. 1.0 means the day budget is used. */
  dayRatio: number;
  /** True when the trader should be warned. */
  warn: boolean;
  /** Short lines for the bot reply. Empty when there is nothing to say. */
  lines: string[];
}

/**
 * Warn about the risk already taken today. Pure: no database, no clock.
 * Two levels: the 0.5% prop unit for one trade, and the day budget (the
 * open-risk cap). Each level warns at 80% and speaks plainly at 100%.
 */
export function checkDayRisk(input: {
  limits: RiskLimits;
  dayRisk: number;
  /** Risk of one new trade not saved yet. The check then uses
      dayRisk + extraRisk, so the bot can warn before the save. */
  extraRisk?: number;
}): DayRiskVerdict {
  const { limits } = input;
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const baseDayRisk = round2(Math.abs(input.dayRisk));
  const extraRisk = round2(Math.abs(input.extraRisk ?? 0));
  const dayRisk = round2(baseDayRisk + extraRisk);
  const withTrade = (input.extraRisk ?? 0) !== 0;
  const unitCap = limits.perTradeAmount;
  const dayCap = limits.maxOpenAmount;
  const unitRatio = unitCap > 0 ? dayRisk / unitCap : 0;
  const dayRatio = dayCap > 0 ? dayRisk / dayCap : 0;
  const pct = (r: number) => Math.round(r * 100);
  const money = (n: number) => `$${n.toFixed(2)}`;
  const lines: string[] = [];

  if (unitRatio >= 1) {
    lines.push(
      withTrade
        ? `With this trade, today's risk ${money(dayRisk)} is past one ${limits.perTradePct}% unit (${money(unitCap)}). Any more is a second ticket on the same day.`
        : `Today's risk ${money(dayRisk)} is past one ${limits.perTradePct}% unit (${money(unitCap)}). Any more is a second ticket on the same day.`
    );
  } else if (unitRatio >= DAY_WARN_RATIO) {
    lines.push(
      withTrade
        ? `With this trade, today's risk ${money(dayRisk)} is ${pct(unitRatio)}% of one ${limits.perTradePct}% unit (${money(unitCap)}).`
        : `Today's risk ${money(dayRisk)} is ${pct(unitRatio)}% of one ${limits.perTradePct}% unit (${money(unitCap)}).`
    );
  }

  if (dayRatio >= 1) {
    lines.push(
      `That is past your day cap of ${limits.maxOpenPct}% (${money(dayCap)}). Stop for today.`
    );
  } else if (dayRatio >= DAY_WARN_RATIO) {
    lines.push(
      `You are ${pct(dayRatio)}% into your day cap of ${limits.maxOpenPct}% (${money(dayCap)}).`
    );
  }

  return {
    dayRisk,
    baseDayRisk,
    extraRisk,
    unitCap,
    dayCap,
    unitRatio: Math.round(unitRatio * 100) / 100,
    dayRatio: Math.round(dayRatio * 100) / 100,
    warn: lines.length > 0,
    lines,
  };
}
