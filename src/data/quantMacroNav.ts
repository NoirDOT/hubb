import type { ProjectNav } from "@/types/quant-macro";

// ─── 13 sections, one per Python engine key function + AI Analysis ───────
// Each sidebar entry maps to a function in macro_engine_v12.py (or the
// feature_edge / feature_combination backtest scripts), except AI Analysis
// which is a real LLM briefing via z-ai-web-dev-sdk.

export const quantMacroNav: ProjectNav = {
  id: "quantmacro",
  label: "Quant Macro",
  shortLabel: "Macro",
  icon: "Globe",
  color: "#0ea5e9",
  sections: [
    { id: "advisor", label: "Macro Advisor Gate", icon: "ShieldCheck" },     // gate JSON + notes
    { id: "regime", label: "Regime & Sentiment", icon: "Activity" },        // compute_regime
    { id: "currency-strength", label: "Currency Strength", icon: "Gauge" },  // build_composite
    { id: "cot", label: "COT Positioning", icon: "BarChart3" },             // compute_cot_scores
    { id: "intermarket", label: "Intermarket", icon: "Globe" },             // compute_intermarket
    { id: "newsfeed", label: "Newsfeed", icon: "Newspaper" },               // fetch_news
    { id: "calendar", label: "Economic Calendar", icon: "Calendar" },       // fetch_calendar
    { id: "economic-data", label: "Economic Data", icon: "Database" },      // compute_macro_fundamentals
    { id: "central-banks", label: "Central Banks", icon: "Building2" },     // build_central_banks
    { id: "best-pairs", label: "Best Pair Setups", icon: "Target" },        // compute_best_pairs
    { id: "pair-analysis", label: "Pair Analysis", icon: "TrendingUp" },    // compute_pair_analysis
    { id: "feature-edge", label: "Feature Edge Backtest", icon: "FlaskConical" }, // feature_edge_backtest.py
    { id: "feature-combo", label: "Feature Combo Backtest", icon: "Layers" },      // feature_combination_backtest.py
    { id: "ai-analysis", label: "AI Analysis", icon: "Sparkles" },                // z-ai-web-dev-sdk LLM
  ],
};
