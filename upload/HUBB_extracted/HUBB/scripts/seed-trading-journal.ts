/**
 * Seed script — generates 325 realistic demo trades for EdgeLog
 * Inspired by ICT/SMC trading style with realistic P&L distribution
 */
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();

const SYMBOLS = [
  { sym: "EURUSD", vol: 0.0085, pip: 10, avgLots: 0.85 },
  { sym: "GBPUSD", vol: 0.011, pip: 10, avgLots: 0.7 },
  { sym: "USDJPY", vol: 0.7, pip: 9.1, avgLots: 0.6 },
  { sym: "XAUUSD", vol: 14, pip: 1, avgLots: 0.3 },
  { sym: "US30", vol: 110, pip: 1, avgLots: 0.4 },
  { sym: "NAS100", vol: 65, pip: 1, avgLots: 0.5 },
  { sym: "SPX500", vol: 18, pip: 1, avgLots: 0.6 },
  { sym: "BTCUSD", vol: 380, pip: 1, avgLots: 0.12 },
];

const SESSIONS = ["London", "New York", "Asia", "Sydney"];
const SESSION_HOURS: Record<string, [number, number]> = {
  London: [7, 16],
  "New York": [13, 22],
  Asia: [23, 8],
  Sydney: [21, 6],
};

const PLAYBOOKS = [
  {
    name: "OTE Resonance",
    description:
      "ICT Optimal Trade Entry — 62-79% Fibonacci retracement aligned with premium/discount array and killzone liquidity sweep.",
    rules:
      "1. Identify HTF bias (4H/1H)\n2. Wait for liquidity sweep at killzone open\n3. Mark OTE 62-79% retracement\n4. Confirm with displacement candle\n5. Enter on lower timeframe confirmation (1m/5m)\n6. Stop above sweep high/low\n7. Target opposing liquidity pool",
    category: "ICT",
    color: "#00e5a0",
  },
  {
    name: "Silver Bullet",
    description:
      "ICT Silver Bullet setup during 10-11 AM EST (equity open) or 2-3 PM EST (afternoon session) — 1 hour window for institutional draw on liquidity.",
    rules:
      "1. Confirm HTF narrative\n2. Wait for Silver Bullet window (10-11am / 2-3pm EST)\n3. Look for FVG formation\n4. Enter on FVG mitigation with displacement\n5. 1:3 minimum RR\n6. Stop beyond FVG origin",
    category: "ICT",
    color: "#7c5cff",
  },
  {
    name: "Judas Swing",
    description:
      "ICT Judas Swing — false move during the first hour of session that creates liquidity for the true move in opposite direction.",
    rules:
      "1. Mark session open range\n2. Identify opposing draw on liquidity\n3. Wait for false move (Judas) into opposing liquidity\n4. Enter on reversal displacement\n5. Target true draw on liquidity\n6. Tight stop beyond Judas high/low",
    category: "ICT",
    color: "#ff6b6b",
  },
  {
    name: "London Breakout",
    description:
      "Classic London open breakout with liquidity sweep — fade the initial move when it sweeps Asian session range.",
    rules:
      "1. Mark Asian session range (high/low)\n2. Wait for London open spike above/below range\n3. Confirm sweep with reversal candle\n4. Enter on retest of range\n5. Stop beyond sweep wick\n6. Target next liquidity pool",
    category: "Breakout",
    color: "#ffb627",
  },
  {
    name: "NY Reversal",
    description:
      "Reversal setup at NY open when London directional bias fails — typically 8:30-10:00 AM EST news-driven reversal.",
    rules:
      "1. Identify London session direction\n2. Wait for NY open (8:30 AM EST)\n3. Look for failed continuation / reversal pattern\n4. Enter on 5m confirmation candle\n5. Stop beyond London session high/low\n6. Target London session opposing extreme",
    category: "Reversal",
    color: "#4ecdc4",
  },
];

const EMOTIONS = [
  { name: "Focused", weight: 0.32 },
  { name: "Confident", weight: 0.18 },
  { name: "Patient", weight: 0.15 },
  { name: "Anxious", weight: 0.1 },
  { name: "Revenge", weight: 0.08 },
  { name: "FOMO", weight: 0.07 },
  { name: "Tilt", weight: 0.05 },
  { name: "Calm", weight: 0.05 },
];

const TAG_POOL = [
  "breakout",
  "pullback",
  "news",
  "trend",
  "counter-trend",
  "scalp",
  "swing",
  "high-impact",
  "draw-on-liquidity",
  "fqg-fill",
  "premium",
  "discount",
  "killzone",
  "htf-confluence",
];

const MISTAKES = [
  "Entered too early without confirmation",
  "Moved stop loss too quickly",
  "Took profit too early",
  "Oversized position",
  "Traded against HTF bias",
  "Entered without waiting for FVG mitigation",
  "Chased entry instead of waiting for pullback",
  "Ignored session timing",
  "",
  "",
  "",
];

function pickWeighted<T extends { weight: number }>(items: T[]): T {
  const total = items.reduce((s, i) => s + i.weight, 0);
  let r = Math.random() * total;
  for (const it of items) {
    r -= it.weight;
    if (r <= 0) return it;
  }
  return items[0];
}

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function pickN<T>(arr: T[], n: number): T[] {
  const shuffled = [...arr].sort(() => Math.random() - 0.5);
  return shuffled.slice(0, n);
}

// Realistic P&L distribution: ~58% win rate, but losers are bigger
// when psychology is bad (revenge, tilt, FOMO)
function generatePnl(emotion: string, lots: number, pipValue: number): { profit: number; rMultiple: number; isWin: boolean } {
  const baseWinRate = emotion === "Tilt" || emotion === "Revenge" ? 0.32 :
                      emotion === "FOMO" || emotion === "Anxious" ? 0.42 :
                      emotion === "Focused" || emotion === "Patient" ? 0.66 :
                      0.55;
  const isWin = Math.random() < baseWinRate;

  if (isWin) {
    // Winners: 1R to 5R, skewed toward 1-2R
    const rMultiple = 0.8 + Math.random() * Math.random() * 4.2;
    const risk = lots * 30; // ~$30 per 0.01 lots at standard SL
    const profit = rMultiple * risk * (0.8 + Math.random() * 0.4);
    return { profit: Math.round(profit * 100) / 100, rMultiple: Math.round(rMultiple * 100) / 100, isWin: true };
  } else {
    // Losers: typically -1R but sometimes worse (oversized, no stop)
    const rMultiple = emotion === "Revenge" || emotion === "Tilt"
      ? -(1.5 + Math.random() * 2.5) // bigger losers when tilted
      : -(0.7 + Math.random() * 0.8);
    const risk = lots * 30;
    const profit = rMultiple * risk * (0.8 + Math.random() * 0.4);
    return { profit: Math.round(profit * 100) / 100, rMultiple: Math.round(rMultiple * 100) / 100, isWin: false };
  }
}

function getSessionForHour(hour: number): string {
  for (const [session, [start, end]] of Object.entries(SESSION_HOURS)) {
    if (start < end) {
      if (hour >= start && hour < end) return session;
    } else {
      // wraps midnight
      if (hour >= start || hour < end) return session;
    }
  }
  return "London";
}

async function main() {
  console.log("Clearing existing data...");
  await db.tradeTag.deleteMany();
  await db.trade.deleteMany();
  await db.playbook.deleteMany();
  await db.note.deleteMany();
  await db.aiSession.deleteMany();

  console.log("Creating playbooks...");
  const playbooks = await Promise.all(PLAYBOOKS.map((p) => db.playbook.create({ data: p })));
  console.log(`Created ${playbooks.length} playbooks`);

  console.log("Generating trades...");
  const startDate = new Date();
  startDate.setMonth(startDate.getMonth() - 5); // 5 months of history
  startDate.setHours(0, 0, 0, 0);

  let ticket = 500000001;
  const trades: any[] = [];
  const TRADE_COUNT = 325;

  // Generate trades clustered on weekdays during session hours
  for (let i = 0; i < TRADE_COUNT; i++) {
    // Distribute over 5 months with a bias toward recent
    const daysAgo = Math.floor(Math.pow(Math.random(), 0.7) * 150);
    const date = new Date(startDate);
    date.setDate(date.getDate() + (150 - daysAgo));

    // Skip weekends mostly
    const dow = date.getDay();
    if ((dow === 0 || dow === 6) && Math.random() < 0.85) {
      // backfill on a weekday instead
      date.setDate(date.getDate() + (dow === 0 ? 1 : 2));
    }

    // Pick session-aware hour
    const session = pick(SESSIONS);
    const [sStart, sEnd] = SESSION_HOURS[session];
    let hour: number;
    if (sStart < sEnd) {
      hour = sStart + Math.floor(Math.random() * (sEnd - sStart));
    } else {
      const range = (24 - sStart) + sEnd;
      const offset = Math.floor(Math.random() * range);
      hour = (sStart + offset) % 24;
    }
    date.setHours(hour, Math.floor(Math.random() * 60), 0, 0);

    const symbol = pick(SYMBOLS);
    const direction = Math.random() < 0.5 ? "buy" : "sell";
    const lots = Math.round((symbol.avgLots * (0.5 + Math.random())) * 100) / 100;

    // Prices
    const basePrice =
      symbol.sym === "BTCUSD" ? 65000 + (Math.random() - 0.5) * 8000 :
      symbol.sym === "XAUUSD" ? 2350 + (Math.random() - 0.5) * 80 :
      symbol.sym === "US30" ? 38500 + (Math.random() - 0.5) * 1200 :
      symbol.sym === "NAS100" ? 18200 + (Math.random() - 0.5) * 800 :
      symbol.sym === "SPX500" ? 5180 + (Math.random() - 0.5) * 100 :
      symbol.sym === "USDJPY" ? 152 + (Math.random() - 0.5) * 3 :
      symbol.sym === "EURUSD" ? 1.085 + (Math.random() - 0.5) * 0.018 :
      1.27 + (Math.random() - 0.5) * 0.022;

    // Hold time: 5min to 8h, with most under 2h
    const holdMinutes = Math.floor(5 + Math.pow(Math.random(), 1.5) * 475);
    const closeTime = new Date(date.getTime() + holdMinutes * 60000);

    const emotion = pickWeighted(EMOTIONS).name;
    const { profit, rMultiple, isWin } = generatePnl(emotion, lots, symbol.pip);

    // Price move proportional to profit
    const priceMove = (profit / lots / symbol.pip) * symbol.vol;
    const closePrice =
      direction === "buy"
        ? basePrice + priceMove
        : basePrice - priceMove;

    const sl = direction === "buy"
      ? basePrice - symbol.vol * 12
      : basePrice + symbol.vol * 12;
    const tp = direction === "buy"
      ? basePrice + symbol.vol * 24
      : basePrice - symbol.vol * 24;

    const playbook = Math.random() < 0.78 ? pick(playbooks) : null;

    // Probability of journaling
    const journaled = Math.random() < 0.72;
    const rating = journaled ? (isWin ? 3 + Math.floor(Math.random() * 3) : 1 + Math.floor(Math.random() * 3)) : null;
    const tags = journaled ? pickN(TAG_POOL, 1 + Math.floor(Math.random() * 3)) : [];
    const mistakes = journaled && !isWin && Math.random() < 0.55 ? pick(MISTAKES) : journaled && Math.random() < 0.15 ? pick(MISTAKES) : "";

    trades.push({
      ticket: ticket++,
      symbol: symbol.sym,
      direction,
      lots,
      openPrice: Math.round(basePrice * 100000) / 100000,
      closePrice: Math.round(closePrice * 100000) / 100000,
      sl: Math.round(sl * 100000) / 100000,
      tp: Math.round(tp * 100000) / 100000,
      profit: Math.round((profit - 1.2) * 100) / 100, // small commission
      commission: -1.2,
      swap: 0,
      netProfit: Math.round((profit - 1.2) * 100) / 100,
      rMultiple,
      openTime: date,
      closeTime,
      status: "closed",
      session,
      notes: journaled ? (isWin
        ? pick([
            "Clean execution followed the plan precisely. HTF bias was clear and entry timing was spot on.",
            "Patience paid off — waited for FVG mitigation before entering. Managed trade well throughout.",
            "Textbook setup. Took partials at first TP and let runner hit final target. Discipline +1.",
            "Followed the playbook rules exactly. Could have held longer but lock-in discipline is fine.",
            "Good session prep — narrative was clear from the open. Entry confirmed by displacement candle.",
          ])
        : pick([
            "Stopped out — liquidity sweep went deeper than expected. Need to wait for true displacement next time.",
            "Misread the bias — should have waited for HTF confirmation. Lesson logged.",
            "Entry was correct but managed poorly. Moved stop too early trying to break-even too fast.",
            "News spike hit the stop. Should have avoided the window entirely.",
            "Premature entry — chased the move instead of waiting for pullback. Patience needed.",
            "Stop was technically correct but could have given it more room. Trade idea was valid.",
          ])) : null,
      setup: journaled ? playbook?.name ?? pick(["OTE", "FVG Fill", "Liquidity Sweep", "Breakout", "Reversal"]) : null,
      playbookId: playbook?.id ?? null,
      emotion: journaled ? emotion : null,
      mistakes,
      rating,
      tags,
    });
  }

  // Sort by openTime ascending
  trades.sort((a, b) => a.openTime.getTime() - b.openTime.getTime());

  // Insert in chunks to avoid memory issues
  const CHUNK = 50;
  for (let i = 0; i < trades.length; i += CHUNK) {
    const chunk = trades.slice(i, i + CHUNK);
    await Promise.all(chunk.map((t) => {
      const { tags, ...tradeData } = t;
      return db.trade.create({
        data: {
          ...tradeData,
          tags: tags.length > 0 ? { create: tags.map((tag: string) => ({ tag })) } : undefined,
        },
      });
    }));
    process.stdout.write(`\rInserted ${Math.min(i + CHUNK, trades.length)} / ${trades.length} trades`);
  }
  console.log("\n");

  // Create a few notes
  const noteTitles = [
    { title: "Weekly Review — May W4", content: "Strong week with 3 winners and 2 losers. OTE setup performed well, but London Breakout entries need refinement. Focus on patience during killzone opens.", type: "weekly" },
    { title: "Pre-Market — June 12", content: "Bias: bullish EURUSD on 4H. Watching for London sweep of Asian low then reversal. Key levels: 1.0842 (Asian low), 1.0875 (London high).", type: "pre-market" },
    { title: "EOD — June 11", content: "Hit Silver Bullet at 10:15 AM — clean FVG fill and 1:3.7 RR. Avoided NY reversal setup due to NFP timing. Disciplined day overall.", type: "eod" },
  ];
  for (const n of noteTitles) {
    await db.note.create({ data: { title: n.title, content: n.content, noteType: n.type } });
  }

  console.log("Seed complete!");
  const finalCount = await db.trade.count();
  console.log(`Total trades in database: ${finalCount}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await db.$disconnect();
  });
