import { NextResponse } from "next/server";
import { saveMacroSnapshot } from "@/lib/quant-macro/persist";

export const dynamic = "force-dynamic";

// POST /api/quant-macro/seed-macro
// Populates the macro snapshot with sample data so the Quant Macro pages
// aren't blank on a fresh deployment (Vercel Postgres starts empty).
// Idempotent — safe to call repeatedly (upserts id="current").
// The real pipeline (POST /api/quant-macro/run-macro) overwrites this
// with live data once FRED_API_KEY + GEMINI_API_KEY are configured.
export async function POST() {
  const now = new Date().toISOString();
  const payload = {
    timestamp: now,
    gdp: 2.3,
    cpi: 3.2,
    unemployment: 4.1,
    interestRate: 5.25,
    vix: 18.4,
    composite: 62,
    risk_sentiment: {
      fear_greed: 58,
      label: "Greed",
      score: 58,
      bullish_factors: [
        { text: "VIX below 20 — volatility contained" },
        { text: "USD JPY carry still favorable" },
        { text: "Gold holding above key support" },
      ],
      bearish_factors: [
        { text: "CPI still above 2% target" },
        { text: "HY OAS widening slightly" },
      ],
    },
    regime: {
      regime_label: "Risk-On",
      vix: 18.4,
      hy_oas: 3.2,
      spx_chg: 0.42,
      gold_chg: -0.18,
      confidence: 0.71,
      description:
        "Contained volatility + stable carry. Favors risk currencies and equities; gold choppy.",
      startDate: now,
    },
    best_pairs: [
      { symbol: "AUDUSD", direction: "long", score: 72, conviction: "high", reason: "Risk-on regime supports AUD; RBA hold + commodity stability." },
      { symbol: "USDJPY", direction: "long", score: 68, conviction: "medium", reason: "Carry favorable, BOJ still accommodative." },
      { symbol: "EURUSD", direction: "short", score: 61, conviction: "medium", reason: "EUR growth soft vs USD; ECB dovish tilt." },
      { symbol: "XAUUSD", direction: "long", score: 55, conviction: "low", reason: "Real yields easing — mild gold support, range-bound." },
    ],
    news: [
      { title: "Fed officials signal patience on cuts amid sticky inflation", source: "Reuters", publishedAt: now, sentiment: "Bearish", impact: "High", currency: "USD", category: "Central Banks" },
      { title: "Eurozone PMI misses expectations, EUR soft", source: "Bloomberg", publishedAt: now, sentiment: "Bearish", impact: "Medium", currency: "EUR", category: "Economic Data" },
      { title: "Gold steady as real yields ease", source: "Financial Times", publishedAt: now, sentiment: "Bullish", impact: "Medium", currency: "XAU", category: "Commodities" },
      { title: "BoJ minutes show cautious optimism on wage growth", source: "Reuters", publishedAt: now, sentiment: "Bullish", impact: "Medium", currency: "JPY", category: "Central Banks" },
      { title: "Oil rises on supply concerns, CAD supported", source: "Bloomberg", publishedAt: now, sentiment: "Bullish", impact: "Medium", currency: "CAD", category: "Commodities" },
      { title: "Risk appetite improves as VIX drops below 19", source: "CNBC", publishedAt: now, sentiment: "Bullish", impact: "Medium", currency: "USD", category: "Market" },
      { title: "GBP holds firm after stronger jobs data", source: "Reuters", publishedAt: now, sentiment: "Bullish", impact: "Medium", currency: "GBP", category: "Economic Data" },
      { title: "AUD advances on risk-on flows", source: "Bloomberg", publishedAt: now, sentiment: "Bullish", impact: "Low", currency: "AUD", category: "Market" },
    ],
    calendar: [
      { date: now, time: "08:30", currency: "USD", impact: "High", event: "Core CPI m/m", forecast: "0.3%", previous: "0.4%", actual: null },
      { date: now, time: "10:00", currency: "USD", impact: "Medium", event: "Crude Oil Inventories", forecast: "-1.2M", previous: "0.8M", actual: null },
      { date: now, time: "12:30", currency: "EUR", impact: "Medium", event: "ECB President Speech", forecast: "—", previous: "—", actual: null },
      { date: now, time: "23:50", currency: "JPY", impact: "Low", event: "Trade Balance", forecast: "-0.6T", previous: "-0.4T", actual: null },
      { date: now, time: "Tentative", currency: "GBP", impact: "High", event: "BoE Gov Bailey Speech", forecast: "—", previous: "—", actual: null },
    ],
    central_banks: [
      { bank: "Federal Reserve", rate: 5.50, stance: "Hold", next: "Dec 18", bias: "Dovish tilt" },
      { bank: "ECB", rate: 3.40, stance: "Cutting", next: "Dec 12", bias: "Dovish" },
      { bank: "BoE", rate: 4.75, stance: "Hold", next: "Dec 19", bias: "Neutral" },
      { bank: "BoJ", rate: 0.25, stance: "Hike (slow)", next: "Dec 19", bias: "Hawkish (cautious)" },
      { bank: "RBA", rate: 4.35, stance: "Hold", next: "Dec 10", bias: "Neutral" },
    ],
    cot: [
      { currency: "USD", net_long: 21450, change: 3200, pct: 68 },
      { currency: "EUR", net_long: -18200, change: -1500, pct: 32 },
      { currency: "GBP", net_long: 8400, change: 600, pct: 58 },
      { currency: "JPY", net_long: -32100, change: -2400, pct: 22 },
      { currency: "AUD", net_long: 4200, change: 800, pct: 54 },
      { currency: "CAD", net_long: -9100, change: -300, pct: 41 },
    ],
    intermarket: [
      { pair: "US10Y / Gold", correlation: -0.62, label: "Inverse" },
      { pair: "VIX / SPX", correlation: -0.78, label: "Strong Inverse" },
      { pair: "DXY / EURUSD", correlation: -0.92, label: "Strong Inverse" },
      { pair: "Oil / USDCAD", correlation: -0.54, label: "Inverse" },
      { pair: "Gold / AUDUSD", correlation: 0.61, label: "Positive" },
    ],
    economic_data: [
      { currency: "USD", indicator: "Core CPI", value: 3.2, prior: 3.3, trend: "down" },
      { currency: "USD", indicator: "Unemployment", value: 4.1, prior: 4.2, trend: "down" },
      { currency: "EUR", indicator: "GDP q/q", value: 0.4, prior: 0.2, trend: "up" },
      { currency: "EUR", indicator: "HICP y/y", value: 2.0, prior: 2.2, trend: "down" },
      { currency: "GBP", indicator: "Avg Earnings", value: 5.1, prior: 4.9, trend: "up" },
      { currency: "JPY", indicator: "Core CPI", value: 2.4, prior: 2.5, trend: "down" },
    ],
    pair_analysis: [
      { pair: "EURUSD", trend: "down", strength: 38, bias: "bearish", note: "Below 50% deal range; sell-side liquidity below 1.0820." },
      { pair: "GBPUSD", trend: "up", strength: 61, bias: "bullish", note: "Hold above 1.310; buy-side liquidity above 1.325." },
      { pair: "USDJPY", trend: "up", strength: 72, bias: "bullish", note: "Carry-driven; resistance near 159.50." },
      { pair: "AUDUSD", trend: "up", strength: 64, bias: "bullish", note: "Risk-on + commodity support; 0.67 key." },
      { pair: "XAUUSD", trend: "range", strength: 50, bias: "neutral", note: "Range 2300–2330; break decides." },
    ],
    pillar_attribution: [
      { pillar: "Regime", score: 72, note: "Risk-on, contained VIX" },
      { pillar: "Currency Strength", score: 65, note: "USD firm, JPY weak" },
      { pillar: "News Flow", score: 58, note: "Mixed, slight bullish tilt" },
      { pillar: "COT Positioning", score: 60, note: "USD net long, JPY net short" },
      { pillar: "Intermarket", score: 64, note: "Correlations stable" },
    ],
    attribution: {
      top_driver: "Risk-on regime (VIX < 20)",
      confidence: 0.71,
    },
    _source: "sample",
  };

  try {
    await saveMacroSnapshot(payload as any, "sample");
    return NextResponse.json({ ok: true, source: "sample", message: "Macro snapshot seeded. Quant Macro pages now have data to display." });
  } catch (e: unknown) {
    return NextResponse.json(
      { ok: false, error: e instanceof Error ? e.message : "seed failed" },
      { status: 500 }
    );
  }
}
