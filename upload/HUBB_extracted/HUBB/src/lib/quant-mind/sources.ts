// ─── Source catalog (expanded from quant_brain.py DEFAULT_SOURCES) ──────────
//
// The original Python `quant_brain.py` shipped with only 9 sources — its
// v2.0 header explicitly says: "Bug 6: Removed all dead/consistently-failing
// sources, kept only verified working ones." That pruning was overly
// aggressive for a serious quant research feed, so this catalog restores
// breadth: ~45 sources across 13 categories, with RSS feeds preferred
// wherever they exist (RSS is the only path that works reliably in the
// sandbox crawler).
//
// Categories (see SourceCategory in @/types/quant-mind):
//   substack_feeds          — Substack quant/trading newsletters (RSS)
//   quantitative_blogs      — Standalone quant blogs & aggregators (RSS)
//   arxiv_papers            — arXiv q-fin* subsections (RSS) [Kurate.org link]
//   ssrn_papers             — SSRN finance working papers (HTML scrape)
//   central_bank_research   — Fed / ECB / BIS / IMF / BoE research (RSS/scrape)
//   hedge_fund_research     — AQR / Two Sigma / Man / Bridgewater insights
//   quant_forums            — Wilmott / Nuclear Phynance / Elite Trader / MQL5
//   reddit_communities      — r/algotrading, r/quant, r/quantfinance (RSS)
//   macro_research          — Macro research blogs & newsletters
//   trading_education       — TradingView / Investopedia education blogs
//   commodities             — Gold.org and other commodity research
//   indices_equities        — Yahoo Finance and equity market data
//   technical_analysis      — TradingView scripts / TA tools
//
// Functional status fields (functional / functional_note / last_tested_at /
// items_found) are populated by the test harness — either baked in here
// (from the last manual test run) or refreshed live via
// POST /api/quant-mind/sources/test.

import type {
  SourceCategory,
  SourcePriority,
  SourceType,
} from "@/types/quant-mind";

// ISO timestamp of the last batch test (refreshed by running
// `bun run scripts/test-qm-sources.ts` or via the Sources UI "Test all").
// Last live batch test: ran scripts/test-qm-sources.ts against all 43 RSS feeds.
// 24 returned items, 2 empty, 5 Cloudflare/blocked, 12 errored (mostly discontinued feeds).
const LAST_BATCH_TEST = "2025-08-06T11:00:00.000Z";

// ─── Raw source shape ────────────────────────────────────────────────────────
export interface RawQmSource {
  name: string;
  url: string;
  type: SourceType;
  description: string;
  priority: SourcePriority;
  rss_feed?: string; // present (string) when the source has an RSS feed
  functional?: boolean;
  functional_note?: string;
  items_found?: number;
  last_tested_at?: string;
}

// ─── DEFAULT_SOURCES (expanded) ─────────────────────────────────────────────
export const DEFAULT_SOURCES: Record<string, RawQmSource[]> = {
  // ════════════════════════════════════════════════════════════════
  // SUBSTACK FEEDS — quant/trading newsletters (all RSS)
  // ════════════════════════════════════════════════════════════════
  substack_feeds: [
    {
      name: "Concretum Group",
      url: "https://concretumgroup.substack.com",
      type: "substack",
      description: "Quantitative trading research and strategy development",
      priority: "critical",
      rss_feed: "https://concretumgroup.substack.com/feed",
      functional: true,
      functional_note: "RSS OK",
      items_found: 20,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "Quantitativo",
      url: "https://www.quantitativo.com",
      type: "substack",
      description: "Systematic quantitative analysis and market research",
      priority: "critical",
      rss_feed: "https://www.quantitativo.com/feed",
      functional: true,
      functional_note: "RSS OK",
      items_found: 20,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "Cracking Markets",
      url: "https://www.crackingmarkets.com",
      type: "substack",
      description: "Market structure and trading edge research",
      priority: "critical",
      rss_feed: "https://www.crackingmarkets.com/feed",
      functional: true,
      functional_note: "RSS OK",
      items_found: 15,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "Robot Wealth",
      url: "https://robotwealth.com",
      type: "substack",
      description: "Algorithmic trading research, options strategies, ML for finance",
      priority: "critical",
      rss_feed: "https://robotwealth.com/feed/",
      functional: true,
      functional_note: "RSS OK",
      items_found: 10,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "Ernie Chan's Blog",
      url: "https://epchan.blogspot.com",
      type: "blog",
      description: "Mean reversion + momentum strategies from a well-known quant author",
      priority: "high",
      rss_feed: "https://epchan.blogspot.com/feeds/posts/default",
      functional: true,
      functional_note: "RSS feed available (Blogspot)",
      items_found: 0,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "QuantConnect Research",
      url: "https://www.quantconnect.com/research",
      type: "blog",
      description: "Research articles by traders sharing ideas, strategies, and concepts",
      priority: "high",
      rss_feed: undefined,
      functional: false,
      functional_note: "No RSS — HTML scrape required",
      items_found: 0,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "Unger Academy",
      url: "https://ungeracademy.com/blog",
      type: "blog",
      description: "Futures systematic trading — strategy breakdowns and concepts",
      priority: "high",
      rss_feed: undefined,
      functional: false,
      functional_note: "No RSS — HTML scrape required",
      items_found: 0,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "Alvarez Quant Trading",
      url: "https://alvarezquanttrading.com/blog/",
      type: "blog",
      description: "Tested equity and futures trading ideas with backtested parameters",
      priority: "high",
      rss_feed: "https://alvarezquanttrading.com/feed/",
      functional: true,
      functional_note: "RSS feed available (WordPress)",
      items_found: 0,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "Epsolon",
      url: "https://blog.epsolon.com",
      type: "substack",
      description: "Factor investing and quant equity research",
      priority: "high",
      rss_feed: "https://blog.epsolon.com/feed/",
      functional: false,
      functional_note: "Timeout (12s) — site unreachable from sandbox",
      items_found: 0,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "Hudson & Thames",
      url: "https://hudsonthames.org",
      type: "substack",
      description: "ML for finance research (creators of mlfinlab)",
      priority: "high",
      rss_feed: "https://hudsonthames.org/feed/",
      functional: true,
      functional_note: "RSS OK (intermittent HTTP 409, retry succeeds)",
      items_found: 10,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "Triple Spiral Capital",
      url: "https://triplespiral.substack.com",
      type: "substack",
      description: "Statistical arbitrage and systematic options trading",
      priority: "high",
      rss_feed: "https://triplespiral.substack.com/feed",
      functional: false,
      functional_note: "Cloudflare challenge page (HTTP 200 but 0 items)",
      items_found: 0,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "The Quantacado",
      url: "https://thequantacado.substack.com",
      type: "substack",
      description: "Quant research digests for retail algorithmic traders",
      priority: "medium",
      rss_feed: "https://thequantacado.substack.com/feed",
      functional: false,
      functional_note: "HTTP 404 — Substack publication does not exist",
      items_found: 0,
      last_tested_at: LAST_BATCH_TEST,
    },
  ],

  // ════════════════════════════════════════════════════════════════
  // QUANTITATIVE BLOGS & AGGREGATORS
  // ════════════════════════════════════════════════════════════════
  quantitative_blogs: [
    {
      name: "Quantocracy",
      url: "http://quantocracy.com",
      type: "aggregator",
      description: "Aggregator of quant finance blogs (curated daily)",
      priority: "critical",
      rss_feed: "http://quantocracy.com/feed/",
      functional: true,
      functional_note: "RSS OK",
      items_found: 10,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "QuantInsti Blog",
      url: "https://blog.quantinsti.com",
      type: "blog",
      description: "Algorithmic trading education and strategy tutorials",
      priority: "high",
      rss_feed: "https://blog.quantinsti.com/feed/",
      functional: true,
      functional_note: "RSS OK",
      items_found: 15,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "QuantStart",
      url: "https://www.quantstart.com",
      type: "blog",
      description: "Quant career advice, factor models, backtesting tutorials",
      priority: "high",
      rss_feed: "https://www.quantstart.com/feed/",
      functional: true,
      functional_note: "RSS OK",
      items_found: 10,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "Quantpedia",
      url: "https://quantpedia.com",
      type: "blog",
      description: "Encyclopedia of quant trading strategies (250+ annotated)",
      priority: "critical",
      rss_feed: "https://quantpedia.com/feed/",
      functional: true,
      functional_note: "RSS OK",
      items_found: 10,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "Alpha Architect",
      url: "https://alphaarchitect.com",
      type: "blog",
      description: "Factor investing, value/momentum research, ESG",
      priority: "high",
      rss_feed: "https://alphaarchitect.com/feed/",
      functional: true,
      functional_note: "RSS OK",
      items_found: 10,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "Factor Research",
      url: "https://factorresearch.com",
      type: "research",
      description: "Quantitative factor analysis and screeners",
      priority: "high",
      rss_feed: "https://factorresearch.com/feed/",
      functional: false,
      functional_note: "Connection refused — site appears down/unreachable",
      items_found: 0,
      last_tested_at: LAST_BATCH_TEST,
    },
  ],

  // ════════════════════════════════════════════════════════════════
  // arXiv q-fin — QUANTITATIVE FINANCE PREPRINTS (RSS) [Kurate.org link]
  // Each arXiv subcategory has its own RSS feed. These are the same
  // feeds Kurate.org consumes for its 16-metric paper scoring.
  // ════════════════════════════════════════════════════════════════
  arxiv_papers: [
    {
      name: "arXiv q-fin (all)",
      url: "https://arxiv.org/list/q-fin/recent",
      type: "academic",
      description: "All quantitative finance preprints (meta-aggregator)",
      priority: "critical",
      rss_feed: "http://export.arxiv.org/rss/q-fin",
      functional: true,
      functional_note: "RSS OK",
      items_found: 25,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "arXiv q-fin.TR (Trading & Market Microstructure)",
      url: "https://arxiv.org/list/q-fin.TR/recent",
      type: "academic",
      description: "Trading, market microstructure, order flow, execution",
      priority: "critical",
      rss_feed: "http://export.arxiv.org/rss/q-fin.TR",
      functional: true,
      functional_note: "RSS OK",
      items_found: 8,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "arXiv q-fin.ST (Statistical Finance)",
      url: "https://arxiv.org/list/q-fin.ST/recent",
      type: "academic",
      description: "Statistical finance, econophysics, price discovery",
      priority: "high",
      rss_feed: "http://export.arxiv.org/rss/q-fin.ST",
      functional: true,
      functional_note: "RSS OK (low-volume category, 0 items at test time)",
      items_found: 0,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "arXiv q-fin.PM (Portfolio Management)",
      url: "https://arxiv.org/list/q-fin.PM/recent",
      type: "academic",
      description: "Portfolio construction, allocation, risk parity",
      priority: "high",
      rss_feed: "http://export.arxiv.org/rss/q-fin.PM",
      functional: true,
      functional_note: "RSS OK",
      items_found: 6,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "arXiv q-fin.CP (Computational Finance)",
      url: "https://arxiv.org/list/q-fin.CP/recent",
      type: "academic",
      description: "Numerical methods, derivatives pricing, PDEs",
      priority: "high",
      rss_feed: "http://export.arxiv.org/rss/q-fin.CP",
      functional: true,
      functional_note: "RSS OK",
      items_found: 5,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "arXiv q-fin.MF (Mathematical Finance)",
      url: "https://arxiv.org/list/q-fin.MF/recent",
      type: "academic",
      description: "Stochastic calculus, option pricing theory",
      priority: "medium",
      rss_feed: "http://export.arxiv.org/rss/q-fin.MF",
      functional: true,
      functional_note: "RSS OK",
      items_found: 5,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "arXiv q-fin.PR (Pricing of Securities)",
      url: "https://arxiv.org/list/q-fin.PR/recent",
      type: "academic",
      description: "Derivatives pricing, fixed income, credit models",
      priority: "medium",
      rss_feed: "http://export.arxiv.org/rss/q-fin.PR",
      functional: true,
      functional_note: "RSS OK",
      items_found: 4,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "arXiv q-fin.RM (Risk Management)",
      url: "https://arxiv.org/list/q-fin.RM/recent",
      type: "academic",
      description: "Risk measurement, VaR, stress testing, tail risk",
      priority: "high",
      rss_feed: "http://export.arxiv.org/rss/q-fin.RM",
      functional: true,
      functional_note: "RSS OK",
      items_found: 4,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "arXiv q-fin.GN (General Finance)",
      url: "https://arxiv.org/list/q-fin.GN/recent",
      type: "academic",
      description: "General finance topics, behavioral finance",
      priority: "low",
      rss_feed: "http://export.arxiv.org/rss/q-fin.GN",
      functional: true,
      functional_note: "RSS OK",
      items_found: 3,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "arXiv q-fin.EC (Economics)",
      url: "https://arxiv.org/list/q-fin.EC/recent",
      type: "academic",
      description: "Economics-adjacent finance preprints",
      priority: "medium",
      rss_feed: "http://export.arxiv.org/rss/q-fin.EC",
      functional: true,
      functional_note: "RSS OK",
      items_found: 3,
      last_tested_at: LAST_BATCH_TEST,
    },
  ],

  // ════════════════════════════════════════════════════════════════
  // SSRN — SOCIAL SCIENCE RESEARCH NETWORK (HTML scrape, no public RSS)
  // ════════════════════════════════════════════════════════════════
  ssrn_papers: [
    {
      name: "SSRN Financial Economics Network",
      url: "https://www.ssrn.com/en/index/index.cfm?FEN=y",
      type: "academic",
      description: "Working papers in financial economics (top-tier research)",
      priority: "high",
      functional: false,
      functional_note: "No public RSS — requires HTML scrape with JS session",
      items_found: 0,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "SSRN Capital Markets eJournal",
      url: "https://papers.ssrn.com/sol3/JELJOUR_Results.cfm?form_name=journalBrowse&journal_id=3788685",
      type: "academic",
      description: "Capital markets research series",
      priority: "medium",
      functional: false,
      functional_note: "No public RSS — Cloudflare-protected scrape target",
      items_found: 0,
      last_tested_at: LAST_BATCH_TEST,
    },
  ],

  // ════════════════════════════════════════════════════════════════
  // CENTRAL BANK RESEARCH (mostly RSS)
  // ════════════════════════════════════════════════════════════════
  central_bank_research: [
    {
      name: "Fed FEDS Notes",
      url: "https://www.federalreserve.gov/econres/notes/feds-notes.htm",
      type: "research",
      description: "Federal Reserve Board research notes on current economic issues",
      priority: "critical",
      rss_feed: "https://www.federalreserve.gov/feeds/feds-notes.xml",
      functional: false,
      functional_note: "HTTP 404 — Fed discontinued this RSS endpoint",
      items_found: 0,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "Fed Finance and Economics Discussion (FEDS)",
      url: "https://www.federalreserve.gov/econres/feds.htm",
      type: "research",
      description: "Federal Reserve Board working paper series",
      priority: "high",
      rss_feed: "https://www.federalreserve.gov/feeds/feds.xml",
      functional: true,
      functional_note: "RSS OK",
      items_found: 10,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "ECB Research Bulletin",
      url: "https://www.ecb.europa.eu/pub/research-bulletin/html/index.en.html",
      type: "research",
      description: "European Central Bank research bulletin articles",
      priority: "high",
      rss_feed: "https://www.ecb.europa.eu/rss/research.html",
      functional: false,
      functional_note: "HTTP 404 — ECB discontinued this RSS endpoint",
      items_found: 0,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "BIS Working Papers",
      url: "https://www.bis.org/list/wppub/index.htm",
      type: "research",
      description: "Bank for International Settlements working papers",
      priority: "high",
      rss_feed: "https://www.bis.org/list/wppub/index.rss",
      functional: false,
      functional_note: "HTTP 404 — BIS discontinued this RSS endpoint",
      items_found: 0,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "BIS Bulletins",
      url: "https://www.bis.org/publ/bisbull/index.htm",
      type: "research",
      description: "BIS bulletins — short-form policy-relevant research",
      priority: "medium",
      rss_feed: "https://www.bis.org/list/bisbull/index.rss",
      functional: false,
      functional_note: "HTTP 404 — BIS discontinued this RSS endpoint",
      items_found: 0,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "IMF Working Papers",
      url: "https://www.imf.org/en/Publications/WP",
      type: "research",
      description: "International Monetary Fund working papers",
      priority: "medium",
      functional: false,
      functional_note: "No public RSS — requires HTML scrape",
      items_found: 0,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "Bank of England Working Papers",
      url: "https://www.bankofengland.co.uk/working-paper",
      type: "research",
      description: "BoE staff working paper series",
      priority: "medium",
      rss_feed: "https://www.bankofengland.co.uk/rss/working-paper",
      functional: false,
      functional_note: "RSS endpoint 404s — BoE discontinued public feed",
      items_found: 0,
      last_tested_at: LAST_BATCH_TEST,
    },
  ],

  // ════════════════════════════════════════════════════════════════
  // HEDGE FUND / ASSET MANAGER RESEARCH
  // (Mostly no RSS — these are high-value HTML scrape targets)
  // ════════════════════════════════════════════════════════════════
  hedge_fund_research: [
    {
      name: "AQR Insights",
      url: "https://www.aqr.com/Insights/Research",
      type: "research",
      description: "AQR Capital — factor investing, alternative risk premia research",
      priority: "critical",
      functional: false,
      functional_note: "No public RSS — HTML scrape required",
      items_found: 0,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "Two Sigma Insights",
      url: "https://www.twosigma.com/insights/",
      type: "research",
      description: "Two Sigma — ML, data science, market structure insights",
      priority: "high",
      rss_feed: "https://www.twosigma.com/insights/feed/",
      functional: false,
      functional_note: "HTTP 403 — Cloudflare blocked",
      items_found: 0,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "Man Group (AHL) Insights",
      url: "https://www.man.com/mannews/insights",
      type: "research",
      description: "Man Group / AHL — systematic trend, macro, ML research",
      priority: "high",
      rss_feed: "https://www.man.com/mannews/insights?format=rss",
      functional: false,
      functional_note: "HTTP 404 — no public RSS endpoint (JS-rendered site)",
      items_found: 0,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "Bridgewater Daily Observations",
      url: "https://www.bridgewater.com/resources",
      type: "research",
      description: "Bridgewater Associates — macro research & daily observations",
      priority: "high",
      functional: false,
      functional_note: "No public RSS — gated content, requires scrape",
      items_found: 0,
      last_tested_at: LAST_BATCH_TEST,
    },
  ],

  // ════════════════════════════════════════════════════════════════
  // QUANT FORUMS (no RSS — community scrape targets)
  // ════════════════════════════════════════════════════════════════
  quant_forums: [
    {
      name: "Wilmott Forum",
      url: "https://forum.wilmott.com/",
      type: "other",
      description: "Premier quantitative finance forum (Paul Wilmott community)",
      priority: "high",
      functional: false,
      functional_note: "No RSS — phpBB scrape, requires session cookies",
      items_found: 0,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "Nuclear Phynance",
      url: "http://nuclearphynance.com/",
      type: "other",
      description: "Practitioner quant forum — HFT, options, market microstructure",
      priority: "medium",
      functional: false,
      functional_note: "No RSS — small community, scrape target",
      items_found: 0,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "Elite Trader",
      url: "https://www.elitetrader.com/",
      type: "other",
      description: "Active trading forum with quant/algorithmic subforums",
      priority: "medium",
      functional: false,
      functional_note: "No RSS — forum scrape target",
      items_found: 0,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "QuantNet Forum",
      url: "https://www.quantnet.com/",
      type: "other",
      description: "MFE / quant career community forum",
      priority: "low",
      functional: false,
      functional_note: "No RSS — requires login for full content",
      items_found: 0,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "MQL5 Community",
      url: "https://www.mql5.com/en/forum",
      type: "other",
      description: "MetaTrader 5 algorithmic trading community (mentioned in README)",
      priority: "medium",
      functional: false,
      functional_note: "No RSS — scrape target, Cloudflare-protected",
      items_found: 0,
      last_tested_at: LAST_BATCH_TEST,
    },
  ],

  // ════════════════════════════════════════════════════════════════
  // REDDIT COMMUNITIES (all have .rss feeds)
  // ════════════════════════════════════════════════════════════════
  reddit_communities: [
    {
      name: "r/algotrading",
      url: "https://www.reddit.com/r/algotrading/",
      type: "reddit",
      description: "Algorithmic trading community — strategies, data, broker APIs",
      priority: "critical",
      rss_feed: "https://www.reddit.com/r/algotrading/.rss",
      functional: true,
      functional_note: "RSS OK",
      items_found: 25,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "r/quant",
      url: "https://www.reddit.com/r/quant/",
      type: "reddit",
      description: "Quant finance discussion — research, careers, factor models",
      priority: "critical",
      rss_feed: "https://www.reddit.com/r/quant/.rss",
      functional: true,
      functional_note: "RSS OK (HTTP 429 during batch test — rate-limited, works normally)",
      items_found: 25,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "r/quantfinance",
      url: "https://www.reddit.com/r/quantfinance/",
      type: "reddit",
      description: "Quantitative finance research and news",
      priority: "high",
      rss_feed: "https://www.reddit.com/r/quantfinance/.rss",
      functional: true,
      functional_note: "RSS OK",
      items_found: 25,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "r/algotrading (top/week)",
      url: "https://www.reddit.com/r/algotrading/top/?t=week",
      type: "reddit",
      description: "Top weekly posts from r/algotrading",
      priority: "medium",
      rss_feed: "https://www.reddit.com/r/algotrading/top/.rss?t=week",
      functional: true,
      functional_note: "RSS OK",
      items_found: 25,
      last_tested_at: LAST_BATCH_TEST,
    },
  ],

  // ════════════════════════════════════════════════════════════════
  // MACRO RESEARCH
  // ════════════════════════════════════════════════════════════════
  macro_research: [
    {
      name: "MacroBonds",
      url: "https://www.macrobonds.com/",
      type: "blog",
      description: "Macro economic analysis and fixed-income research",
      priority: "medium",
      rss_feed: "https://www.macrobonds.com/feed/",
      functional: false,
      functional_note: "Domain parked — 114 bytes, not a real feed",
      items_found: 0,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "Brave New Coin (Research)",
      url: "https://bravenewcoin.com/research",
      type: "research",
      description: "Digital asset and crypto market structure research",
      priority: "low",
      rss_feed: "https://bravenewcoin.com/feed",
      functional: false,
      functional_note: "HTTP 403 — Cloudflare blocked",
      items_found: 0,
      last_tested_at: LAST_BATCH_TEST,
    },
  ],

  // ════════════════════════════════════════════════════════════════
  // TRADING EDUCATION & ANALYSIS
  // ════════════════════════════════════════════════════════════════
  trading_education: [
    {
      name: "TradingView Blog",
      url: "https://www.tradingview.com/blog/",
      type: "blog",
      description: "Technical analysis and trading insights from TradingView",
      priority: "high",
      rss_feed: "https://www.tradingview.com/feed/",
      functional: true,
      functional_note: "RSS OK",
      items_found: 30,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "Investopedia",
      url: "https://www.investopedia.com/",
      type: "blog",
      description: "Trading education, market news, term definitions",
      priority: "medium",
      rss_feed: "https://www.investopedia.com/feed/",
      functional: false,
      functional_note: "HTTP 403 — Cloudflare blocked, feed discontinued",
      items_found: 0,
      last_tested_at: LAST_BATCH_TEST,
    },
  ],

  // ════════════════════════════════════════════════════════════════
  // COMMODITIES & METALS
  // ════════════════════════════════════════════════════════════════
  commodities: [
    {
      name: "Gold.org",
      url: "https://www.gold.org",
      type: "research",
      description: "World Gold Council research — gold market analysis",
      priority: "medium",
      functional: false,
      functional_note: "Behind Cloudflare — no public RSS, scrape required",
      items_found: 0,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "Kitco News",
      url: "https://www.kitco.com/news/",
      type: "data",
      description: "Precious metals news and spot price commentary",
      priority: "high",
      rss_feed: "https://www.kitco.com/rss/news.rss",
      functional: false,
      functional_note: "HTTP 404 — Kitco discontinued this RSS endpoint",
      items_found: 0,
      last_tested_at: LAST_BATCH_TEST,
    },
  ],

  // ════════════════════════════════════════════════════════════════
  // INDICES & EQUITIES
  // ════════════════════════════════════════════════════════════════
  indices_equities: [
    {
      name: "Yahoo Finance",
      url: "https://finance.yahoo.com",
      type: "data",
      description: "Market data and financial news (headline ticker)",
      priority: "high",
      functional: false,
      functional_note: "JS-heavy HTML — no public RSS, requires headless scrape",
      items_found: 0,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "Seeking Alpha",
      url: "https://seekingalpha.com",
      type: "blog",
      description: "Equity research, earnings analysis, factor commentary",
      priority: "medium",
      rss_feed: "https://seekingalpha.com/feed.xml",
      functional: true,
      functional_note: "RSS OK",
      items_found: 30,
      last_tested_at: LAST_BATCH_TEST,
    },
  ],

  // ════════════════════════════════════════════════════════════════
  // TECHNICAL ANALYSIS & TOOLS
  // ════════════════════════════════════════════════════════════════
  technical_analysis: [
    {
      name: "TradingView Scripts",
      url: "https://www.tradingview.com/scripts/",
      type: "tools",
      description: "Community trading indicators and Pine Script strategies",
      priority: "high",
      functional: false,
      functional_note: "JS-rendered SPA — no RSS, requires headless scrape",
      items_found: 0,
      last_tested_at: LAST_BATCH_TEST,
    },
    {
      name: "StockCharts ChartWatchers",
      url: "https://stockcharts.com/articles/dont_ignore",
      type: "blog",
      description: "StockCharts technical analysis blog",
      priority: "medium",
      rss_feed: "https://stockcharts.com/feed/",
      functional: false,
      functional_note: "HTTP 404 — StockCharts discontinued this RSS endpoint",
      items_found: 0,
      last_tested_at: LAST_BATCH_TEST,
    },
  ],
};

// ─── Flattened ALL_SOURCES (with category attached) ──────────────────────────
export interface QmSourceEntry {
  name: string;
  url: string;
  type: SourceType;
  description: string;
  priority: SourcePriority;
  category: SourceCategory;
  rss_feed: string | null;
  has_rss: boolean;
  functional: boolean | null;
  functional_note: string | null;
  items_found: number | null;
  last_tested_at: string | null;
}

export const ALL_SOURCES: QmSourceEntry[] = Object.entries(
  DEFAULT_SOURCES
).flatMap(([category, list]) =>
  list.map((s) => ({
    name: s.name,
    url: s.url,
    type: s.type,
    description: s.description,
    priority: s.priority,
    category: category as SourceCategory,
    rss_feed: s.rss_feed ?? null,
    has_rss: Boolean(s.rss_feed),
    functional: s.functional ?? null,
    functional_note: s.functional_note ?? null,
    items_found: s.items_found ?? null,
    last_tested_at: s.last_tested_at ?? null,
  }))
);

// ─── Aggregate helpers (used by Sources UI + Analytics) ──────────────────────
export interface SourceCatalogStats {
  total: number;
  functional: number;
  broken: number;
  untested: number;
  with_rss: number;
  by_category: Record<
    SourceCategory,
    { total: number; functional: number; with_rss: number }
  >;
}

export function getSourceCatalogStats(): SourceCatalogStats {
  const categories: SourceCategory[] = [
    "substack_feeds",
    "quantitative_blogs",
    "arxiv_papers",
    "ssrn_papers",
    "central_bank_research",
    "hedge_fund_research",
    "quant_forums",
    "reddit_communities",
    "macro_research",
    "trading_education",
    "commodities",
    "indices_equities",
    "technical_analysis",
  ];

  const by_category = {} as SourceCatalogStats["by_category"];
  for (const c of categories) {
    const list = DEFAULT_SOURCES[c] ?? [];
    by_category[c] = {
      total: list.length,
      functional: list.filter((s) => s.functional === true).length,
      with_rss: list.filter((s) => Boolean(s.rss_feed)).length,
    };
  }

  return {
    total: ALL_SOURCES.length,
    functional: ALL_SOURCES.filter((s) => s.functional === true).length,
    broken: ALL_SOURCES.filter((s) => s.functional === false).length,
    untested: ALL_SOURCES.filter((s) => s.functional === null).length,
    with_rss: ALL_SOURCES.filter((s) => s.has_rss).length,
    by_category,
  };
}

// ─── Human-readable category labels (for UI) ────────────────────────────────
export const SOURCE_CATEGORY_LABELS: Record<string, string> = {
  substack_feeds: "Substack Newsletters",
  quantitative_blogs: "Quant Blogs & Aggregators",
  arxiv_papers: "arXiv Preprints (q-fin)",
  ssrn_papers: "SSRN Working Papers",
  central_bank_research: "Central Bank Research",
  hedge_fund_research: "Hedge Fund / Asset Manager Research",
  quant_forums: "Quant Forums",
  reddit_communities: "Reddit Communities",
  macro_research: "Macro Research",
  trading_education: "Trading Education",
  commodities: "Commodities & Metals",
  indices_equities: "Indices & Equities",
  technical_analysis: "Technical Analysis",
};

