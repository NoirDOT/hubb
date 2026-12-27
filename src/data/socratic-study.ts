// ─── Socratic study layer for the Macro Study Guide ──────────────────────────
//
// Maps the socratic-tutor skill (diagnostic placement, 0–5 skill map,
// one-question-at-a-time loops, earned levels, spaced review, final
// assessment) onto the existing 17 StudyGuide modules. The module content
// in macro-study-guide.ts stays the lesson material; this file adds the
// interactive checks, diagnostic, and final assessment that turn passive
// reading into earned levels. Pure data + helpers — UI lives in
// StudyGuidePage.tsx, progress persistence is localStorage there.

export const LEVEL_LABELS = [
  "0 · unaware",
  "1 · heard of it",
  "2 · can follow along",
  "3 · can do with help",
  "4 · can do independently",
  "5 · can teach it",
] as const;

export interface SocraticQuestion {
  module: number;
  question: string;
  options: string[];
  correctIndex: number;
  /** Narrower hint shown after the first wrong attempt. */
  hint: string;
  /** Direct explanation — shown after 2 failed attempts or "just tell me". */
  explanation: string;
}

const q = (
  module: number,
  question: string,
  options: string[],
  correctIndex: number,
  hint: string,
  explanation: string,
): SocraticQuestion => ({ module, question, options, correctIndex, hint, explanation });

/** Two Socratic checks per module (levels 0–12), aligned to module content. */
export const MODULE_CHECKS: Record<number, SocraticQuestion[]> = {
  0: [
    q(0, "Growth is expanding but inflation is falling. Which regime box is that?",
      ["Late-cycle boom (Box 1)", "Goldilocks (Box 2)", "Deflationary recession (Box 4)"], 1,
      "Expansion means one axis is 'growth up'. Falling inflation points to the box where things get easier, not overheated.",
      "Goldilocks (Box 2): expansion + falling inflation. Equities and bonds can both rally; the dollar usually softens."),
    q(0, "Why does macro matter more than company news when you trade EUR/USD?",
      ["Companies don't affect currencies", "EUR and USD are driven by aggregate forces (rates, growth, inflation), not one firm", "Charts work better on FX"], 1,
      "Think about what actually sets the price of the euro versus the dollar.",
      "FX prices are set by economy-wide forces — rate paths, growth, inflation — responding to millions of participants. One company's earnings barely register."),
  ],
  1: [
    q(1, "Which of these is NOT one of the four macro forces?",
      ["Growth", "Seasonality (time of year)", "Risk sentiment"], 1,
      "The four forces describe the economy and the central bank's response to it.",
      "The four forces are growth, inflation, monetary policy, and risk sentiment. Seasonality patterns exist, but they are not a macro force."),
    q(1, "In top-down thinking, where do you start?",
      ["With a chart pattern on your pair", "With the worldview/global regime, then narrow to theme, currency, pair, setup", "With the news headline"], 1,
      "Start widest, end narrowest. The chart is the last step, not the first.",
      "Worldview → regional theme → currency ranking → pair selection → technical setup. Starting from the chart retrofits a story onto noise and destroys the edge."),
  ],
  2: [
    q(2, "The Fed holds rates steady (fully expected) but signals cuts are coming. The market reads this as…",
      ["Hawkish — rates stay high", "Dovish surprise — the future path got easier than priced", "No reaction, decisions are what matter"], 1,
      "The decision was priced. What moved was the guidance about the FUTURE path.",
      "Dovish surprise. Markets trade the expected future path, not the already-priced decision — guidance is the real lever."),
    q(2, "A hike paired with 'we are prepared to do more' would usually be read as…",
      ["Hawkish, because the path after this hike also moved up", "Dovish, because hiking is easy policy", "Neutral — a hike is a hike"], 0,
      "Same 25bp hike, different words after it. Which way did the expected FUTURE path move?",
      "Hawkish. The market reacts to the surprise in the expected path: 'prepared to do more' reprices future hikes upward."),
    q(2, "CPI beats by a lot. A trader says 'so the 50bp hike is now real.' What's the disciplined read?",
      ["Correct — CPI directly sets the hike size", "One print moves the odds, not the decision: check what the rate path already priced before acting", "CPI never matters for policy"], 1,
      "What did the market price in BEFORE the print? Can the odds move without the decision moving?",
      "One print moves odds, not the decision. The reaction comes from the repricing versus what was priced, so a hawkish print into already-hawkish pricing often fades. Idea from @MacroTrench."),
    q(2, "A Fed official cites broad inflation pressure that was driven by an oil spike which has since reversed 23%. How do you treat that narrative?",
      ["As confirmation — officials see the data first", "As a stale input: check whether the driver reversed before trusting the conclusion", "Ignore officials entirely"], 1,
      "If the input that produced the breadth has reversed, what is left of the argument?",
      "Check the inputs behind a narrative. If oil reversed, the breadth it juiced is stale and the official may be reacting to data that no longer describes the market. Idea from @MacroTrench."),
  ],
  3: [
    q(3, "US rates rise while Japanese rates stay put. USD/JPY tends to…",
      ["Fall, because Japan is cheaper", "Rise, because dollars pay more (carry)", "Stay flat until the BoJ reacts"], 1,
      "USD/JPY is yen per dollar. If dollars pay more, do people buy dollars or sell them?",
      "Rise. The widening rate differential pays you to hold dollars over yen — carry gravity supports USD/JPY."),
    q(3, "A policy rate of 2% with inflation at 4% gives a real rate of…",
      ["+2% — savers gain", "−2% — cash loses purchasing power", "6% — rates and inflation add"], 1,
      "Real = nominal minus inflation. Do the subtraction.",
      "−2%. With inflation above the policy rate, holding cash loses ~2% of purchasing power a year — one reason gold and assets can bid in that regime."),
    q(3, "Headline CPI is hot, but shelter/OER is the only hot component and supercore is cooling. Best read?",
      ["Definitely hawkish — CPI is CPI", "Component-weighted: check which part is hot before assuming a hike, the Fed watches sticky core", "Definitely dovish — ignore the headline"], 1,
      "The headline is a weighted average of very different things. Which components are sticky, and which mean-revert?",
      "Look inside the index. Shelter/OER is sticky but policy-sensitive; supercore speaks to demand. A hot headline driven by one component is a different signal from broad heat. Idea from @MacroTrench."),
  ],
  4: [
    q(4, "Payrolls print +40k against 90k expected, but breakeven job growth is ~15–85k. The cleanest read is…",
      ["Strong — jobs were added", "Weak/contractionary per-capita — below breakeven, unemployment pressure rises", "Meaningless — only unemployment matters"], 1,
      "Compare the print to what the population needs just to stand still, not just to zero.",
      "Below breakeven is contractionary even though the number is positive: unemployment tends to rise and the Fed reads it as slack."),
    q(4, "Which data actually moves markets?",
      ["Any release, all prints are news", "Surprises vs forecast that change the expected policy path", "Only the biggest releases"], 1,
      "Something matching the forecast exactly still moves markets sometimes — why?",
      "Surprises that reprice the rate path. Even an on-forecast print moves markets when it confirms a path traders doubted."),
  ],
  5: [
    q(5, "A hot CPI prints. Your saved rule for fresh entries is…",
      ["Buy the first spike — momentum is real", "Don't enter on the print; be positioned before or wait for the confirmed move after", "Enter opposite immediately — it's always a fakeout"], 1,
      "What are spreads and slippage doing in the first minutes after a red-folder print?",
      "First minutes are spread spikes, liquidity grabs and chop. Either be in before with a plan, or wait ~30 minutes and trade the confirmed move."),
    q(5, "Before a big release, the preparation that actually helps is…",
      ["Picking a direction and hoping", "Writing hot / on-forecast / cool branches, what futures price, and the level that decides", "Avoiding the calendar entirely"], 1,
      "After the number, you should only have to check which branch played out — no improvising.",
      "Pre-write the branches: forecast, what's priced in, the path-changer number, dollar lean, and the acceptance level."),
    q(5, "Oil and gasoline fall sharply. What does that imply for the next CPI, and what's the trap?",
      ["Nothing — energy isn't in CPI", "Energy base effects pull CPI down for a few months; the trap is trading the headline as if the Fed ignored them", "CPI must rise"], 1,
      "Energy enters the index with a lag, and base effects cut both ways when they reverse.",
      "Falling energy tends to cool CPI for a few months (and reverse later). Trade the surprise in sticky core, not the energy-driven headline. Idea from @MacroTrench."),
    q(5, "Retail traders are piled into AUD, NZD and JPY longs while EUR specs sit at an 11-year extreme net short. What's the contrarian framing?",
      ["Follow the crowd — they're early", "Extremes are fuel for a squeeze when the driver fades: don't chase the crowded side, and size for two-way spikes", "Positioning carries no information"], 1,
      "Who is left to sell if everyone already sold? What happens to a crowded short when a catalyst hits?",
      "Extremes mean the move is largely spent: a crowded short squeezes on any positive catalyst, crowded longs unwind on any disappointment. Positioning doesn't time the turn, it sets the payoff asymmetry. Ideas from @MacroTrench and @fxmacroguy."),
  ],
  6: [
    q(6, "The correct order for a macro trade is…",
      ["Chart pattern first, macro story second", "Macro bias first, technical setup gives the entry", "News headline, then justify with charts"], 1,
      "Where is the decision made — where it's announced, or where it's caused?",
      "Macro gives the bias, technicals give the entry. A textbook setup in the wrong regime still loses; the same setup in the right regime works far better."),
    q(6, "A perfect-looking breakout appears against the macro bias. Best response?",
      ["Take it — price is truth", "Skip or shrink it — you're fading the weather", "Double size — breakouts are reliable"], 1,
      "What win rate does a great setup have in the wrong regime, roughly?",
      "Skip or shrink. In the wrong regime even textbook setups tip below 50%; in the right regime the same setup wins ~60%+."),
  ],
  7: [
    q(7, "Gold rallies most reliably when…",
      ["Nominal yields rise fast", "Real yields (rates minus inflation) fall", "The dollar is strongest"], 1,
      "Gold pays no interest. What happens to its appeal when natural competitors (bonds) pay less after inflation?",
      "Real yields falling cuts gold's opportunity cost — holding a non-yielding asset hurts less, so gold bids. Rising real yields crush it."),
    q(7, "In 2022, gold went sideways despite 8% inflation because…",
      ["Gold never responds to inflation", "Real yields spiked ~2.5pp, overwhelming the inflation bid", "Central banks banned gold buying"], 1,
      "Two forces fought: inflation bid vs real-yield spike. Which one won in 2022?",
      "Real yields spiked from −1% to +1.5% — the rate effect crushed the inflation-hedge bid. Gold trades the tug-of-war, not inflation alone."),
  ],
  8: [
    q(8, "Oil spikes on a supply cut. The first-order macro effects are…",
      ["Disinflation + stronger CAD", "Inflation pressure up; oil exporters' currencies (CAD) supported", "Nothing — commodities are disconnected"], 1,
      "One input gets more expensive for everyone, and one country sells that input to the world.",
      "Oil up = inflation pressure up (central banks pressured) and exporters like Canada earn more — CAD tends to firm."),
    q(8, "The USD–oil inverse link is best described as…",
      ["A law of nature", "A tendency that breaks when the shock is demand-driven (both can rise together)", "Proven false — no relationship"], 1,
      "If global growth booms, what happens to BOTH oil demand and the dollar?",
      "A tendency, not a law. Supply shocks drive them opposite; demand booms can lift both. Check which kind of shock it is before trading the link."),
  ],
  9: [
    q(9, "Bitcoin in a tightening-liquidity regime most behaves like…",
      ["A pure inflation hedge, always", "A high-beta risk asset that suffers when liquidity tightens and dollars strengthen", "A government bond"], 1,
      "When the Fed prices hikes, yields rise. What does that do to speculative, long-duration-feeling assets?",
      "A risk asset. Hotter data → hikes priced → yields/dollar up → BTC under pressure, regardless of the 'digital gold' story."),
    q(9, "A cooler inflation print can rally BTC even without rate cuts, because…",
      ["It guarantees cuts next meeting", "It questions the tightening path markets were pricing — repricing alone lifts risk assets", "Miners always buy the dip"], 1,
      "Price reacts to the path being repriced, not only to policy delivered.",
      "Markets trade the expected path. A cooler print questions the hikes being priced in, and that repricing alone can lift BTC and equities."),
  ],
  10: [
    q(10, "Sunday prep comes before the trading week because…",
      ["Weekends are quiet", "Bias, catalysts and invalidation must be set before price starts moving — then the week is execution", "Brokers require it"], 1,
      "The five Sunday questions: CB expectations, yield divergences, positioning, catalysts, invalidation. When are they useful?",
      "Before the week, when you're calm. Set the view and the levels in advance; during the week you check which branch played out."),
    q(10, "During the week, what happens to your weekend bias?",
      ["Update it every hour with price", "Keep it unless a scheduled catalyst/invalidation actually fires", "Abandon it after the first losing trade"], 1,
      "What is the bias for — noise filtering, or something you re-decide bar by bar?",
      "Keep it unless a catalyst or invalidation fires. A bias you change hourly is just chasing price — the whole point is pre-commitment."),
  ],
  11: [
    q(11, "In a risk-off regime, position sizing behind a macro view should…",
      ["Double — bargains everywhere", "Shrink — correlation to 1 means diversification fails and stops cluster", "Stay the same — regimes don't matter"], 1,
      "In March 2020 everything was sold together, including gold. What does that do to a full-size book?",
      "Shrink. In risk-off, correlations spike, liquidity thins and stops trigger together — same view, smaller size."),
    q(11, "Capital behind a macro view should scale mainly with…",
      ["How excited you feel about the story", "Regime clarity + evidence alignment (conviction), capped by fixed per-trade risk", "Account size alone"], 1,
      "Two trades, same account. One aligns with regime+data+price, one fights them. Same size?",
      "Conviction: alignment of regime, data and price confirmation — always inside a fixed per-trade risk cap so one wrong view can't end the account."),
    q(11, "You got the macro direction exactly right and still lost money. Most likely why?",
      ["The market is rigged", "Timing, positioning and what was already priced in — direction is only half the trade", "Macro is useless"], 1,
      "Being right about direction isn't the same as being paid for it. What else decides P&L?",
      "Direction is half the battle: post-release timing, crowded entry positioning and priced-in expectations decide the other half. Idea from @MacroTrench."),
  ],
  12: [
    q(12, "A usable macro journal entry records, before entry…",
      ["Just the pair and size", "Reason (why this pair), bias alignment, level/trigger, invalidation, size", "Only the result, afterwards"], 1,
      "Reason first, then pair, then level — what else must be written before money is risked?",
      "Reason → pair → level, plus invalidation and size. If you cannot write the reason, there is no trade."),
    q(12, "The journal's main edge over memory is…",
      ["It looks professional", "It makes bias updates and mistakes measurable — you can score which views actually worked", "It saves screenshots"], 1,
      "How would you know your CPI calls work better than your jobs calls, without records?",
      "Measurable feedback: scored entries show which theses, regimes and setups actually made money — that's how the process improves."),
  ],
  13: [
    q(13, "US rates are 4.8%, Japan 0.6%, and the 12-month USD/JPY forward trades ~4% below spot. Why?",
      ["The market forecasts a 4% yen rally", "Forward points are arithmetic from the rate gap (covered parity) — the carry priced, not a forecast", "Brokers set forwards arbitrarily"], 1,
      "Who would arbitrage a hedged return that differed from the domestic rate?",
      "Covered interest parity: the hedged foreign return must equal the domestic rate, so the higher-yielding currency trades at a forward discount. The yen can still rally or keep falling around it."),
    q(13, "A carry trade earns 5% a year. What decides whether one bad week wipes it out?",
      ["Only the size of the differential", "Carry-to-vol and unwind correlation — crowded high-yield longs crash together", "Nothing, carry always recovers"], 1,
      "Carry is slow income with fast losses. What is the pair's annualised volatility?",
      "Carry-to-vol = differential / annualised vol. Below ~0.5 the income doesn't pay for the crash risk; unwinds are leveraged and correlated (Aug 2024, 2008 AUD/JPY). Size for the unwind, not the income."),
  ],
  14: [
    q(14, "Europe's energy import bill doubles. What happens to the euro even if the ECB hikes?",
      ["It rises — hikes always support", "It can fall: the terms-of-trade shock weighs more than the rate hike", "Nothing — trade is irrelevant to FX"], 1,
      "Which economy is getting poorer in real terms, and what does that do to capital flows?",
      "Terms of trade = export prices / import prices. A collapse weakens the external balance and the currency: in 2022 EUR/USD fell to 0.95 despite ECB hikes. Rate differentials are the waves; external balance is the tide."),
    q(14, "The dollar strengthens both when US growth is strong and when global risk collapses. What is that pattern called?",
      ["The dollar smile", "The carry trade", "Purchasing power parity"], 0,
      "Three states: US strong, world strong, world scared. Where does USD sit in each?",
      "The dollar smile: USD firms when the US outgrows the world (rate pull) and when risk collapses (funding/haven demand), softening in synchronized global growth. It tells you the driver before you assign a narrative."),
  ],
  15: [
    q(15, "GBP/USD drops 6% in minutes at 02:00 UTC with no data release. Best explanation?",
      ["A fundamental repricing", "Thin Asian-session liquidity: small flow moved price massively (Oct 2016 flash crash)", "The chart broke a pattern"], 1,
      "Who is trading at 2am UTC, and how deep is the order book?",
      "Liquidity is lumpy: Asian hours are thin for GBP. In Oct 2016 GBP fell from ~1.26 to ~1.18 in minutes on light volume. Wicks in thin hours are liquidity, not information — never place stops where the book is empty."),
    q(15, "Month-end, 15:45 UTC, the London fix approaches. You want a new entry. Best move?",
      ["Enter now — volume is highest", "Wait: fix-window rebalancing distorts price; enter after 16:05", "Cancel all stops"], 1,
      "Who is forced to transact in that window, and do they care about your entry price?",
      "Pension and index rebalancing concentrates at the 16:00 London fix; the 15:30–16:00 print reflects that flow, not your setup. Enter after the window and keep stops out of it."),
  ],
  16: [
    q(16, "VIX spikes to 28 and EUR/USD drops the same morning a soft EUR CPI was due. Best first read?",
      ["Trade the soft CPI as EUR-negative", "Global risk factor is dominating: haven/funding flows swamp the local print until risk calms", "Ignore both — data always wins"], 1,
      "Which force explains most currencies moving together today?",
      "Global factor first, local second. At VIX 28 the shared risk/funding factor dominates and local beats or misses are secondary — attribute the move to the global leg before the local print."),
    q(16, "Policy rates sit near zero, the central bank eases aggressively, yet private credit growth stays negative for years. That pattern fits…",
      ["A normal recession that just needs bigger cuts", "A balance-sheet recession: the private sector is repaying debt, so easing transmits weakly", "An overheating economy"], 1,
      "Banks can lend and rates are low. Who is missing — lenders, or willing borrowers?",
      "Balance-sheet recession (Koo): after a bubble collapses, firms and households minimise debt instead of borrowing, so monetary easing is weak and fiscal policy carries the load. Watch credit demand, not just the policy rate."),
    q(16, "Surprise momentum turns dovish for USD over two weeks, but the USD direction state still says hawkish. Best treatment?",
      ["Average them into neutral", "Treat the state as lagging: weight fresh surprises until a direction-setting print resets it", "Delete the momentum index"], 1,
      "Which signal flips first — the slow coincident state, or the decayed surprises?",
      "Leading edge vs coincident: momentum turns first, the direction state resets only on direction-setting prints. Disagreement means the state is probably stale, not that both must be averaged away."),
    q(16, "GBP/USD falls 1% in three minutes at 02:00 UTC on no news, then recovers most of it. The mechanism is most likely…",
      ["Fundamental repricing", "Thin-hour liquidity: small forced flow and stop cascade moved an empty book", "A chart pattern completing"], 1,
      "Who trades at 2am, how deep is the book, and who is forced?",
      "Liquidity, not information: crowded stops in thin Asian hours cascade and revert. Check hour, crowding and forced-flow windows before entering, and size for gaps through stops."),
  ],
};

/**
 * Diagnostic placement: 5 questions spanning easy→hard across sampled
 * modules. Correct answers seed initial levels (see diagnosticLevelFor).
 */
export const DIAGNOSTIC_QUESTIONS: SocraticQuestion[] = [
  q(0, "USD/JPY is the price of one US dollar in yen. US rates rise, Japanese rates don't. USD/JPY tends to…",
    ["Rise — dollars pay more, so dollars get bid", "Fall — Japan becomes more attractive", "Never move on rates"], 0,
    "People buy what pays more. Which currency just started paying more?",
    "Rise. A widening rate gap pays holders of dollars over yen (carry), bidding USD/JPY up."),
  q(2, "The Fed holds rates (expected) but signals cuts are coming. The dollar usually…",
    ["Rises — holding is hawkish", "Falls — the future path got easier than priced (dovish surprise)", "Does nothing — only decisions matter"], 1,
    "The decision was priced in. What changed was the expected FUTURE path.",
    "Falls. Guidance about the future path moves markets more than the already-priced decision."),
  q(3, "US 2-year yields jump while German yields stay flat. EUR/USD tends to…",
    ["Rise — Europe grows faster", "Fall — the US–German rate gap widened in dollars' favour", "Stay put — yields don't drive FX"], 1,
    "EUR/USD falls when the US side of the gap strengthens. Which side just strengthened?",
    "Fall. The widening differential (and stronger expected path) supports USD over EUR."),
  q(5, "Hot CPI prints. A disciplined macro trader's best first move is…",
    ["Chase the first spike in the inflation direction", "Wait ~30 minutes, then trade only if price accepts a new level with follow-through", "Fade instantly — prints always reverse"], 1,
    "What are spreads doing in the first minutes? What proves a repricing vs a spike?",
    "Wait, then demand acceptance. First minutes are spread/slippage/noise; a repricing holds beyond the level with time and volume."),
  q(10, "Before Sunday night, the FIRST prep question is…",
    ["Which chart pattern looks best Monday?", "What do markets now expect from central banks, and what would invalidate my view?", "What did price do Friday?"], 1,
    "Prep order: expectations and invalidation first, charts last.",
    "Reassess central-bank expectations and define invalidation — then yields, positioning, catalysts, and only then charts."),
];

/** Integrative final-assessment question (combines modules 2, 5, 6). */
export const INTEGRATIVE_QUESTION: SocraticQuestion = q(
  -1,
  "Final scenario: the Fed hikes exactly as priced, CPI then prints on forecast, yields and the dollar jump, stocks and gold fall together — then price pushes back below the pre-print level within two sessions. Best read?",
  [
    "The hike caused everything — buy the dip everywhere",
    "Path confirmed (rates story), then rejected at the level — stand aside or fade the failed push, don't chase",
    "Gold falling with stocks means the data was actually dovish",
  ], 1,
  "Two steps: first the path was confirmed, then the auction voted. Which step decides the trade?",
  "On-forecast after a hawkish Fed confirms the path (rates story), but the failed push is rejection — the auction's verdict overrides the headline. Trade acceptance, fade rejection, or stand aside.",
);

export function diagnosticLevelFor(module: number, correct: boolean): number {
  if (!correct) return 0;
  // Hard diagnostic questions (modules 5 and 10) seed level 3; others seed 2.
  return module === 5 || module === 10 ? 3 : 2;
}

export function overallPercent(levels: Record<number, number>, moduleCount: number): number {
  const total = moduleCount * 5;
  if (total <= 0) return 0;
  const sum = Object.values(levels).reduce((s, v) => s + Math.min(5, Math.max(0, v)), 0);
  return Math.round((sum / total) * 100);
}

/** Final assessment set: first check of every module + the integrative question. */
export function buildFinalAssessment(): SocraticQuestion[] {
  const perModule = Object.values(MODULE_CHECKS)
    .map((qs) => qs[0])
    .filter((x): x is SocraticQuestion => !!x);
  return [...perModule, INTEGRATIVE_QUESTION];
}
