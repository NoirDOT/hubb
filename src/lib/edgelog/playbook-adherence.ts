// ─── Playbook Rule Adherence Tracking ───────────────────────────────────────
//
// For every closed trade that has a `playbookId`, we determine whether the
// trade FOLLOWED or BROKE the playbook's rules, then compare the win rate of
// the compliant subset vs the breaking subset per playbook.
//
// The Trade table has no explicit "rules followed?" boolean — instead we
// infer compliance from the journal fields the user already fills in:
//
//   • `mistakes` (string|null) — self-reported mistakes (freeform text).
//   • `rating`   (1-5)         — self-rated execution quality.
//   • `notes`    (string|null) — freeform notes.
//
// A trade is COMPLIANT iff:
//   1. `mistakes` is null/empty/whitespace-only, AND
//   2. `rating` >= 3 (i.e. the user rated their own execution as at least "OK"), AND
//   3. Neither `mistakes` nor `notes` contains a known rule-breaking keyword
//      ("fomo", "tilt", "revenge", "chased", "against bias", "no confirmation",
//      "moved stop", "early exit").
//
// Anything else → BREAKING. The rule-violation keywords are checked
// case-insensitively as substrings.
//
// The function returns:
//   • Per-playbook: { id, name, compliantTrades, breakingTrades,
//                     compliantWinRate, breakingWinRate, gap }
//     — `gap` = compliantWinRate − breakingWinRate (positive = rules help).
//   • A summary string that highlights the playbooks where rules mattered most
//     and any playbooks with negative gaps (where breaking trades outperformed
//     compliant ones — a sign the playbook needs review).
//
// Pure function — takes trades + playbooks, returns the result.

// ── Public types ────────────────────────────────────────────────────────────

export interface AdherenceTrade {
  id: string;
  playbookId: string | null;
  netProfit: number | null;
  rMultiple: number | null;
  status: string;
  mistakes: string | null;
  rating: number | null;
  notes: string | null;
}

export interface AdherencePlaybook {
  id: string;
  name: string;
  rules?: string | null;
}

export interface PlaybookAdherenceStats {
  id: string;
  name: string;
  /** Count of compliant (rules-followed) trades. */
  compliantTrades: number;
  /** Count of rule-breaking trades. */
  breakingTrades: number;
  /** Win rate of compliant trades (0-100). */
  compliantWinRate: number;
  /** Win rate of breaking trades (0-100). */
  breakingWinRate: number;
  /** compliantWinRate − breakingWinRate. Positive = rules help. */
  gap: number;
}

export interface AdherenceResult {
  playbooks: PlaybookAdherenceStats[];
  summary: string;
  /** Aggregate across all playbooks (compliant vs breaking). */
  totals: {
    compliantTrades: number;
    breakingTrades: number;
    compliantWinRate: number;
    breakingWinRate: number;
    gap: number;
    /** Number of trades with no playbook assignment (not counted above). */
    unassignedTrades: number;
  };
}

// ── Internal config ─────────────────────────────────────────────────────────

/** Minimum self-rating for a trade to count as "rules followed". */
const MIN_COMPLIANT_RATING = 3;

/** Freeform keywords that — if present in mistakes/notes — flip a trade to
 *  "breaking" regardless of the rating. Case-insensitive substring match. */
const RULE_BREAK_KEYWORDS = [
  "fomo",
  "tilt",
  "revenge",
  "chased",
  "against bias",
  "against htf",
  "no confirmation",
  "no confirm",
  "moved stop",
  "early exit",
  "early close",
  "panic exit",
  "manually closed early",
  "size too big",
  "oversized",
  "didn't wait",
  "did not wait",
  "impatient",
  "forced entry",
  "b-end", // some journals tag "bad-entry"
  "bad entry",
  "rule break",
];

function isClosedWin(t: AdherenceTrade): boolean {
  if (t.status !== "closed") return false;
  if (t.netProfit != null && Number.isFinite(t.netProfit)) return t.netProfit > 0;
  if (t.rMultiple != null && Number.isFinite(t.rMultiple)) return t.rMultiple > 0;
  return false;
}

/** True when the trade's `mistakes` / `notes` contain a rule-break keyword. */
function hasRuleBreakKeyword(t: AdherenceTrade): boolean {
  const haystacks = [t.mistakes ?? "", t.notes ?? ""].join(" ").toLowerCase();
  if (!haystacks.trim()) return false;
  return RULE_BREAK_KEYWORDS.some((kw) => haystacks.includes(kw));
}

/**
 * Determine whether the trade followed its playbook rules.
 *
 * Compliant iff:
 *   1. `mistakes` is null/empty/whitespace.
 *   2. `rating` >= 3 (or null — we don't penalize for missing rating).
 *   3. No rule-break keyword in mistakes/notes.
 *
 * Any deviation → breaking.
 */
function isCompliant(t: AdherenceTrade): boolean {
  if (t.mistakes && t.mistakes.trim().length > 0) return false;
  if (t.rating != null && t.rating < MIN_COMPLIANT_RATING) return false;
  if (hasRuleBreakKeyword(t)) return false;
  return true;
}

function winRate(trades: AdherenceTrade[]): number {
  if (trades.length === 0) return 0;
  const wins = trades.filter(isClosedWin).length;
  return (wins / trades.length) * 100;
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

// ── Public function ─────────────────────────────────────────────────────────

/**
 * Compute per-playbook rule-adherence stats.
 *
 * Trades with `playbookId === null` are excluded from per-playbook stats but
 * counted in `totals.unassignedTrades`.
 *
 * Playbooks that have no assigned trades at all are still listed (with zeros)
 * so the UI can render them consistently.
 */
export function computeAdherence(
  trades: AdherenceTrade[],
  playbooks: AdherencePlaybook[]
): AdherenceResult {
  // Build a playbook lookup so we can attach the name to each result even when
  // the playbook has zero trades.
  const playbookMap = new Map<string, AdherencePlaybook>();
  for (const p of playbooks) playbookMap.set(p.id, p);

  // Group closed trades by playbookId.
  const byPlaybook = new Map<string, AdherenceTrade[]>();
  let unassignedTrades = 0;

  for (const t of trades) {
    if (t.status !== "closed") continue;
    if (!t.playbookId) {
      unassignedTrades++;
      continue;
    }
    const arr = byPlaybook.get(t.playbookId) ?? [];
    arr.push(t);
    byPlaybook.set(t.playbookId, arr);
  }

  const perPlaybook: PlaybookAdherenceStats[] = playbooks.map((p) => {
    const tradesForP = byPlaybook.get(p.id) ?? [];
    const compliant = tradesForP.filter(isCompliant);
    const breaking = tradesForP.filter((t) => !isCompliant(t));

    const compliantWR = winRate(compliant);
    const breakingWR = winRate(breaking);
    const gap = round1(compliantWR - breakingWR);

    return {
      id: p.id,
      name: p.name,
      compliantTrades: compliant.length,
      breakingTrades: breaking.length,
      compliantWinRate: round1(compliantWR),
      breakingWinRate: round1(breakingWR),
      gap,
    };
  });

  // Sort playbooks by gap descending (rules-helping-most first) so the UI's
  // top row is the playbook where compliance matters most.
  perPlaybook.sort((a, b) => b.gap - a.gap);

  // Aggregate totals.
  const allClosed = trades.filter((t) => t.status === "closed" && t.playbookId);
  const allCompliant = allClosed.filter(isCompliant);
  const allBreaking = allClosed.filter((t) => !isCompliant(t));
  const totalCompliantWR = winRate(allCompliant);
  const totalBreakingWR = winRate(allBreaking);

  const totals = {
    compliantTrades: allCompliant.length,
    breakingTrades: allBreaking.length,
    compliantWinRate: round1(totalCompliantWR),
    breakingWinRate: round1(totalBreakingWR),
    gap: round1(totalCompliantWR - totalBreakingWR),
    unassignedTrades,
  };

  // ── Build summary string ────────────────────────────────────────────────
  const summary = buildSummary(perPlaybook, totals);

  return { playbooks: perPlaybook, summary, totals };
}

function buildSummary(
  playbooks: PlaybookAdherenceStats[],
  totals: {
    compliantTrades: number;
    breakingTrades: number;
    compliantWinRate: number;
    breakingWinRate: number;
    gap: number;
    unassignedTrades: number;
  }
): string {
  if (totals.compliantTrades + totals.breakingTrades === 0) {
    return "No playbook-tagged closed trades yet — assign trades to playbooks to surface rule-adherence stats.";
  }

  const parts: string[] = [];

  // Headline: total gap.
  if (totals.gap > 5) {
    parts.push(
      `Across all playbooks, rule-compliant trades won ${totals.compliantWinRate}% vs ${totals.breakingWinRate}% for rule-breakers (+${totals.gap}pp) — following your rules is clearly adding edge.`
    );
  } else if (totals.gap < -5) {
    parts.push(
      `Across all playbooks, rule-breakers actually outperformed rule-compliant trades (${totals.breakingWinRate}% vs ${totals.compliantWinRate}%, ${totals.gap}pp) — your playbook rules may be too restrictive; consider reviewing them.`
    );
  } else {
    parts.push(
      `Across all playbooks, rule-compliant trades won ${totals.compliantWinRate}% vs ${totals.breakingWinRate}% for rule-breakers (${totals.gap >= 0 ? "+" : ""}${totals.gap}pp) — rules are neutral on aggregate but vary per playbook below.`
    );
  }

  // Top playbook where rules helped most.
  const topHelper = playbooks
    .filter((p) => p.compliantTrades + p.breakingTrades >= 4)
    .sort((a, b) => b.gap - a.gap)[0];
  if (topHelper && topHelper.gap > 10) {
    parts.push(
      `"${topHelper.name}" shows the strongest rules-help signal: ${topHelper.compliantWinRate}% win rate when compliant vs ${topHelper.breakingWinRate}% when breaking (+${topHelper.gap}pp across ${topHelper.compliantTrades + topHelper.breakingTrades} trades).`
    );
  }

  // Playbook with NEGATIVE gap (rules are hurting).
  const negativeGap = playbooks.filter(
    (p) => p.gap < -10 && p.compliantTrades + p.breakingTrades >= 4
  );
  if (negativeGap.length > 0) {
    parts.push(
      `${negativeGap.length} playbook(s) show a NEGATIVE gap — rule-breaking trades outperformed compliant ones. ` +
        `This is a sign the playbook rules are either too narrow or out of date; review "${negativeGap[0].name}" first.`
    );
  }

  // Sample-size warning.
  const lowSample = playbooks.filter(
    (p) => p.compliantTrades + p.breakingTrades < 10
  );
  if (lowSample.length === playbooks.length && playbooks.length > 0) {
    parts.push(
      `All playbooks have <10 trades — these gaps are noisy. Wait for ≥30 trades per playbook before drawing firm conclusions.`
    );
  }

  if (totals.unassignedTrades > 0) {
    parts.push(
      `${totals.unassignedTrades} closed trade(s) have no playbook assigned and were excluded — tag them to include them in this analysis.`
    );
  }

  return parts.join(" ");
}
