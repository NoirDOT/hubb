/**
 * EdgeLog sample-data seeder
 *
 * Generates a realistic set of demo trades, playbooks, and notes for the
 * EdgeLog workspace, so the empty-state UX can show real-looking data
 * instead of "No trades imported".
 *
 * This is a lighter-weight alternative to scripts/seed-trading-journal.ts
 * (which generates 325 trades via a standalone PrismaClient process). The
 * goal here is to give the user a one-click "Seed sample data" button on
 * the empty Trade Log that drops ~60 trades, 4 playbooks, and 3 notes into
 * the DB so they can explore the journaling UX without running a CLI script.
 *
 * Idempotent: checks if any trades/playbooks already exist and bails early.
 */
import { db } from "@/lib/db";

interface SeedResult {
  tradesCreated: number;
  playbooksCreated: number;
  notesCreated: number;
  alreadySeeded: boolean;
  message: string;
}

const SYMBOLS = [
  { sym: "EURUSD", vol: 0.0085, pip: 10, avgLots: 0.85 },
  { sym: "GBPUSD", vol: 0.011, pip: 10, avgLots: 0.7 },
  { sym: "USDJPY", vol: 0.7, pip: 9.1, avgLots: 0.6 },
  { sym: "XAUUSD", vol: 14, pip: 1, avgLots: 0.3 },
  { sym: "US30", vol: 110, pip: 1, avgLots: 0.4 },
  { sym: "NAS100", vol: 65, pip: 1, avgLots: 0.5 },
  { sym: "BTCUSD", vol: 380, pip: 1, avgLots: 0.12 },
];

const SESSIONS = ["London", "New York", "Asia", "Sydney"];

const PLAYBOOKS = [
  {
    name: "OTE Resonance",
    description:
      "ICT Optimal Trade Entry - 62-79% Fibonacci retracement aligned with premium/discount array and killzone liquidity sweep.",
    rules:
      "1. Identify HTF bias (4H/1H)\n2. Wait for liquidity sweep at killzone open\n3. Mark OTE 62-79% retracement\n4. Confirm with displacement candle\n5. Enter on lower timeframe confirmation (1m/5m)\n6. Stop above sweep high/low\n7. Target opposing liquidity pool",
    category: "ICT",
    color: "#00e5a0",
  },
  {
    name: "Silver Bullet",
    description:
      "ICT Silver Bullet setup during 10-11 AM EST (equity open) or 2-3 PM EST (afternoon session) - 1 hour window for institutional draw on liquidity.",
    rules:
      "1. Confirm HTF narrative\n2. Wait for Silver Bullet window (10-11am / 2-3pm EST)\n3. Look for FVG formation\n4. Enter on FVG mitigation with displacement\n5. 1:3 minimum RR\n6. Stop beyond FVG origin",
    category: "ICT",
    color: "#7c5cff",
  },
  {
    name: "Judas Swing",
    description:
      "ICT Judas Swing - false move during the first hour of session that creates liquidity for the true move in opposite direction.",
    rules:
      "1. Mark session open range\n2. Identify opposing draw on liquidity\n3. Wait for false move (Judas) into opposing liquidity\n4. Enter on reversal displacement\n5. Target true draw on liquidity\n6. Tight stop beyond Judas high/low",
    category: "ICT",
    color: "#ff6b6b",
  },
  {
    name: "London Breakout",
    description:
      "Classic London open breakout with liquidity sweep - fade the initial move when it sweeps Asian session range.",
    rules:
      "1. Mark Asian session range (high/low)\n2. Wait for London open spike above/below range\n3. Confirm sweep with reversal candle\n4. Enter on retest of range\n5. Stop beyond sweep wick\n6. Target next liquidity pool",
    category: "Breakout",
    color: "#ffb627",
  },
];

const EMOTIONS = ["Focused", "Confident", "Patient", "Anxious", "Revenge", "FOMO", "Tilt", "Calm"];

// Deterministic pseudo-random so two seed runs produce the same data shape
// (helps debugging + makes the seed reproducible).
let _seed = 42;
function rng(): number {
  _seed = (_seed * 1103515245 + 12345) & 0x7fffffff;
  return _seed / 0x7fffffff;
}
function pick<T>(arr: T[]): T {
  return arr[Math.floor(rng() * arr.length)];
}

function gaussian(mean: number, std: number): number {
  const u = 1 - rng();
  const v = rng();
  return mean + std * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export async function seedSampleTrades(): Promise<SeedResult> {
  // Idempotency: if trades or playbooks already exist, bail.
  const [tradeCount, playbookCount, noteCount] = await Promise.all([
    db.trade.count(),
    db.playbook.count(),
    db.note.count(),
  ]);

  if (tradeCount > 0 || playbookCount > 0 || noteCount > 0) {
    return {
      tradesCreated: 0,
      playbooksCreated: 0,
      notesCreated: 0,
      alreadySeeded: true,
      message: `EdgeLog already has data (${tradeCount} trades, ${playbookCount} playbooks, ${noteCount} notes) - nothing to seed.`,
    };
  }

  // 1. Create playbooks
  const playbooks = await Promise.all(
    PLAYBOOKS.map((p) =>
      db.playbook.create({
        data: {
          name: p.name,
          description: p.description,
          rules: p.rules,
          category: p.category,
          color: p.color,
        },
      })
    )
  );

  // 2. Generate 60 trades across the last 30 days
  const TRADES_TO_GENERATE = 60;
  const trades: Array<{
    ticket: number;
    symbol: string;
    direction: string;
    lots: number;
    openPrice: number;
    closePrice: number | null;
    sl: number | null;
    tp: number | null;
    profit: number | null;
    commission: number;
    swap: number;
    netProfit: number | null;
    rMultiple: number | null;
    openTime: Date;
    closeTime: Date | null;
    status: string;
    session: string | null;
    notes: string;
    setup: string | null;
    playbookId: string | null;
    emotion: string | null;
    mistakes: string | null;
    rating: number | null;
  }> = [];

  const now = Date.now();
  let ticket = 100001;

  for (let i = 0; i < TRADES_TO_GENERATE; i++) {
    const sym = pick(SYMBOLS);
    const direction = rng() > 0.45 ? "buy" : "sell";
    const lots = Number((sym.avgLots * (0.5 + rng())).toFixed(2));
    const session = pick(SESSIONS);

    // Open time: spread across last 30 days, weighted toward recent
    const daysAgo = Math.floor(rng() * 30);
    const openTime = new Date(now - daysAgo * 86400_000 - Math.floor(rng() * 86400_000));

    // Price simulation
    const basePrice = sym.vol * (10 + rng() * 5);
    const openPrice = Number(basePrice.toFixed(5));
    const slPips = 8 + Math.floor(rng() * 12);
    const tpPips = 15 + Math.floor(rng() * 25);
    const priceMovePips = gaussian(0, slPips * 0.8);

    let profitPips: number;
    let isWin: boolean;

    // 55% win rate
    if (rng() < 0.55) {
      profitPips = Math.abs(priceMovePips);
      isWin = true;
    } else {
      profitPips = -Math.abs(priceMovePips);
      isWin = false;
    }

    const closePrice = direction === "buy"
      ? Number((openPrice + profitPips * sym.vol * 0.001).toFixed(5))
      : Number((openPrice - profitPips * sym.vol * 0.001).toFixed(5));

    const profit = Number((profitPips * sym.pip * lots).toFixed(2));
    const commission = Number((-lots * 7).toFixed(2));
    const swap = Number((-lots * 0.5 * rng()).toFixed(2));
    const netProfit = Number((profit + commission + swap).toFixed(2));
    const risk = slPips * sym.pip * lots;
    const rMultiple = risk > 0 ? Number((netProfit / risk).toFixed(2)) : null;

    const durationMin = 15 + Math.floor(rng() * 480);
    const closeTime = new Date(openTime.getTime() + durationMin * 60_000);

    const playbook = rng() > 0.3 ? pick(playbooks) : null;
    const emotion = rng() > 0.2 ? pick(EMOTIONS) : null;
    const rating = isWin ? 3 + Math.floor(rng() * 3) : 1 + Math.floor(rng() * 3);

    trades.push({
      ticket: ticket++,
      symbol: sym.sym,
      direction,
      lots,
      openPrice,
      closePrice,
      sl: Number((openPrice - slPips * sym.vol * 0.001 * (direction === "buy" ? 1 : -1)).toFixed(5)),
      tp: Number((openPrice + tpPips * sym.vol * 0.001 * (direction === "buy" ? 1 : -1)).toFixed(5)),
      profit,
      commission,
      swap,
      netProfit,
      rMultiple,
      openTime,
      closeTime,
      status: "closed",
      session,
      notes: isWin ? "" : "Took the trade against HTF bias. Should have waited for confirmation.",
      setup: playbook?.name ?? null,
      playbookId: playbook?.id ?? null,
      emotion,
      mistakes: !isWin && rng() > 0.5 ? "Chased entry, no confirmation" : null,
      rating,
    });
  }

  // Sort by openTime ascending so the journal reads chronologically
  trades.sort((a, b) => a.openTime.getTime() - b.openTime.getTime());

  await db.trade.createMany({
    data: trades.map((t) => ({
      ...t,
      openTime: t.openTime,
      closeTime: t.closeTime,
    })),
  });

  // 3. Create a few notes
  const notes = [
    {
      title: "Weekly review - ICT setups review",
      content:
        "Good week overall. OTE setups in London killzone hit at 64% win rate. Need to be more selective on NY Silver Bullet - took 3 against HTF bias and gave back gains.\n\nKey takeaway: HTF bias is non-negotiable. If 4H trend is bearish, only look for short setups in killzones.",
      tags: "weekly,review,ict",
      color: "#00e5a0",
    },
    {
      title: "Risk management - sizing adjustment",
      content:
        "Moving from fixed 1% risk to dynamic sizing based on killzone confidence. A+ setups in London killzone = 1.5%, B setups = 0.75%, NY Silver Bullet = 0.5%.\n\nMax daily drawdown stays at 3%. Walk away after 2 consecutive losses.",
      tags: "risk,sizing,rules",
      color: "#7c5cff",
    },
    {
      title: "Trade plan - Q4 macro",
      content:
        "Watching DXY for regime shift. If we lose 100 support, expect USDJPY to test 145. Long EURUSD on pullbacks to 1.0850 with stop below 1.0820.\n\nGold remains bid while real yields are negative. Holding long bias on XAUUSD dips.",
      tags: "macro,plan,q4",
      color: "#ffb627",
    },
  ];

  await db.note.createMany({ data: notes });

  return {
    tradesCreated: TRADES_TO_GENERATE,
    playbooksCreated: playbooks.length,
    notesCreated: notes.length,
    alreadySeeded: false,
    message: `Seeded ${TRADES_TO_GENERATE} trades, ${playbooks.length} playbooks, and ${notes.length} notes.`,
  };
}
