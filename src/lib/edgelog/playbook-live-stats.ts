// ─────────────────────────────────────────────────────────────────────────────
// playbook-live-stats.ts — the numbers for the trades you are taking now.
//
// The 687-chart workbook is the tested baseline. This file is the other half:
// it reads the closed trades linked to one playbook and answers "how is this
// strategy doing right now".
//
// Pure: no database, no clock. The caller passes the trades.
// ─────────────────────────────────────────────────────────────────────────────

export interface LiveTradeInput {
  symbol: string;
  direction: string;
  session?: string | null;
  netProfit?: number | null;
  rMultiple?: number | null;
  closeTime?: Date | string | null;
  openTime?: Date | string;
}

export interface LiveGroup {
  key: string;
  trades: number;
  winRatePct: number;
  totalR: number;
}

export interface LiveStats {
  trades: number;
  wins: number;
  losses: number;
  breakeven: number;
  winRatePct: number;
  /** Trades that carry an R multiple. The R numbers use only these. */
  scoredTrades: number;
  totalR: number;
  avgR: number;
  avgWinR: number | null;
  avgLossR: number | null;
  maxLossStreak: number;
  bySession: LiveGroup[];
  bySymbol: LiveGroup[];
  long: { trades: number; winRatePct: number; totalR: number };
  short: { trades: number; winRatePct: number; totalR: number };
  firstTrade: string | null;
  lastTrade: string | null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const round1 = (n: number) => Math.round(n * 10) / 10;

function group(trades: LiveTradeInput[], keyOf: (t: LiveTradeInput) => string): LiveGroup[] {
  const map = new Map<string, LiveTradeInput[]>();
  for (const t of trades) {
    const k = keyOf(t) || "—";
    const list = map.get(k) ?? [];
    list.push(t);
    map.set(k, list);
  }
  return [...map.entries()]
    .map(([key, list]) => {
      const wins = list.filter((t) => (t.netProfit ?? 0) > 0).length;
      const totalR = list.reduce((s, t) => s + (t.rMultiple ?? 0), 0);
      return {
        key,
        trades: list.length,
        winRatePct: list.length ? round1((wins / list.length) * 100) : 0,
        totalR: round2(totalR),
      };
    })
    .sort((a, b) => b.totalR - a.totalR);
}

function side(trades: LiveTradeInput[], dir: "buy" | "sell") {
  const list = trades.filter((t) =>
    dir === "buy" ? t.direction === "buy" : t.direction === "sell"
  );
  const wins = list.filter((t) => (t.netProfit ?? 0) > 0).length;
  return {
    trades: list.length,
    winRatePct: list.length ? round1((wins / list.length) * 100) : 0,
    totalR: round2(list.reduce((s, t) => s + (t.rMultiple ?? 0), 0)),
  };
}

export function buildLiveStats(trades: LiveTradeInput[]): LiveStats {
  const wins = trades.filter((t) => (t.netProfit ?? 0) > 0);
  const losses = trades.filter((t) => (t.netProfit ?? 0) < 0);
  const breakeven = trades.length - wins.length - losses.length;

  const scored = trades.filter((t) => t.rMultiple != null);
  const totalR = scored.reduce((s, t) => s + (t.rMultiple ?? 0), 0);

  const winRs = wins.map((t) => t.rMultiple).filter((r): r is number => r != null);
  const lossRs = losses.map((t) => t.rMultiple).filter((r): r is number => r != null);

  // Longest run of losing trades, in the order the trades closed.
  const ordered = [...trades].sort((a, b) => {
    const at = new Date(a.closeTime ?? a.openTime ?? 0).getTime();
    const bt = new Date(b.closeTime ?? b.openTime ?? 0).getTime();
    return at - bt;
  });
  let streak = 0;
  let maxStreak = 0;
  for (const t of ordered) {
    if ((t.netProfit ?? 0) < 0) {
      streak += 1;
      maxStreak = Math.max(maxStreak, streak);
    } else {
      streak = 0;
    }
  }

  const times = ordered
    .map((t) => new Date(t.closeTime ?? t.openTime ?? 0).getTime())
    .filter((n) => isFinite(n) && n > 0);

  return {
    trades: trades.length,
    wins: wins.length,
    losses: losses.length,
    breakeven,
    winRatePct: trades.length ? round1((wins.length / trades.length) * 100) : 0,
    scoredTrades: scored.length,
    totalR: round2(totalR),
    avgR: scored.length ? round2(totalR / scored.length) : 0,
    avgWinR: winRs.length ? round2(winRs.reduce((a, b) => a + b, 0) / winRs.length) : null,
    avgLossR: lossRs.length ? round2(lossRs.reduce((a, b) => a + b, 0) / lossRs.length) : null,
    maxLossStreak: maxStreak,
    bySession: group(scored, (t) => t.session ?? "—"),
    bySymbol: group(scored, (t) => t.symbol),
    long: side(scored, "buy"),
    short: side(scored, "sell"),
    firstTrade: times.length ? new Date(Math.min(...times)).toISOString() : null,
    lastTrade: times.length ? new Date(Math.max(...times)).toISOString() : null,
  };
}
