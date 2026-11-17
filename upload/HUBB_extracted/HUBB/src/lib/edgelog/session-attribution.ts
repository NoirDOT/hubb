// ─── Session Liquidity Window Attribution ───────────────────────────────────
//
// ICT-style "kill zone" attribution: each trade is bucketed into one of five
// liquidity windows by the UTC hour:minute of its entry time, and we report
// per-session stats (count, win rate, avg R-multiple, total P&L, avg hold
// time) plus a best/worst identification.
//
// Kill zones (UTC):
//   • London Open   — 07:00 to 10:00   (London liquidity sweep window)
//   • NY Open       — 12:30 to 15:30   (US equity open + macro data window)
//   • London Close  — 15:30 to 17:00   (London session close, sweep risk)
//   • Asia Session  — 00:00 to 06:00   (Tokyo / Sydney range)
//   • Off-hours     — everything else  (low-liquidity gaps)
//
// Overlap handling: the spec lists NY Open as 12:30-15:30 and London Close
// as 15:00-17:00, which overlap between 15:00-15:30. We resolve overlaps in
// the priority order listed above — so a 15:15 entry counts as NY Open, a
// 15:45 entry counts as London Close. This matches how ICT traders actually
// label their sessions (the 15:00-15:30 window is the final liquidity grab
// of the NY morning session).
//
// The function is PURE — takes trades and returns the result. No DB access.

// ── Public types ────────────────────────────────────────────────────────────

export interface SessionTrade {
  id: string;
  openTime: Date | string;
  closeTime: Date | string | null;
  status: string;
  netProfit: number | null;
  rMultiple: number | null;
}

export interface SessionStats {
  /** Human-readable session name. */
  name: string;
  /** "07:00-10:00 UTC" etc. */
  startUtc: string;
  /** "10:00 UTC" etc. (the end of the window). */
  endUtc: string;
  /** Number of trades entered in this session. */
  trades: number;
  /** Win rate (0-100). */
  winRate: number;
  /** Average R-multiple (0 when no trades have an rMultiple). */
  avgR: number;
  /** Total P&L across trades in this session (sum of netProfit). */
  pnl: number;
  /** Average hold time in minutes. */
  avgHoldMins: number;
}

export interface SessionResult {
  /** Per-session stats (one row per kill zone, always present even with 0 trades). */
  sessions: SessionStats[];
  /** Name of the best-performing session (highest avgR with ≥3 trades). */
  best: string;
  /** Name of the worst-performing session (lowest avgR with ≥3 trades). */
  worst: string;
  /** Sessions with negative expectancy (avgR < 0). */
  negativeExpectancy: string[];
  summary: string;
}

// ── Kill-zone definitions ───────────────────────────────────────────────────

interface KillZone {
  name: string;
  startUtc: string;
  endUtc: string;
  /** Inclusive start minute-of-day (UTC). */
  startMin: number;
  /** Exclusive end minute-of-day (UTC). */
  endMin: number;
}

const KILL_ZONES: KillZone[] = [
  {
    name: "London Open",
    startUtc: "07:00",
    endUtc: "10:00 UTC",
    startMin: 7 * 60,
    endMin: 10 * 60,
  },
  {
    name: "NY Open",
    startUtc: "12:30",
    endUtc: "15:30 UTC",
    startMin: 12 * 60 + 30,
    endMin: 15 * 60 + 30,
  },
  {
    name: "London Close",
    startUtc: "15:30",
    endUtc: "17:00 UTC",
    startMin: 15 * 60 + 30,
    endMin: 17 * 60,
  },
  {
    name: "Asia Session",
    startUtc: "00:00",
    endUtc: "06:00 UTC",
    startMin: 0,
    endMin: 6 * 60,
  },
];

const OFF_HOURS_NAME = "Off-hours";
const OFF_HOURS_LABEL = "Off-hours (low liquidity)";

// ── Helpers ────────────────────────────────────────────────────────────────

/**
 * Resolve a Date to its minute-of-day in UTC.
 * Returns −1 for invalid dates.
 */
function minuteOfDayUtc(d: Date): number {
  const t = d.getTime();
  if (!Number.isFinite(t)) return -1;
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

/**
 * Determine which kill zone a UTC minute-of-day falls into.
 * Priority order: London Open → NY Open → London Close → Asia → Off-hours.
 *
 * (NY Open wins over London Close for the 15:00-15:30 overlap.)
 */
function sessionForMinute(min: number): string {
  if (min < 0) return OFF_HOURS_NAME;
  for (const z of KILL_ZONES) {
    if (min >= z.startMin && min < z.endMin) return z.name;
  }
  return OFF_HOURS_NAME;
}

function isWin(t: SessionTrade): boolean {
  if (t.status !== "closed") return false;
  if (t.netProfit != null && Number.isFinite(t.netProfit)) return t.netProfit > 0;
  if (t.rMultiple != null && Number.isFinite(t.rMultiple)) return t.rMultiple > 0;
  return false;
}

function avg(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((s, v) => s + v, 0) / values.length;
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

// ── Public function ─────────────────────────────────────────────────────────

/**
 * Attribute each closed trade to its entry-time kill zone and compute
 * per-session stats.
 *
 * The function never throws — invalid trade open/close times are silently
 * dropped from the stats (counted in `summary` as skipped).
 *
 * `best` / `worst` are only set when at least one session has ≥3 trades
 * (otherwise the comparison is too noisy). When no session has 3+ trades,
 * `best` / `worst` are empty strings and the summary notes the low sample size.
 */
export function attributeBySession(trades: SessionTrade[]): SessionResult {
  // Initialize all sessions with zero stats so the UI can render them
  // consistently even when no trades fall in a given zone.
  const sessionMap = new Map<string, SessionStats>();
  for (const z of KILL_ZONES) {
    sessionMap.set(z.name, {
      name: z.name,
      startUtc: z.startUtc,
      endUtc: z.endUtc,
      trades: 0,
      winRate: 0,
      avgR: 0,
      pnl: 0,
      avgHoldMins: 0,
    });
  }
  sessionMap.set(OFF_HOURS_NAME, {
    name: OFF_HOURS_LABEL,
    startUtc: "—",
    endUtc: "—",
    trades: 0,
    winRate: 0,
    avgR: 0,
    pnl: 0,
    avgHoldMins: 0,
  });

  let skipped = 0;

  for (const t of trades) {
    if (t.status !== "closed") continue;
    if (t.closeTime == null) {
      skipped++;
      continue;
    }

    const openMs = new Date(t.openTime).getTime();
    const closeMs = new Date(t.closeTime).getTime();
    if (!Number.isFinite(openMs) || !Number.isFinite(closeMs)) {
      skipped++;
      continue;
    }

    const openDate = new Date(openMs);
    const min = minuteOfDayUtc(openDate);
    if (min < 0) {
      skipped++;
      continue;
    }

    const sessionName = sessionForMinute(min);
    const stats = sessionMap.get(sessionName);
    if (!stats) {
      skipped++;
      continue;
    }

    // For accumulating per-session stats, we need a mutable accumulator. We
    // rebuild the stats object on each push to keep the type immutable.
    const wins = isWin(t) ? 1 : 0;
    const r = t.rMultiple != null && Number.isFinite(t.rMultiple) ? t.rMultiple : 0;
    const pnl = t.netProfit != null && Number.isFinite(t.netProfit) ? t.netProfit : 0;
    const holdMins = Math.max(0, (closeMs - openMs) / 60000);

    const newTrades = stats.trades + 1;
    const newWins = Math.round((stats.winRate / 100) * stats.trades) + wins;
    const newR = (stats.avgR * stats.trades + r) / newTrades;
    const newPnl = stats.pnl + pnl;
    const newHoldMins = (stats.avgHoldMins * stats.trades + holdMins) / newTrades;

    sessionMap.set(sessionName, {
      ...stats,
      trades: newTrades,
      winRate: (newWins / newTrades) * 100,
      avgR: newR,
      pnl: newPnl,
      avgHoldMins: newHoldMins,
    });
  }

  // Round for display + build the ordered array (kill zones first, off-hours last).
  const sessions: SessionStats[] = [
    ...KILL_ZONES.map((z) => sessionMap.get(z.name)!),
    sessionMap.get(OFF_HOURS_NAME)!,
  ].map((s) => ({
    ...s,
    winRate: round1(s.winRate),
    avgR: round1(s.avgR),
    pnl: round1(s.pnl),
    avgHoldMins: round1(s.avgHoldMins),
  }));

  // Best / worst — only consider sessions with ≥3 trades.
  const sampled = sessions.filter((s) => s.trades >= 3);
  let best = "";
  let worst = "";
  if (sampled.length > 0) {
    const sortedByR = [...sampled].sort((a, b) => b.avgR - a.avgR);
    best = sortedByR[0].name;
    worst = sortedByR[sortedByR.length - 1].name;
  }

  // Sessions with negative expectancy.
  const negativeExpectancy = sampled
    .filter((s) => s.avgR < 0)
    .map((s) => s.name);

  const summary = buildSummary({
    sessions,
    best,
    worst,
    negativeExpectancy,
    skipped,
    sampledCount: sampled.length,
  });

  return { sessions, best, worst, negativeExpectancy, summary };
}

// ── Summary builder ──────────────────────────────────────────────────────────

interface SummaryInput {
  sessions: SessionStats[];
  best: string;
  worst: string;
  negativeExpectancy: string[];
  skipped: number;
  sampledCount: number;
}

function buildSummary(s: SummaryInput): string {
  const totalTrades = s.sessions.reduce((sum, x) => sum + x.trades, 0);

  if (totalTrades === 0) {
    return "No closed trades to attribute. Import trades or wait for more activity.";
  }

  const parts: string[] = [];

  if (s.best && s.worst && s.best !== s.worst) {
    const bestS = s.sessions.find((x) => x.name === s.best);
    const worstS = s.sessions.find((x) => x.name === s.worst);
    if (bestS && worstS) {
      parts.push(
        `Your best session is "${s.best}" (${bestS.avgR >= 0 ? "+" : ""}${bestS.avgR}R avg across ${bestS.trades} trades); ` +
          `your worst is "${s.worst}" (${worstS.avgR >= 0 ? "+" : ""}${worstS.avgR}R avg across ${worstS.trades} trades). ` +
          `Consider focusing your A+ setups in "${s.best}" and either skipping "${s.worst}" or scaling down position size there.`
      );
    }
  } else {
    parts.push(
      `Sample size too small to pick a clear best/worst — need ≥3 trades per session. Currently ${totalTrades} trade(s) distributed across ${s.sessions.filter((x) => x.trades > 0).length} session(s).`
    );
  }

  if (s.negativeExpectancy.length > 0) {
    parts.push(
      `${s.negativeExpectancy.length} session(s) have negative R-expectancy: ${s.negativeExpectancy.join(", ")}. ` +
        `These sessions are dragging your overall expectancy — either refine your entry criteria or avoid trading them.`
    );
  }

  // Off-hours signal.
  const off = s.sessions.find((x) => x.name.startsWith("Off-hours"));
  if (off && off.trades > 0) {
    parts.push(
      `${off.trades} trade(s) were entered during off-hours (low-liquidity gaps). These typically have lower win rates and wider spreads — consider restricting entries to defined kill zones.`
    );
  }

  if (s.skipped > 0) {
    parts.push(
      `${s.skipped} trade(s) had invalid open/close timestamps and were excluded from session attribution.`
    );
  }

  return parts.join(" ");
}
