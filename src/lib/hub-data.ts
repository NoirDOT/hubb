// ════════════════════════════════════════════════════════════════════════
// hub-data.ts — in-memory mock market intelligence for the Quant Hub.
// Mirrors the shapes returned by the original HUBB API routes so the rebuilt
// Hub renders identically without the backend mini-services.
// ════════════════════════════════════════════════════════════════════════

import type {
  AssetRegime,
  FractalSnapshot,
  TickerQuote,
  MacroData,
  AiBrief,
  HubAlert,
  NewsItem,
  BotRow,
  PaperPosition,
  DataCheck,
  CalendarEvent,
} from "@/types";

// ─── Fractal regime snapshot (8 canonical assets) ──────────────────────────

export const PRIORITY_ASSETS = [
  "SP500",
  "GOLD",
  "BTC",
  "TLT",
  "DXY",
  "EURUSD",
  "VIX",
  "TENYYR",
] as const;

const ASSET_REGIMES: AssetRegime[] = [
  { asset: "SP500", yahooSymbol: "^GSPC", status: "ok", current_bull_prob_pct: 71, current_bear_prob_pct: 29, regime: "BULL", dynamic_kelly_pct: 14.2, base_kelly_pct: 18.0, latest_close: 5870.62, latest_date: "2026-10-03" },
  { asset: "GOLD", yahooSymbol: "GC=F", status: "ok", current_bull_prob_pct: 82, current_bear_prob_pct: 18, regime: "BULL", dynamic_kelly_pct: 19.6, base_kelly_pct: 20.0, latest_close: 2678.4, latest_date: "2026-10-03" },
  { asset: "BTC", yahooSymbol: "BTC-USD", status: "ok", current_bull_prob_pct: 64, current_bear_prob_pct: 36, regime: "BULL_LEAN", dynamic_kelly_pct: 9.1, base_kelly_pct: 16.0, latest_close: 63120, latest_date: "2026-10-03" },
  { asset: "TLT", yahooSymbol: "TLT", status: "ok", current_bull_prob_pct: 58, current_bear_prob_pct: 42, regime: "BULL_LEAN", dynamic_kelly_pct: 4.3, base_kelly_pct: 12.0, latest_close: 96.84, latest_date: "2026-10-03" },
  { asset: "DXY", yahooSymbol: "DX-Y.NYB", status: "ok", current_bull_prob_pct: 38, current_bear_prob_pct: 62, regime: "BEAR_LEAN", dynamic_kelly_pct: -3.8, base_kelly_pct: 8.0, latest_close: 101.42, latest_date: "2026-10-03" },
  { asset: "EURUSD", yahooSymbol: "EURUSD=X", status: "ok", current_bull_prob_pct: 66, current_bear_prob_pct: 34, regime: "BULL_LEAN", dynamic_kelly_pct: 7.7, base_kelly_pct: 14.0, latest_close: 1.1032, latest_date: "2026-10-03" },
  { asset: "VIX", yahooSymbol: "^VIX", status: "ok", current_bull_prob_pct: 27, current_bear_prob_pct: 73, regime: "BEAR", dynamic_kelly_pct: -6.0, base_kelly_pct: 6.0, latest_close: 14.82, latest_date: "2026-10-03" },
  { asset: "TENYYR", yahooSymbol: "^TNX", status: "ok", current_bull_prob_pct: 33, current_bear_prob_pct: 67, regime: "BEAR_LEAN", dynamic_kelly_pct: -2.5, base_kelly_pct: 10.0, latest_close: 3.81, latest_date: "2026-10-03" },
];

export function getFractalSnapshot(): FractalSnapshot {
  return {
    date: "2026-10-03",
    generated_at: new Date(Date.now() - 4 * 60_000).toISOString(),
    risk_profile: "RISK_ON_MODERATE",
    base_kelly_pct: 14.0,
    vix_regime: {
      vix_level: 14.8,
      regime: "CALM_RISK_ON",
      santa_filter_pass: true,
    },
    assets: ASSET_REGIMES,
    source: "fractal-markov-emfit-90d",
  };
}

export function canonicalName(raw: string): string {
  const a = (raw ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  switch (a) {
    case "SP500":
    case "SPX":
      return "S&P 500";
    case "TENYYR":
    case "TY":
      return "10Y Yield";
    case "EURUSD":
    case "EURFX":
      return "EUR/USD";
    case "DXY":
    case "DX":
      return "Dollar Index";
    case "GOLD":
    case "XAU":
    case "GC":
      return "Gold";
    case "BTC":
    case "BTCUSD":
      return "Bitcoin";
    case "VIX":
      return "VIX";
    case "TLT":
      return "Long Bond";
    default:
      return raw;
  }
}

// ─── Ticker quotes (scrolling marquee) ─────────────────────────────────────

export function getTickerQuotes(): TickerQuote[] {
  return [
    { symbol: "SPX", label: "S&P 500", price: 5870.62, changePct: 0.42 },
    { symbol: "NDX", label: "Nasdaq 100", price: 20384.15, changePct: 0.68 },
    { symbol: "DJI", label: "Dow", price: 42312.7, changePct: 0.21 },
    { symbol: "GOLD", label: "Gold", price: 2678.4, changePct: 0.55 },
    { symbol: "SILVER", label: "Silver", price: 31.84, changePct: 0.93 },
    { symbol: "WTI", label: "WTI Crude", price: 73.91, changePct: -1.12 },
    { symbol: "BRENT", label: "Brent", price: 77.32, changePct: -0.87 },
    { symbol: "DXY", label: "Dollar Index", price: 101.42, changePct: -0.18 },
    { symbol: "EURUSD", label: "EUR/USD", price: 1.1032, changePct: 0.23 },
    { symbol: "GBPUSD", label: "GBP/USD", price: 1.3124, changePct: 0.31 },
    { symbol: "USDJPY", label: "USD/JPY", price: 148.62, changePct: -0.42 },
    { symbol: "AUDUSD", label: "AUD/USD", price: 0.6871, changePct: 0.51 },
    { symbol: "USDCAD", label: "USD/CAD", price: 1.3548, changePct: -0.09 },
    { symbol: "BTC", label: "Bitcoin", price: 63120, changePct: 1.84 },
    { symbol: "ETH", label: "Ethereum", price: 2484.3, changePct: 2.12 },
    { symbol: "TLT", label: "20+ Yr Bond", price: 96.84, changePct: 0.34 },
    { symbol: "10Y", label: "10Y Yield", price: 3.81, changePct: -2.1 },
    { symbol: "2Y", label: "2Y Yield", price: 3.72, changePct: -1.4 },
    { symbol: "VIX", label: "Volatility", price: 14.82, changePct: -3.21 },
  ];
}

// ─── Macro snapshot ────────────────────────────────────────────────────────

export function getMacroData(): MacroData {
  return {
    timestamp: new Date(Date.now() - 5 * 60_000).toISOString(),
    regime: "RISK_ON_MODERATE",
    risk_profile: "Risk-On Moderate",
    vix: 14.8,
    spx_change_pct: 0.42,
    gold_change_pct: 0.55,
    dxy_change_pct: -0.18,
    tenyr_yield: 3.81,
    best_pairs: ["XAU/USD long", "EUR/USD long", "BTC/USD long"],
  };
}

// ─── AI brief (fallback when the LLM route is unavailable) ─────────────────

export function getFallbackBrief(): AiBrief {
  return {
    id: "fallback-" + Date.now(),
    lens: "Daily Macro Lens",
    createdAt: new Date().toISOString(),
    regimeLabel: "Risk-On Moderate",
    headline: "Risk assets grind higher as real yields ease; gold leads the tape",
    synthesis:
      "Equities are bid into the London close on the back of softer real yields and a flat dollar. " +
      "Gold is the standout — its 2-state Markov bull probability climbed to 82% on the 90d EM fit, the highest reading in six weeks. " +
      "The VIX regime holds CALM_RISK_ON at 14.8; the Santa filter still passes, which historically favors trend continuation over mean reversion. " +
      "The principal risk into next week is the CPI print: a hot core read would flip the 10Y back toward 4.0% and unwind the gold/equity tandem. " +
      "Position sizing should respect a dynamic Kelly of ~14% gross — the model trimmed base 18% exposure to account for elevated transition probability on the dollar.",
    briefing:
      "**Regime call — Risk-On Moderate.** The cross-asset read is constructive but not euphoric. " +
      "SPX bull probability sits at 71% (BULL state confirmed), gold at 82% (BULL), BTC at 64% (BULL_LEAN). " +
      "The dollar remains the weak link — DXY bear-lean at 38% bull — which is the tailwind beneath both gold and EUR/USD.\n\n" +
      "**What's working:** long precious metals, long risk-FX against the dollar, selective long crypto. " +
      "**What's failing:** long volatility (VIX bear at 27%), long the dollar.\n\n" +
      "**The setup:** fade dollar strength on rallies, hold gold core, keep equity beta but hedge with VIX call spreads into CPI. " +
      "Kelly sizing is net long 14% — meaningful but disciplined.",
    patterns: [
      {
        type: "Macro",
        title: "Dollar weakness feeding gold & EUR bid",
        description:
          "DXY bear-lean (38% bull) is the dominant cross-asset driver this week. The 2-state Markov model shows a 62% bear probability with rising transition pressure.",
        evidence: [
          "DXY down 0.18% intraday, 10Y real yield -3bps",
          "Gold up 0.55% to 2,678 — bull prob 82%",
          "EUR/USD up 0.23%, bull prob 66%",
        ],
        confidence: 0.78,
        implications:
          "Continued dollar softness supports gold toward 2,720 and EUR/USD toward 1.1120. A dollar bounce above 101.8 invalidates.",
      },
      {
        type: "Volatility",
        title: "VIX compression regime — trend-friendly",
        description:
          "VIX at 14.8 (CALM_RISK_ON) with the Santa filter still passing. Historically this regime favors trend continuation and punishes long-vol hedges.",
        evidence: [
          "VIX -3.21% intraday to 14.82",
          "Term structure in contango (front < back)",
          "Santa filter: PASS",
        ],
        confidence: 0.71,
        implications:
          "Favor trend-following equity exposure; avoid naked long VIX. Use call spreads only as event hedge into CPI.",
      },
      {
        type: "Crypto",
        title: "BTC consolidating above 62k with bullish lean",
        description:
          "Bitcoin bull probability improved to 64% (BULL_LEAN) on the 90d fit. Funding neutral, spot-led — a healthy accumulation signature.",
        evidence: [
          "BTC +1.84% to 63,120",
          "Spot premium over perps (+0.04%)",
          "90d EM-fit bull prob 64% vs 51% prior week",
        ],
        confidence: 0.62,
        implications:
          "Bias long BTC toward 66k. Stop below 60.5k where the bull probability would flip.",
      },
    ],
    setups: [
      {
        pair: "XAU/USD",
        direction: "LONG",
        thesis: "Dollar softness + falling real yields = gold trend continuation toward 2,720",
        entryRationale: "Enter on shallow pullbacks to the 2,668–2,672 zone (prior resistance now support).",
        keyLevels: "Entry 2,678 · Stop 2,651 · Target 2,720 (R:R ≈ 1.6)",
        entryPrice: 2678.4,
        stopPrice: 2651.0,
        targetPrice: 2720.0,
        riskFlags: ["CPI print next week", "Fed speaker calendar"],
        confidence: 0.74,
        timeHorizon: "3–5 sessions",
      },
      {
        pair: "EUR/USD",
        direction: "LONG",
        thesis: "EUR/USD reclaiming 1.10 with dollar bear-lean; momentum favors 1.1120",
        entryRationale: "Buy the 1.0990–1.1010 retest; confluence with 20-session MA.",
        keyLevels: "Entry 1.1032 · Stop 1.0960 · Target 1.1120 (R:R ≈ 1.2)",
        entryPrice: 1.1032,
        stopPrice: 1.096,
        targetPrice: 1.112,
        riskFlags: ["ECB minutes Thursday"],
        confidence: 0.61,
        timeHorizon: "2–4 sessions",
      },
      {
        pair: "BTC/USD",
        direction: "LONG",
        thesis: "Spot-led accumulation, bull prob improving — break of 64k opens 66k",
        entryRationale: "Scale long 62.8k–63.2k; size at half Kelly given crypto vol.",
        keyLevels: "Entry 63,120 · Stop 60,500 · Target 66,000 (R:R ≈ 1.0)",
        entryPrice: 63120,
        stopPrice: 60500,
        targetPrice: 66000,
        riskFlags: ["Regulatory headline risk"],
        confidence: 0.58,
        timeHorizon: "1–2 weeks",
      },
    ],
    scenarios: [
      {
        condition: "Core CPI hotter than 0.3% m/m",
        threshold: "> 0.3%",
        newRegime: "RISK_OFF_TRANSITION",
        action: "Trim gold & EUR longs 50%, hedge equities with VIX calls",
        reasoning: "A hot print pushes 10Y toward 4.0%, breaking the dollar-bear regime.",
      },
      {
        condition: "DXY reclaims 101.8",
        threshold: "> 101.8",
        newRegime: "DOLLAR_BOUNCE",
        action: "Exit EUR/USD long, reduce gold to half size",
        reasoning: "Reclaims the prior breakdown level — structural dollar demand returns.",
      },
      {
        condition: "VIX closes above 17.5",
        threshold: "> 17.5",
        newRegime: "VOLATILITY_EXPANSION",
        action: "Cut equity beta to 0.5 Kelly, raise cash",
        reasoning: "Ends the CALM_RISK_ON regime; trend-following edge degrades.",
      },
      {
        condition: "Gold closes above 2,720",
        threshold: "> 2,720",
        newRegime: "GOLD_TREND_EXTENSION",
        action: "Add to gold long, trail stop to 2,690",
        reasoning: "Confirms the breakout; opens path to 2,780.",
      },
    ],
    crossAssetMatrix: [
      { asset: "S&P 500", level: "5,870.6", change1d: "+0.42%", change1w: "+1.8%", reading: "Bull lean — near highs" },
      { asset: "Gold", level: "2,678.4", change1d: "+0.55%", change1w: "+2.3%", reading: "Bull — strongest read in 6w" },
      { asset: "Dollar Index", level: "101.42", change1d: "-0.18%", change1w: "-0.9%", reading: "Bear lean — broken support" },
      { asset: "10Y Yield", level: "3.81%", change1d: "-2bp", change1w: "-6bp", reading: "Bear lean — real yields easing" },
      { asset: "VIX", level: "14.82", change1d: "-3.21%", change1w: "-8.4%", reading: "Calm / risk-on" },
      { asset: "Bitcoin", level: "63,120", change1d: "+1.84%", change1w: "+4.1%", reading: "Bull lean — spot-led" },
      { asset: "EUR/USD", level: "1.1032", change1d: "+0.23%", change1w: "+0.7%", reading: "Bull lean — above 1.10" },
      { asset: "WTI Crude", level: "73.91", change1d: "-1.12%", change1w: "-3.2%", reading: "Neutral — demand worries" },
    ],
    sources: [
      "Yahoo Finance (quotes)",
      "CME FedWatch (rate path)",
      "CFTC COT (positioning)",
      "Fractal Markov model (regimes)",
    ],
    dataSource: "live-macro-snapshot",
  };
}

// ─── Alerts ───────────────────────────────────────────────────────────────

export function getAlerts(): HubAlert[] {
  const now = Date.now();
  return [
    {
      id: "alert-1",
      severity: "warning",
      title: "Macro snapshot stale",
      detail: "Last macro run was 5m ago — auto-refresh threshold is 15m. Pipeline healthy.",
      time: new Date(now - 2 * 60_000).toISOString(),
      source: "macro-watchdog",
    },
    {
      id: "alert-2",
      severity: "info",
      title: "Gold bull probability crossed 80%",
      detail: "GOLD 2-state Markov bull prob now 82% (was 74% yesterday). Regime: BULL.",
      time: new Date(now - 14 * 60_000).toISOString(),
      source: "fractal-monitor",
    },
    {
      id: "alert-3",
      severity: "info",
      title: "EUR/USD reclaimed 1.10",
      detail: "Daily close above 1.10 confirms the dollar-bear lean. Setup 'EUR/USD long' triggered.",
      time: new Date(now - 38 * 60_000).toISOString(),
      source: "signal-engine",
    },
    {
      id: "alert-4",
      severity: "critical",
      title: "CPI release in 3 days",
      detail: "Core CPI forecast 0.3% m/m. Scenario 'RISK_OFF_TRANSITION' armed if actual > 0.3%.",
      time: new Date(now - 52 * 60_000).toISOString(),
      source: "economic-calendar",
    },
    {
      id: "alert-5",
      severity: "info",
      title: "Bot 'Gold Trend Hunter' hit +2R",
      detail: "Paper position on XAU/USD reached 2x risk target. Auto-trailing stop armed.",
      time: new Date(now - 95 * 60_000).toISOString(),
      source: "bot-engine",
    },
  ];
}

// ─── News ──────────────────────────────────────────────────────────────────

export function getNews(): NewsItem[] {
  const now = Date.now();
  return [
    {
      id: "news-1",
      headline: "Fed officials signal patience on rate cuts as core inflation cools slowly",
      source: "Reuters",
      time: new Date(now - 22 * 60_000).toISOString(),
      url: "#",
      citedIn: "Regime call · Dollar weakness",
      sentiment: "bullish",
    },
    {
      id: "news-2",
      headline: "Gold extends record run as real yields slip to two-week low",
      source: "Bloomberg",
      time: new Date(now - 48 * 60_000).toISOString(),
      url: "#",
      citedIn: "Pattern: Dollar weakness feeding gold",
      sentiment: "bullish",
    },
    {
      id: "news-3",
      headline: "ECB minutes show debate over pace of easing into year-end",
      source: "Financial Times",
      time: new Date(now - 73 * 60_000).toISOString(),
      url: "#",
      citedIn: "Setup: EUR/USD long",
      sentiment: "neutral",
    },
    {
      id: "news-4",
      headline: "Bitcoin spot ETFs see third straight day of inflows",
      source: "CoinDesk",
      time: new Date(now - 110 * 60_000).toISOString(),
      url: "#",
      citedIn: "Pattern: BTC consolidation",
      sentiment: "bullish",
    },
    {
      id: "news-5",
      headline: "Oil slides on demand-growth worries despite Middle East tensions",
      source: "Reuters",
      time: new Date(now - 150 * 60_000).toISOString(),
      url: "#",
      citedIn: "Cross-asset matrix",
      sentiment: "bearish",
    },
    {
      id: "news-6",
      headline: "US ISM services PMI beats expectations at 54.9",
      source: "Bloomberg",
      time: new Date(now - 190 * 60_000).toISOString(),
      url: "#",
      citedIn: "Regime call",
      sentiment: "bullish",
    },
  ];
}

// ─── Bots ──────────────────────────────────────────────────────────────────

export function getBots(): BotRow[] {
  return [
    {
      id: "bot-1",
      name: "Gold Trend Hunter",
      strategy: "Fractal Markov Trend",
      instrument: "XAU/USD",
      status: "running",
      pnl: 1842.5,
      pnlPct: 18.4,
      trades: 42,
      winRate: 0.62,
      sharpe: 1.84,
      deployedAt: "2026-08-12T09:00:00Z",
    },
    {
      id: "bot-2",
      name: "EUR/USD Mean Reversion",
      strategy: "Z-Score Reversion",
      instrument: "EUR/USD",
      status: "running",
      pnl: 612.3,
      pnlPct: 6.1,
      trades: 88,
      winRate: 0.57,
      sharpe: 1.21,
      deployedAt: "2026-09-01T09:00:00Z",
    },
    {
      id: "bot-3",
      name: "BTC Accumulator",
      strategy: "DCA + Regime Filter",
      instrument: "BTC/USD",
      status: "running",
      pnl: 3210.0,
      pnlPct: 32.1,
      trades: 14,
      winRate: 0.71,
      sharpe: 1.95,
      deployedAt: "2026-07-20T09:00:00Z",
    },
    {
      id: "bot-4",
      name: "VIX Mean Reversion",
      strategy: "Vol Crush",
      instrument: "VIX",
      status: "paused",
      pnl: -184.0,
      pnlPct: -1.8,
      trades: 23,
      winRate: 0.48,
      sharpe: 0.42,
      deployedAt: "2026-09-15T09:00:00Z",
    },
    {
      id: "bot-5",
      name: "S&P Breakout",
      strategy: "Donchian Channel",
      instrument: "SPX",
      status: "running",
      pnl: 980.4,
      pnlPct: 9.8,
      trades: 31,
      winRate: 0.55,
      sharpe: 1.33,
      deployedAt: "2026-08-28T09:00:00Z",
    },
  ];
}

// ─── Paper positions (in-memory store, mutated by /api/hub/paper/start) ────

const PAPER_STORE: PaperPosition[] = [
  {
    id: "paper-1",
    strategy_id: "fractal-gold-trend",
    symbol: "XAU/USD",
    direction: "LONG",
    entry: 2654.2,
    current: 2678.4,
    size: 10000,
    pnl: 242.0,
    pnlPct: 2.42,
    openedAt: new Date(Date.now() - 6 * 3600_000).toISOString(),
    status: "open",
    thesis: "Dollar bear-lean + falling real yields",
  },
  {
    id: "paper-2",
    strategy_id: "eurusd-reversion",
    symbol: "EUR/USD",
    direction: "LONG",
    entry: 1.0991,
    current: 1.1032,
    size: 10000,
    pnl: 41.0,
    pnlPct: 0.41,
    openedAt: new Date(Date.now() - 2 * 3600_000).toISOString(),
    status: "open",
    thesis: "Reclaim of 1.10",
  },
  {
    id: "paper-3",
    strategy_id: "btc-accumulator",
    symbol: "BTC/USD",
    direction: "LONG",
    entry: 61250,
    current: 63120,
    size: 5000,
    pnl: 152.6,
    pnlPct: 3.05,
    openedAt: new Date(Date.now() - 26 * 3600_000).toISOString(),
    status: "open",
    thesis: "Spot-led accumulation",
  },
];

export function getPaperPositions(): PaperPosition[] {
  return [...PAPER_STORE].sort(
    (a, b) => new Date(b.openedAt).getTime() - new Date(a.openedAt).getTime()
  );
}

export function addPaperPosition(p: {
  strategy_id: string;
  symbol: string;
  direction: "LONG" | "SHORT";
  entry: number;
  thesis?: string;
}): PaperPosition {
  const id = "paper-" + (PAPER_STORE.length + 1) + "-" + Date.now().toString(36);
  const pos: PaperPosition = {
    id,
    strategy_id: p.strategy_id,
    symbol: p.symbol,
    direction: p.direction,
    entry: p.entry,
    current: p.entry,
    size: 10000,
    pnl: 0,
    pnlPct: 0,
    openedAt: new Date().toISOString(),
    status: "open",
    thesis: p.thesis,
  };
  PAPER_STORE.unshift(pos);
  return pos;
}

// ─── Data checks ───────────────────────────────────────────────────────────

export function getDataChecks(): DataCheck[] {
  const now = Date.now();
  return [
    { id: "dc-1", label: "Yahoo quotes", status: "ok", detail: "19 symbols live", lastUpdated: new Date(now - 30_000).toISOString() },
    { id: "dc-2", label: "Fractal regimes", status: "ok", detail: "8/8 assets fitted", lastUpdated: new Date(now - 4 * 60_000).toISOString() },
    { id: "dc-3", label: "COT positioning", status: "ok", detail: "Updated Tuesday", lastUpdated: new Date(now - 2 * 86400_000).toISOString() },
    { id: "dc-4", label: "Economic calendar", status: "ok", detail: "12 events next 7d", lastUpdated: new Date(now - 60 * 60_000).toISOString() },
    { id: "dc-5", label: "News feed", status: "ok", detail: "6 items in last 3h", lastUpdated: new Date(now - 22 * 60_000).toISOString() },
    { id: "dc-6", label: "Sentiment scores", status: "stale", detail: "Last refresh 2h ago", lastUpdated: new Date(now - 2 * 3600_000).toISOString() },
  ];
}

// ─── Economic calendar ────────────────────────────────────────────────────

export function getCalendar(): CalendarEvent[] {
  return [
    { id: "cal-1", date: "2026-10-08", time: "12:30", currency: "USD", event: "Core CPI m/m", impact: "high", forecast: "0.3%", previous: "0.3%" },
    { id: "cal-2", date: "2026-10-09", time: "12:30", currency: "USD", event: "Initial Jobless Claims", impact: "medium", forecast: "221K", previous: "225K" },
    { id: "cal-3", date: "2026-10-10", time: "14:00", currency: "EUR", event: "ECB Rate Decision", impact: "high", forecast: "3.50%", previous: "3.75%" },
    { id: "cal-4", date: "2026-10-10", time: "14:30", currency: "USD", event: "Fed Chair Speech", impact: "high", forecast: "—", previous: "—" },
    { id: "cal-5", date: "2026-10-11", time: "12:30", currency: "USD", event: "PPI m/m", impact: "medium", forecast: "0.2%", previous: "0.1%" },
  ];
}

// ─── Pipeline run log (in-memory) ─────────────────────────────────────────

export interface RunLogEntry {
  ts: string;
  pipeline: string;
  status: "started" | "ok" | "warn" | "error";
  message: string;
}

const RUN_LOG: RunLogEntry[] = [
  { ts: new Date(Date.now() - 5 * 60_000).toISOString(), pipeline: "macro", status: "ok", message: "Macro snapshot generated · regime=RISK_ON_MODERATE · vix=14.8" },
  { ts: new Date(Date.now() - 4 * 60_000).toISOString(), pipeline: "fractal", status: "ok", message: "Fractal regimes fitted · 8/8 assets · baseKelly=14%" },
  { ts: new Date(Date.now() - 3 * 60_000).toISOString(), pipeline: "ai-brief", status: "ok", message: "AI brief generated · 3 patterns · 3 setups · 4 scenarios" },
];

export function getRunLog(): RunLogEntry[] {
  return [...RUN_LOG].sort((a, b) => new Date(b.ts).getTime() - new Date(a.ts).getTime());
}

export function pushRunLog(entry: Omit<RunLogEntry, "ts">): RunLogEntry {
  const e: RunLogEntry = { ts: new Date().toISOString(), ...entry };
  RUN_LOG.unshift(e);
  // Cap at 50 entries
  if (RUN_LOG.length > 50) RUN_LOG.length = 50;
  return e;
}
