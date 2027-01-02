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
      // ── JOURNAL (4 tabs — the process workflow) ──
      { id: "daily-routine", label: "Daily Routine", icon: "Sunrise", group: "JOURNAL" },
      { id: "trade-log", label: "Trade Log", icon: "ArrowLeftRight", group: "JOURNAL" },
      { id: "trade-replay", label: "Trade Replay", icon: "Play", group: "JOURNAL" },
      { id: "playbooks", label: "Playbooks", icon: "ScrollText", group: "JOURNAL" },
      { id: "weekend-review", label: "Weekend Review", icon: "NotebookPen", group: "JOURNAL" },
      // ── ANALYTICS (2 tabs) ──
      { id: "analytics", label: "Analytics", icon: "BarChart3", group: "ANALYTICS" },
      // ── CONFIG ──
      { id: "risk", label: "Account & Risk", icon: "Shield", group: "CONFIG" },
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
      { id: "guided", label: "Today's Guide", icon: "Sunrise", group: "GUIDE" },
      { id: "advisor", label: "Macro Advisor Gate", icon: "ShieldCheck", group: "GUIDE" },
      { id: "fx-models", label: "FX Models", icon: "LineChart", group: "GUIDE" },
      { id: "regime", label: "Regime & Sentiment", icon: "Activity" },
      { id: "currency-strength", label: "Currency Strength", icon: "Gauge" },
      { id: "sector-rotation", label: "Sector Rotation", icon: "BarChart3" },
      { id: "sector-backtest", label: "Sector Backtest", icon: "TrendingUp" },
      { id: "cot", label: "COT Positioning", icon: "BarChart3" },
      { id: "newsfeed", label: "Newsfeed", icon: "Newspaper" },
      { id: "calendar", label: "Economic Calendar", icon: "Calendar" },
      { id: "economic-data", label: "Economic Data", icon: "Database" },
      { id: "central-banks", label: "Central Banks", icon: "Building2" },
      { id: "projections", label: "Official Projections", icon: "FileText" },
      // ── MOVED FROM QUANTFORGE ── Crypto & sentiment intelligence
      { id: "onchain", label: "Crypto Market Data", icon: "Bitcoin", group: "MARKET" },
      { id: "sentiment", label: "News Sentiment", icon: "Newspaper", group: "MARKET" },
      // ── LEARN ── Study guide
      { id: "study-guide", label: "Macro Study Guide", icon: "BookOpen", group: "LEARN" },
    ],
  },
];

// ─── Concepts (mock — Quant Mind Concepts page) ───────────────────────────
// The Concepts page imports this from /data/mockData; the DB is not wired for
// concepts, so we ship an empty array. Add Concept rows here as needed.
export const concepts: Concept[] = [];
