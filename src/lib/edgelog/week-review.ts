// ─────────────────────────────────────────────────────────────────────────────
// week-review.ts — the short week-in-review template.
//
// One job: read this week's trades from the journal and fill the template with
// the trade count and the total R. The trader fills the rest (plan followed,
// error, behaviour, fix for next week).
//
// Used by two places:
//   • the bot command `weekend` (asks for it now)
//   • /api/cron/weekend-review (sends it every Friday)
//
// The week starts Monday 00:00 UTC. Trades count by openTime.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db";

const DAY = 86400000;

export interface WeekReviewLine {
  id: string;
  ticket: number;
  label: string;
  r: number | null;
  forced: boolean;
  plan: boolean | null; // plan followed? null = not answered yet
  error: string | null; // what went wrong on this trade
}

export interface WeekReviewStats {
  from: string; // Monday, YYYY-MM-DD
  to: string; // Sunday, YYYY-MM-DD
  trades: number;
  wins: number;
  losses: number;
  totalR: number;
  graded: number; // closed trades marked yes or no
  rulesBroken: number; // closed trades marked "plan not followed"
  forced: number;
  forcedR: number;
  lines: WeekReviewLine[];
  more: number; // lines not shown (list is capped)
}

/** Monday 00:00 UTC of the week that holds `now`. */
export function mondayOf(now: Date): Date {
  const d = new Date(now.getTime());
  d.setUTCHours(0, 0, 0, 0);
  return new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * DAY);
}

export function fmtR(r: number | null | undefined): string {
  if (r == null) return "—";
  return `${r > 0 ? "+" : ""}${r.toFixed(2)}R`;
}

/** Read this week's trades and add up the numbers. */
export async function getWeekReview(now: Date = new Date()): Promise<WeekReviewStats> {
  const monday = mondayOf(now);
  const sunday = new Date(monday.getTime() + 6 * DAY);

  const trades = await db.trade.findMany({
    where: { openTime: { gte: monday } },
    orderBy: { openTime: "asc" },
    select: {
      id: true,
      ticket: true,
      symbol: true,
      direction: true,
      status: true,
      rMultiple: true,
      netProfit: true,
      forced: true,
      executedAsWritten: true,
      deviations: true,
    },
  });

  const closed = trades.filter((t) => t.status === "closed");
  const totalR = closed.reduce((s, t) => s + (t.rMultiple ?? 0), 0);
  const wins = closed.filter((t) => (t.netProfit ?? 0) > 0).length;
  const losses = closed.filter((t) => (t.netProfit ?? 0) < 0).length;
  const graded = closed.filter((t) => t.executedAsWritten != null).length;
  const rulesBroken = closed.filter((t) => t.executedAsWritten === false).length;
  const forcedTrades = trades.filter((t) => t.forced);

  const lines: WeekReviewLine[] = trades.slice(0, 6).map((t) => ({
    id: t.id,
    ticket: t.ticket,
    label: `${t.symbol} ${t.direction}`,
    r: t.rMultiple,
    forced: t.forced,
    plan: t.executedAsWritten,
    error: t.deviations,
  }));

  return {
    from: monday.toISOString().slice(0, 10),
    to: sunday.toISOString().slice(0, 10),
    trades: trades.length,
    wins,
    losses,
    totalR,
    graded,
    rulesBroken,
    forced: forcedTrades.length,
    forcedR: forcedTrades.reduce((s, t) => s + (t.rMultiple ?? 0), 0),
    lines,
    more: Math.max(0, trades.length - lines.length),
  };
}

/** The template, with this week's count and R already filled in. */
export function weekReviewText(s: WeekReviewStats): string {
  const out: string[] = [];
  out.push(`*Week in review — ${s.from} to ${s.to}*`);
  out.push(`Trades taken: *${s.trades}* · planned: _?_`);
  out.push(`Total R: *${fmtR(s.totalR)}*`);
  out.push(`Wins: ${s.wins} · Losses: ${s.losses}`);
  out.push(
    s.graded > 0
      ? `Rules broken: *${s.rulesBroken}* of ${s.graded} marked`
      : `Rules broken: _none marked yet_`
  );
  if (s.forced > 0) out.push(`Forced trades: ${s.forced} (${fmtR(s.forcedR)})`);
  out.push(``);

  if (s.lines.length) {
    out.push(`*Was the plan followed?*`);
    s.lines.forEach((l, i) => {
      out.push(`${i + 1}. ${l.label} · ${fmtR(l.r)}${l.forced ? " (forced)" : ""} — Yes / No · Error: _?_`);
    });
    if (s.more > 0) out.push(`_+${s.more} more in the Trade Log._`);
  } else {
    out.push(`_No trades opened this week._`);
  }

  out.push(``);
  out.push(`*Behaviour:* _the one pattern I saw most_`);
  out.push(`*Fix for next week:* _one rule, with a clear check_`);
  out.push(``);
  out.push(`Save it: \`weekend <your note>\``);
  return out.join("\n");
}

/** Read the week and build the message in one call. */
export async function buildWeekReview(now: Date = new Date()): Promise<string> {
  return weekReviewText(await getWeekReview(now));
}
