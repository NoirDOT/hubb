// scripts/check-telegram-parse.ts — checks the Telegram bot text parsers.
// Pure functions: no database, no network, no API key.
//
//   npx --yes tsx@4 scripts/check-telegram-parse.ts

import {
  parseTradeCommand,
  parseProcessCommand,
  parseCloseCommand,
} from "../src/lib/edgelog/telegram-parse";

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
    value: { symbol: "EURUSD", direction: "buy", entry: 1.1, sl: 1.098, tp: 1.105, lots: 0.5, lotsGiven: true },
  });
}
{
  const r = parseTradeCommand("buy XAUUSD 2300 SL 2295");
  ok("no target, no size", r, {
    ok: true,
    value: { symbol: "XAUUSD", direction: "buy", entry: 2300, sl: 2295, tp: null, lots: 1, lotsGiven: false },
  });
}
{
  const r = parseTradeCommand("sell USDJPY 150.00 SL 150.20 lots 0.5");
  ok("sell with size", r, {
    ok: true,
    value: { symbol: "USDJPY", direction: "sell", entry: 150, sl: 150.2, tp: null, lots: 0.5, lotsGiven: true },
  });
}
{
  const r = parseTradeCommand("short gbp/usd entry 1.3200 sl 1.3250 tp 1.3100");
  ok("slash symbol, keyword order", r, {
    ok: true,
    value: { symbol: "GBPUSD", direction: "sell", entry: 1.32, sl: 1.325, tp: 1.31, lots: 1, lotsGiven: false },
  });
}
fails("no prices", parseTradeCommand("long EURUSD"));
fails("not a trade", parseTradeCommand("hello there"));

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

console.log("");
if (failures > 0) {
  console.log(`${failures} check(s) failed.`);
  process.exit(1);
}
console.log("All parser checks passed.");
