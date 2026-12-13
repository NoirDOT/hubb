// Check the week-in-review template: the numbers land in the right lines.
// Run: npx tsx scripts/check-week-review.ts
import { fmtR, mondayOf, weekReviewText, type WeekReviewStats } from "../src/lib/edgelog/week-review";

let failed = 0;
function ok(name: string, cond: boolean) {
  if (cond) {
    console.log(`  ✓ ${name}`);
  } else {
    console.log(`  ✗ ${name}`);
    failed++;
  }
}

// Monday of the week that holds the date. 2026-12-11 is a Friday.
const fri = new Date("2026-12-11T16:00:00Z");
ok("Friday week starts Monday 2026-12-07", mondayOf(fri).toISOString().slice(0, 10) === "2026-12-07");
const sun = new Date("2026-12-13T23:59:00Z");
ok("Sunday stays in the same week", mondayOf(sun).toISOString().slice(0, 10) === "2026-12-07");
const mon = new Date("2026-12-07T00:00:00Z");
ok("Monday maps to itself", mondayOf(mon).toISOString().slice(0, 10) === "2026-12-07");
const nextMon = new Date("2026-12-14T00:01:00Z");
ok("Next Monday starts a new week", mondayOf(nextMon).toISOString().slice(0, 10) === "2026-12-14");

ok("R format keeps the sign", fmtR(1.234) === "+1.23R" && fmtR(-1) === "-1.00R");
ok("R format shows a dash for no R", fmtR(null) === "—");

const stats: WeekReviewStats = {
  from: "2026-12-07",
  to: "2026-12-13",
  trades: 3,
  wins: 1,
  losses: 2,
  totalR: -1.2,
  graded: 2,
  rulesBroken: 1,
  forced: 1,
  forcedR: -0.5,
  lines: [
    { id: "t1", ticket: 1, label: "EURUSD long", r: -1, forced: false, plan: false, error: null },
    { id: "t2", ticket: 2, label: "JP225 sell", r: -0.7, forced: true, plan: null, error: "closed early" },
    { id: "t3", ticket: 3, label: "AUDCHF buy", r: 0.5, forced: false, plan: true, error: null },
  ],
  more: 0,
};

const text = weekReviewText(stats);
console.log("\n--- template ---\n" + text + "\n----------------\n");

ok("shows the week", text.includes("2026-12-07 to 2026-12-13"));
ok("shows the trade count", text.includes("Trades taken: *3*"));
ok("shows the total R", text.includes("Total R: *-1.20R*"));
ok("shows wins and losses", text.includes("Wins: 1 · Losses: 2"));
ok("shows rules broken", text.includes("Rules broken: *1* of 2 marked"));
ok("shows forced trades apart", text.includes("Forced trades: 1 (-0.50R)"));
ok("lists each trade", text.includes("1. EURUSD long · -1.00R") && text.includes("2. JP225 sell · -0.70R (forced)"));
ok("asks for the behaviour and the fix", text.includes("*Behaviour:*") && text.includes("*Fix for next week:*"));
ok("says how to save", text.includes("`weekend <your note>`"));

const empty = weekReviewText({
  ...stats,
  trades: 0, wins: 0, losses: 0, totalR: 0, graded: 0, rulesBroken: 0,
  forced: 0, forcedR: 0, lines: [], more: 0,
});
ok("empty week says no trades", empty.includes("_No trades opened this week._"));
ok("empty week says nothing marked", empty.includes("_none marked yet_"));
ok("empty week hides forced line", !empty.includes("Forced trades:"));

const many = weekReviewText({ ...stats, more: 2 });
ok("extra trades are counted", many.includes("_+2 more in the Trade Log._"));

console.log(failed === 0 ? "\nAll week-review checks passed." : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
