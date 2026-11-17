// ─────────────────────────────────────────────────────────────────────────────
// mockData.ts — Project navigation config (sidebar).
//
// BATCH-QMIND: file stripped down to ONLY `projectNav`. All other sample /
// mock exports (sample strategies, bots, trades, playbooks, knowledge
// articles, papers, concepts, macro indicators, yield curve data, FX pairs,
// calendar events, watchlist items, hub stats, etc.) have been removed —
// they were not imported anywhere and the DB is the single source of truth
// for live data. Keeping the file because `AppShell.tsx` and `app/page.tsx`
// both import `projectNav` to render the sidebar.
// ─────────────────────────────────────────────────────────────────────────────

import type { ProjectNav, Concept } from "@/types";

// ─── Project Navigation ────────────────────────────────────────────────────

export const projectNav: ProjectNav[] = [
  {
    id: "hub",
    label: "Quant Hub",
    shortLabel: "Hub",
    icon: "Home",
    color: "#059669",
    tagline: "Unified quantitative workspace",
    sections: [
      { id: "overview", label: "Overview", icon: "LayoutDashboard" },
      // ── PLATFORM ── Cross-workspace infrastructure
      { id: "datasource", label: "Data Source", icon: "Database", group: "PLATFORM" },
      { id: "scheduler", label: "Scheduler", icon: "Clock", group: "PLATFORM" },
      { id: "notifications", label: "Notifications", icon: "Bell", group: "PLATFORM" },
      { id: "inbox", label: "Inbox", icon: "Inbox", group: "ALICE" },
    ],
  },
  {
    id: "quantforge",
    label: "QuantForge",
    tagline: "Strategy Backtesting & Validation Engine",
    shortLabel: "QuantForge",
    icon: "Flame",
    color: "#f97316",
    // QuantForge sections organized by the handbook's 7-stage workflow:
    // BUILD → TEST → VALIDATE → RISK → DEPLOY → MONITOR → RESEARCH → TOOLS
    // This progression mirrors a strategy's journey from conception to live deployment.
    // Based on Kieran Duff's "Beginner's Guide to Systematic Trading":
    //   1. Scout for edges → 2. Build from 4 components → 3. Inspect data →
    //   4. Test properly → 5. Risk + correlation → 6. Deploy → 7. Monitor
    sections: [
      // ── 1. BUILD ── Compose + author strategies (handbook stages 1-4)
      //    Start here. Write down your hypothesis, compose the 4 components,
      //    or use AI to generate strategy code.
      { id: "strategy-builder", label: "Strategy Builder", icon: "Hammer", group: "1 · BUILD" },
      { id: "ai", label: "AI Agent", icon: "Sparkles", group: "1 · BUILD" },
      { id: "templates", label: "Templates", icon: "BookOpen", group: "1 · BUILD" },
      { id: "versions", label: "Versions", icon: "ArrowLeftRight", group: "1 · BUILD" },

      // ── 2. TEST ── Run backtests + find optimal parameters (stage 5a)
      //    The Data Inspector (on the Backtest tab) lets you check data
      //    quality BEFORE committing to a backtest.
      { id: "backtest", label: "Backtest", icon: "BarChart3", group: "2 · TEST" },
      { id: "optimization", label: "Optimize", icon: "Grid3X3", group: "2 · TEST" },
      { id: "genetic", label: "Genetic Breeder", icon: "Dna", group: "2 · TEST" },
      { id: "ab", label: "Strategy A/B Test", icon: "GitBranch", group: "2 · TEST" },
      { id: "tournament", label: "Tournament", icon: "Trophy", group: "2 · TEST" },

      // ── 3. VALIDATE ── Verify the strategy is robust (stage 5b)
      //    Don't skip this — a backtest that looks good but fails walk-forward
      //    is just overfitting. These tools catch it.
      { id: "validation", label: "Walk-Forward", icon: "Shield", group: "3 · VALIDATE" },
      { id: "robustness", label: "Monte Carlo", icon: "Target", group: "3 · VALIDATE" },
      { id: "stress", label: "Stress Test", icon: "Flame", group: "3 · VALIDATE" },
      { id: "prop-firm", label: "Prop Firm Sim", icon: "ShieldCheck", group: "3 · VALIDATE" },
      { id: "prop-firm-lab", label: "Prop Firm Lab", icon: "FlaskConical", group: "3 · VALIDATE" },

      // ── 4. RISK ── Position sizing, correlation, kill switch (stage 6)
      //    Sizing decides whether a losing streak dents your account or
      //    destroys it. Check correlation + regime here.
      { id: "risk", label: "Risk Engine", icon: "ShieldAlert", group: "4 · RISK" },
      { id: "portfolio", label: "Portfolio", icon: "Briefcase", group: "4 · RISK" },
      { id: "attribution", label: "Attribution", icon: "PieChart", group: "4 · RISK" },
      { id: "regime", label: "Equity Regime", icon: "Waves", group: "4 · RISK" },

      // ── 5. DEPLOY ── Go live (stage 7)
      //    Demo → live. Paper trade first. Set up alerts.
      { id: "paper", label: "Paper Trade", icon: "Radio", group: "5 · DEPLOY" },
      { id: "alerts", label: "Alerts", icon: "Bell", group: "5 · DEPLOY" },

      // ── 6. MONITOR ── Track running systems (post-deploy)
      //    Watch your bots. Detect drift. Replay past trades.
      { id: "bots", label: "Bot Dashboard", icon: "Bot", group: "6 · MONITOR" },
      { id: "anomaly", label: "Anomaly Detection", icon: "Eye", group: "6 · MONITOR" },
      { id: "replay", label: "Backtest Replay", icon: "Gauge", group: "6 · MONITOR" },

      // ── 7. RESEARCH ── Data mining + factor discovery (feeds back into BUILD)
      //    These tools help you find edges. Use them to understand what
      //    drove your P&L, discover new factors, and cluster trade patterns.
      //    Findings feed back into stage 1 (Strategy Builder).
      { id: "feature-importance", label: "Feature Importance", icon: "BarChart3", group: "7 · RESEARCH" },
      { id: "parameter-heatmap", label: "Parameter Heatmap", icon: "Grid3X3", group: "7 · RESEARCH" },
      { id: "walk-forward-retrain", label: "Walk-Forward Retrain", icon: "RefreshCw", group: "7 · RESEARCH" },
      { id: "factor-mining", label: "Factor Mining", icon: "Search", group: "7 · RESEARCH" },
      { id: "trade-clustering", label: "Trade Clustering", icon: "Layers", group: "7 · RESEARCH" },

      // ── TOOLS ── Export + experimental (not part of the core workflow)
      { id: "pdf", label: "Export PDF", icon: "FileDown", group: "TOOLS" },
      { id: "ict-scanner", label: "ICT Scanner (unproven)", icon: "Crosshair", group: "TOOLS" },
    ],
  },
  {
    id: "quantmind",
    label: "Quant Mind",
    tagline: "Knowledge Feed & Idea Extraction",
    shortLabel: "Quant Mind",
    icon: "Brain",
    color: "#8b5cf6",
    sections: [
      { id: "feed", label: "Knowledge Feed", icon: "Rss" },
      { id: "ideas", label: "Trading Ideas", icon: "Lightbulb" },
      { id: "papers", label: "Papers", icon: "BookOpen" },
      { id: "reports", label: "Reports", icon: "FileText" },
      { id: "analytics", label: "Analytics", icon: "BarChart3" },
      { id: "sources", label: "Sources", icon: "Database" },
      // Scheduler + Notifications moved to Hub → Platform group
      { id: "hypothesis-graph", label: "Hypothesis Graph", icon: "Network" },
      // BATCH-QMIND: dead-end stub pages (Issues / Tracked Entities / Concepts) removed — pointed at non-existent /api/oa/ endpoints.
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
  {
    id: "edgelog",
    label: "EdgeLog",
    tagline: "Trading Journal & Performance Analytics",
    shortLabel: "EdgeLog",
    icon: "NotebookPen",
    color: "#ec4899",
    sections: [
      { id: "dashboard", label: "Dashboard", icon: "LayoutDashboard" },
      { id: "trade-log", label: "Trade Log", icon: "ArrowLeftRight" },
      { id: "trade-replay", label: "Trade Replay", icon: "Play" },
      { id: "analytics", label: "Analytics", icon: "BarChart2" },
      { id: "calendar", label: "Calendar", icon: "Calendar" },
      { id: "playbooks", label: "Playbooks", icon: "ScrollText" },
      { id: "notes", label: "Notes", icon: "BookOpen" },
      { id: "import", label: "Import", icon: "Upload" },
      { id: "ai-coach", label: "AI Coach", icon: "Sparkles" },
    ],
  },
  {
    id: "quantloop",
    label: "Quant Loop",
    tagline: "Self-Improving AI Trading Engine",
    shortLabel: "Quant Loop",
    icon: "RefreshCw",
    color: "#8b5cf6",
    sections: [
      { id: "overview", label: "Overview", icon: "LayoutDashboard" },
      { id: "hypotheses", label: "Hypotheses", icon: "Network" },
      { id: "prior", label: "Search Prior", icon: "BarChart2" },
      { id: "audit", label: "Live vs BT Gap", icon: "Activity" },
      { id: "intelligence", label: "Intelligence", icon: "Brain" },
      { id: "alpha-universe", label: "Alpha Universe", icon: "Atom", group: "ALPHA" },
      { id: "dimension-intel", label: "Dimension Intel", icon: "Brain", group: "ALPHA" },
      { id: "search-space", label: "Search Space", icon: "Search", group: "ALPHA" },
      { id: "governance", label: "Governance", icon: "Shield" },
    ],
  }
];

// ─── Concepts (mock — Quant Mind Concepts page) ───────────────────────────
// The Concepts page imports this from /data/mockData; the DB is not wired for
// concepts, so we ship an empty array. Add Concept rows here as needed.
export const concepts: Concept[] = [];
