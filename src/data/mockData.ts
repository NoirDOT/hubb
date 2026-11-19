// ─────────────────────────────────────────────────────────────────────────────
// mockData.ts — Project navigation config (sidebar).
//
// Trimmed to ONLY the two projects this deployment needs:
//   1. EdgeLog       — the trading journal (primary goal)
//   2. Quant Macro   — macro/news/FX intelligence (feeds the journal)
//
// News (src/lib/quant-macro/news.ts) + Yahoo Finance market data
// (/api/edgelog/market-data) are wired so the journal can compute real
// pips/profits and show market context. All other HUBB projects (Hub,
// QuantForge, QuantMind, QuantLoop) are intentionally hidden from the nav.
// Their route files are kept on disk so existing imports don't break, but
// they are no longer reachable from the sidebar.
// ─────────────────────────────────────────────────────────────────────────────

import type { ProjectNav, Concept } from "@/types";

// ─── Project Navigation ────────────────────────────────────────────────────

export const projectNav: ProjectNav[] = [
  {
    id: "edgelog",
    label: "EdgeLog",
    tagline: "Trading Journal & Performance Analytics",
    shortLabel: "EdgeLog",
    icon: "NotebookPen",
    color: "#ec4899",
    sections: [
      // ── JOURNAL (the process workflow, in order) ──
      { id: "pre-market", label: "Pre-Market Routine", icon: "Sunrise", group: "JOURNAL" },
      { id: "daily-sop", label: "Daily SOP", icon: "ClipboardList", group: "JOURNAL" },
      { id: "process", label: "Process Journal", icon: "PenLine", group: "JOURNAL" },
      { id: "trade-log", label: "Trade Log", icon: "ArrowLeftRight", group: "JOURNAL" },
      { id: "trade-replay", label: "Trade Replay", icon: "Play", group: "JOURNAL" },
      { id: "calendar", label: "Calendar", icon: "Calendar", group: "JOURNAL" },
      { id: "playbooks", label: "Playbooks", icon: "ScrollText", group: "JOURNAL" },
      { id: "weekend-review", label: "Weekend Review", icon: "NotebookPen", group: "JOURNAL" },
      { id: "notes", label: "Notes", icon: "BookOpen", group: "JOURNAL" },
      // ── ANALYTICS ──
      { id: "dashboard", label: "Dashboard", icon: "LayoutDashboard", group: "ANALYTICS" },
      { id: "analytics", label: "Analytics", icon: "BarChart2", group: "ANALYTICS" },
      { id: "advanced-analytics", label: "Advanced Analytics", icon: "BarChart3", group: "ANALYTICS" },
      { id: "backtest-vs-live", label: "Backtest vs Live", icon: "GitCompare", group: "ANALYTICS" },
      // ── CONFIG ──
      { id: "notify-settings", label: "Notifications", icon: "Bell", group: "CONFIG" },
      { id: "import", label: "Import", icon: "Upload", group: "CONFIG" },
      { id: "ai-coach", label: "AI Coach", icon: "Sparkles", group: "CONFIG" },
    ],
  },
  {
    id: "quantmacro",
    label: "Quant Macro",
    tagline: "Macroeconomic Analysis & FX Intelligence",
    shortLabel: "Quant Macro",
    icon: "Globe",
    color: "#0ea5e9",
    sections: [
      { id: "regime", label: "Regime & Sentiment", icon: "Activity" },
      { id: "currency-strength", label: "Currency Strength", icon: "Gauge" },
      { id: "cot", label: "COT Positioning", icon: "BarChart3" },
      { id: "intermarket", label: "Intermarket", icon: "Globe" },
      { id: "newsfeed", label: "Newsfeed", icon: "Newspaper" },
      { id: "calendar", label: "Economic Calendar", icon: "Calendar" },
      { id: "economic-data", label: "Economic Data", icon: "Database" },
      { id: "central-banks", label: "Central Banks", icon: "Building2" },
      { id: "pair-analysis", label: "Pair Analysis", icon: "TrendingUp" },
      { id: "feature-backtests", label: "Feature Backtests", icon: "FlaskConical" },
      { id: "fractal-investment", label: "Fractal Investment", icon: "Layers", group: "INVEST" },
      { id: "ai-briefing", label: "AI Briefing", icon: "Sparkles" },
      // ── MOVED FROM QUANTFORGE ── Crypto & sentiment intelligence
      { id: "onchain", label: "On-Chain", icon: "Bitcoin", group: "MARKET" },
      { id: "sentiment", label: "Sentiment", icon: "Newspaper", group: "MARKET" },
      // ── LEARN ── Study guide
      { id: "study-guide", label: "Macro Study Guide", icon: "BookOpen", group: "LEARN" },
    ],
  },
];

// ─── Concepts (mock — Quant Mind Concepts page) ───────────────────────────
// The Concepts page imports this from /data/mockData; the DB is not wired for
// concepts, so we ship an empty array. Add Concept rows here as needed.
export const concepts: Concept[] = [];
