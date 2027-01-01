// ─── Guided thesis builder (pseudo-Level-4 analyst mode) ─────────────────────
//
// For a trader who does not (yet) read macro fluently: the system does the
// evidence work and presents ONE decision — a guided trade card or a clear
// "stand aside" — with every link explained in plain English, hard safety
// gates, and sizing taken from the journal's own risk settings (not the
// ticket builder's hard-coded $10k/1% defaults).
//
// Design rules (from docs/x-posts-notes.md):
//   - One clear view per day (MacroTrench). No trade is a valid answer.
//   - Scorecard = Jeeniuz chain: Growth → Inflation → Policy → Rates →
//     Risk → Positioning → Price. Conflicts shrink or kill the call.
//   - Priced-in first (Rida): policy link uses the implied-path proxy and
//     realised path labels honestly; levels are triggers, not forecasts.
//   - Auction decides timing (Seb/Rida): confirmation gate requires the
//     ticket's auction state (and futures profile, when present) to not
//     reject the direction.
//   - No fresh entries on the print (Capital_Hungry): news-window gate.
//   - Devil's advocate (JWS): every card carries a plain-words invalidation;
//     every link states what would change its verdict.
//
// Confidence is a BUCKET (High/Medium/Low/Stand aside) derived from link
// agreement — never a fake percentage. This module is pure: snapshot +
// risk settings + now in, GuidedThesis out. Persistence lives in the API
// route; outcome scoring in guided-outcome.ts.

import { futuresTickerForPair } from "./volume-profile";
import { capConfidenceByTrackRecord } from "./guided-outcome";
import { isWeekendMarketClosed } from "./liquidity-calendar";
import { calendarEventMs, watParts } from "./wat-time";

export type GuidedVerdict = "supports" | "against" | "unclear";
export type GuidedConfidence = "High" | "Medium" | "Low" | "Stand aside";

export interface GuidedLink {
  key: string;
  label: string;
  verdict: GuidedVerdict;
  evidence: string;
  plain: string;
  whatWouldChange: string;
}

export interface GuidedGate {
  key: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface GuidedCard {
  pair: string;
  direction: "Long" | "Short";
  trigger: number;
  stop: number;
  target: number;
  riskReward: number;
  expires: string | null;
  size: {
    equityUsd: number;
    riskPct: number;
    riskUsd: number;
    lots: number | null;
    units: number | null;
    note: string;
  };
  invalidation: string;
  auctionState: string | null;
}

export interface SundayChecklistItem {
  key: string;
  question: string;
  answer: string;
  detail: string;
}

export interface GuidedWrongCondition {
  label: string;
  detail: string;
}

export interface GuidedPairGateRow {
  pair: string;
  symbol: string;
  direction: "Long" | "Short";
  base: string;
  quote: string;
  scoreDiff: number | null;
  snapshotConfidence: string;
  action: string;
  auctionState: string | null;
  futuresAcceptance: string | null;
  gates: GuidedGate[];
  blockers: string[];
  result: "open" | "blocked";
  nextEvent: { event: string; currency: string; timeWat: string; minutesAway: number } | null;
}

export interface GuidedThesis {
  asof: string;
  source: string;
  decision: "guided_trade" | "stand_aside";
  headline: string;
  plainSummary: string;
  confidence: GuidedConfidence;
  confidenceReasons: string[];
  candidatePair: string | null;
  candidateDirection: "Long" | "Short" | null;
  links: GuidedLink[];
  gates: GuidedGate[];
  card: GuidedCard | null;
  blockers: string[];
  pairGates: GuidedPairGateRow[];
  wrongIf: GuidedWrongCondition[];
  sundayChecklist: SundayChecklistItem[];
}

export interface GuidedRiskSettings {
  equity: number;
  riskPct: number;
  riskUsd: number;
}

type AnyRecord = Record<string, any>;

const SAFE_HAVENS = new Set(["JPY", "CHF"]);

function parseDirectionalPair(s: unknown): { direction: "Long" | "Short"; base: string; quote: string } | null {
  const m = String(s ?? "").match(/^(Long|Short)\s+([A-Z]{3})\/([A-Z]{3})$/);
  if (!m) return null;
  return { direction: m[1] as "Long" | "Short", base: m[2]!, quote: m[3]! };
}

function num(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

const FIELD_BY_INDICATOR: Record<string, string> = {
  "GDP Growth": "gdp_yoy",
  "GDP trend next": "gdp_yoy_chg_1y",
  "CPI YoY": "cpi_yoy",
  "CPI m/m pace": "cpi_mom3_avg",
  "Policy Rate": "current_rate",
  "10Y Yield": "yield10y",
  Unemployment: "unemp",
};

function indicator(snapshot: AnyRecord, ccy: string, name: string): number | null {
  // Provenance gate: fallback/missing FRED fields must never read as evidence
  // (the engine displays KNOWN_RATES fallbacks for policy rates).
  const field = FIELD_BY_INDICATOR[name];
  const src = field ? snapshot?.data_quality?.field_sources?.[ccy]?.[field] : undefined;
  if (src && src !== "fred" && src !== "official") return null;
  const econ = snapshot?.economic_data?.[ccy];
  const ind = econ?.indicators?.[name];
  return ind ? num(ind.current) : null;
}

function isCrowded(v: unknown): boolean {
  return v === true || v === "true" || v === 1 || v === "1";
}

function verdictFromDiff(diffForTrade: number | null, clearBand: number): GuidedVerdict {
  if (diffForTrade == null || !Number.isFinite(diffForTrade)) return "unclear";
  if (diffForTrade > clearBand) return "supports";
  if (diffForTrade < -clearBand) return "against";
  return "unclear";
}

export function buildGuidedThesis(
  snapshot: AnyRecord,
  risk: GuidedRiskSettings,
  now: Date = new Date(),
  trackRecord?: { resolved: number; hitRatePct: number | null } | null,
): GuidedThesis {
  const pairs: AnyRecord[] = Array.isArray(snapshot?.best_pairs) ? snapshot.best_pairs : [];
  const topParsed = pairs.length > 0 ? parseDirectionalPair(pairs[0]!.pair) : null;
  // Candidate = first ranked pair whose ticket action is not Wait.
  let candidate: AnyRecord | null = null;
  let parsed: ReturnType<typeof parseDirectionalPair> = topParsed;
  for (const p of pairs) {
    const t = p?.ticket;
    if (t && t.action && t.action !== "Wait") {
      candidate = p;
      parsed = parseDirectionalPair(p.pair);
      break;
    }
  }
  const ticket: AnyRecord | null = candidate?.ticket ?? null;
  const base = parsed?.base ?? "USD";
  const quote = parsed?.quote ?? "JPY";
  const direction = parsed?.direction ?? "Long";
  const sign = direction === "Long" ? 1 : -1;
  const tradeCcy = direction === "Long" ? base : quote;
  const otherCcy = direction === "Long" ? quote : base;

  const regime = snapshot?.regime ?? {};
  const regimeLabel = String(regime.regime_label ?? "UNKNOWN");
  const dataComplete = regime.data_complete !== false && regimeLabel !== "UNKNOWN";
  const source = String(snapshot?._source ?? "unknown");

  // ── Scorecard links ──────────────────────────────────────────────────────
  const links: GuidedLink[] = [];

  // Growth (GDP YoY level, base vs quote — levels are imperfect, labelled).
  {
    const b = indicator(snapshot, base, "GDP Growth");
    const q = indicator(snapshot, quote, "GDP Growth");
    const diff = b != null && q != null ? sign * (b - q) : null;
    const gTrendB = indicator(snapshot, base, "GDP trend next");
    const gTrendQ = indicator(snapshot, quote, "GDP trend next");
    links.push({
      key: "growth",
      label: "Growth — which economy is expanding faster?",
      verdict: verdictFromDiff(diff, 0.3),
      evidence: b != null && q != null ? `${base} GDP ${b.toFixed(1)}% vs ${quote} ${q.toFixed(1)}% (year-on-year)${gTrendB != null && gTrendQ != null ? ` · trend nowcast next ~${gTrendB.toFixed(1)}% vs ~${gTrendQ.toFixed(1)}%` : ""}` : "GDP growth data missing for this pair",
      plain: "Faster growth usually pulls money in. But growth levels differ by country for structural reasons, so this link alone never decides the trade.",
      whatWouldChange: "A new GDP print, or growth momentum (not just level) flipping sign.",
    });
  }

  // Inflation (hotter tends to keep that central bank tighter).
  {
    const b = indicator(snapshot, base, "CPI YoY");
    const q = indicator(snapshot, quote, "CPI YoY");
    const diff = b != null && q != null ? sign * (b - q) : null;
    const paceB = indicator(snapshot, base, "CPI m/m pace");
    const paceQ = indicator(snapshot, quote, "CPI m/m pace");
    links.push({
      key: "inflation",
      label: "Inflation — where is price pressure hotter?",
      verdict: verdictFromDiff(diff, 0.3),
      evidence: b != null && q != null ? `${base} CPI ${b.toFixed(1)}% vs ${quote} ${q.toFixed(1)}% year-on-year${paceB != null && paceQ != null ? ` · recent monthly pace ~${paceB.toFixed(2)}% vs ~${paceQ.toFixed(2)}%` : ""}` : "CPI data missing for this pair",
      plain: "Hotter inflation usually means that central bank is expected to keep rates higher for longer — which supports its currency. The surprise vs forecast matters more than the level.",
      whatWouldChange: "The next CPI print coming in above or below forecast.",
    });
  }

  // Policy expectations (bias + USD implied path proxy).
  {
    const banks: AnyRecord[] = Array.isArray(snapshot?.central_banks) ? snapshot.central_banks : [];
    const biasScore = (ccy: string) => {
      const b = banks.find((x) => x.currency === ccy);
      const bias = String(b?.bias ?? "");
      if (bias === "HAWKISH") return 1;
      if (bias === "DOVISH") return -1;
      return 0;
    };
    const implied = num(snapshot?.implied_path_usd?.expected_change_3m_pp);
    let diff: number | null = sign * (biasScore(base) - biasScore(quote));
    let evidence = `${base} central bank: ${banks.find((x) => x.currency === base)?.bias ?? "unknown"} · ${quote}: ${banks.find((x) => x.currency === quote)?.bias ?? "unknown"}`;
    if ((base === "USD" || quote === "USD") && implied != null) {
      const usdDiff = base === "USD" ? implied : -implied;
      diff = sign * usdDiff + diff * 0.5;
      evidence += ` · US futures price in a ${implied > 0 ? "+" : ""}${implied.toFixed(2)}pp rate move over ~3 months (free SOFR proxy)`;
    }
    links.push({
      key: "policy",
      label: "Central banks — who is expected to tighten or ease?",
      verdict: diff === 0 ? "unclear" : verdictFromDiff(diff, 0.1),
      evidence,
      plain: "Currencies follow what people expect rates to do, not just today's rate. A central bank expected to stay tight supports its currency.",
      whatWouldChange: "A rate decision, press conference, or futures repricing that flips the expected path.",
    });
  }

  // Rates differential (policy rates + 10Y yields).
  {
    const rb = indicator(snapshot, base, "Policy Rate");
    const rq = indicator(snapshot, quote, "Policy Rate");
    const yb = indicator(snapshot, base, "10Y Yield");
    const yq = indicator(snapshot, quote, "10Y Yield");
    const diffParts: number[] = [];
    if (rb != null && rq != null) diffParts.push(sign * (rb - rq));
    if (yb != null && yq != null) diffParts.push(sign * (yb - yq));
    const diff = diffParts.length ? diffParts.reduce((s, v) => s + v, 0) / diffParts.length : null;
    links.push({
      key: "rates",
      label: "Rates — where does cash pay more?",
      verdict: verdictFromDiff(diff, 0.25),
      evidence:
        rb != null && rq != null
          ? `Policy rates ${base} ${rb.toFixed(2)}% vs ${quote} ${rq.toFixed(2)}%${yb != null && yq != null ? ` · 10Y yields ${yb.toFixed(2)}% vs ${yq.toFixed(2)}%${base === "EUR" || quote === "EUR" ? " (EUR 10Y is the ECB AAA spot proxy)" : ""}` : ""}`
          : "Policy rate data missing for this pair",
      plain: "If dollars pay more than yen, holding dollars earns the difference every day (carry). That gravity supports the higher-yielding currency — until risk mood overwhelms it.",
      whatWouldChange: "Either central bank moving its rate, or long yields repricing fast.",
    });
  }

  // Risk mood (regime label + Markov-switching probability when available).
  {
    let verdict: GuidedVerdict = "unclear";
    const pRiskOff = num(regime.p_risk_off);
    const riskOffVerdict = (off: boolean): GuidedVerdict =>
      off
        ? SAFE_HAVENS.has(tradeCcy) || tradeCcy === "USD" ? "supports" : "against"
        : SAFE_HAVENS.has(tradeCcy) ? "against" : "supports";
    if (pRiskOff != null && pRiskOff >= 0.6) verdict = riskOffVerdict(true);
    else if (pRiskOff != null && pRiskOff <= 0.4) verdict = riskOffVerdict(false);
    else if (regimeLabel === "RISK_ON") verdict = riskOffVerdict(false);
    else if (regimeLabel === "RISK_OFF") verdict = riskOffVerdict(true);
    links.push({
      key: "risk",
      label: "Risk mood — calm markets or stressed markets?",
      verdict,
      evidence: `Regime: ${regimeLabel}${regime.vix != null ? ` · VIX ${regime.vix}` : ""}${regime.hy_oas != null ? ` · credit spread (HY) ${regime.hy_oas}%` : ""}${num(regime.p_risk_off) != null ? ` · Markov risk-off probability ${Math.round((num(regime.p_risk_off) as number) * 100)}%` : ""}`,
      plain: "When markets are calm, money chases growth currencies. When stressed, it hides in safe ones (yen, franc, dollar). The trade must not fight the weather.",
      whatWouldChange: "Volatility (VIX) or credit spreads jumping or calming — the regime label flipping.",
    });
  }

  // Positioning (COT).
  {
    const cot = snapshot?.cot ?? {};
    const cb = cot[base];
    const cq = cot[quote];
    const sb = num(cb?.cot_score);
    const sq = num(cq?.cot_score);
    const crowdedTrade = isCrowded(direction === "Long" ? cb?.crowded : cq?.crowded);
    const diff = sb != null && sq != null ? sign * (sb - sq) : null;
    let verdict = verdictFromDiff(diff, 0.05);
    if (crowdedTrade) verdict = "against";
    links.push({
      key: "positioning",
      label: "Positioning — is the crowd already on this side?",
      verdict,
      evidence:
        cb || cq
          ? `${base} positioning score ${sb ?? "—"}${crowdedTrade || isCrowded(cb?.crowded) ? " (crowded)" : ""} · ${quote} ${sq ?? "—"}${isCrowded(cq?.crowded) ? " (crowded)" : ""}`
          : "COT positioning data missing",
      plain: "If everyone is already long, there is nobody left to buy — the move can reverse fast. Crowded against you is a warning even when the story sounds right.",
      whatWouldChange: "The weekly COT report showing positions unwinding or building.",
    });
  }

  // Price confirmation (ticket action + auction + futures profile).
  {
    let verdict: GuidedVerdict = "unclear";
    let evidence = "No usable ticket for this pair";
    if (ticket) {
      const action = String(ticket.action ?? "");
      const auctionState = String(ticket.auction_state ?? "");
      const fp = ticket.futures_profile;
      const ft = futuresTickerForPair(base, quote);
      let profileBias: "with" | "against" | "neutral" = "neutral";
      if (fp && ft) {
        const futuresBullish = fp.acceptance === "above value" ? true : fp.acceptance === "below value" ? false : null;
        if (futuresBullish != null) {
          const spotBullish = ft.invert ? !futuresBullish : futuresBullish;
          const withTrade = direction === "Long" ? spotBullish : !spotBullish;
          profileBias = withTrade ? "with" : "against";
        }
      }
      if (action === "Wait" || auctionState === "failed" || profileBias === "against") verdict = "against";
      else if (action === "Trade" || auctionState === "imbalance" || profileBias === "with") verdict = "supports";
      evidence = `Ticket action: ${action || "—"} · auction: ${auctionState || "—"}${fp ? ` · futures profile (${fp.ticker}): ${fp.acceptance}` : ""}`;
    }
    links.push({
      key: "price",
      label: "Price confirmation — is the market voting yes?",
      verdict,
      evidence,
      plain: "A good story with no price confirmation is just a headline. Price must accept the new level (hold there with time/volume) before the trade is real.",
      whatWouldChange: "Price rejecting the level (push out and straight back in) or accepting it for a full session.",
    });
  }

  // ── Gates ────────────────────────────────────────────────────────────────
  const gates: GuidedGate[] = [];

  gates.push({
    key: "data_complete",
    label: "Data complete",
    passed: dataComplete && (source === "live" || source === "snapshot"),
    detail: dataComplete
      ? `source=${source}, regime inputs present`
      : `regime reads ${regimeLabel} — volatility/credit inputs are missing, so nobody knows the weather. Stand aside until data is complete.`,
  });

  const confirmationPassed = !!ticket && ticket.action !== "Wait" && String(ticket.auction_state ?? "") !== "failed";
  const marketClosed = isWeekendMarketClosed(now);
  gates.push({
    key: "market_open",
    label: "Market open",
    passed: !marketClosed,
    detail: marketClosed
      ? "Weekend — the FX market is closed (reopens Sunday 22:00 UTC / 23:00 Lagos). No entries today; use the Sunday checklist below to prep Monday."
      : "weekday trading hours",
  });

  gates.push({
    key: "confirmation",
    label: "Price confirmation",
    passed: confirmationPassed,
    detail: ticket
      ? `action=${ticket.action ?? "—"}, auction=${ticket.auction_state ?? "—"}${ticket.futures_profile ? `, futures profile ${ticket.futures_profile.acceptance}` : ""}`
      : "no ranked pair has a confirmed ticket right now",
  });

  {
    const cot = snapshot?.cot ?? {};
    const crowded = isCrowded(cot[base]?.crowded) || isCrowded(cot[quote]?.crowded);
    gates.push({
      key: "positioning",
      label: "Not crowded",
      passed: !crowded,
      detail: crowded ? "COT positioning is crowded on one side of this pair — reversal risk." : "neither currency is flagged crowded in COT",
    });
  }

  {
    let newsDetail = "no high-impact release for this pair within 30 minutes";
    let newsPassed = true;
    const events: AnyRecord[] = Array.isArray(snapshot?.calendar) ? snapshot.calendar : [];
    for (const ev of events) {
      if (ev?.importance !== "high") continue;
      if (ev.currency !== base && ev.currency !== quote) continue;
      const t = new Date(`${ev.date}T${ev.time}:00`);
      if (!Number.isFinite(t.getTime())) continue;
      const diffMin = Math.abs(t.getTime() - now.getTime()) / 60000;
      if (diffMin <= 30) {
        newsPassed = false;
        newsDetail = `${ev.event} (${ev.currency}) is ${t.getTime() > now.getTime() ? "in" : "was"} within 30 minutes — spreads and noise, not a signal. Wait for the confirmed move.`;
        break;
      }
    }
    gates.push({ key: "news_window", label: "Away from the release", passed: newsPassed, detail: newsDetail });
  }

  gates.push({
    key: "risk_sizing",
    label: "Sizing from journal settings",
    passed: risk.equity > 0 && risk.riskPct > 0 && risk.riskPct <= 2,
    detail: `risk $${risk.riskUsd.toFixed(2)} (${risk.riskPct}% of $${risk.equity.toLocaleString()}) — guided calls cap at 2% per trade`,
  });

  gates.push({
    key: "invalidation",
    label: "Invalidation defined",
    passed: !!ticket && num(ticket.entry) != null && num(ticket.stop) != null && num(ticket.target) != null,
    detail: ticket?.invalidation ? String(ticket.invalidation) : "no stop/target on the ticket — no trade without a defined exit",
  });

  // ── Confidence bucket ────────────────────────────────────────────────────
  const supports = links.filter((l) => l.verdict === "supports").length;
  const against = links.filter((l) => l.verdict === "against").length;
  const confidenceReasons: string[] = [
    `${supports} of 7 links support the view, ${against} fight it`,
  ];
  let confidence: GuidedConfidence;
  if (supports >= 6 && against === 0) confidence = "High";
  else if (supports >= 4 && against <= 2) confidence = "Medium";
  else if (supports >= 3 && against <= 2) confidence = "Low";
  else confidence = "Stand aside";
  const crowdedGate = gates.find((g) => g.key === "positioning");
  if (confidence === "High" && crowdedGate && !crowdedGate.passed) {
    confidence = "Medium";
    confidenceReasons.push("capped at Medium: positioning is crowded");
  }
  if (!dataComplete) confidenceReasons.push("capped by incomplete data (regime UNKNOWN)");
  // Self-calibration: a losing guide history caps confidence (never raises it).
  const capped = capConfidenceByTrackRecord(confidence, trackRecord ?? null);
  if (capped.reason) {
    confidence = capped.confidence;
    confidenceReasons.push(capped.reason);
  }

  // ── Decision + card ──────────────────────────────────────────────────────
  const blockers = gates.filter((g) => !g.passed).map((g) => g.key);
  const canGuide = !!candidate && !!ticket && blockers.length === 0 && confidence !== "Stand aside";
  const candidatePairLabel = parsed ? `${direction} ${base}/${quote}` : null;

  let card: GuidedCard | null = null;
  if (canGuide && ticket) {
    const entry = num(ticket.entry) as number;
    const stop = num(ticket.stop) as number;
    const target = num(ticket.target) as number;
    const ticketRiskUsd = num(ticket.risk_usd) ?? 0;
    const scale = ticketRiskUsd > 0 ? risk.riskUsd / ticketRiskUsd : 0;
    const lots = ticket.lots != null && scale > 0 ? Math.round((num(ticket.lots) as number) * scale * 1000) / 1000 : null;
    const units = ticket.units != null && scale > 0 ? Math.round((num(ticket.units) as number) * scale) : null;
    card = {
      pair: `${base}/${quote}`,
      direction,
      trigger: entry,
      stop,
      target,
      riskReward: num(ticket.risk_reward) ?? Math.round((Math.abs(target - entry) / Math.max(Math.abs(entry - stop), 1e-9)) * 100) / 100,
      expires: ticket.expires ? String(ticket.expires) : null,
      size: {
        equityUsd: risk.equity,
        riskPct: risk.riskPct,
        riskUsd: Math.round(risk.riskUsd * 100) / 100,
        lots,
        units,
        note: `Sized from journal settings ($${risk.riskUsd.toFixed(2)} risk = ${risk.riskPct}% of $${risk.equity.toLocaleString()}), scaled from the ticket (was $${ticketRiskUsd.toFixed(2)}). One guided trade per day.`,
      },
      invalidation: String(ticket.invalidation ?? `Exit if price closes through ${stop}.`),
      auctionState: ticket.auction_state ? String(ticket.auction_state) : null,
    };
  }

  const decision: GuidedThesis["decision"] = canGuide ? "guided_trade" : "stand_aside";
  const headline = canGuide && card
    ? `${card.direction} ${card.pair} — only if price accepts above ${card.trigger}`
    : "Stand aside today";
  const plainSummary = canGuide && card
    ? `The evidence mostly lines up for being ${card.direction.toLowerCase()} ${card.pair}: ${confidenceReasons[0]}. Wait for price to accept the ${card.trigger} level, risk $${card.size.riskUsd.toFixed(2)} with the stop at ${card.stop}, and treat the stated invalidation as the exit — no debate after entry.`
    : `Today the guide says wait. ${candidatePairLabel ? `The leading candidate (${candidatePairLabel}) is blocked by: ${blockers.map((b) => gates.find((g) => g.key === b)?.label ?? b).join(", ") || confidenceReasons[0]}.` : "No pair currently passes confirmation."} Standing aside costs nothing; forcing a trade on conflicting evidence is how accounts shrink.`;

  // ── Pair gate table (every ranked pair, same checks as the call) ─────────
  const pairGates = buildPairGateTable(snapshot, now, marketClosed);

  // ── What would prove the view wrong ──────────────────────────────────────
  const shortLabel = (l: GuidedLink) => l.label.split(" — ")[0] ?? l.label;
  const wrongIf: GuidedWrongCondition[] = [];
  if (canGuide && card) {
    wrongIf.push({
      label: "Price hits the stop",
      detail: `Exit if price closes through ${card.stop} before the target ${card.target}.`,
    });
    for (const l of links.filter((x) => x.verdict === "supports")) {
      wrongIf.push({ label: shortLabel(l), detail: `Could change the view — ${l.whatWouldChange}` });
    }
  } else {
    for (const g of gates.filter((x) => !x.passed)) {
      wrongIf.push({ label: g.label, detail: g.detail });
    }
    for (const l of links.filter((x) => x.verdict === "against")) {
      wrongIf.push({ label: shortLabel(l), detail: `Could lift this block — ${l.whatWouldChange}` });
    }
    if (wrongIf.length === 0) {
      wrongIf.push({
        label: "A clearer setup",
        detail: confidenceReasons.join(" · ") || "Wait for a confirmed ticket that passes every gate.",
      });
    }
  }

  // ── Sunday checklist (MacroTrench five, auto-answered) ───────────────────
  const sundayChecklist = buildSundayChecklist(snapshot, parsed, card, tradeCcy);

  return {
    asof: snapshot?.timestamp ? String(snapshot.timestamp) : now.toISOString(),
    source,
    decision,
    headline,
    plainSummary,
    confidence: canGuide ? confidence : "Stand aside",
    confidenceReasons,
    candidatePair: candidatePairLabel,
    candidateDirection: direction,
    links,
    gates,
    card,
    blockers,
    pairGates,
    wrongIf,
    sundayChecklist,
  };
}

function buildPairGateTable(snapshot: AnyRecord, now: Date, marketClosed: boolean): GuidedPairGateRow[] {
  const pairs: AnyRecord[] = Array.isArray(snapshot?.best_pairs) ? snapshot.best_pairs : [];
  const cot = snapshot?.cot ?? {};
  const events: AnyRecord[] = Array.isArray(snapshot?.calendar) ? snapshot.calendar : [];
  const nowMs = now.getTime();
  const rows: GuidedPairGateRow[] = [];

  for (const p of pairs) {
    const parsed = parseDirectionalPair(p?.pair);
    if (!parsed) continue;
    const { direction, base, quote } = parsed;
    const t = p?.ticket ?? null;
    const action = String(t?.action ?? "—");
    const auctionState = t?.auction_state ? String(t.auction_state) : null;
    const fp = t?.futures_profile ?? null;

    // Price confirmation: ticket must be active, auction must not reject,
    // and the futures profile must not fight the spot direction.
    let profileBias: "with" | "against" | "neutral" = "neutral";
    const ft = futuresTickerForPair(base, quote);
    if (fp && ft) {
      const futuresBullish = fp.acceptance === "above value" ? true : fp.acceptance === "below value" ? false : null;
      if (futuresBullish != null) {
        const spotBullish = ft.invert ? !futuresBullish : futuresBullish;
        const withTrade = direction === "Long" ? spotBullish : !spotBullish;
        profileBias = withTrade ? "with" : "against";
      }
    }
    const confirmationPassed = !!t && action !== "Wait" && auctionState !== "failed" && profileBias !== "against";
    const confirmationDetail = t
      ? `Ticket action ${action}${auctionState ? ` · auction ${auctionState}` : ""}${fp ? ` · futures profile ${fp.acceptance}` : ""}`
      : "no ticket for this pair";

    const crowded = isCrowded(cot[base]?.crowded) || isCrowded(cot[quote]?.crowded);

    let newsPassed = true;
    let newsDetail = "no high-impact release for this pair within 30 minutes";
    let nextEvent: { ms: number; event: string; currency: string; timeWat: string; minutesAway: number } | null = null;
    for (const ev of events) {
      if (ev?.importance !== "high") continue;
      const ccy = String(ev.currency ?? "").toUpperCase();
      if (ccy !== base && ccy !== quote) continue;
      const ms = calendarEventMs(ev);
      if (ms == null) continue;
      if (ms >= nowMs - 5 * 60000 && (!nextEvent || ms < nextEvent.ms)) {
        const w = watParts(ms);
        nextEvent = {
          ms,
          event: String(ev.event ?? ""),
          currency: ccy,
          timeWat: w ? `${w.date} ${w.time}` : String(ev.time ?? ""),
          minutesAway: Math.round((ms - nowMs) / 60000),
        };
      }
      if (Math.abs(ms - nowMs) <= 30 * 60000) {
        newsPassed = false;
        newsDetail = `${ev.event} (${ccy}) is within 30 minutes — wait for the confirmed move.`;
        break;
      }
    }

    const gates: GuidedGate[] = [
      { key: "confirmation", label: "Price confirmation", passed: confirmationPassed, detail: confirmationDetail },
      {
        key: "positioning",
        label: "Not crowded",
        passed: !crowded,
        detail: crowded ? "COT positioning is crowded on one leg of this pair" : "neither currency is flagged crowded in COT",
      },
      { key: "news_window", label: "Away from the release", passed: newsPassed, detail: newsDetail },
      {
        key: "market_open",
        label: "Market open",
        passed: !marketClosed,
        detail: marketClosed ? "Weekend — FX market closed" : "weekday trading hours",
      },
      {
        key: "invalidation",
        label: "Invalidation defined",
        passed: !!t && num(t.entry) != null && num(t.stop) != null && num(t.target) != null,
        detail: t?.invalidation ? "stop, target and invalidation are set" : "no stop/target on the ticket",
      },
    ];
    const blockers = gates.filter((g) => !g.passed).map((g) => g.label);
    rows.push({
      pair: `${direction} ${base}/${quote}`,
      symbol: `${base}/${quote}`,
      direction,
      base,
      quote,
      scoreDiff: num(p?.score_diff),
      snapshotConfidence: String(p?.confidence ?? "—"),
      action,
      auctionState,
      futuresAcceptance: fp?.acceptance ? String(fp.acceptance) : null,
      gates,
      blockers,
      result: blockers.length === 0 ? "open" : "blocked",
      nextEvent: nextEvent
        ? {
            event: nextEvent.event,
            currency: nextEvent.currency,
            timeWat: nextEvent.timeWat,
            minutesAway: nextEvent.minutesAway,
          }
        : null,
    });
  }
  return rows;
}

function buildSundayChecklist(
  snapshot: AnyRecord,
  parsed: ReturnType<typeof parseDirectionalPair>,
  card: GuidedCard | null,
  tradeCcy: string,
): SundayChecklistItem[] {
  const base = parsed?.base ?? "USD";
  const quote = parsed?.quote ?? "JPY";
  const implied = num(snapshot?.implied_path_usd?.expected_change_3m_pp);
  const banks: AnyRecord[] = Array.isArray(snapshot?.central_banks) ? snapshot.central_banks : [];
  const biasOf = (c: string) => String(banks.find((b) => b.currency === c)?.bias ?? "unknown");

  const yb = indicator(snapshot, base, "10Y Yield");
  const yq = indicator(snapshot, quote, "10Y Yield");

  const cot = snapshot?.cot ?? {};
  const cotText = (c: string) => {
    const d = cot[c];
    if (!d) return `${c}: no COT data`;
    return `${c} net ${num(d.net_pct) != null ? `${(num(d.net_pct) as number).toFixed(1)}%` : "—"} of open interest${isCrowded(d.crowded) ? " (crowded!)" : ""}`;
  };

  const events: AnyRecord[] = Array.isArray(snapshot?.calendar) ? snapshot.calendar : [];
  const upcoming = events
    .filter((e) => e?.importance === "high")
    .slice(0, 3)
    .map((e) => `${e.date} ${e.time} ${e.currency} — ${e.event}`)
    .join(" · ");

  return [
    {
      key: "cb_expectations",
      question: "Reassess central bank expectations",
      answer: `${base} (${biasOf(base)}) vs ${quote} (${biasOf(quote)})${implied != null ? ` · US futures price ${implied > 0 ? "+" : ""}${implied.toFixed(2)}pp over ~3 months` : ""}`,
      detail: "What do markets expect each central bank to do next? Expectations move currencies before decisions do.",
    },
    {
      key: "yield_divergence",
      question: "Identify relative yield divergences",
      answer: yb != null && yq != null ? `10Y yields: ${base} ${yb.toFixed(2)}% vs ${quote} ${yq.toFixed(2)}% (gap ${yb >= yq ? "+" : ""}${(yb - yq).toFixed(2)}pp)${base === "EUR" || quote === "EUR" ? " — EUR 10Y is the ECB AAA spot proxy" : ""}` : "10Y yield data missing for this pair",
      detail: "Where cash pays more tends to attract money. A widening gap in your trade's favour supports it.",
    },
    {
      key: "positioning",
      question: "Review positioning",
      answer: `${cotText(base)} · ${cotText(quote)}`,
      detail: `Weekly COT report (Tuesday data)${snapshot?.data_quality?.cot_asof ? ` · data as of ${String(snapshot.data_quality.cot_asof).slice(0, 10)}` : ""}. Crowded = everyone already in; less room to run.`,
    },
    {
      key: "catalysts",
      question: "Map upcoming catalysts",
      answer: upcoming || "No high-impact releases in the snapshot calendar",
      detail: "Know the week's red-folder events before you risk money. No fresh entries within 30 minutes of a print.",
    },
    {
      key: "invalidation",
      question: "Define what would invalidate your thesis",
      answer: card ? card.invalidation : `No active guided trade for ${tradeCcy} — invalidation is defined when a card exists; until then the valid position is flat.`,
      detail: "Written before entry, honoured after entry. If this happens, the thesis is wrong — exit, don't debate.",
    },
  ];
}
