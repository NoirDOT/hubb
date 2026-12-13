// scripts/check-risk-guard.ts — checks the Telegram bot risk rules.
// Pure function: no database, no network.
//
//   npx --yes tsx@4 scripts/check-risk-guard.ts

import { checkTradeRisk, checkDailyLoss, riskLimitsFromEnv } from "../src/lib/edgelog/risk-guard";

let failures = 0;

function ok(label: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) {
    console.log(`  pass  ${label}`);
  } else {
    console.log(`  FAIL  ${label}\n        got  ${g}\n        want ${w}`);
    failures++;
  }
}

const limits = riskLimitsFromEnv({
  TRADING_ACCOUNT_EQUITY: "10000",
  RISK_PER_TRADE_PCT: "0.5",
  RISK_MAX_OPEN_PCT: "1.5",
});

ok("caps from env", limits, {
  equity: 10000,
  perTradePct: 0.5,
  maxOpenPct: 1.5,
  maxDailyLossPct: 1.5,
  perTradeAmount: 50,
  maxOpenAmount: 150,
  maxDailyLossAmount: 150,
});

ok("defaults when env is empty", riskLimitsFromEnv({}), {
  equity: 10000,
  perTradePct: 0.5,
  maxOpenPct: 1.5,
  maxDailyLossPct: 1.5,
  perTradeAmount: 50,
  maxOpenAmount: 150,
  maxDailyLossAmount: 150,
});

{
  const v = checkTradeRisk({ limits, newRisk: 40, openRisk: 0 });
  ok("small trade passes", [v.ok, v.reasons.length], [true, 0]);
}
{
  // 60 is over the 50 cap but under the 150 open cap, so one reason.
  const v = checkTradeRisk({ limits, newRisk: 60, openRisk: 0 });
  ok("trade over the per-trade cap fails", [v.ok, v.reasons.length], [false, 1]);
}
{
  const v = checkTradeRisk({ limits, newRisk: 40, openRisk: 120 });
  ok("open risk cap fails", [v.ok, v.totalRisk], [false, 160]);
}
{
  const v = checkTradeRisk({ limits, newRisk: null, openRisk: 0 });
  ok("no stop fails", [v.ok, v.noStop], [false, true]);
}
{
  const v = checkTradeRisk({ limits, newRisk: 50, openRisk: 100 });
  ok("exact caps pass", [v.ok, v.totalRisk], [true, 150]);
}

console.log("Daily loss (new trades hold at the cap)");
{
  const v = checkDailyLoss({ limits, dayPnl: -40 });
  ok("small loss stays quiet", [v.capped, v.warn, v.dayLoss], [false, false, 40]);
}
{
  const v = checkDailyLoss({ limits, dayPnl: -130 });
  ok("loss at 80% warns", [v.capped, v.warn, v.dayLoss], [false, true, 130]);
}
{
  const v = checkDailyLoss({ limits, dayPnl: -150 });
  ok("loss at the cap holds", [v.capped, v.dayLoss, v.cap], [true, 150, 150]);
}
{
  const v = checkDailyLoss({ limits, dayPnl: -210 });
  ok("loss past the cap holds", [v.capped, v.ratio], [true, 1.4]);
}
{
  const v = checkDailyLoss({ limits, dayPnl: 80 });
  ok("a winning day never caps", [v.capped, v.warn, v.dayLoss], [false, false, 0]);
}
{
  const v = checkDailyLoss({ limits, dayPnl: 0 });
  ok("a flat day never caps", [v.capped, v.dayLoss], [false, 0]);
}

if (failures > 0) {
  console.log(`${failures} check(s) failed.`);
  process.exit(1);
}
console.log("All risk guard checks passed.");
