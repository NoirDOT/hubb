// scripts/check-telegram-parse.ts — checks the Telegram bot text parsers.
// Pure functions: no database, no network, no API key.
//
//   npx --yes tsx@4 scripts/check-telegram-parse.ts

import {
  parseTradeCommand,
  parseProcessCommand,
  parseCloseCommand,
  parseNoteCommand,
  parseReviewCommand,
  parseVerifyCommand,
  parseReadyCommand,
  readyScore,
} from "../src/lib/edgelog/telegram-parse";
import { tradeFingerprint, isBrokerTicket } from "../src/lib/edgelog/trade-fingerprint";
import { checkDayRisk, checkDailyLoss } from "../src/lib/edgelog/risk-guard";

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

function fails(label: string, result: { ok: boolean }) {
  if (result.ok) {
    console.log(`  FAIL  ${label} — expected an error, got a value`);
    failures++;
  } else {
    console.log(`  pass  ${label}`);
  }
}

console.log("Trade lines");
{
  const r = parseTradeCommand("long EURUSD 1.1000 SL 1.0980 TP 1.1050 lots 0.5");
  ok("full line", r, {
    ok: true,
        value: { symbol: "EURUSD", direction: "buy", entry: 1.1, sl: 1.098, tp: 1.105, lots: 0.5, lotsGiven: true, brokerTicket: null, reason: null, auctionState: null },
  });
}
{
  const r = parseTradeCommand("buy XAUUSD 2300 SL 2295");
  ok("no target, no size", r, {
    ok: true,
    value: { symbol: "XAUUSD", direction: "buy", entry: 2300, sl: 2295, tp: null, lots: 1, lotsGiven: false, brokerTicket: null, reason: null, auctionState: null },
  });
}
{
  const r = parseTradeCommand("sell USDJPY 150.00 SL 150.20 lots 0.5");
  ok("sell with size", r, {
    ok: true,
    value: { symbol: "USDJPY", direction: "sell", entry: 150, sl: 150.2, tp: null, lots: 0.5, lotsGiven: true, brokerTicket: null, reason: null, auctionState: null },
  });
}
{
  const r = parseTradeCommand("short gbp/usd entry 1.3200 sl 1.3250 tp 1.3100");
  ok("slash symbol, keyword order", r, {
    ok: true,
    value: { symbol: "GBPUSD", direction: "sell", entry: 1.32, sl: 1.325, tp: 1.31, lots: 1, lotsGiven: false, brokerTicket: null, reason: null, auctionState: null },
  });
}
fails("no prices", parseTradeCommand("long EURUSD"));
fails("not a trade", parseTradeCommand("hello there"));
{
  const r = parseTradeCommand("long EURUSD 1.1000 SL 1.0980 ticket 987654321");
  ok("with broker ticket", r, {
    ok: true,
    value: { symbol: "EURUSD", direction: "buy", entry: 1.1, sl: 1.098, tp: null, lots: 1, lotsGiven: false, brokerTicket: 987654321, reason: null, auctionState: null },
  });
}
{
  const r = parseTradeCommand("long EURUSD 1.1000 SL 1.0980 #987654321");
  ok("hash broker ticket", r, {
    ok: true,
    value: { symbol: "EURUSD", direction: "buy", entry: 1.1, sl: 1.098, tp: null, lots: 1, lotsGiven: false, brokerTicket: 987654321, reason: null, auctionState: null },
  });
}
fails("short broker ticket", parseTradeCommand("long EURUSD 1.1000 SL 1.0980 ticket 42"));
{
  const r = parseTradeCommand("long EURUSD 1.1000 SL 1.0980 why rates down, dollar soft");
  ok("reason takes the rest of the line", r.ok && r.value.reason, "rates down dollar soft");
}
{
  const r = parseTradeCommand("buy XAUUSD 2300 SL 2295 state acceptance");
  ok("auction state acceptance", r.ok && r.value.auctionState, "acceptance");
}
{
  const r = parseTradeCommand("sell EURUSD 1.1000 SL 1.1050 rejection why failed auction at value");
  ok("auction state rejection plus reason", r.ok && [r.value.auctionState, r.value.reason], ["rejection", "failed auction at value"]);
}
{
  const r = parseTradeCommand("long EURUSD 1.1000 SL 1.0980");
  ok("no reason, no state stays null", r.ok && [r.value.reason, r.value.auctionState], [null, null]);
}

console.log("Process lines");
{
  const r = parseProcessCommand("pre EURUSD calm London sweep of Asia low, clean FVG");
  ok("pre entry with emotion", r, {
    ok: true,
    value: { instrument: "EURUSD", thoughts: "calm London sweep of Asia low, clean FVG", emotion: "calm" },
  });
}
{
  const r = parseProcessCommand("journal GBPUSD revenge I lost the last one, forcing this");
  ok("journal entry", r, {
    ok: true,
    value: { instrument: "GBPUSD", thoughts: "revenge I lost the last one, forcing this", emotion: "revenge" },
  });
}
fails("no thought", parseProcessCommand("pre EURUSD"));

console.log("Close lines");
ok("close by ticket", parseCloseCommand("close 123456789 1.1050"), {
  ok: true,
  value: { ticket: 123456789, exit: 1.105 },
});
fails("close without exit", parseCloseCommand("close 123456789"));

console.log("Note lines (trade still open)");
ok("note with body", parseNoteCommand("note 123456789 price stalled at the Asia low, holding"), {
  ok: true,
  value: { ticket: 123456789, body: "price stalled at the Asia low, holding" },
});
ok("during alias", parseNoteCommand("during 42 second entry, added on the retest"), {
  ok: true,
  value: { ticket: 42, body: "second entry, added on the retest" },
});
fails("note without text", parseNoteCommand("note 123456789"));
fails("note without ticket", parseNoteCommand("note price stalled"));

console.log("Review lines (trade closed)");
ok("after with body", parseReviewCommand("after 123456789 I cut it early, no reason"), {
  ok: true,
  value: { ticket: 123456789, body: "I cut it early, no reason" },
});
ok("post alias", parseReviewCommand("post 42 good entry, exit was late"), {
  ok: true,
  value: { ticket: 42, body: "good entry, exit was late" },
});
fails("after without text", parseReviewCommand("after 123456789"));

console.log("Verify lines (fingerprint)");
ok("verify with broker ticket", parseVerifyCommand("verify 123456789 987654321"), {
  ok: true,
  value: { ticket: 123456789, brokerTicket: 987654321 },
});
fails("verify without broker ticket", parseVerifyCommand("verify 123456789"));
fails("verify short broker ticket", parseVerifyCommand("verify 123456789 42"));
ok("fingerprint is stable", tradeFingerprint({ brokerTicket: 987654321, symbol: "EURUSD" }) === tradeFingerprint({ brokerTicket: 987654321, symbol: "eurusd" }), true);
ok("fingerprint differs by ticket", tradeFingerprint({ brokerTicket: 987654321, symbol: "EURUSD" }) !== tradeFingerprint({ brokerTicket: 111111111, symbol: "EURUSD" }), true);
ok("isBrokerTicket accepts a real ticket", isBrokerTicket(987654321), true);
ok("isBrokerTicket refuses a slip", isBrokerTicket(42), false);

console.log("Ready lines (sleep, stress, clarity)");
ok("ready with three numbers", parseReadyCommand("ready 4 2 5"), {
  ok: true,
  value: { sleep: 4, stress: 2, clarity: 5 },
});
ok("ready score flips stress", readyScore(4, 2, 5), 4);
ok("ready score low day", readyScore(1, 5, 1), 1);
fails("ready with two numbers", parseReadyCommand("ready 4 2"));
fails("ready out of range", parseReadyCommand("ready 9 2 5"));

console.log("Day risk (0.5% prop rule)");
{
  const limits = { equity: 10000, perTradePct: 0.5, maxOpenPct: 1.5, maxDailyLossPct: 1.5, perTradeAmount: 50, maxOpenAmount: 150, maxDailyLossAmount: 150 };
  ok("low day risk stays quiet", checkDayRisk({ limits, dayRisk: 20 }).warn, false);
  ok("warns at 80% of the unit", checkDayRisk({ limits, dayRisk: 40 }).warn, true);
  ok("past one unit speaks plainly", checkDayRisk({ limits, dayRisk: 75 }).lines[0]?.includes("past one"), true);
  ok("past day cap says stop", checkDayRisk({ limits, dayRisk: 160 }).lines.some((l) => l.includes("Stop for today")), true);

  // Before a save: today $20 + this trade $25 = $45 of the $50 unit (90%).
  const pre = checkDayRisk({ limits, dayRisk: 20, extraRisk: 25 });
  ok("pre-save passes 80% of unit warns", pre.warn, true);
  ok("pre-save sums today and this trade", pre.dayRisk, 45);
  ok("pre-save keeps today apart", pre.baseDayRisk, 20);
  // Before a save: today $100 + this trade $45 = $145 of the $150 day cap (97%).
  const preCap = checkDayRisk({ limits, dayRisk: 100, extraRisk: 45 });
  ok("pre-save passes 80% of day cap warns", preCap.warn, true);
  ok("pre-save sums to the day cap line", preCap.dayRisk, 145);
  // Small trade on a quiet day, and a zero-risk trade, stay quiet.
  ok("pre-save small trade stays quiet", checkDayRisk({ limits, dayRisk: 10, extraRisk: 20 }).warn, false);
  ok("pre-save zero risk stays quiet", checkDayRisk({ limits, dayRisk: 10, extraRisk: 0 }).warn, false);
}

console.log("Daily loss hold (suggestion 5)");
{
  const limits2 = { equity: 10000, perTradePct: 0.5, maxOpenPct: 1.5, maxDailyLossPct: 1.5, perTradeAmount: 50, maxOpenAmount: 150, maxDailyLossAmount: 150 };
  ok("flat day does not hold", checkDailyLoss({ limits: limits2, dayPnl: 0 }).capped, false);
  ok("winning day does not hold", checkDailyLoss({ limits: limits2, dayPnl: 90 }).capped, false);
  ok("loss under cap does not hold", checkDailyLoss({ limits: limits2, dayPnl: -100 }).capped, false);
  ok("loss at cap holds new trades", checkDailyLoss({ limits: limits2, dayPnl: -150 }).capped, true);
  ok("loss past cap holds new trades", checkDailyLoss({ limits: limits2, dayPnl: -200 }).capped, true);
  ok("loss at 80% warns only", checkDailyLoss({ limits: limits2, dayPnl: -120 }).warn, true);
}

console.log("");
if (failures > 0) {
  console.log(`${failures} check(s) failed.`);
  process.exit(1);
}
console.log("All parser checks passed.");
