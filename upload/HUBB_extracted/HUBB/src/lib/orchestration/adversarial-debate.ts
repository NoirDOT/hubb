// ════════════════════════════════════════════════════════════════════════
// adversarial-debate.ts — Three-agent adversarial debate over a TradeSetup
// ════════════════════════════════════════════════════════════════════════
//
// Architecture (mirrors an institutional risk committee):
//
//   ┌────────────────┐      ┌──────────────────┐      ┌──────────────────┐
//   │ Thesis Agent   │ ───▶ │ Devil's Advocate │ ───▶ │ Governance       │
//   │ (proposes)     │      │ (attacks)        │      │ Arbiter (verdict)│
//   └────────────────┘      └──────────────────┘      └──────────────────┘
//
// 1. Thesis Agent — uses callLLM to generate a bullish OR bearish thesis
//    grounded in the trade setup + macro context.
// 2. Devil's Advocate — uses callLLM to find exactly 3 vulnerabilities,
//    one each from the categories: liquidity trap, adverse macro flow,
//    correlated basket exposure. Returns a severity for each.
// 3. Thesis Agent — given the attacks, returns a short defense.
// 4. Governance Arbiter — evaluates the thesis + attacks + defense and
//    issues a verdict: APPROVED / REJECTED / CONDITIONAL. If CONDITIONAL,
//    also returns a list of conditions that must be satisfied before
//    execution.
//
// All three LLM calls use the shared `callLLM` router (Gemini primary,
// z-ai fallback) so the debate works in both the sandbox (z-ai) and the
// local HUBB deploy (Gemini). The output of every agent is parsed from
// strict JSON envelopes; if the LLM ignores the schema, a tolerant
// fallback parser extracts as much structure as it can.
// ════════════════════════════════════════════════════════════════════════

import { callLLM } from '@/lib/ai/llm-router';

// ─── Public types ──────────────────────────────────────────────────────────

export type TradeDirection = 'long' | 'short' | 'LONG' | 'SHORT' | string;

export interface TradeSetup {
  pair: string;
  direction: TradeDirection;
  entry?: number;
  stop?: number;
  target?: number;
  conviction?: number; // 0-100
  rationale?: string;
  timeframe?: string;
  source?: string;
  /** Optional tag bag used by the debate prompt (regime, theme, etc.). */
  tags?: string[];
}

export interface MacroData {
  regime?: string;
  vix?: number;
  riskSentiment?: string;
  dxy?: number;
  tenYearYield?: number;
  news?: { title: string; impact?: string; sentiment?: string | number }[];
  calendar?: {
    event: string;
    date?: string;
    importance?: 'low' | 'medium' | 'high' | string;
    currency?: string;
  }[];
  cot?: { ccy: string; netPosition?: number; bias?: string }[];
  bestPairs?: { pair?: string; direction?: string; score?: number }[];
  [k: string]: unknown;
}

export interface Attack {
  point: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  category: 'liquidity_trap' | 'adverse_macro_flow' | 'correlated_basket_exposure' | string;
}

export type DebateVerdict = 'APPROVED' | 'REJECTED' | 'CONDITIONAL';

export interface DebateResult {
  thesis: string;
  attacks: Attack[];
  defense: string;
  verdict: DebateVerdict;
  conditions: string[];
  rationale: string;
  /** Per-agent trace for transparency / debugging / dashboard rendering. */
  trace: {
    thesisAgentModel: string;
    devilsAdvocateModel: string;
    governanceArbiterModel: string;
    durationMs: number;
  };
}

// ─── Helpers ───────────────────────────────────────────────────────────────

function safeJsonParse<T = any>(raw: string): T | null {
  if (!raw) return null;
  // Strip code fences and leading prose.
  let s = raw.trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  // Find the outermost JSON object/array.
  const objStart = s.indexOf('{');
  const arrStart = s.indexOf('[');
  let start = -1;
  if (objStart !== -1 && arrStart !== -1) start = Math.min(objStart, arrStart);
  else start = Math.max(objStart, arrStart);
  if (start > 0) s = s.slice(start);
  try {
    return JSON.parse(s) as T;
  } catch {
    // Try to balance braces — best-effort tolerant parser.
    const open = s.indexOf('{');
    if (open === -1) return null;
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let i = open; i < s.length; i++) {
      const c = s[i];
      if (inStr) {
        if (esc) esc = false;
        else if (c === '\\') esc = true;
        else if (c === '"') inStr = false;
      } else {
        if (c === '"') inStr = true;
        else if (c === '{') depth++;
        else if (c === '}') {
          depth--;
          if (depth === 0) {
            const slice = s.slice(open, i + 1);
            try {
              return JSON.parse(slice) as T;
            } catch {
              return null;
            }
          }
        }
      }
    }
    return null;
  }
}

function normalizeSeverity(s: unknown): Attack['severity'] {
  const v = String(s ?? '').toLowerCase();
  if (v.startsWith('crit')) return 'critical';
  if (v.startsWith('high')) return 'high';
  if (v.startsWith('med')) return 'medium';
  if (v.startsWith('low')) return 'low';
  return 'medium';
}

function categorizeAttack(s: unknown): Attack['category'] {
  const v = String(s ?? '').toLowerCase();
  if (v.includes('liquidity')) return 'liquidity_trap';
  if (v.includes('macro') || v.includes('flow')) return 'adverse_macro_flow';
  if (v.includes('basket') || v.includes('correlat') || v.includes('exposure'))
    return 'correlated_basket_exposure';
  return 'correlated_basket_exposure';
}

function compactMacro(macro: MacroData): Record<string, unknown> {
  // Keep the prompt small — only the fields the agents actually need.
  return {
    regime: macro.regime ?? 'unknown',
    vix: macro.vix ?? null,
    riskSentiment: macro.riskSentiment ?? 'unknown',
    dxy: macro.dxy ?? null,
    tenYearYield: macro.tenYearYield ?? null,
    news: (macro.news ?? []).slice(0, 6).map((n) => ({
      title: n.title,
      impact: n.impact,
      sentiment: n.sentiment,
    })),
    calendar: (macro.calendar ?? [])
      .filter((c) => c.importance === 'high' || c.importance === 'medium')
      .slice(0, 5)
      .map((c) => ({ event: c.event, date: c.date, importance: c.importance, currency: c.currency })),
    cot: (macro.cot ?? []).slice(0, 5).map((c) => ({
      ccy: c.ccy,
      netPosition: c.netPosition,
      bias: c.bias,
    })),
    bestPairs: (macro.bestPairs ?? []).slice(0, 5).map((b) => ({
      pair: b.pair,
      direction: b.direction,
      score: b.score,
    })),
  };
}

// ─── Agent prompts ────────────────────────────────────────────────────────

function thesisPrompt(setup: TradeSetup, macro: MacroData): string {
  return [
    'You are the THESIS AGENT on an institutional macro risk committee.',
    'Propose a concrete bullish OR bearish thesis for the trade setup below,',
    'grounded in the macro context. Be specific about the mechanism, the',
    'catalysts, and the time horizon. Do NOT hedge — pick a side and',
    'argue it forcefully. 4-6 sentences.',
    '',
    'Return STRICT JSON: {"thesis": string, "bias": "bullish"|"bearish"}',
    '',
    'TRADE SETUP:',
    JSON.stringify(
      {
        pair: setup.pair,
        direction: setup.direction,
        entry: setup.entry,
        stop: setup.stop,
        target: setup.target,
        conviction: setup.conviction,
        rationale: setup.rationale,
        timeframe: setup.timeframe,
        tags: setup.tags,
      },
      null,
      2,
    ),
    '',
    'MACRO CONTEXT (compacted):',
    JSON.stringify(compactMacro(macro), null, 2),
  ].join('\n');
}

function devilsAdvocatePrompt(setup: TradeSetup, macro: MacroData, thesis: string): string {
  return [
    'You are the DEVIL\u2019S ADVOCATE on an institutional macro risk committee.',
    'Your job is to attack the thesis below and find exactly THREE',
    'vulnerabilities, one from EACH of these categories (in this order):',
    '  1. liquidity_trap      — thin book, gap risk, stop-hunt exposure',
    '  2. adverse_macro_flow   — regime, calendar, central-bank flow against the trade',
    '  3. correlated_basket_exposure — hidden concentration / synthetic leverage',
    '',
    'For each attack, return a one-sentence POINT and a SEVERITY in',
    '{low, medium, high, critical}. Be specific, not generic.',
    '',
    'Return STRICT JSON:',
    '{"attacks": [{"category": "liquidity_trap", "point": string, "severity": "low|medium|high|critical"}, ...]}',
    '',
    'TRADE SETUP:',
    JSON.stringify(
      {
        pair: setup.pair,
        direction: setup.direction,
        entry: setup.entry,
        stop: setup.stop,
        target: setup.target,
        timeframe: setup.timeframe,
      },
      null,
      2,
    ),
    '',
    'MACRO CONTEXT (compacted):',
    JSON.stringify(compactMacro(macro), null, 2),
    '',
    'THESIS TO ATTACK:',
    thesis,
  ].join('\n');
}

function defensePrompt(thesis: string, attacks: Attack[], setup: TradeSetup): string {
  return [
    'You are the THESIS AGENT. The Devil\u2019s Advocate has attacked your thesis.',
    'Respond with a 2-4 sentence DEFENSE that addresses the most material attack.',
    'Concede where the attack is valid; rebut where it is not. Do NOT just',
    'repeat the thesis.',
    '',
    'Return STRICT JSON: {"defense": string}',
    '',
    'ORIGINAL THESIS:',
    thesis,
    '',
    'TRADE:', setup.pair, setup.direction,
    '',
    'ATTACKS:',
    JSON.stringify(attacks, null, 2),
  ].join('\n');
}

function arbiterPrompt(
  setup: TradeSetup,
  thesis: string,
  attacks: Attack[],
  defense: string,
  macro: MacroData,
): string {
  const sevScore: Record<Attack['severity'], number> = {
    low: 1,
    medium: 2,
    high: 3,
    critical: 4,
  };
  const worstSeverity = attacks.reduce(
    (m, a) => Math.max(m, sevScore[a.severity] ?? 0),
    0,
  );
  const concededCount = defense.toLowerCase().includes('concede')
    ? 1
    : defense.toLowerCase().includes('valid')
      ? 1
      : 0;

  return [
    'You are the GOVERNANCE ARBITER on an institutional macro risk committee.',
    'Decide whether the trade should be APPROVED, REJECTED, or CONDITIONAL.',
    '',
    'Rules (institutional mandate):',
    '  • If ANY attack is severity "critical", verdict is REJECTED unless the',
    '    defense concedes and provides a concrete mitigation.',
    '  • If two or more attacks are severity "high" or above, verdict is',
    '    CONDITIONAL with explicit conditions.',
    '  • If all attacks are "low" or "medium" AND the defense is substantive,',
    '    verdict is APPROVED.',
    '  • Otherwise: weigh the worst-severity score and the defense\u2019s',
    '    concession quality. A weak defense against a high-severity attack',
    '    => REJECTED or CONDITIONAL.',
    '',
    'When CONDITIONAL, list concrete conditions (entries like',
    '"reduce size 50%", "wait for X macro confirmation", "tighten stop to Y").',
    '',
    'Return STRICT JSON:',
    '{"verdict":"APPROVED|REJECTED|CONDITIONAL","conditions":string[],"rationale":string}',
    '',
    'TRADE SETUP:',
    JSON.stringify(
      {
        pair: setup.pair,
        direction: setup.direction,
        entry: setup.entry,
        stop: setup.stop,
        target: setup.target,
        conviction: setup.conviction,
        timeframe: setup.timeframe,
      },
      null,
      2,
    ),
    '',
    'MACRO CONTEXT (compacted):',
    JSON.stringify(compactMacro(macro), null, 2),
    '',
    'THESIS:',
    thesis,
    '',
    'ATTACKS:',
    JSON.stringify(attacks, null, 2),
    '',
    'DEFENSE:',
    defense,
    '',
    `(worst severity score = ${worstSeverity}; defense concession flag = ${concededCount})`,
  ].join('\n');
}

// ─── Per-agent call wrappers ───────────────────────────────────────────────

async function callThesisAgent(
  setup: TradeSetup,
  macro: MacroData,
): Promise<{ thesis: string; model: string }> {
  const res = await callLLM(
    [{ role: 'user', content: thesisPrompt(setup, macro) }],
    { temperature: 0.4, maxOutputTokens: 1024, pool: 'chat' },
  );
  const parsed = safeJsonParse<{ thesis?: string; bias?: string }>(res.content);
  let thesis =
    parsed?.thesis && parsed.thesis.trim().length > 0
      ? parsed.thesis.trim()
      : res.content.trim();
  // Last-resort: if the LLM ignored instructions and returned prose, use it.
  if (!thesis) {
    thesis = `Thesis for ${setup.pair} ${setup.direction}: see macro context.`;
  }
  return { thesis, model: res.modelUsed };
}

async function callDevilsAdvocate(
  setup: TradeSetup,
  macro: MacroData,
  thesis: string,
): Promise<{ attacks: Attack[]; model: string }> {
  const res = await callLLM(
    [{ role: 'user', content: devilsAdvocatePrompt(setup, macro, thesis) }],
    { temperature: 0.5, maxOutputTokens: 1200, pool: 'chat' },
  );
  const parsed = safeJsonParse<{ attacks?: any[] }>(res.content);

  const attacks: Attack[] = [];
  const fallbackCategories: Attack['category'][] = [
    'liquidity_trap',
    'adverse_macro_flow',
    'correlated_basket_exposure',
  ];

  if (parsed?.attacks && Array.isArray(parsed.attacks)) {
    parsed.attacks.forEach((a, i) => {
      if (!a || typeof a !== 'object') return;
      const point = String(a.point ?? a.attack ?? a.issue ?? '').trim();
      if (!point) return;
      attacks.push({
        point,
        severity: normalizeSeverity(a.severity),
        category:
          typeof a.category === 'string' && a.category.trim().length > 0
            ? categorizeAttack(a.category)
            : fallbackCategories[i] ?? 'correlated_basket_exposure',
      });
    });
  }

  // If the LLM didn't produce 3 attacks, synthesize the missing ones from
  // the raw prose so the contract (exactly 3 attacks, one per category)
  // is always honoured.
  while (attacks.length < 3) {
    const idx = attacks.length;
    attacks.push({
      point:
        `[Unparsed ${fallbackCategories[idx]}] LLM did not return a structured ` +
        `attack for this category. Review manually.`,
      severity: 'medium',
      category: fallbackCategories[idx],
    });
  }

  // Truncate to first 3 (the spec mandates exactly three).
  return { attacks: attacks.slice(0, 3), model: res.modelUsed };
}

async function callDefense(
  setup: TradeSetup,
  thesis: string,
  attacks: Attack[],
): Promise<{ defense: string; model: string }> {
  const res = await callLLM(
    [{ role: 'user', content: defensePrompt(thesis, attacks, setup) }],
    { temperature: 0.4, maxOutputTokens: 800, pool: 'chat' },
  );
  const parsed = safeJsonParse<{ defense?: string }>(res.content);
  const defense =
    parsed?.defense && parsed.defense.trim().length > 0
      ? parsed.defense.trim()
      : res.content.trim();
  return {
    defense: defense || 'Defense not provided.',
    model: res.modelUsed,
  };
}

async function callGovernanceArbiter(
  setup: TradeSetup,
  macro: MacroData,
  thesis: string,
  attacks: Attack[],
  defense: string,
): Promise<{
  verdict: DebateVerdict;
  conditions: string[];
  rationale: string;
  model: string;
}> {
  const res = await callLLM(
    [{ role: 'user', content: arbiterPrompt(setup, thesis, attacks, defense, macro) }],
    { temperature: 0.2, maxOutputTokens: 1000, pool: 'extraction' },
  );
  const parsed = safeJsonParse<{
    verdict?: string;
    conditions?: string[];
    rationale?: string;
  }>(res.content);

  let verdict: DebateVerdict;
  const rawVerdict = String(parsed?.verdict ?? '').toUpperCase();
  if (rawVerdict.startsWith('APPROV')) verdict = 'APPROVED';
  else if (rawVerdict.startsWith('REJECT')) verdict = 'REJECTED';
  else if (rawVerdict.startsWith('CONDITION')) verdict = 'CONDITIONAL';
  else {
    // Heuristic fallback — mirror the rules in the prompt.
    const hasCritical = attacks.some((a) => a.severity === 'critical');
    const highCount = attacks.filter((a) => a.severity === 'high' || a.severity === 'critical').length;
    if (hasCritical && !defense.toLowerCase().includes('concede')) verdict = 'REJECTED';
    else if (highCount >= 2) verdict = 'CONDITIONAL';
    else if (attacks.every((a) => a.severity === 'low' || a.severity === 'medium'))
      verdict = 'APPROVED';
    else verdict = 'CONDITIONAL';
  }

  const conditions = Array.isArray(parsed?.conditions)
    ? parsed!.conditions
        .map((c) => String(c ?? '').trim())
        .filter((c) => c.length > 0)
    : [];

  // If the arbiter said CONDITIONAL but produced no conditions, synthesize
  // sensible defaults from the attacks so the caller always has action items.
  if (verdict === 'CONDITIONAL' && conditions.length === 0) {
    for (const a of attacks) {
      if (a.severity === 'critical' || a.severity === 'high') {
        conditions.push(
          `Address "${a.category}" (${a.severity}): ${a.point}`,
        );
      }
    }
    if (conditions.length === 0) {
      conditions.push('Reduce position size by 50% and re-evaluate after next macro release.');
    }
  }

  const sevScoreMap: Record<Attack['severity'], number> = {
    low: 1,
    medium: 2,
    high: 3,
    critical: 4,
  };
  const rationale =
    parsed?.rationale && parsed.rationale.trim().length > 0
      ? parsed.rationale.trim()
      : `Verdict ${verdict} based on worst attack severity ${attacks
          .reduce<Attack['severity']>(
            (m, a) => (sevScoreMap[a.severity] > sevScoreMap[m] ? a.severity : m),
            'low',
          )
          .toUpperCase()} and defense strength.`;

  return { verdict, conditions, rationale, model: res.modelUsed };
}

// ─── Public entry point ────────────────────────────────────────────────────

/**
 * Run the three-agent adversarial debate over a trade setup.
 *
 * Sequence: Thesis → Devil's Advocate → Thesis defense → Governance Arbiter.
 * All four LLM calls share the same router. Returns a fully-structured
 * DebateResult with a per-agent trace.
 */
export async function runAdversarialDebate(
  setup: TradeSetup,
  macroContext: MacroData,
): Promise<DebateResult> {
  const startedAt = Date.now();

  // 1. Thesis
  const { thesis, model: thesisModel } = await callThesisAgent(setup, macroContext);

  // 2. Devil's Advocate
  const { attacks, model: devilModel } = await callDevilsAdvocate(
    setup,
    macroContext,
    thesis,
  );

  // 3. Defense
  const { defense, model: defenseModel } = await callDefense(setup, thesis, attacks);

  // 4. Governance Arbiter
  const { verdict, conditions, rationale, model: arbiterModel } =
    await callGovernanceArbiter(setup, macroContext, thesis, attacks, defense);

  return {
    thesis,
    attacks,
    defense,
    verdict,
    conditions,
    rationale,
    trace: {
      thesisAgentModel: thesisModel,
      devilsAdvocateModel: devilModel,
      governanceArbiterModel: arbiterModel,
      durationMs: Date.now() - startedAt,
    },
  };
}
